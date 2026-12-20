import { BadRequestException, Injectable } from "@nestjs/common";
import {
  CurrencyRate,
  EXCHANGE_METHOD_TYPE,
  ExchangeMethod,
  Prisma,
} from "@prisma/client";
import { PrismaService } from "src/prisma/prisma.service";
import { UpsertExchangeMethodDto } from "./dto/exchange-method.dto";
import { RateRangeDto, UpsertRateDto } from "./dto/rate.dto";
import { DEFAULT_EXCHANGE_METHODS } from "./constants/default-exchange-methods";
import * as XLSX from "xlsx";
import { clampToMaxRate, normalizePairUpdateMode, normalizePairUpdateTime, pairKey, type PairUpdateMode } from "./lib/pair-update";

/** какие пары трогает автоматический пересчёт: по режиму и (для DAILY) только наступившие. */
export type ExternalUpdateOptions = { modes?: PairUpdateMode[]; onlyPairs?: Set<string> };

type RateQuery = {
  fromCurrency?: string;
  toCurrency?: string;
  amount?: string;
  receiveMethodId?: string;
  hideHiddenInMiniApp?: boolean;
};

type TelegramRateMethodDeltaSide = "from" | "to";

type RateRange = {
  id: string;
  minAmount: number | null;
  maxAmount: number | null;
  fromRate: string;
  toRate: string;
  rateFromAmount: string;
  rateToAmount: string;
  updateMode: "PERCENT" | "ABSOLUTE";
  receiveMethodId: string | null;
};

type RatePairResponse = {
  id: string;
  fromCountry: string;
  fromCurrency: string;
  toCountry: string;
  toCurrency: string;
  exchangeMinAmount: number;
  order: number;
  paymentMethodIds: string[];
  receiveMethodIds: string[];
  paymentMethods: ExchangeMethodResponse[];
  receiveMethods: ExchangeMethodResponse[];
  ranges: RateRange[];
  selectedRange?: RateRange;
  fromRate: string;
  toRate: string;
  rateFromAmount: string;
  rateToAmount: string;
  minAmount: number | null;
  maxAmount: number | null;
  rounded: boolean;
  roundingStep: number;
  showInQrBot: boolean;
  hiddenInMiniApp: boolean;
  offlineCashEnabled: boolean;
  offlineCashSuspended: boolean;
  offlineRoundingFromStep: number;
  offlineRoundingToStep: number;
  offlineCostRate: number | null;
  autoUpdateMode: string;
  autoUpdateTime: string | null;
  maxRate: number | null;
  rate: string;
};

type ExchangeMethodResponse = {
  id: string;
  type: EXCHANGE_METHOD_TYPE;
  title: string;
  titleEn: string | null;
  titleTh: string | null;
  titleZh: string | null;
  description: string;
  descriptionEn: string | null;
  descriptionTh: string | null;
  descriptionZh: string | null;
  time: string | null;
  timeEn: string | null;
  timeTh: string | null;
  timeZh: string | null;
  icon: string;
  order: number;
  isActive: boolean;
  rounded: boolean;
};

@Injectable()
export class RatesService {
  constructor(private readonly prisma: PrismaService) {}

  async getRates(params?: RateQuery): Promise<RatePairResponse[]> {
    const amount = this.parseOptionalAmount(params?.amount);
    const receiveMethodId = this.normalizeOptionalId(params?.receiveMethodId);
    const [rates, methods] = await Promise.all([
      this.prisma.currencyRate.findMany({
        where: this.buildRatesWhere(params),
        orderBy: [
          { order: "asc" },
          { fromCurrency: "asc" },
          { toCurrency: "asc" },
          { minAmount: "asc" },
        ],
      }),
      this.getExchangeMethods(),
    ]);

    return this.toRatePairs(rates, amount, methods, receiveMethodId);
  }

  async getRatesList(
    page?: number,
    limit?: number,
    params?: RateQuery,
  ): Promise<{ data: RatePairResponse[]; total: number }> {
    const [rates, methods] = await Promise.all([
      this.prisma.currencyRate.findMany({
        where: this.buildRatesWhere(params),
        orderBy: [
          { order: "asc" },
          { fromCurrency: "asc" },
          { toCurrency: "asc" },
          { minAmount: "asc" },
        ],
      }),
      this.getExchangeMethods(),
    ]);
    const pairs = this.toRatePairs(
      rates,
      undefined,
      methods,
      this.normalizeOptionalId(params?.receiveMethodId),
    );
    const safePage = Math.max(page || 1, 1);
    const safeLimit = limit ? Math.max(limit, 1) : undefined;
    const start = safeLimit ? (safePage - 1) * safeLimit : 0;
    const data = safeLimit ? pairs.slice(start, start + safeLimit) : pairs;

    return { data, total: pairs.length };
  }

  async getRateById(id: string) {
    const pair = this.parsePairId(id);
    const [rates, methods] = await Promise.all([
      this.prisma.currencyRate.findMany({
        where: pair,
        orderBy: { minAmount: "asc" },
      }),
      this.getExchangeMethods(),
    ]);
    const ratePair = this.toRatePairs(rates, undefined, methods)[0];

    if (!ratePair) {
      throw new BadRequestException("Курс валют не найден");
    }

    return ratePair;
  }

  async createRate(dto: UpsertRateDto) {
    const pairId = this.buildPairId(dto.fromCurrency, dto.toCurrency);
    const existingCount = await this.prisma.currencyRate.count({
      where: this.parsePairId(pairId),
    });

    if (existingCount > 0) {
      throw new BadRequestException("Такая валютная пара уже существует");
    }

    this.assertValidRanges(dto.ranges);
    await this.createRateRanges(dto);

    return this.getRateById(pairId);
  }

  async updateRate(id: string, dto: UpsertRateDto) {
    const oldPair = this.parsePairId(id);
    const pairId = this.buildPairId(dto.fromCurrency, dto.toCurrency);

    this.assertValidRanges(dto.ranges);

    await this.prisma.$transaction(async (tx) => {
      await tx.currencyRate.deleteMany({ where: oldPair });
      await tx.currencyRate.createMany({
        data: this.toCurrencyRateRows(dto),
      });
    });

    return this.getRateById(pairId);
  }

  async deleteRate(id: string) {
    const pair = this.parsePairId(id);
    await this.prisma.currencyRate.deleteMany({ where: pair });

    return { id };
  }

  async exportRatesExcel() {
    const [rates, methods] = await Promise.all([
      this.prisma.currencyRate.findMany({
        orderBy: [
          { order: "asc" },
          { fromCurrency: "asc" },
          { toCurrency: "asc" },
          { minAmount: "asc" },
        ],
      }),
      this.getExchangeMethods(),
    ]);
    const methodTitleById = new Map(
      methods.map((method) => [method.id, method.title]),
    );
    const rows = rates.map((rate) => ({
      pairId: this.buildPairId(rate.fromCurrency, rate.toCurrency),
      rangeId: rate.id,
      fromCountry: rate.fromCountry,
      fromCurrency: rate.fromCurrency,
      toCountry: rate.toCountry,
      toCurrency: rate.toCurrency,
      order: rate.order,
      paymentMethodIds: rate.paymentMethodIds.join(","),
      paymentMethods: rate.paymentMethodIds
        .map((id) => methodTitleById.get(id) || id)
        .join(", "),
      receiveMethodIds: rate.receiveMethodIds.join(","),
      receiveMethods: rate.receiveMethodIds
        .map((id) => methodTitleById.get(id) || id)
        .join(", "),
      receiveMethodId: rate.receiveMethodId || "",
      receiveMethod: rate.receiveMethodId
        ? methodTitleById.get(rate.receiveMethodId) || rate.receiveMethodId
        : "",
      exchangeMinAmount: rate.exchangeMinAmount,
      minAmount: rate.minAmount,
      maxAmount: rate.maxAmount ?? "",
      fromRate: rate.fromRate,
      toRate: rate.toRate,
      rateFromAmount: rate.rateFromAmount,
      rateToAmount: rate.rateToAmount,
      updateMode: rate.rangeUpdateMode,
      rounded: rate.rounded,
      roundingStep: rate.roundingStep,
      showInQrBot: rate.showInQrBot,
      hiddenInMiniApp: rate.hiddenInMiniApp,
      offlineCashEnabled: rate.offlineCashEnabled,
      offlineCashSuspended: rate.offlineCashSuspended,
      offlineRoundingFromStep: rate.offlineRoundingFromStep,
      offlineRoundingToStep: rate.offlineRoundingToStep,
      offlineCostRate: rate.offlineCostRate,
      autoUpdateMode: rate.autoUpdateMode,
      autoUpdateTime: rate.autoUpdateTime ?? "",
      maxRate: rate.maxRate ?? "",
    }));
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      workbook,
      XLSX.utils.json_to_sheet(rows),
      "Rates",
    );
    XLSX.utils.book_append_sheet(
      workbook,
      XLSX.utils.json_to_sheet(methods.map(this.toExchangeMethodResponse)),
      "ExchangeMethods",
    );
    return XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }) as Buffer;
  }

  async importRatesExcel(fileBuffer: Buffer) {
    const workbook = XLSX.read(fileBuffer, { type: "buffer" });
    const sheet =
      workbook.Sheets.Rates || workbook.Sheets[workbook.SheetNames[0]];
    if (!sheet)
      throw new BadRequestException("Excel file must contain Rates sheet");
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
      defval: "",
    });
    if (rows.length === 0) {
      throw new BadRequestException("Rates sheet is empty");
    }
    const grouped = new Map<string, UpsertRateDto>();
    for (const row of rows) {
      const fromCurrency = this.requiredCell(row, "fromCurrency").toUpperCase();
      const toCurrency = this.requiredCell(row, "toCurrency").toUpperCase();
      const pairId = this.buildPairId(fromCurrency, toCurrency);
      const dto =
        grouped.get(pairId) ||
        ({
          fromCountry: this.requiredCell(row, "fromCountry"),
          fromCurrency,
          toCountry: this.requiredCell(row, "toCountry"),
          toCurrency,
          order: this.numberCell(row, "order", 0),
          paymentMethodIds: this.arrayCell(row, "paymentMethodIds"),
          receiveMethodIds: this.arrayCell(row, "receiveMethodIds"),
          exchangeMinAmount: this.numberCell(row, "exchangeMinAmount", 0),
          rounded: this.booleanCell(row, "rounded", false),
          roundingStep: this.numberCell(row, "roundingStep", 100),
          showInQrBot: this.booleanCell(row, "showInQrBot", false),
          hiddenInMiniApp: this.booleanCell(row, "hiddenInMiniApp", false),
          offlineCashEnabled: this.booleanCell(
            row,
            "offlineCashEnabled",
            false,
          ),
          offlineCashSuspended: this.booleanCell(
            row,
            "offlineCashSuspended",
            false,
          ),
          offlineRoundingFromStep: this.numberCell(
            row,
            "offlineRoundingFromStep",
            0,
          ),
          offlineRoundingToStep: this.numberCell(
            row,
            "offlineRoundingToStep",
            0,
          ),
          // режим обновления, время и максимум курса пары
          autoUpdateMode: normalizePairUpdateMode(
            this.optionalStringCell(row, "autoUpdateMode"),
          ),
          autoUpdateTime: this.optionalStringCell(row, "autoUpdateTime") || null,
          maxRate: this.optionalNumberCell(row, "maxRate") ?? null,
          ranges: [],
        } as UpsertRateDto);
      dto.ranges.push({
        minAmount: this.numberCell(row, "minAmount", 0),
        maxAmount: this.optionalNumberCell(row, "maxAmount"),
        fromRate: this.requiredCell(row, "fromRate"),
        toRate: this.requiredCell(row, "toRate"),
        rateFromAmount: this.requiredCell(
          row,
          "rateFromAmount",
          this.requiredCell(row, "fromRate"),
        ),
        rateToAmount: this.requiredCell(
          row,
          "rateToAmount",
          this.requiredCell(row, "toRate"),
        ),
        updateMode: this.normalizeRangeUpdateMode(
          this.optionalStringCell(row, "updateMode"),
        ),
        receiveMethodId: this.optionalStringCell(row, "receiveMethodId"),
      });
      grouped.set(pairId, dto);
    }
    let updated = 0;
    let created = 0;
    for (const [pairId, dto] of grouped.entries()) {
      const exists = await this.prisma.currencyRate.count({
        where: this.parsePairId(pairId),
      });
      if (exists) {
        await this.updateRate(pairId, dto);
        updated++;
      } else {
        await this.createRate(dto);
        created++;
      }
    }
    return { created, updated, total: grouped.size };
  }

  async applyExternalRateUpdate(
    fromCurrency: string,
    toCurrency: string,
    rate: number,
    methodDelta = 0,
    options: ExternalUpdateOptions = {},
  ) {
    const rates = await this.findPairRows(fromCurrency, toCurrency);
    const skipped = this.skipByMode(rates, fromCurrency, toCurrency, options);
    if (skipped) return skipped;
    if (rates.length === 0) {
      console.warn("[rates:auto-update] pair not found", {
        fromCurrency,
        toCurrency,
      });
      return { updated: 0, pair: `${fromCurrency}-${toCurrency}` };
    }
    const rows = rates.map((row) => ({
      id: row.id,
      fromAmount: "1",
      toAmount: this.formatExternalRate(
        row.receiveMethodId ? rate + methodDelta : rate,
      ),
    }));
    return this.updateExternalRateRows(rates, rows);
  }

  async applyExternalRateAmountsUpdate(
    fromCurrency: string,
    toCurrency: string,
    fromAmount: number,
    toAmount: number,
    methodDelta = 0,
    options: ExternalUpdateOptions = {},
  ) {
    const rates = await this.findPairRows(fromCurrency, toCurrency);
    const skipped = this.skipByMode(rates, fromCurrency, toCurrency, options);
    if (skipped) return skipped;
    if (rates.length === 0) {
      console.warn("[rates:auto-update] pair not found", {
        fromCurrency,
        toCurrency,
      });
      return { updated: 0, pair: `${fromCurrency}-${toCurrency}` };
    }
    const rows = rates.map((row) => ({
      id: row.id,
      fromAmount: this.formatExternalRate(
        row.receiveMethodId ? fromAmount + methodDelta : fromAmount,
      ),
      toAmount: this.formatExternalRate(toAmount),
    }));
    return this.updateExternalRateRows(rates, rows);
  }

  private async updateExternalRateRows(
    rates: CurrencyRate[],
    rows: Array<{ id: string; fromAmount: string; toAmount: string }>,
  ) {
    // ни один диапазон пары не выше максимума курса (maxRate у пары)
    const maxRate = rates[0]?.maxRate ?? null;
    const adjustedRows = this.adjustRangeUpdates(rates, rows).map((row) => {
      const next = clampToMaxRate(
        Number(row.fromAmount),
        Number(row.toAmount),
        maxRate,
      );
      return next.clamped
        ? {
            ...row,
            fromAmount: this.formatExternalRate(next.fromAmount),
            toAmount: this.formatExternalRate(next.toAmount),
          }
        : row;
    });

    await this.prisma.$transaction(
      adjustedRows.map((row) =>
        this.prisma.currencyRate.update({
          where: { id: row.id },
          data: {
            fromRate: row.fromAmount,
            rateFromAmount: row.fromAmount,
            toRate: row.toAmount,
            rateToAmount: row.toAmount,
          },
        }),
      ),
    );
    return {
      updated: adjustedRows.length,
      pair: `${rates[0].fromCurrency}-${rates[0].toCurrency}`,
    };
  }

  private adjustRangeUpdates(
    rates: CurrencyRate[],
    targetRows: Array<{ id: string; fromAmount: string; toAmount: string }>,
  ) {
    const targetById = new Map(targetRows.map((row) => [row.id, row]));
    const groups = new Map<string, CurrencyRate[]>();

    for (const rate of rates) {
      const groupKey = rate.receiveMethodId || "__default__";
      groups.set(groupKey, [...(groups.get(groupKey) || []), rate]);
    }

    return [...groups.values()].flatMap((group) => {
      const sorted = [...group].sort(
        (first, second) =>
          first.minAmount - second.minAmount ||
          first.id.localeCompare(second.id),
      );
      const baseRate = sorted[0];
      const baseTarget = targetById.get(baseRate.id);

      if (!baseTarget) {
        return sorted.map((rate) => targetById.get(rate.id)!);
      }

      return sorted.map((rate) => {
        const target = targetById.get(rate.id);

        if (!target || rate.id === baseRate.id) {
          return (
            target || {
              id: rate.id,
              fromAmount: rate.fromRate,
              toAmount: rate.toRate,
            }
          );
        }

        return this.adjustRangeRate(rate, baseRate, baseTarget);
      });
    });
  }

  private adjustRangeRate(
    rate: CurrencyRate,
    baseRate: CurrencyRate,
    baseTarget: { id: string; fromAmount: string; toAmount: string },
  ) {
    const oldBaseFrom = Number(baseRate.fromRate);
    const oldBaseTo = Number(baseRate.toRate);
    const nextBaseFrom = Number(baseTarget.fromAmount);
    const nextBaseTo = Number(baseTarget.toAmount);
    const fromChanged = !this.areEqual(oldBaseFrom, nextBaseFrom);
    const toChanged = !this.areEqual(oldBaseTo, nextBaseTo);

    if (
      !Number.isFinite(oldBaseFrom) ||
      !Number.isFinite(oldBaseTo) ||
      !Number.isFinite(nextBaseFrom) ||
      !Number.isFinite(nextBaseTo) ||
      oldBaseFrom <= 0 ||
      oldBaseTo <= 0 ||
      nextBaseFrom <= 0 ||
      nextBaseTo <= 0
    ) {
      return {
        id: rate.id,
        fromAmount: baseTarget.fromAmount,
        toAmount: baseTarget.toAmount,
      };
    }

    const mode = rate.rangeUpdateMode;
    const currentFrom = Number(rate.fromRate);
    const currentTo = Number(rate.toRate);

    if (!Number.isFinite(currentFrom) || !Number.isFinite(currentTo)) {
      return {
        id: rate.id,
        fromAmount: baseTarget.fromAmount,
        toAmount: baseTarget.toAmount,
      };
    }

    if (fromChanged && !toChanged) {
      return {
        id: rate.id,
        fromAmount: this.formatExternalRate(
          this.applyRangeChange(currentFrom, oldBaseFrom, nextBaseFrom, mode),
        ),
        toAmount: rate.toRate,
      };
    }

    if (toChanged && !fromChanged) {
      return {
        id: rate.id,
        fromAmount: rate.fromRate,
        toAmount: this.formatExternalRate(
          this.applyRangeChange(currentTo, oldBaseTo, nextBaseTo, mode),
        ),
      };
    }

    const oldExchangeRate = oldBaseTo / oldBaseFrom;
    const nextExchangeRate = nextBaseTo / nextBaseFrom;
    const currentExchangeRate = currentTo / currentFrom;
    const nextRangeExchangeRate = this.applyRangeChange(
      currentExchangeRate,
      oldExchangeRate,
      nextExchangeRate,
      mode,
    );

    return {
      id: rate.id,
      fromAmount: rate.fromRate,
      toAmount: this.formatExternalRate(currentFrom * nextRangeExchangeRate),
    };
  }

  private applyRangeChange(
    value: number,
    previousBase: number,
    nextBase: number,
    mode: "PERCENT" | "ABSOLUTE",
  ) {
    const nextValue =
      mode === "ABSOLUTE"
        ? value + (nextBase - previousBase)
        : value * (nextBase / previousBase);

    return Number.isFinite(nextValue) && nextValue > 0 ? nextValue : value;
  }

  private areEqual(first: number, second: number) {
    return Math.abs(first - second) < 0.00000001;
  }

  async getTelegramRatePairs(page = 1, limit = 8) {
    const [rates, methods] = await Promise.all([
      this.prisma.currencyRate.findMany({
        orderBy: [
          { order: "asc" },
          { fromCurrency: "asc" },
          { toCurrency: "asc" },
          { minAmount: "asc" },
        ],
      }),
      this.getExchangeMethods(),
    ]);
    const methodTitleById = new Map(
      methods.map((method) => [method.id, method.title]),
    );
    const pairs = new Map<
      string,
      {
        id: string;
        fromCurrency: string;
        toCurrency: string;
        rate: string;
        ranges: Array<{
          title: string;
          rate: string;
          receiveMethodId: string | null;
        }>;
      }
    >();

    for (const rate of rates) {
      const id = this.buildPairId(rate.fromCurrency, rate.toCurrency);
      const current = pairs.get(id) || {
        id,
        fromCurrency: rate.fromCurrency,
        toCurrency: rate.toCurrency,
        rate: `${rate.rateFromAmount} ${rate.fromCurrency} = ${rate.rateToAmount} ${rate.toCurrency}`,
        ranges: [],
      };

      current.ranges.push({
        title: this.formatTelegramRateRangeTitle(rate, methodTitleById),
        rate: `${rate.rateFromAmount} ${rate.fromCurrency} = ${rate.rateToAmount} ${rate.toCurrency}`,
        receiveMethodId: rate.receiveMethodId,
      });
      pairs.set(id, current);
    }

    const list = [...pairs.values()];
    const safeLimit = Math.max(limit, 1);
    const totalPages = Math.max(Math.ceil(list.length / safeLimit), 1);
    const safePage = Math.min(Math.max(page, 1), totalPages);
    const start = (safePage - 1) * safeLimit;

    return {
      data: list.slice(start, start + safeLimit),
      page: safePage,
      total: list.length,
      totalPages,
    };
  }

  async getTelegramRatePair(pairId: string) {
    const [rows, methods] = await Promise.all([
      this.findPairRowsById(pairId),
      this.getExchangeMethods(),
    ]);
    const first = rows[0];

    if (!first) {
      throw new BadRequestException("Курс валют не найден");
    }
    const methodTitleById = new Map(
      methods.map((method) => [method.id, method.title]),
    );

    const inputRate =
      rows.find((row) => !row.receiveMethodId) ||
      rows.find((row) => row.receiveMethodId) ||
      first;

    return {
      id: this.buildPairId(first.fromCurrency, first.toCurrency),
      fromCurrency: first.fromCurrency,
      toCurrency: first.toCurrency,
      fromAmount: Number(inputRate.rateFromAmount || inputRate.fromRate || 1),
      toAmount: Number(inputRate.rateToAmount || inputRate.toRate || 1),
      ranges: rows.map((row) => ({
        title: this.formatTelegramRateRangeTitle(row, methodTitleById),
        rate: `${row.rateFromAmount} ${row.fromCurrency} = ${row.rateToAmount} ${row.toCurrency}`,
        receiveMethodId: row.receiveMethodId,
      })),
    };
  }

  async updateTelegramRatePair(
    pairId: string,
    fromAmount: number,
    toAmount: number,
    options?: {
      methodDelta?: number;
      methodDeltaSide?: TelegramRateMethodDeltaSide;
    },
  ) {
    const rows = await this.findPairRowsById(pairId);

    if (rows.length === 0) {
      throw new BadRequestException("Курс валют не найден");
    }

    const baseRow =
      rows.find((row) => !row.receiveMethodId) ||
      rows.find((row) => row.receiveMethodId);

    if (!baseRow) {
      throw new BadRequestException("Курс валют не найден");
    }

    const methodDelta = options?.methodDelta ?? 0;
    const methodDeltaSide = options?.methodDeltaSide ?? "to";
    const baseIsMethod = Boolean(baseRow.receiveMethodId);
    const rowsToUpdate = rows;

    return this.updateExternalRateRows(
      rowsToUpdate,
      rowsToUpdate.map((row) => {
        const shouldApplyMethodDelta =
          !baseIsMethod && Boolean(row.receiveMethodId);
        const nextFromAmount =
          shouldApplyMethodDelta && methodDeltaSide === "from"
            ? fromAmount + methodDelta
            : fromAmount;
        const nextToAmount =
          shouldApplyMethodDelta && methodDeltaSide === "to"
            ? toAmount + methodDelta
            : toAmount;

        return {
          id: row.id,
          fromAmount: this.formatExternalRate(nextFromAmount),
          toAmount: this.formatExternalRate(nextToAmount),
        };
      }),
    );
  }

  async getExchangeMethods(params?: { type?: EXCHANGE_METHOD_TYPE }) {
    await this.ensureDefaultExchangeMethods();

    return this.prisma.exchangeMethod.findMany({
      where: {
        ...(params?.type ? { type: params.type } : {}),
      },
      orderBy: [{ type: "asc" }, { order: "asc" }, { title: "asc" }],
    });
  }

  async getExchangeMethodById(id: string) {
    await this.ensureDefaultExchangeMethods();

    const method = await this.prisma.exchangeMethod.findUnique({
      where: { id },
    });

    if (!method) {
      throw new BadRequestException("Exchange method was not found");
    }

    return method;
  }

  async createExchangeMethod(dto: UpsertExchangeMethodDto) {
    const existing = await this.prisma.exchangeMethod.findUnique({
      where: { id: dto.id },
    });

    if (existing) {
      throw new BadRequestException("Exchange method already exists");
    }

    return this.prisma.exchangeMethod.create({
      data: this.toExchangeMethodData(dto),
    });
  }

  async updateExchangeMethod(id: string, dto: UpsertExchangeMethodDto) {
    return this.prisma.exchangeMethod.update({
      where: { id },
      data: this.toExchangeMethodData({ ...dto, id }),
    });
  }

  async deleteExchangeMethod(id: string) {
    await this.prisma.exchangeMethod.delete({ where: { id } });

    return { id };
  }

  private async createRateRanges(dto: UpsertRateDto) {
    await this.prisma.currencyRate.createMany({
      data: this.toCurrencyRateRows(dto),
    });
  }

  private toCurrencyRateRows(dto: UpsertRateDto) {
    return dto.ranges.map((range, index) => {
      return {
        id: this.buildRangeId(dto.fromCurrency, dto.toCurrency, range, index),
        fromCountry: dto.fromCountry,
        fromCurrency: dto.fromCurrency.toUpperCase(),
        toCountry: dto.toCountry,
        toCurrency: dto.toCurrency.toUpperCase(),
        fromRate: this.getFromRateAmount(range, dto),
        toRate: this.getToRateAmount(range, dto),
        rateFromAmount: this.getFromRateAmount(range, dto),
        rateToAmount: this.getToRateAmount(range, dto),
        rangeUpdateMode: this.normalizeRangeUpdateMode(range.updateMode),
        order: dto.order ?? 0,
        paymentMethodIds: dto.paymentMethodIds ?? [],
        receiveMethodIds: dto.receiveMethodIds ?? [],
        receiveMethodId: this.normalizeOptionalId(range.receiveMethodId),
        exchangeMinAmount: dto.exchangeMinAmount ?? 0,
        minAmount: range.minAmount ?? 0,
        maxAmount: range.maxAmount ?? null,
        rounded: dto.rounded ?? false,
        roundingStep: this.normalizeRoundingStep(dto.roundingStep),
        showInQrBot: dto.showInQrBot ?? false,
        hiddenInMiniApp: dto.hiddenInMiniApp ?? false,
        offlineCashEnabled: dto.offlineCashEnabled ?? false,
        offlineCashSuspended: dto.offlineCashSuspended ?? false,
        offlineRoundingFromStep: this.normalizeOfflineRoundingStep(
          dto.offlineRoundingFromStep,
        ),
        offlineRoundingToStep: this.normalizeOfflineRoundingStep(
          dto.offlineRoundingToStep,
        ),
        offlineCostRate: this.normalizeOfflineCostRate(dto.offlineCostRate),
        ...this.pairUpdateFields(dto),
      };
    });
  }

  private async findPairRows(fromCurrency: string, toCurrency: string) {
    const rows = await this.prisma.currencyRate.findMany({
      orderBy: [{ minAmount: "asc" }],
    });
    const from = this.normalizeCurrencyCode(fromCurrency);
    const to = this.normalizeCurrencyCode(toCurrency);
    return rows.filter(
      (row) =>
        this.normalizeCurrencyCode(row.fromCurrency) === from &&
        this.normalizeCurrencyCode(row.toCurrency) === to,
    );
  }

  private async findPairRowsById(pairId: string) {
    const pair = this.parsePairId(pairId);

    return this.findPairRows(pair.fromCurrency, pair.toCurrency);
  }

  private formatTelegramRateRangeTitle(
    rate: CurrencyRate,
    methodTitleById: Map<string, string>,
  ) {
    const amountRange = this.formatTelegramAmountRange(
      rate.minAmount,
      rate.maxAmount,
    );
    const methodTitle = rate.receiveMethodId
      ? methodTitleById.get(rate.receiveMethodId) || rate.receiveMethodId
      : null;

    return methodTitle ? `${amountRange}; ${methodTitle}` : amountRange;
  }

  private formatTelegramAmountRange(
    minAmount: number | null,
    maxAmount: number | null,
  ) {
    const min = minAmount ?? 0;

    if (maxAmount === null || maxAmount === undefined) {
      return `от ${this.formatTelegramAmount(min)}`;
    }

    return `${this.formatTelegramAmount(min)}–${this.formatTelegramAmount(maxAmount)}`;
  }

  private formatTelegramAmount(value: number) {
    return new Intl.NumberFormat("ru-RU", {
      maximumFractionDigits: 2,
    }).format(value);
  }

  private buildRatesWhere(params?: RateQuery) {
    return {
      AND: [
        ...(params?.fromCurrency
          ? [{ fromCurrency: params.fromCurrency.toUpperCase() }]
          : []),
        ...(params?.toCurrency
          ? [{ toCurrency: params.toCurrency.toUpperCase() }]
          : []),
        ...(params?.hideHiddenInMiniApp ? [{ hiddenInMiniApp: false }] : []),
      ],
    };
  }

  private toRatePairs(
    rates: CurrencyRate[],
    amount?: number,
    methods: ExchangeMethod[] = [],
    receiveMethodId?: string,
  ): RatePairResponse[] {
    const pairs = new Map<string, CurrencyRate[]>();

    for (const rate of rates) {
      const pairId = this.buildPairId(rate.fromCurrency, rate.toCurrency);
      pairs.set(pairId, [...(pairs.get(pairId) || []), rate]);
    }

    return [...pairs.entries()].map(([id, pairRates]) => {
      const first = pairRates[0];
      const ranges = pairRates.map(this.toRange);
      const selectedRange =
        amount !== undefined
          ? this.findRangeByAmount(ranges, amount, receiveMethodId)
          : ranges[0];
      const displayRange = selectedRange || ranges[0];

      return {
        id,
        fromCountry: first.fromCountry,
        fromCurrency: first.fromCurrency,
        toCountry: first.toCountry,
        toCurrency: first.toCurrency,
        exchangeMinAmount: first.exchangeMinAmount,
        order: first.order,
        rounded: first.rounded,
        roundingStep: first.roundingStep,
        showInQrBot: first.showInQrBot,
        hiddenInMiniApp: first.hiddenInMiniApp,
        offlineCashEnabled: first.offlineCashEnabled,
        offlineCashSuspended: first.offlineCashSuspended,
        offlineRoundingFromStep: first.offlineRoundingFromStep,
        offlineRoundingToStep: first.offlineRoundingToStep,
        offlineCostRate: first.offlineCostRate,
        autoUpdateMode: normalizePairUpdateMode(first.autoUpdateMode),
        autoUpdateTime: first.autoUpdateTime,
        maxRate: first.maxRate,
        paymentMethodIds: first.paymentMethodIds,
        receiveMethodIds: first.receiveMethodIds,
        paymentMethods: this.resolveMethods(
          methods,
          first.paymentMethodIds,
          EXCHANGE_METHOD_TYPE.PAYMENT,
        ),
        receiveMethods: this.resolveMethods(
          methods,
          first.receiveMethodIds,
          EXCHANGE_METHOD_TYPE.RECEIVE,
        ),
        ranges,
        ...(selectedRange ? { selectedRange } : {}),
        fromRate: displayRange.fromRate,
        toRate: displayRange.toRate,
        rateFromAmount: displayRange.rateFromAmount,
        rateToAmount: displayRange.rateToAmount,
        minAmount: displayRange.minAmount,
        maxAmount: displayRange.maxAmount,
        rate: this.formatRateDisplay(displayRange),
      };
    });
  }

  private toRange(rate: CurrencyRate): RateRange {
    const rateFromAmount = rate.fromRate || rate.rateFromAmount;
    const rateToAmount = rate.toRate || rate.rateToAmount;

    return {
      id: rate.id,
      minAmount: rate.minAmount,
      maxAmount: rate.maxAmount,
      fromRate: rateFromAmount,
      toRate: rateToAmount,
      rateFromAmount,
      rateToAmount,
      updateMode: rate.rangeUpdateMode,
      receiveMethodId: rate.receiveMethodId,
    };
  }

  private resolveMethods(
    methods: ExchangeMethod[],
    ids: string[],
    type: EXCHANGE_METHOD_TYPE,
  ) {
    const allowedIds = new Set(ids);

    return methods
      .filter(
        (method) =>
          method.isActive &&
          method.type === type &&
          (allowedIds.size === 0 || allowedIds.has(method.id)),
      )
      .map(this.toExchangeMethodResponse);
  }

  private toExchangeMethodResponse(
    method: ExchangeMethod,
  ): ExchangeMethodResponse {
    return {
      id: method.id,
      type: method.type,
      title: method.title,
      titleEn: method.titleEn,
      titleTh: method.titleTh,
      titleZh: method.titleZh,
      description: method.description,
      descriptionEn: method.descriptionEn,
      descriptionTh: method.descriptionTh,
      descriptionZh: method.descriptionZh,
      time: method.time,
      timeEn: method.timeEn,
      timeTh: method.timeTh,
      timeZh: method.timeZh,
      icon: method.icon,
      order: method.order,
      isActive: method.isActive,
      rounded: method.rounded,
    };
  }

  private formatRateDisplay(range: RateRange) {
    return `${range.rateFromAmount}/${range.rateToAmount}`;
  }

  private normalizeRoundingStep(value?: number | null) {
    const numericValue = Number(value ?? 100);

    if (!Number.isFinite(numericValue) || numericValue <= 0) {
      return 100;
    }

    return numericValue;
  }

  private normalizeOfflineRoundingStep(value?: number | null) {
    const numericValue = Number(value ?? 0);

    if (!Number.isFinite(numericValue) || numericValue < 0) {
      return 0;
    }

    return numericValue;
  }

  private normalizeOfflineCostRate(value?: number | null) {
    if (value === undefined || value === null || value === ("" as never)) {
      return null;
    }
    const numericValue = Number(value);
    if (!Number.isFinite(numericValue) || numericValue <= 0) {
      throw new BadRequestException(
        "Себестоимость офлайн-направления должна быть положительным числом",
      );
    }
    return numericValue;
  }

  private normalizeRangeUpdateMode(
    value?: string | null,
  ): "PERCENT" | "ABSOLUTE" {
    return value === "ABSOLUTE" ? "ABSOLUTE" : "PERCENT";
  }

  private getFromRateAmount(range: RateRangeDto, dto: UpsertRateDto) {
    return String(
      range.fromRate ?? range.rateFromAmount ?? dto.rateFromAmount ?? "1",
    );
  }

  private getToRateAmount(range: RateRangeDto, dto: UpsertRateDto) {
    return String(
      range.toRate ?? range.rateToAmount ?? dto.rateToAmount ?? "1",
    );
  }

  private normalizeCurrencyCode(value: string) {
    return String(value || "")
      .replace(/[\s_-]+/g, "")
      .toUpperCase();
  }

  /**
   * пара не в том режиме (MANUAL всегда, DAILY — кроме своего времени) или не в списке наступивших —
   * автоматический пересчёт её не трогает.
   */
  private skipByMode(
    rates: CurrencyRate[],
    fromCurrency: string,
    toCurrency: string,
    options: ExternalUpdateOptions,
  ) {
    if (rates.length === 0) return null;
    const mode = normalizePairUpdateMode(rates[0].autoUpdateMode);
    const modes = options.modes ?? ["AUTO"];
    const key = pairKey(fromCurrency, toCurrency);
    if (modes.includes(mode) && (!options.onlyPairs || options.onlyPairs.has(key))) {
      return null;
    }
    return { updated: 0, pair: `${fromCurrency}-${toCurrency}`, skipped: mode };
  }

  /** режим обновления пары из формы; для DAILY нужно время, максимум — положительное число или пусто. */
  private pairUpdateFields(dto: UpsertRateDto) {
    const autoUpdateMode = normalizePairUpdateMode(dto.autoUpdateMode);
    const autoUpdateTime = normalizePairUpdateTime(dto.autoUpdateTime);
    if (autoUpdateMode === "DAILY" && !autoUpdateTime) {
      throw new BadRequestException("Для обновления раз в день укажите время в формате ЧЧ:ММ");
    }
    const raw = dto.maxRate;
    const maxRate = raw === undefined || raw === null || raw === ("" as never) ? null : Number(raw);
    if (maxRate !== null && (!Number.isFinite(maxRate) || maxRate <= 0)) {
      throw new BadRequestException("Максимальный курс должен быть положительным числом");
    }
    return { autoUpdateMode, autoUpdateTime, maxRate };
  }

  private formatExternalRate(value: number) {
    return Number(value.toFixed(4)).toString();
  }

  private requiredCell(
    row: Record<string, unknown>,
    key: string,
    fallback?: string,
  ) {
    const value = this.optionalStringCell(row, key) || fallback || "";
    if (!value) throw new BadRequestException(`Column ${key} is required`);
    return value;
  }

  private optionalStringCell(row: Record<string, unknown>, key: string) {
    const value = row[key];
    return value === undefined || value === null ? "" : String(value).trim();
  }

  private numberCell(
    row: Record<string, unknown>,
    key: string,
    fallback: number,
  ) {
    const value = this.optionalNumberCell(row, key);
    return value === undefined ? fallback : value;
  }

  private optionalNumberCell(row: Record<string, unknown>, key: string) {
    const raw = this.optionalStringCell(row, key).replace(",", ".");
    if (!raw) return undefined;
    const value = Number(raw);
    if (!Number.isFinite(value)) {
      throw new BadRequestException(`Column ${key} must be a number`);
    }
    return value;
  }

  private arrayCell(row: Record<string, unknown>, key: string) {
    return this.optionalStringCell(row, key)
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
  }

  private booleanCell(
    row: Record<string, unknown>,
    key: string,
    fallback: boolean,
  ) {
    const value = this.optionalStringCell(row, key).toLowerCase();
    if (!value) return fallback;
    return ["true", "1", "yes", "да"].includes(value);
  }

  private toExchangeMethodData(
    dto: UpsertExchangeMethodDto,
  ): Prisma.ExchangeMethodCreateInput {
    return {
      id: dto.id,
      type: dto.type as EXCHANGE_METHOD_TYPE,
      title: dto.title,
      titleEn: dto.titleEn ?? null,
      titleTh: dto.titleTh ?? null,
      titleZh: dto.titleZh ?? null,
      description: dto.description ?? "",
      descriptionEn: dto.descriptionEn ?? null,
      descriptionTh: dto.descriptionTh ?? null,
      descriptionZh: dto.descriptionZh ?? null,
      time: dto.time ?? null,
      timeEn: dto.timeEn ?? null,
      timeTh: dto.timeTh ?? null,
      timeZh: dto.timeZh ?? null,
      icon: dto.icon,
      order: dto.order ?? 0,
      isActive: dto.isActive ?? true,
      rounded: dto.rounded ?? false,
    };
  }

  private async ensureDefaultExchangeMethods() {
    for (const method of DEFAULT_EXCHANGE_METHODS) {
      await this.prisma.exchangeMethod.upsert({
        where: { id: method.id },
        create: this.toExchangeMethodData(method),
        update: {
          titleEn: method.titleEn,
          titleTh: method.titleTh,
          titleZh: method.titleZh,
          descriptionEn: method.descriptionEn,
          descriptionTh: method.descriptionTh,
          descriptionZh: method.descriptionZh,
          time: method.time,
          timeEn: method.timeEn,
          timeTh: method.timeTh,
          timeZh: method.timeZh,
        },
      });
    }
  }

  private findRangeByAmount(
    ranges: RateRange[],
    amount: number,
    receiveMethodId?: string,
  ) {
    if (ranges.length === 1) {
      return ranges[0];
    }

    const scopedRanges = this.scopeRangesByReceiveMethod(
      ranges,
      receiveMethodId,
    );
    const sortedRanges = [...scopedRanges].sort(
      (first, second) => (first.minAmount ?? 0) - (second.minAmount ?? 0),
    );
    const matchedRange = sortedRanges.find(
      (range) =>
        (range.minAmount === null || range.minAmount <= amount) &&
        (range.maxAmount === null || range.maxAmount >= amount),
    );

    if (matchedRange) {
      return matchedRange;
    }

    const unboundedRange = sortedRanges.find(
      (range) => range.minAmount === null && range.maxAmount === null,
    );

    if (unboundedRange) {
      return unboundedRange;
    }

    const lastRange = sortedRanges[sortedRanges.length - 1];

    if (
      lastRange &&
      lastRange.maxAmount !== null &&
      amount > lastRange.maxAmount
    ) {
      return lastRange;
    }

    const firstRange = sortedRanges[0];

    if (
      firstRange &&
      firstRange.minAmount !== null &&
      amount < firstRange.minAmount
    ) {
      return firstRange;
    }

    return [...sortedRanges].sort(
      (first, second) =>
        this.getDistanceToRange(amount, first) -
        this.getDistanceToRange(amount, second),
    )[0];
  }

  private getDistanceToRange(amount: number, range: RateRange) {
    if (
      (range.minAmount === null || range.minAmount <= amount) &&
      (range.maxAmount === null || range.maxAmount >= amount)
    ) {
      return 0;
    }

    if (range.minAmount !== null && amount < range.minAmount) {
      return range.minAmount - amount;
    }

    if (range.maxAmount !== null && amount > range.maxAmount) {
      return amount - range.maxAmount;
    }

    return Number.POSITIVE_INFINITY;
  }

  private parseOptionalAmount(amount?: string) {
    if (amount === undefined || amount === "") {
      return undefined;
    }

    const parsedAmount = Number(amount);

    if (!Number.isFinite(parsedAmount) || parsedAmount < 0) {
      throw new BadRequestException("Сумма должна быть положительным числом");
    }

    return parsedAmount;
  }

  private normalizeOptionalId(value?: string | null) {
    const normalized = value?.trim();

    return normalized || undefined;
  }

  private scopeRangesByReceiveMethod(
    ranges: RateRange[],
    receiveMethodId?: string,
  ) {
    if (!receiveMethodId || ranges.length <= 1) {
      return ranges;
    }

    const specificRanges = ranges.filter(
      (range) => range.receiveMethodId === receiveMethodId,
    );

    if (specificRanges.length) {
      return specificRanges;
    }

    const globalRanges = ranges.filter((range) => !range.receiveMethodId);

    if (globalRanges.length) {
      return globalRanges;
    }

    if (ranges.length === 1) {
      return ranges;
    }

    return [this.getBankFavorableRange(ranges)];
  }

  private getBankFavorableRange(ranges: RateRange[]) {
    return [...ranges].sort((first, second) => {
      const firstRate = this.getExchangeRate(first);
      const secondRate = this.getExchangeRate(second);

      if (firstRate !== secondRate) {
        return firstRate - secondRate;
      }

      return (first.minAmount ?? 0) - (second.minAmount ?? 0);
    })[0];
  }

  private getExchangeRate(range: RateRange) {
    const fromRate = Number(range.fromRate);
    const toRate = Number(range.toRate);
    const exchangeRate = toRate / fromRate;

    return Number.isFinite(exchangeRate) && exchangeRate > 0
      ? exchangeRate
      : Number.POSITIVE_INFINITY;
  }

  private assertValidRanges(ranges: RateRangeDto[]) {
    const normalizedRanges = ranges.map((range, index) => {
      const minAmount = range.minAmount ?? null;
      const maxAmount = range.maxAmount ?? null;
      const receiveMethodId = this.normalizeOptionalId(range.receiveMethodId);

      if (minAmount !== null && maxAmount !== null && minAmount > maxAmount) {
        throw new BadRequestException(
          `Диапазон ${index + 1}: минимальная сумма не может быть больше максимальной`,
        );
      }

      return { index, minAmount, maxAmount, receiveMethodId };
    });

    for (let i = 0; i < normalizedRanges.length; i += 1) {
      for (let j = i + 1; j < normalizedRanges.length; j += 1) {
        const first = normalizedRanges[i];
        const second = normalizedRanges[j];

        if (!this.hasConflictingReceiveScope(first, second)) {
          continue;
        }

        const firstMin = first.minAmount ?? Number.NEGATIVE_INFINITY;
        const firstMax = first.maxAmount ?? Number.POSITIVE_INFINITY;
        const secondMin = second.minAmount ?? Number.NEGATIVE_INFINITY;
        const secondMax = second.maxAmount ?? Number.POSITIVE_INFINITY;
        const isOverlapped = firstMin <= secondMax && secondMin <= firstMax;

        if (isOverlapped) {
          throw new BadRequestException(
            `Диапазоны ${first.index + 1} и ${second.index + 1} пересекаются`,
          );
        }
      }
    }
  }

  private hasConflictingReceiveScope(
    first: { receiveMethodId?: string },
    second: { receiveMethodId?: string },
  ) {
    if (!first.receiveMethodId && !second.receiveMethodId) {
      return true;
    }

    return (
      Boolean(first.receiveMethodId) &&
      first.receiveMethodId === second.receiveMethodId
    );
  }

  private buildPairId(fromCurrency: string, toCurrency: string) {
    return `rate-${fromCurrency.toLowerCase()}-${toCurrency.toLowerCase()}`;
  }

  private parsePairId(id: string) {
    const [, fromCurrency, toCurrency] = id.split("-");

    if (!fromCurrency || !toCurrency) {
      throw new BadRequestException("Некорректный идентификатор валютной пары");
    }

    return {
      fromCurrency: fromCurrency.toUpperCase(),
      toCurrency: toCurrency.toUpperCase(),
    };
  }

  private buildRangeId(
    fromCurrency: string,
    toCurrency: string,
    range: RateRangeDto,
    index: number,
  ) {
    return [
      this.buildPairId(fromCurrency, toCurrency),
      range.minAmount ?? "any",
      range.maxAmount ?? "any",
      index,
    ].join("-");
  }
}
