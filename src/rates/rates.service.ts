import { BadRequestException, Injectable } from "@nestjs/common";
import { CurrencyRate } from "@prisma/client";
import { PrismaService } from "src/prisma/prisma.service";
import { RateRangeDto, UpsertRateDto } from "./dto/rate.dto";

type RateQuery = {
  fromCurrency?: string;
  toCurrency?: string;
  amount?: string;
};

type RateRange = {
  id: string;
  minAmount: number | null;
  maxAmount: number | null;
  fromRate: string;
  toRate: string;
};

type RatePairResponse = {
  id: string;
  fromCountry: string;
  fromCurrency: string;
  toCountry: string;
  toCurrency: string;
  exchangeMinAmount: number;
  ranges: RateRange[];
  selectedRange?: RateRange;
  fromRate: string;
  toRate: string;
  minAmount: number | null;
  maxAmount: number | null;
  rate: string;
};

@Injectable()
export class RatesService {
  constructor(private readonly prisma: PrismaService) {}

  async getRates(params?: RateQuery): Promise<RatePairResponse[]> {
    const amount = this.parseOptionalAmount(params?.amount);
    const rates = await this.prisma.currencyRate.findMany({
      where: this.buildRatesWhere(params),
      orderBy: [
        { fromCurrency: "asc" },
        { toCurrency: "asc" },
        { minAmount: "asc" },
      ],
    });

    return this.toRatePairs(rates, amount);
  }

  async getRatesList(
    page?: number,
    limit?: number,
    params?: RateQuery,
  ): Promise<{ data: RatePairResponse[]; total: number }> {
    const rates = await this.prisma.currencyRate.findMany({
      where: this.buildRatesWhere(params),
      orderBy: [
        { fromCurrency: "asc" },
        { toCurrency: "asc" },
        { minAmount: "asc" },
      ],
    });
    const pairs = this.toRatePairs(rates);
    const safePage = Math.max(page || 1, 1);
    const safeLimit = limit ? Math.max(limit, 1) : undefined;
    const start = safeLimit ? (safePage - 1) * safeLimit : 0;
    const data = safeLimit ? pairs.slice(start, start + safeLimit) : pairs;

    return { data, total: pairs.length };
  }

  async getRateById(id: string) {
    const pair = this.parsePairId(id);
    const rates = await this.prisma.currencyRate.findMany({
      where: pair,
      orderBy: { minAmount: "asc" },
    });
    const ratePair = this.toRatePairs(rates)[0];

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
        fromRate: range.fromRate,
        toRate: range.toRate,
        exchangeMinAmount: dto.exchangeMinAmount ?? 0,
        minAmount: range.minAmount ?? 0,
        maxAmount: range.maxAmount ?? null,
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
          ? this.findRangeByAmount(ranges, amount)
          : ranges[0];
      const displayRange = selectedRange || ranges[0];

      return {
        id,
        fromCountry: first.fromCountry,
        fromCurrency: first.fromCurrency,
        toCountry: first.toCountry,
        toCurrency: first.toCurrency,
        exchangeMinAmount: first.exchangeMinAmount,
        ranges,
        ...(selectedRange ? { selectedRange } : {}),
        fromRate: displayRange.fromRate,
        toRate: displayRange.toRate,
        minAmount: displayRange.minAmount,
        maxAmount: displayRange.maxAmount,
        rate: displayRange.fromRate,
      };
    });
  }

  private toRange(rate: CurrencyRate): RateRange {
    return {
      id: rate.id,
      minAmount: rate.minAmount,
      maxAmount: rate.maxAmount,
      fromRate: rate.fromRate,
      toRate: rate.toRate,
    };
  }

  private findRangeByAmount(ranges: RateRange[], amount: number) {
    if (ranges.length === 1) {
      return ranges[0];
    }

    const sortedRanges = [...ranges].sort(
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

  private assertValidRanges(ranges: RateRangeDto[]) {
    const normalizedRanges = ranges.map((range, index) => {
      const minAmount = range.minAmount ?? null;
      const maxAmount = range.maxAmount ?? null;

      if (
        minAmount !== null &&
        maxAmount !== null &&
        minAmount > maxAmount
      ) {
        throw new BadRequestException(
          `Диапазон ${index + 1}: минимальная сумма не может быть больше максимальной`,
        );
      }

      return { index, minAmount, maxAmount };
    });

    const unboundedRanges = normalizedRanges.filter(
      (range) => range.minAmount === null && range.maxAmount === null,
    );

    if (unboundedRanges.length > 1) {
      throw new BadRequestException(
        "Можно добавить только один диапазон без минимальной и максимальной суммы",
      );
    }

    if (unboundedRanges.length > 0 && normalizedRanges.length > 1) {
      throw new BadRequestException(
        "Диапазон без минимальной и максимальной суммы нельзя совмещать с другими диапазонами",
      );
    }

    for (let i = 0; i < normalizedRanges.length; i += 1) {
      for (let j = i + 1; j < normalizedRanges.length; j += 1) {
        const first = normalizedRanges[i];
        const second = normalizedRanges[j];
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
