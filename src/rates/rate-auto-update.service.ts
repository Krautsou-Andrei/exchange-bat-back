import { Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import axios from "axios";

import { PrismaService } from "src/prisma/prisma.service";
import { RatesService } from "./rates.service";

type RateSource = "BINANCE_TH" | "CBR" | "RAPIRA";
type RateScheduleMode = "CUSTOM" | "DAILY" | "HOURLY";
export type RubUsdtRateSource = "CBR" | "RAPIRA";
export type RatePercentSetting =
  | "cbrCostMarkupPercent"
  | "rapiraCostMarkupPercent"
  | "cbrMarginPercent"
  | "rapiraMarginPercent"
  | "cbrPairCostMarkupPercent"
  | "rapiraPairCostMarkupPercent"
  | "cbrPairMarginPercent"
  | "rapiraPairMarginPercent"
  | "binanceCostMarkupPercent"
  | "binanceMarginPercent"
  | "vexoMarginPercent"
  | "reverseDiscountPercent"
  | "rubThbMethodDelta"
  | "usdThbMethodDelta";

const RATE_PERCENT_DEFAULTS: Record<RatePercentSetting, number> = {
  cbrCostMarkupPercent: 5,
  rapiraCostMarkupPercent: 3,
  cbrMarginPercent: 2,
  rapiraMarginPercent: 2,
  cbrPairCostMarkupPercent: 5,
  rapiraPairCostMarkupPercent: 3,
  cbrPairMarginPercent: 2,
  rapiraPairMarginPercent: 2,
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
    const [settings, rubUsdtResults, binanceRate, vexoRate] = await Promise.all(
      [
        this.getRatePercentSettings(),
        Promise.allSettled([
          sourceSet.has("CBR") || !Number.isFinite(config.lastCbrUsdRubRate)
            ? this.fetchCbrUsdRub()
            : Promise.resolve(config.lastCbrUsdRubRate),
          sourceSet.has("RAPIRA") ||
          !Number.isFinite(config.lastRapiraUsdtRubRate)
            ? this.fetchRapiraUsdtRub()
            : Promise.resolve(config.lastRapiraUsdtRubRate),
        ]),
        sourceSet.has("BINANCE_TH") ||
        !Number.isFinite(config.lastBinanceUsdtThbRate)
          ? this.fetchBinanceThUsdtThb()
          : Promise.resolve(config.lastBinanceUsdtThbRate),
        sourceSet.has("VEXO") || !Number.isFinite(config.lastVexoUsdtVndRate)
          ? this.fetchVexoUsdtVnd()
          : Promise.resolve(config.lastVexoUsdtVndRate),
      ],
    );

    const cbrRate =
      this.getFulfilledRate(rubUsdtResults[0], "CBR USD/RUB") ??
      config.lastCbrUsdRubRate;
    const rapiraRate =
      this.getFulfilledRate(rubUsdtResults[1], "Rapira USDT/RUB") ??
      config.lastRapiraUsdtRubRate;
    const selectedRubUsdtRate =
      settings.rubUsdtRateSource === "RAPIRA" ? rapiraRate : cbrRate;

    if (!Number.isFinite(selectedRubUsdtRate)) {
      throw new Error("Selected RUB/USDT rate was not found");
    }

    if (!Number.isFinite(binanceRate)) {
      throw new Error("Binance TH USDT/THB rate was not found");
    }

    if (!Number.isFinite(vexoRate)) {
      throw new Error("Vexo USDT/VND rate was not found");
    }

    await this.prisma.diditConfig.upsert({
      where: { id: "default" },
      create: {
        id: "default",
        ...(Number.isFinite(cbrRate) ? { lastCbrUsdRubRate: cbrRate } : {}),
        ...(Number.isFinite(rapiraRate)
          ? { lastRapiraUsdtRubRate: rapiraRate }
          : {}),
        lastBinanceUsdtThbRate: binanceRate,
        lastVexoUsdtVndRate: vexoRate,
      },
      update: {
        ...(Number.isFinite(cbrRate) ? { lastCbrUsdRubRate: cbrRate } : {}),
        ...(Number.isFinite(rapiraRate)
          ? { lastRapiraUsdtRubRate: rapiraRate }
          : {}),
        lastBinanceUsdtThbRate: binanceRate,
        lastVexoUsdtVndRate: vexoRate,
      },
    });

    return this.applyCalculatedRates(
      cbrRate ?? selectedRubUsdtRate!,
      rapiraRate ?? selectedRubUsdtRate!,
      binanceRate!,
      vexoRate!,
      settings,
    );
  }

  async recalculateFromStoredRates() {
    const [config, settings] = await Promise.all([
      this.prisma.diditConfig.upsert({
        where: { id: "default" },
        create: { id: "default" },
        update: {},
      }),
      this.getRatePercentSettings(),
    ]);
    const cbrRate = config.lastCbrUsdRubRate;
    const rapiraRate = config.lastRapiraUsdtRubRate;
    const binanceRate = config.lastBinanceUsdtThbRate;
    const vexoRate = config.lastVexoUsdtVndRate;

    await this.assertStoredSourceRates();

    return this.applyCalculatedRates(
      cbrRate ?? rapiraRate!,
      rapiraRate ?? cbrRate!,
      binanceRate!,
      vexoRate!,
      settings,
    );
  }

  private async applyCalculatedRates(
    cbrRate: number,
    rapiraRate: number,
    binanceRate: number,
    vexoRate: number,
    settings: RateCalculationSettings,
  ) {
    const calculated = this.calculateExchangeRates(
      cbrRate,
      rapiraRate,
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
      this.ratesService.applyExternalRateUpdate(
        "USD ONLINE",
        "RUB",
        calculated.usdOnlineRub,
      ),
      this.ratesService.applyExternalRateAmountsUpdate(
        "RUB",
        "USD ONLINE",
        calculated.rubUsdOnline,
        1,
      ),
      this.ratesService.applyExternalRateUpdate(
        "USD ONLINE",
        "THB",
        calculated.usdOnlineThb,
        settings.usdThbMethodDelta,
      ),
      this.ratesService.applyExternalRateAmountsUpdate(
        "THB",
        "USD ONLINE",
        calculated.thbUsdOnline,
        1,
      ),
      this.ratesService.applyExternalRateAmountsUpdate(
        "RUB",
        "THB",
        calculated.rubThb,
        1,
        settings.rubThbMethodDelta,
      ),
      this.ratesService.applyExternalRateUpdate(
        "THB",
        "RUB",
        calculated.thbRub,
      ),
      this.ratesService.applyExternalRateUpdate(
        "USD ONLINE",
        "VND",
        calculated.usdOnlineVnd,
      ),
      this.ratesService.applyExternalRateAmountsUpdate(
        "VND",
        "USD ONLINE",
        calculated.vndUsdOnline,
        1,
      ),
      this.ratesService.applyExternalRateAmountsUpdate(
        "RUB",
        "VND",
        1,
        calculated.rubVnd,
      ),
      this.ratesService.applyExternalRateAmountsUpdate(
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
    const hasRateForSource = (value: RubUsdtRateSource) =>
      value === "RAPIRA"
        ? Number.isFinite(config.lastRapiraUsdtRubRate)
        : Number.isFinite(config.lastCbrUsdRubRate);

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
    const formulaRubUsdtRate =
      settings.rubUsdtRateSource === "RAPIRA"
        ? config.lastRapiraUsdtRubRate
        : config.lastCbrUsdRubRate;
    const pairRubUsdtRate =
      settings.rubUsdtPairRateSource === "RAPIRA"
        ? config.lastRapiraUsdtRubRate
        : config.lastCbrUsdRubRate;
    const formulaCostPercent =
      settings.rubUsdtRateSource === "RAPIRA"
        ? settings.rapiraCostMarkupPercent
        : settings.cbrCostMarkupPercent;
    const formulaMarginPercent =
      settings.rubUsdtRateSource === "RAPIRA"
        ? settings.rapiraMarginPercent
        : settings.cbrMarginPercent;
    const pairCostPercent =
      settings.rubUsdtPairRateSource === "RAPIRA"
        ? settings.rapiraPairCostMarkupPercent
        : settings.cbrPairCostMarkupPercent;
    const pairMarginPercent =
      settings.rubUsdtPairRateSource === "RAPIRA"
        ? settings.rapiraPairMarginPercent
        : settings.cbrPairMarginPercent;

    return {
      settings,
      storedRates: {
        cbrUsdRub: config.lastCbrUsdRubRate,
        rapiraUsdtRub: config.lastRapiraUsdtRubRate,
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
    cbrRate: number,
    rapiraRate: number,
    binanceRate: number,
    vexoRate: number,
    settings: RateCalculationSettings,
  ) {
    const cbrCost = this.roundRate(
      this.applyTotalPercent(cbrRate, settings.cbrCostMarkupPercent),
    );
    const rapiraCost = this.roundRate(
      this.applyTotalPercent(rapiraRate, settings.rapiraCostMarkupPercent),
    );
    const cbrPairCost = this.roundRate(
      this.applyTotalPercent(cbrRate, settings.cbrPairCostMarkupPercent),
    );
    const rapiraPairCost = this.roundRate(
      this.applyTotalPercent(rapiraRate, settings.rapiraPairCostMarkupPercent),
    );

    const formulaRubUsdtSourceRate =
      settings.rubUsdtRateSource === "RAPIRA" ? rapiraRate : cbrRate;
    const formulaRubUsdtCostPercent =
      settings.rubUsdtRateSource === "RAPIRA"
        ? settings.rapiraCostMarkupPercent
        : settings.cbrCostMarkupPercent;
    const formulaRubUsdtMarginPercent =
      settings.rubUsdtRateSource === "RAPIRA"
        ? settings.rapiraMarginPercent
        : settings.cbrMarginPercent;
    const formulaRubUsdtCost = this.roundRate(
      this.applyTotalPercent(
        formulaRubUsdtSourceRate,
        formulaRubUsdtCostPercent,
      ),
    );
    const formulaRubUsdOnline = this.roundRate(
      this.applyTotalPercent(
        formulaRubUsdtSourceRate,
        formulaRubUsdtCostPercent + formulaRubUsdtMarginPercent,
      ),
    );

    const pairRubUsdtSourceRate =
      settings.rubUsdtPairRateSource === "RAPIRA" ? rapiraRate : cbrRate;
    const pairRubUsdtCostPercent =
      settings.rubUsdtPairRateSource === "RAPIRA"
        ? settings.rapiraPairCostMarkupPercent
        : settings.cbrPairCostMarkupPercent;
    const pairRubUsdtMarginPercent =
      settings.rubUsdtPairRateSource === "RAPIRA"
        ? settings.rapiraPairMarginPercent
        : settings.cbrPairMarginPercent;
    const pairRubUsdtCost = this.roundRate(
      this.applyTotalPercent(pairRubUsdtSourceRate, pairRubUsdtCostPercent),
    );
    const rubUsdOnline = this.roundRate(
      this.applyTotalPercent(
        pairRubUsdtSourceRate,
        pairRubUsdtCostPercent + pairRubUsdtMarginPercent,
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
    const rubThb = this.roundRate(formulaRubUsdOnline / usdOnlineThb);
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
        cbrCost,
        rapiraCost,
        cbrPairCost,
        rapiraPairCost,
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

  private getLocalDateParts(timeZone: string) {
    const offset = Number(timeZone.replace("UTC", ""));
    const local = new Date(
      Date.now() + (Number.isFinite(offset) ? offset : 0) * 3600000,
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
    return String(value || "")
      .trim()
      .toUpperCase() === "RAPIRA"
      ? "RAPIRA"
      : "CBR";
  }
}
