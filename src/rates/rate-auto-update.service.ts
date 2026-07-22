import { Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import axios from "axios";

import { PrismaService } from "src/prisma/prisma.service";
import { RatesService } from "./rates.service";

type RateSource = "BINANCE_TH" | "CBR";
export type RatePercentSetting =
  | "cbrCostMarkupPercent"
  | "cbrMarginPercent"
  | "binanceCostMarkupPercent"
  | "binanceMarginPercent"
  | "vexoMarginPercent"
  | "reverseDiscountPercent"
  | "rubThbMethodDelta"
  | "usdThbMethodDelta";

const RATE_PERCENT_DEFAULTS: Record<RatePercentSetting, number> = {
  cbrCostMarkupPercent: 5,
  cbrMarginPercent: 2,
  binanceCostMarkupPercent: 0.25,
  binanceMarginPercent: 2,
  vexoMarginPercent: 4,
  reverseDiscountPercent: 15,
  rubThbMethodDelta: 0.03,
  usdThbMethodDelta: -0.3,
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

    await this.runIfDue(
      "BINANCE_TH",
      config.bitazzaRateUpdateTimes || ["08:00", "15:00", "19:00"],
      "UTC+7",
      () => this.updateAllExchangeRates(),
    );
    await this.runIfDue(
      "CBR",
      config.cbrRateUpdateTimes || ["06:00", "10:00"],
      "UTC+3",
      () => this.updateAllExchangeRates(),
    );
  }

  private async runIfDue(
    source: RateSource,
    times: string[],
    timeZone: string,
    task: () => Promise<unknown>,
  ) {
    const now = this.getLocalDateParts(timeZone);
    if (!times.includes(now.time)) return;
    const key = `${source}:${now.date}:${now.time}`;
    if (this.executed.has(key)) return;
    this.executed.add(key);
    try {
      await task();
      console.log("[rates:auto-update] done", { source, time: now.time });
    } catch (error) {
      console.error("[rates:auto-update] failed", {
        source,
        time: now.time,
        message: error instanceof Error ? error.message : String(error),
      });
    }
    this.cleanupExecuted();
  }

  async updateAllExchangeRates() {
    const [cbrRate, binanceRate, vexoRate, settings] = await Promise.all([
      this.fetchCbrUsdRub(),
      this.fetchBinanceThUsdtThb(),
      this.fetchVexoUsdtVnd(),
      this.getRatePercentSettings(),
    ]);

    await this.prisma.diditConfig.upsert({
      where: { id: "default" },
      create: {
        id: "default",
        lastCbrUsdRubRate: cbrRate,
        lastBinanceUsdtThbRate: binanceRate,
        lastVexoUsdtVndRate: vexoRate,
      },
      update: {
        lastCbrUsdRubRate: cbrRate,
        lastBinanceUsdtThbRate: binanceRate,
        lastVexoUsdtVndRate: vexoRate,
      },
    });

    return this.applyCalculatedRates(cbrRate, binanceRate, vexoRate, settings);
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
    const binanceRate = config.lastBinanceUsdtThbRate;
    const vexoRate = config.lastVexoUsdtVndRate;

    await this.assertStoredSourceRates();

    return this.applyCalculatedRates(
      cbrRate!,
      binanceRate!,
      vexoRate!,
      settings,
    );
  }

  private async applyCalculatedRates(
    cbrRate: number,
    binanceRate: number,
    vexoRate: number,
    settings: Record<RatePercentSetting, number>,
  ) {
    const calculated = this.calculateExchangeRates(
      cbrRate,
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

  async getRatePercentSettings() {
    const config = await this.prisma.diditConfig.upsert({
      where: { id: "default" },
      create: { id: "default" },
      update: {},
    });

    return {
      cbrCostMarkupPercent:
        config.cbrCostMarkupPercent ?? RATE_PERCENT_DEFAULTS.cbrCostMarkupPercent,
      cbrMarginPercent:
        config.cbrMarginPercent ?? RATE_PERCENT_DEFAULTS.cbrMarginPercent,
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

  async assertStoredSourceRates() {
    const config = await this.prisma.diditConfig.upsert({
      where: { id: "default" },
      create: { id: "default" },
      update: {},
    });

    if (
      !Number.isFinite(config.lastCbrUsdRubRate) ||
      !Number.isFinite(config.lastBinanceUsdtThbRate) ||
      !Number.isFinite(config.lastVexoUsdtVndRate)
    ) {
      throw new Error(
        "Нет сохранённых API-курсов. Сначала выполните ручное обновление курсов.",
      );
    }
  }

  async getCurrentRatesSummary() {
    const [settings, pairs] = await Promise.all([
      this.getRatePercentSettings(),
      this.ratesService.getTelegramRatePairs(1, 1000),
    ]);

    return {
      settings,
      pairs: pairs.data,
    };
  }

  private calculateExchangeRates(
    cbrRate: number,
    binanceRate: number,
    vexoRate: number,
    settings: Record<RatePercentSetting, number>,
  ) {
    const cbrCost = this.roundRate(
      this.applyTotalPercent(cbrRate, settings.cbrCostMarkupPercent),
    );
    const rubUsdOnline = this.roundRate(
      this.applyTotalPercent(
        cbrRate,
        settings.cbrCostMarkupPercent + settings.cbrMarginPercent,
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
      this.applyDiscount(usdOnlineThb, settings.reverseDiscountPercent),
    );
    const rubThb = this.roundRate(rubUsdOnline / usdOnlineThb);
    const thbRub = this.roundRate(
      this.applyDiscount(rubThb, settings.reverseDiscountPercent),
    );
    const vexoCost = this.roundRate(vexoRate);
    const usdOnlineVnd = this.roundRate(
      this.applyTotalPercent(vexoRate, settings.vexoMarginPercent),
    );
    const vndUsdOnline = this.roundRate(
      this.applyDiscount(usdOnlineVnd, settings.reverseDiscountPercent),
    );
    const rubVnd = this.roundRate(usdOnlineVnd / rubUsdOnline);
    const vndRub = this.roundRate(
      this.applyDiscount(rubVnd, settings.reverseDiscountPercent),
    );

    return {
      costRates: {
        cbrCost,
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

  private roundRate(value: number) {
    return Math.round((value + Number.EPSILON) * 100) / 100;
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
            ["last", "lastPrice", "price", "close", "markPrice"].includes(key) &&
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
    const text = typeof payload === "string" ? payload : JSON.stringify(payload);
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
    const local = new Date(Date.now() + (Number.isFinite(offset) ? offset : 0) * 3600000);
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
}
