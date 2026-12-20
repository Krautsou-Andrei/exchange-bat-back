import { Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import axios from "axios";

import { PrismaService } from "src/prisma/prisma.service";
import { RatesService, type ExternalUpdateOptions } from "./rates.service";
import { normalizePairUpdateTime, PAIR_DAILY_TIME_ZONE, pairKey } from "./lib/pair-update"; // пары «раз в день»
// источники RUB/USDT — ЦБ, Rapira, ABCEX
import { normalizeRubUsdtRateSource, RUB_USDT_RATE_SOURCES, rubSourceKeys, type RubUsdtRateSource } from "./lib/rub-source";

type RateSource = "BINANCE_TH" | RubUsdtRateSource;
type RateScheduleMode = "CUSTOM" | "DAILY" | "HOURLY";
export type { RubUsdtRateSource } from "./lib/rub-source";
type RubRates = Record<RubUsdtRateSource, number>;
type MaybeRubRates = Record<RubUsdtRateSource, number | null | undefined>;
export type RatePercentSetting =
  | "cbrCostMarkupPercent"
  | "rapiraCostMarkupPercent"
  | "cbrMarginPercent"
  | "rapiraMarginPercent"
  | "cbrPairCostMarkupPercent"
  | "rapiraPairCostMarkupPercent"
  | "cbrPairMarginPercent"
  | "rapiraPairMarginPercent"
  | "abcexCostMarkupPercent"
  | "abcexMarginPercent"
  | "abcexPairCostMarkupPercent"
  | "abcexPairMarginPercent"
  | "binanceCostMarkupPercent"
  | "binanceMarginPercent"
  | "vexoMarginPercent"
  | "reverseDiscountPercent"
  | "rubThbMethodDelta"
  | "usdThbMethodDelta";

export const RATE_PERCENT_DEFAULTS: Record<RatePercentSetting, number> = {
  cbrCostMarkupPercent: 5,
  rapiraCostMarkupPercent: 3,
  cbrMarginPercent: 2,
  rapiraMarginPercent: 2,
  cbrPairCostMarkupPercent: 5,
  rapiraPairCostMarkupPercent: 3,
  cbrPairMarginPercent: 2,
  rapiraPairMarginPercent: 2,
  abcexCostMarkupPercent: 3,
  abcexMarginPercent: 2,
  abcexPairCostMarkupPercent: 3,
  abcexPairMarginPercent: 2,
  binanceCostMarkupPercent: 0.25,
  binanceMarginPercent: 2,
  vexoMarginPercent: 4,
  reverseDiscountPercent: 15,
  rubThbMethodDelta: 0.03,
  usdThbMethodDelta: -0.3,
};

export type RateCalculationSettings = Record<RatePercentSetting, number> & {
  rubUsdtRateSource: RubUsdtRateSource;
  rubUsdtPairRateSource: RubUsdtRateSource;
};

@Injectable()
export class RateAutoUpdateService implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private readonly executed = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly ratesService: RatesService,
  ) {}

  onModuleInit() {
    this.timer = setInterval(() => void this.tick(), 60 * 1000);
    void this.tick();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async syncNow() {
    const results = await Promise.allSettled([this.updateAllExchangeRates()]);

    const sources = ["AUTO_RATES"];
    return {
      data: results.map((result, index) => ({
        source: sources[index],
        success: result.status === "fulfilled",
        ...(result.status === "fulfilled"
          ? { result: result.value }
          : {
              error:
                result.reason instanceof Error
                  ? result.reason.message
                  : String(result.reason),
            }),
      })),
    };
  }

  private async tick() {
    const config = await this.prisma.diditConfig.upsert({
      where: { id: "default" },
      create: { id: "default" },
      update: {},
    });

    if (!config.rateAutoUpdateEnabled) {
      return;
    }

    // пары «раз в день» — в своё время, независимо от расписания источников
    await this.runTask("DAILY_PAIRS", () => this.updateDuePairs());

    const dueSources = [
      this.isSourceDue(
        "BINANCE_TH",
        this.normalizeScheduleMode(config.binanceRateUpdateSchedule),
        config.bitazzaRateUpdateTimes || ["08:00", "15:00", "19:00"],
        "UTC+7",
      ),
      this.isSourceDue(
        "CBR",
        this.normalizeScheduleMode(config.cbrRateUpdateSchedule),
        config.cbrRateUpdateTimes || ["06:00", "10:00"],
        "UTC+3",
      ),
      this.isSourceDue(
        "RAPIRA",
        this.normalizeScheduleMode(config.rapiraRateUpdateSchedule),
        config.rapiraRateUpdateTimes || ["06:00", "10:00"],
        "UTC+3",
      ),
      this.isSourceDue(
        "ABCEX",
        this.normalizeScheduleMode(config.abcexRateUpdateSchedule),
        config.abcexRateUpdateTimes || ["06:00", "10:00"],
        "UTC+3",
      ),
    ].filter((source): source is RateSource => Boolean(source));

    if (!dueSources.length) {
      return;
    }

    if (config.rateAutoUpdateAllSourcesTogether ?? true) {
      await this.runTask("ALL", () => this.updateAllExchangeRates());
      return;
    }

    await this.runTask(dueSources.join("+"), () =>
      this.updateSelectedExchangeRates(dueSources),
    );
  }

  private isSourceDue(
    source: RateSource,
    scheduleMode: RateScheduleMode,
    times: string[],
    timeZone: string,
  ): RateSource | null {
    const now = this.getLocalDateParts(timeZone);
    const dueTimes = this.getScheduleTimes(scheduleMode, times, now.time);

    if (!dueTimes.includes(now.time)) return null;

    const key = `${source}:${now.date}:${now.time}`;
    if (this.executed.has(key)) return null;
    this.executed.add(key);

    return source;
  }

  private async runTask(source: string, task: () => Promise<unknown>) {
    try {
      await task();
    } catch (error) {
      console.error("[rates:auto-update] failed", {
        source,
        message: error instanceof Error ? error.message : String(error),
      });
    }
    this.cleanupExecuted();
  }

  private getScheduleTimes(
    scheduleMode: RateScheduleMode,
    times: string[],
    currentTime: string,
  ) {
    if (scheduleMode === "HOURLY") {
      return [`${currentTime.slice(0, 2)}:00`];
    }

    if (scheduleMode === "DAILY") {
      return [times[0] || "00:00"];
    }

    return times;
  }

  private normalizeScheduleMode(value?: string | null): RateScheduleMode {
    return value === "DAILY" || value === "HOURLY" ? value : "CUSTOM";
  }

  async updateAllExchangeRates() {
    return this.updateSelectedExchangeRates([
      "CBR",
      "RAPIRA",
      "ABCEX",
      "BINANCE_TH",
      "VEXO",
    ]);
  }

  private async updateSelectedExchangeRates(
    sources: Array<RateSource | "VEXO">,
  ) {
    const sourceSet = new Set(sources);
    const config = await this.prisma.diditConfig.upsert({
      where: { id: "default" },
      create: { id: "default" },
      update: {},
    });
    // курсы RUB/USDT всех источников (ЦБ, Rapira, ABCEX) одним циклом
    const stored = this.storedRubRates(config);
    const fetchers: Record<RubUsdtRateSource, () => Promise<number>> = {
      CBR: () => this.fetchCbrUsdRub(),
      RAPIRA: () => this.fetchRapiraUsdtRub(),
      ABCEX: () => this.fetchAbcexUsdtRub(),
    };
    const labels: Record<RubUsdtRateSource, string> = {
      CBR: "CBR USD/RUB",
      RAPIRA: "Rapira USDT/RUB",
      ABCEX: "ABCEX USDT/RUB",
    };
    const [settings, rubUsdtResults, binanceRate, vexoRate] = await Promise.all(
      [
        this.getRatePercentSettings(),
        Promise.allSettled(
          RUB_USDT_RATE_SOURCES.map((source) =>
            sourceSet.has(source) || !Number.isFinite(stored[source])
              ? fetchers[source]()
              : Promise.resolve(stored[source]),
          ),
        ),
        sourceSet.has("BINANCE_TH") ||
        !Number.isFinite(config.lastBinanceUsdtThbRate)
          ? this.fetchBinanceThUsdtThb()
          : Promise.resolve(config.lastBinanceUsdtThbRate),
        sourceSet.has("VEXO") || !Number.isFinite(config.lastVexoUsdtVndRate)
          ? this.fetchVexoUsdtVnd()
          : Promise.resolve(config.lastVexoUsdtVndRate),
      ],
    );

    const fetched = Object.fromEntries(
      RUB_USDT_RATE_SOURCES.map((source, index) => [
        source,
        this.getFulfilledRate(rubUsdtResults[index], labels[source]) ??
          stored[source],
      ]),
    ) as MaybeRubRates;

    if (!Number.isFinite(fetched[settings.rubUsdtRateSource])) {
      throw new Error("Selected RUB/USDT rate was not found");
    }

    if (!Number.isFinite(binanceRate)) {
      throw new Error("Binance TH USDT/THB rate was not found");
    }

    if (!Number.isFinite(vexoRate)) {
      throw new Error("Vexo USDT/VND rate was not found");
    }

    const data = {
      ...(Number.isFinite(fetched.CBR)
        ? { lastCbrUsdRubRate: fetched.CBR }
        : {}),
      ...(Number.isFinite(fetched.RAPIRA)
        ? { lastRapiraUsdtRubRate: fetched.RAPIRA }
        : {}),
      ...(Number.isFinite(fetched.ABCEX)
        ? { lastAbcexUsdtRubRate: fetched.ABCEX }
        : {}),
      lastBinanceUsdtThbRate: binanceRate,
      lastVexoUsdtVndRate: vexoRate,
    };
    await this.prisma.diditConfig.upsert({
      where: { id: "default" },
      create: { id: "default", ...data },
      update: data,
    });

    return this.applyCalculatedRates(
      this.withRubFallback(fetched)!,
      binanceRate!,
      vexoRate!,
      settings,
    );
  }

  async recalculateFromStoredRates(options: ExternalUpdateOptions = {}) {
    const [config, settings] = await Promise.all([
      this.prisma.diditConfig.upsert({
        where: { id: "default" },
        create: { id: "default" },
        update: {},
      }),
      this.getRatePercentSettings(),
    ]);
    const binanceRate = config.lastBinanceUsdtThbRate;
    const vexoRate = config.lastVexoUsdtVndRate;

    await this.assertStoredSourceRates();

    return this.applyCalculatedRates(
      this.withRubFallback(this.storedRubRates(config))!,
      binanceRate!,
      vexoRate!,
      settings,
      options,
    );
  }

  /**
   * пары «раз в день» — в своё время (по Бангкоку) пересчитываются от последних курсов источников.
   * Остальные пары при этом не трогаются.
   */
  async updateDuePairs(now = new Date()) {
    const rows = await this.prisma.currencyRate.findMany({
      where: { autoUpdateMode: "DAILY" },
      select: { fromCurrency: true, toCurrency: true, autoUpdateTime: true },
    });
    if (!rows.length) return null;
    const { date, time } = this.getLocalDateParts(PAIR_DAILY_TIME_ZONE, now);
    const due = new Set<string>();
    for (const row of rows) {
      if (normalizePairUpdateTime(row.autoUpdateTime) !== time) continue;
      const key = pairKey(row.fromCurrency, row.toCurrency);
      if (!this.executed.has(`DAILY:${key}:${date}:${time}`)) due.add(key);
    }
    if (!due.size) return null;
    for (const key of due) this.executed.add(`DAILY:${key}:${date}:${time}`);
    return this.recalculateFromStoredRates({ modes: ["DAILY"], onlyPairs: due });
  }

  /** сохранённые курсы RUB/USDT по источникам. */
  private storedRubRates(config: {
    lastCbrUsdRubRate: number | null;
    lastRapiraUsdtRubRate: number | null;
    lastAbcexUsdtRubRate: number | null;
  }): MaybeRubRates {
    return {
      CBR: config.lastCbrUsdRubRate,
      RAPIRA: config.lastRapiraUsdtRubRate,
      ABCEX: config.lastAbcexUsdtRubRate,
    };
  }

  /** нет курса источника — берём любой другой (как раньше ЦБ ↔ Rapira); нет ни одного — null. */
  private withRubFallback(rates: MaybeRubRates): RubRates | null {
    const any = RUB_USDT_RATE_SOURCES.map((s) => rates[s]).find((v) =>
      Number.isFinite(v),
    );
    if (any === undefined || any === null) return null;
    return Object.fromEntries(
      RUB_USDT_RATE_SOURCES.map((s) => [
        s,
        Number.isFinite(rates[s]) ? rates[s] : any,
      ]),
    ) as RubRates;
  }

  /** проценты источника: для формул через рубль или для пары RUB↔USDT. */
  private sourcePercents(
    settings: RateCalculationSettings,
    source: RubUsdtRateSource,
    pair: boolean,
  ) {
    const keys = rubSourceKeys(source, pair);
    return { cost: settings[keys.cost], margin: settings[keys.margin] };
  }

  private async applyCalculatedRates(
    rub: RubRates,
    binanceRate: number,
    vexoRate: number,
    settings: RateCalculationSettings,
    options: ExternalUpdateOptions = {},
  ) {
    // какие пары трогать — по режиму обновления пары
    const rate = (from: string, to: string, value: number, delta = 0) =>
      this.ratesService.applyExternalRateUpdate(from, to, value, delta, options);
    const amounts = (from: string, to: string, fromAmount: number, toAmount: number, delta = 0) =>
      this.ratesService.applyExternalRateAmountsUpdate(from, to, fromAmount, toAmount, delta, options);
    const calculated = this.calculateExchangeRates(
      rub,
      binanceRate,
      vexoRate,
      settings,
    );
    const [
      usdOnlineRubUpdate,
      rubUsdOnlineUpdate,
      usdOnlineThbUpdate,
      thbUsdOnlineUpdate,
      rubThbUpdate,
      thbRubUpdate,
      usdOnlineVndUpdate,
      vndUsdOnlineUpdate,
      rubVndUpdate,
      vndRubUpdate,
    ] = await Promise.all([
      rate(
        "USD ONLINE",
        "RUB",
        calculated.usdOnlineRub,
      ),
      amounts(
        "RUB",
        "USD ONLINE",
        calculated.rubUsdOnline,
        1,
      ),
      rate(
        "USD ONLINE",
        "THB",
        calculated.usdOnlineThb,
        settings.usdThbMethodDelta,
      ),
      amounts(
        "THB",
        "USD ONLINE",
        calculated.thbUsdOnline,
        1,
      ),
      amounts(
        "RUB",
        "THB",
        calculated.rubThb,
        1,
        settings.rubThbMethodDelta,
      ),
      rate(
        "THB",
        "RUB",
        calculated.thbRub,
      ),
      rate(
        "USD ONLINE",
        "VND",
        calculated.usdOnlineVnd,
      ),
      amounts(
        "VND",
        "USD ONLINE",
        calculated.vndUsdOnline,
        1,
      ),
      amounts(
        "RUB",
        "VND",
        1,
        calculated.rubVnd,
      ),
      amounts(
        "VND",
        "RUB",
        calculated.vndRub,
        1,
      ),
    ]);

    const pairs = await this.ratesService.getTelegramRatePairs(1, 1000);

    return {
      settings,
      costRates: calculated.costRates,
      userRates: {
        usdOnlineRub: calculated.usdOnlineRub,
        rubUsdOnline: calculated.rubUsdOnline,
        usdOnlineThb: calculated.usdOnlineThb,
        thbUsdOnline: calculated.thbUsdOnline,
        rubThb: calculated.rubThb,
        thbRub: calculated.thbRub,
        usdOnlineVnd: calculated.usdOnlineVnd,
        vndUsdOnline: calculated.vndUsdOnline,
        rubVnd: calculated.rubVnd,
        vndRub: calculated.vndRub,
      },
      updated: {
        usdOnlineRub: usdOnlineRubUpdate,
        rubUsdOnline: rubUsdOnlineUpdate,
        usdOnlineThb: usdOnlineThbUpdate,
        thbUsdOnline: thbUsdOnlineUpdate,
        rubThb: rubThbUpdate,
        thbRub: thbRubUpdate,
        usdOnlineVnd: usdOnlineVndUpdate,
        vndUsdOnline: vndUsdOnlineUpdate,
        rubVnd: rubVndUpdate,
        vndRub: vndRubUpdate,
      },
      pairs: pairs.data,
    };
  }

  async getRatePercentSettings(): Promise<RateCalculationSettings> {
    const config = await this.prisma.diditConfig.upsert({
      where: { id: "default" },
      create: { id: "default" },
      update: {},
    });

    return {
      rubUsdtRateSource: this.normalizeRubUsdtRateSource(
        config.rubUsdtRateSource,
      ),
      rubUsdtPairRateSource: this.normalizeRubUsdtRateSource(
        config.rubUsdtPairRateSource,
      ),
      cbrCostMarkupPercent:
        config.cbrCostMarkupPercent ??
        RATE_PERCENT_DEFAULTS.cbrCostMarkupPercent,
      rapiraCostMarkupPercent:
        config.rapiraCostMarkupPercent ??
        RATE_PERCENT_DEFAULTS.rapiraCostMarkupPercent,
      cbrMarginPercent:
        config.cbrMarginPercent ?? RATE_PERCENT_DEFAULTS.cbrMarginPercent,
      rapiraMarginPercent:
        config.rapiraMarginPercent ?? RATE_PERCENT_DEFAULTS.rapiraMarginPercent,
      cbrPairCostMarkupPercent:
        config.cbrPairCostMarkupPercent ??
        RATE_PERCENT_DEFAULTS.cbrPairCostMarkupPercent,
      rapiraPairCostMarkupPercent:
        config.rapiraPairCostMarkupPercent ??
        RATE_PERCENT_DEFAULTS.rapiraPairCostMarkupPercent,
      cbrPairMarginPercent:
        config.cbrPairMarginPercent ??
        RATE_PERCENT_DEFAULTS.cbrPairMarginPercent,
      rapiraPairMarginPercent:
        config.rapiraPairMarginPercent ??
        RATE_PERCENT_DEFAULTS.rapiraPairMarginPercent,
      abcexCostMarkupPercent:
        config.abcexCostMarkupPercent ??
        RATE_PERCENT_DEFAULTS.abcexCostMarkupPercent,
      abcexMarginPercent:
        config.abcexMarginPercent ?? RATE_PERCENT_DEFAULTS.abcexMarginPercent,
      abcexPairCostMarkupPercent:
        config.abcexPairCostMarkupPercent ??
        RATE_PERCENT_DEFAULTS.abcexPairCostMarkupPercent,
      abcexPairMarginPercent:
        config.abcexPairMarginPercent ??
        RATE_PERCENT_DEFAULTS.abcexPairMarginPercent,
      binanceCostMarkupPercent:
        config.binanceCostMarkupPercent ??
        RATE_PERCENT_DEFAULTS.binanceCostMarkupPercent,
      binanceMarginPercent:
        config.binanceMarginPercent ??
        RATE_PERCENT_DEFAULTS.binanceMarginPercent,
      vexoMarginPercent:
        config.vexoMarginPercent ?? RATE_PERCENT_DEFAULTS.vexoMarginPercent,
      reverseDiscountPercent:
        config.reverseDiscountPercent ??
        RATE_PERCENT_DEFAULTS.reverseDiscountPercent,
      rubThbMethodDelta:
        config.rubThbMethodDelta ?? RATE_PERCENT_DEFAULTS.rubThbMethodDelta,
      usdThbMethodDelta:
        config.usdThbMethodDelta ?? RATE_PERCENT_DEFAULTS.usdThbMethodDelta,
    };
  }

  async updateRatePercentSetting(key: RatePercentSetting, value: number) {
    if (!(key in RATE_PERCENT_DEFAULTS)) {
      throw new Error("Unknown rate percent setting");
    }

    await this.assertStoredSourceRates();

    await this.prisma.diditConfig.upsert({
      where: { id: "default" },
      create: { id: "default", [key]: value },
      update: { [key]: value },
    });

    return this.recalculateFromStoredRates();
  }

  async updateRubUsdtRateSource(source: RubUsdtRateSource | string) {
    const rubUsdtRateSource = this.normalizeRubUsdtRateSource(source);

    await this.assertStoredSourceRates(rubUsdtRateSource);

    await this.prisma.diditConfig.upsert({
      where: { id: "default" },
      create: { id: "default", rubUsdtRateSource },
      update: { rubUsdtRateSource },
    });

    return this.recalculateFromStoredRates();
  }

  async updateRubUsdtPairRateSource(source: RubUsdtRateSource | string) {
    const rubUsdtPairRateSource = this.normalizeRubUsdtRateSource(source);

    await this.assertStoredSourceRates(undefined, rubUsdtPairRateSource);

    await this.prisma.diditConfig.upsert({
      where: { id: "default" },
      create: { id: "default", rubUsdtPairRateSource },
      update: { rubUsdtPairRateSource },
    });

    return this.recalculateFromStoredRates();
  }

  async assertStoredSourceRates(
    sourceOverride?: RubUsdtRateSource,
    pairSourceOverride?: RubUsdtRateSource,
  ) {
    const config = await this.prisma.diditConfig.upsert({
      where: { id: "default" },
      create: { id: "default" },
      update: {},
    });

    const source =
      sourceOverride ||
      this.normalizeRubUsdtRateSource(config.rubUsdtRateSource);
    const pairSource =
      pairSourceOverride ||
      this.normalizeRubUsdtRateSource(config.rubUsdtPairRateSource);
    const stored = this.storedRubRates(config);
    const hasRateForSource = (value: RubUsdtRateSource) =>
      Number.isFinite(stored[value]);

    if (
      !hasRateForSource(source) ||
      !hasRateForSource(pairSource) ||
      !Number.isFinite(config.lastBinanceUsdtThbRate) ||
      !Number.isFinite(config.lastVexoUsdtVndRate)
    ) {
      throw new Error(
        "Нет сохранённых API-курсов. Сначала выполните ручное обновление курсов.",
      );
    }
  }

  async getCurrentRatesSummary() {
    const [settings, pairs, config] = await Promise.all([
      this.getRatePercentSettings(),
      this.ratesService.getTelegramRatePairs(1, 1000),
      this.prisma.diditConfig.upsert({
        where: { id: "default" },
        create: { id: "default" },
        update: {},
      }),
    ]);
    // курс и проценты выбранного источника (ЦБ, Rapira или ABCEX)
    const stored = this.storedRubRates(config);
    const formulaRubUsdtRate = stored[settings.rubUsdtRateSource];
    const pairRubUsdtRate = stored[settings.rubUsdtPairRateSource];
    const formula = this.sourcePercents(
      settings,
      settings.rubUsdtRateSource,
      false,
    );
    const pair = this.sourcePercents(
      settings,
      settings.rubUsdtPairRateSource,
      true,
    );
    const formulaCostPercent = formula.cost;
    const formulaMarginPercent = formula.margin;
    const pairCostPercent = pair.cost;
    const pairMarginPercent = pair.margin;

    return {
      settings,
      storedRates: {
        cbrUsdRub: config.lastCbrUsdRubRate,
        rapiraUsdtRub: config.lastRapiraUsdtRubRate,
        abcexUsdtRub: config.lastAbcexUsdtRubRate,
        formulaRubUsdtRate,
        formulaRubUsdtCostRate: Number.isFinite(formulaRubUsdtRate)
          ? this.roundRate(
              this.applyTotalPercent(formulaRubUsdtRate!, formulaCostPercent),
            )
          : null,
        formulaRubUsdtAppliedRate: Number.isFinite(formulaRubUsdtRate)
          ? this.roundRate(
              this.applyTotalPercent(
                formulaRubUsdtRate!,
                formulaCostPercent + formulaMarginPercent,
              ),
            )
          : null,
        pairRubUsdtRate,
        pairRubUsdtCostRate: Number.isFinite(pairRubUsdtRate)
          ? this.roundRate(
              this.applyTotalPercent(pairRubUsdtRate!, pairCostPercent),
            )
          : null,
        pairRubUsdtAppliedRate: Number.isFinite(pairRubUsdtRate)
          ? this.roundRate(
              this.applyTotalPercent(
                pairRubUsdtRate!,
                pairCostPercent + pairMarginPercent,
              ),
            )
          : null,
      },
      pairs: pairs.data,
    };
  }

  private calculateExchangeRates(
    rub: RubRates,
    binanceRate: number,
    vexoRate: number,
    settings: RateCalculationSettings,
  ) {
    // себестоимость каждого источника RUB/USDT (для отчёта), формулы — от выбранного
    const sourceCost = (source: RubUsdtRateSource, pair: boolean) =>
      this.roundRate(
        this.applyTotalPercent(
          rub[source],
          this.sourcePercents(settings, source, pair).cost,
        ),
      );

    const formulaRubUsdtSourceRate = rub[settings.rubUsdtRateSource];
    const formulaPercents = this.sourcePercents(
      settings,
      settings.rubUsdtRateSource,
      false,
    );
    const formulaRubUsdtCost = this.roundRate(
      this.applyTotalPercent(formulaRubUsdtSourceRate, formulaPercents.cost),
    );
    const formulaRubUsdOnline = this.roundRate(
      this.applyTotalPercent(
        formulaRubUsdtSourceRate,
        formulaPercents.cost + formulaPercents.margin,
      ),
    );

    const pairRubUsdtSourceRate = rub[settings.rubUsdtPairRateSource];
    const pairPercents = this.sourcePercents(
      settings,
      settings.rubUsdtPairRateSource,
      true,
    );
    const pairRubUsdtCost = this.roundRate(
      this.applyTotalPercent(pairRubUsdtSourceRate, pairPercents.cost),
    );
    const rubUsdOnline = this.roundRate(
      this.applyTotalPercent(
        pairRubUsdtSourceRate,
        pairPercents.cost + pairPercents.margin,
      ),
    );
    const usdOnlineRub = this.roundRate(
      this.applyDiscount(rubUsdOnline, settings.reverseDiscountPercent),
    );

    const binanceCost = this.roundRate(
      this.applyTotalPercent(binanceRate, settings.binanceCostMarkupPercent),
    );
    const usdOnlineThb = this.roundRate(
      this.applyTotalPercent(
        binanceRate,
        settings.binanceCostMarkupPercent - settings.binanceMarginPercent,
      ),
    );
    const thbUsdOnline = this.roundRate(
      this.applyReverseRateDiscount(
        usdOnlineThb,
        settings.reverseDiscountPercent,
      ),
    );
    // RUB → THB без маржи Binance — рубли (с наценкой источника) делятся на себестоимость бата
    const rubThb = this.roundRate(formulaRubUsdOnline / binanceCost);
    const thbRub = this.roundRate(
      this.applyDiscount(rubThb, settings.reverseDiscountPercent),
    );
    const vexoCost = this.roundRate(vexoRate);
    const usdOnlineVnd = this.roundRate(
      this.applyTotalPercent(vexoRate, settings.vexoMarginPercent),
    );
    const vndUsdOnline = this.roundRate(
      this.applyReverseRateDiscount(
        usdOnlineVnd,
        settings.reverseDiscountPercent,
      ),
    );
    const rubVnd = this.roundRate(usdOnlineVnd / formulaRubUsdOnline);
    const vndRub = this.roundRate(
      this.applyReverseRateDiscount(rubVnd, settings.reverseDiscountPercent),
    );

    return {
      costRates: {
        cbrCost: sourceCost("CBR", false),
        rapiraCost: sourceCost("RAPIRA", false),
        abcexCost: sourceCost("ABCEX", false),
        cbrPairCost: sourceCost("CBR", true),
        rapiraPairCost: sourceCost("RAPIRA", true),
        abcexPairCost: sourceCost("ABCEX", true),
        rubUsdtCost: formulaRubUsdtCost,
        formulaRubUsdtAppliedRate: formulaRubUsdOnline,
        pairRubUsdtCost,
        binanceCost,
        vexoCost,
      },
      rubUsdOnline,
      usdOnlineRub,
      usdOnlineThb,
      thbUsdOnline,
      rubThb,
      thbRub,
      usdOnlineVnd,
      vndUsdOnline,
      rubVnd,
      vndRub,
    };
  }

  private applyTotalPercent(value: number, percent: number) {
    return value * (1 + percent / 100);
  }

  private applyDiscount(value: number, percent: number) {
    return value * (1 - percent / 100);
  }

  private applyReverseRateDiscount(value: number, percent: number) {
    const multiplier = 1 - percent / 100;

    return multiplier > 0 ? value / multiplier : value;
  }

  private roundRate(value: number) {
    return Math.round((value + Number.EPSILON) * 100) / 100;
  }

  private getFulfilledRate(
    result: PromiseSettledResult<number | null | undefined>,
    source: string,
  ) {
    if (result.status === "fulfilled" && Number.isFinite(result.value)) {
      return result.value;
    }

    if (result.status === "rejected") {
      console.warn("[rates:auto-update] source failed", {
        source,
        message:
          result.reason instanceof Error
            ? result.reason.message
            : String(result.reason),
      });
    }

    return null;
  }

  private async fetchCbrUsdRub() {
    const response = await axios.get<string>(
      "https://www.cbr.ru/scripts/XML_daily.asp",
      {
        timeout: 15000,
        responseType: "text",
        headers: { "User-Agent": "Mozilla/5.0" },
      },
    );
    const match = response.data.match(
      /<CharCode>USD<\/CharCode>[\s\S]*?<Nominal>(\d+)<\/Nominal>[\s\S]*?<Value>([\d,]+)<\/Value>/,
    );
    if (!match) throw new Error("USD rate was not found in CBR response");
    return Number(match[2].replace(",", ".")) / Number(match[1] || 1);
  }

  private async fetchRapiraUsdtRub() {
    const response = await axios.post(
      "https://api.rapira.net/market/exchange-plate-mini",
      new URLSearchParams({ symbol: "USDT/RUB" }).toString(),
      {
        timeout: 15000,
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Origin: "https://rapira.net",
          Referer: "https://rapira.net/exchange/USDT_RUB",
          "User-Agent": "Mozilla/5.0",
        },
      },
    );

    const rate =
      this.extractRapiraRubRate(response.data?.ask) ||
      this.extractRapiraRubRate(response.data?.bid) ||
      this.extractRapiraRubRate(response.data);

    if (!rate) {
      throw new Error("USDT/RUB rate was not found in Rapira response");
    }

    return rate;
  }

  private extractRapiraRubRate(payload: unknown) {
    if (!payload || typeof payload !== "object") return null;
    const value = payload as Record<string, unknown>;
    const items = Array.isArray(value.items) ? value.items : [];
    const firstItem = items[0] as Record<string, unknown> | undefined;
    const candidates = [
      firstItem?.price,
      value.highestPrice,
      value.lowestPrice,
      value.price,
    ];

    for (const candidate of candidates) {
      if (this.validUsdtRubRate(candidate)) {
        return Number(candidate);
      }
    }

    return null;
  }

  /**
   * ABCEX — публичный API без ключа. Как у Rapira: лучшая цена продажи USDT за рубли (ask) в стакане;
   * стакан недоступен — цена продажи или последней сделки из дневного тикера.
   */
  private async fetchAbcexUsdtRub() {
    const base = "https://hub.abcex.io/api/v2/exchange/public";
    const headers = { "User-Agent": "Mozilla/5.0" };
    try {
      const response = await axios.get<{ ask?: Array<{ price?: unknown }> }>(
        `${base}/orderbook/depth`,
        { params: { instrumentCode: "USDTRUB" }, timeout: 15000, headers },
      );
      const prices = (response.data?.ask ?? [])
        .map((level) => Number(level?.price))
        .filter((price) => this.validUsdtRubRate(price));
      if (prices.length) return Math.min(...prices);
    } catch (error) {
      console.warn("[rates:auto-update] ABCEX order book failed", {
        message: error instanceof Error ? error.message : String(error),
      });
    }

    const response = await axios.get<{
      tickers?: Array<{ symbol?: string; askPrice?: unknown; lastPrice?: unknown }>;
    }>(`${base}/candle/spot/ticker/day`, { timeout: 15000, headers });
    const ticker = (response.data?.tickers ?? []).find(
      (item) => item?.symbol === "USDTRUB",
    );
    for (const candidate of [ticker?.askPrice, ticker?.lastPrice]) {
      if (this.validUsdtRubRate(candidate)) return Number(candidate);
    }
    throw new Error("USDT/RUB rate was not found in ABCEX response");
  }

  private async fetchBinanceThUsdtThb() {
    const endpoints = [
      "https://api.binance.th/api/v1/ticker/price?symbol=USDTTHB",
      "https://www.binance.th/bapi/asset/v2/public/asset-service/product/get-products?includeEtf=true",
    ];
    for (const url of endpoints) {
      try {
        const response = await axios.get(url, {
          timeout: 15000,
          headers: { "User-Agent": "Mozilla/5.0" },
        });
        const rate = this.extractUsdtThbRate(response.data);
        if (rate) return rate;
      } catch (error) {
        console.warn("[rates:auto-update] Binance TH source failed", {
          url,
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }
    throw new Error("USDT/THB rate was not found in Binance TH response");
  }

  private extractUsdtThbRate(payload: unknown) {
    if (payload && typeof payload === "object") {
      const stack = [payload as Record<string, unknown>];
      while (stack.length) {
        const current = stack.pop()!;
        for (const [key, value] of Object.entries(current)) {
          if (
            ["last", "lastPrice", "price", "close", "markPrice"].includes(
              key,
            ) &&
            this.validUsdtThbRate(value)
          ) {
            return Number(value);
          }
          if (value && typeof value === "object") {
            stack.push(value as Record<string, unknown>);
          }
        }
      }
    }
    const text =
      typeof payload === "string" ? payload : JSON.stringify(payload);
    const candidates = [
      ...text.matchAll(
        /(?:USDT\/?THB|USDT-THB|USD Tether|Tether)[\s\S]{0,800}?(\d{2}\.\d{1,6})/gi,
      ),
    ]
      .map((match) => Number(match[1]))
      .filter((value) => this.validUsdtThbRate(value));
    if (candidates[0]) return candidates[0];

    const fallbackCandidates = [...text.matchAll(/\b([2-5]\d\.\d{2,6})\b/g)]
      .map((match) => Number(match[1]))
      .filter((value) => this.validUsdtThbRate(value));
    return fallbackCandidates[0];
  }

  private validUsdtThbRate(value: unknown) {
    const numeric = Number(value);
    return Number.isFinite(numeric) && numeric > 20 && numeric < 60;
  }

  private validUsdtRubRate(value: unknown) {
    const numeric = Number(value);
    return Number.isFinite(numeric) && numeric > 20 && numeric < 500;
  }

  private async fetchVexoUsdtVnd() {
    const apiKey =
      process.env.VEXO_RATES_API_KEY ||
      "2a079120c20fece2bed1a868aaa51d1faec0871542c2b1929421326b3a9255c5";
    const response = await axios.get(
      "https://api.vexo-ex-api.online/v1/rates/USDT-VND",
      {
        timeout: 15000,
        headers: {
          "User-Agent": "Mozilla/5.0",
          "X-API-Key": apiKey,
        },
      },
    );
    const rate = Number(response.data?.exchange_rate);

    if (!Number.isFinite(rate) || rate <= 0) {
      throw new Error("USDT/VND rate was not found in Vexo response");
    }

    if (response.data?.stale === true) {
      console.warn("[rates:auto-update] Vexo returned stale USDT/VND rate", {
        timestamp: response.data?.timestamp,
      });
    }

    return rate;
  }

  private getLocalDateParts(timeZone: string, now = new Date()) {
    const offset = Number(timeZone.replace("UTC", ""));
    const local = new Date(
      now.getTime() + (Number.isFinite(offset) ? offset : 0) * 3600000,
    );
    return {
      date: local.toISOString().slice(0, 10),
      time: local.toISOString().slice(11, 16),
    };
  }

  private cleanupExecuted() {
    if (this.executed.size < 1000) return;
    const today = new Date().toISOString().slice(0, 10);
    for (const key of this.executed) {
      if (!key.includes(today)) this.executed.delete(key);
    }
  }

  private normalizeRubUsdtRateSource(
    value: string | null | undefined,
  ): RubUsdtRateSource {
    return normalizeRubUsdtRateSource(value);
  }
}
