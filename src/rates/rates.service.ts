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

type RateQuery = {
  fromCurrency?: string;
  toCurrency?: string;
  amount?: string;
  receiveMethodId?: string;
};

type RateRange = {
  id: string;
  minAmount: number | null;
  maxAmount: number | null;
  fromRate: string;
  toRate: string;
  rateFromAmount: string;
  rateToAmount: string;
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
      };
    });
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
