import { BadRequestException, Injectable } from "@nestjs/common";
import { CurrencyRate } from "@prisma/client";
import { PrismaService } from "src/prisma/prisma.service";
import { UpsertRateDto } from "./dto/rate.dto";

const DEFAULT_CURRENCY_RATES = [
  {
    id: "rate-rub-thb-0",
    fromCountry: "RU",
    fromCurrency: "RUB",
    toCountry: "TH",
    toCurrency: "THB",
    fromRate: "0.43",
    toRate: "2.56",
    minAmount: 0,
    maxAmount: 99_999,
  },
  {
    id: "rate-rub-thb-100000",
    fromCountry: "RU",
    fromCurrency: "RUB",
    toCountry: "TH",
    toCurrency: "THB",
    fromRate: "0.42",
    toRate: "2.5",
    minAmount: 100_000,
    maxAmount: 499_999,
  },
  {
    id: "rate-rub-thb-500000",
    fromCountry: "RU",
    fromCurrency: "RUB",
    toCountry: "TH",
    toCurrency: "THB",
    fromRate: "0.41",
    toRate: "2.44",
    minAmount: 500_000,
    maxAmount: null,
  },
  {
    id: "rate-usdt-thb-0",
    fromCountry: "",
    fromCurrency: "USDT",
    toCountry: "TH",
    toCurrency: "THB",
    fromRate: "36.2",
    toRate: "0.0276",
    minAmount: 0,
    maxAmount: 999,
  },
  {
    id: "rate-usdt-thb-1000",
    fromCountry: "",
    fromCurrency: "USDT",
    toCountry: "TH",
    toCurrency: "THB",
    fromRate: "36",
    toRate: "0.0278",
    minAmount: 1_000,
    maxAmount: 4_999,
  },
  {
    id: "rate-usdt-thb-5000",
    fromCountry: "",
    fromCurrency: "USDT",
    toCountry: "TH",
    toCurrency: "THB",
    fromRate: "35.8",
    toRate: "0.0279",
    minAmount: 5_000,
    maxAmount: null,
  },
];

type RateQuery = {
  fromCurrency?: string;
  toCurrency?: string;
  amount?: string;
};

type RateResponse = CurrencyRate & {
  rate: string;
};

@Injectable()
export class RatesService {
  constructor(private readonly prisma: PrismaService) {}

  async ensureDefaultRates() {
    await this.prisma.currencyRate.createMany({
      data: DEFAULT_CURRENCY_RATES,
      skipDuplicates: true,
    });
  }

  async getRates(params?: RateQuery): Promise<RateResponse[]> {
    await this.ensureDefaultRates();

    const where = this.buildRatesWhere(params);
    const amount = this.parseOptionalAmount(params?.amount);

    if (amount !== undefined && params?.fromCurrency && params?.toCurrency) {
      const data = await this.prisma.currencyRate.findMany({
        where: {
          ...where,
          minAmount: { lte: amount },
          OR: [{ maxAmount: null }, { maxAmount: { gte: amount } }],
        },
        orderBy: [{ minAmount: "desc" }],
      });

      return data.map(this.toRateResponse);
    }

    const data = await this.prisma.currencyRate.findMany({
      where,
      orderBy: [
        { fromCurrency: "asc" },
        { toCurrency: "asc" },
        { fromRate: "asc" },
        { minAmount: "asc" },
      ],
    });

    return data.map(this.toRateResponse);
  }

  async getRatesList(
    page?: number,
    limit?: number,
    params?: RateQuery,
  ): Promise<{ data: RateResponse[]; total: number }> {
    await this.ensureDefaultRates();

    const where = this.buildRatesWhere(params);
    const safePage = Math.max(page || 1, 1);
    const safeLimit = limit ? Math.max(limit, 1) : undefined;
    const skip = safeLimit ? Math.max(safePage - 1, 0) * safeLimit : undefined;
    const [data, total] = await Promise.all([
      this.prisma.currencyRate.findMany({
        where,
        ...(skip !== undefined ? { skip } : {}),
        ...(safeLimit !== undefined ? { take: safeLimit } : {}),
        orderBy: [
          { fromCurrency: "asc" },
          { toCurrency: "asc" },
          { minAmount: "asc" },
        ],
      }),
      this.prisma.currencyRate.count({ where }),
    ]);

    return { data: data.map(this.toRateResponse), total };
  }

  async getRateById(id: string) {
    const rate = await this.prisma.currencyRate.findUniqueOrThrow({
      where: { id },
    });

    return this.toRateResponse(rate);
  }

  createRate(dto: UpsertRateDto) {
    return this.prisma.currencyRate
      .create({
        data: {
          id: this.buildRateId(dto),
          ...this.toRateData(dto),
        },
      })
      .then(this.toRateResponse);
  }

  updateRate(id: string, dto: UpsertRateDto) {
    return this.prisma.currencyRate
      .update({
        where: { id },
        data: this.toRateData(dto),
      })
      .then(this.toRateResponse);
  }

  async deleteRate(id: string) {
    await this.prisma.currencyRate.delete({ where: { id } });

    return { id };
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

  private parseOptionalAmount(amount?: string) {
    if (amount === undefined || amount === "") {
      return undefined;
    }

    const parsedAmount = Number(amount);

    if (!Number.isFinite(parsedAmount) || parsedAmount < 0) {
      throw new BadRequestException("Amount must be a positive number");
    }

    return parsedAmount;
  }

  private buildRateId(dto: UpsertRateDto) {
    return `rate-${dto.fromCurrency.toLowerCase()}-${dto.toCurrency.toLowerCase()}-${dto.minAmount}`;
  }

  private toRateData(dto: UpsertRateDto) {
    return {
      fromCountry: dto.fromCountry,
      fromCurrency: dto.fromCurrency.toUpperCase(),
      toCountry: dto.toCountry,
      toCurrency: dto.toCurrency.toUpperCase(),
      fromRate: dto.fromRate,
      toRate: dto.toRate,
      minAmount: dto.minAmount,
      maxAmount: dto.maxAmount ?? null,
    };
  }

  private toRateResponse(rate: CurrencyRate): RateResponse {
    return {
      ...rate,
      rate: rate.fromRate,
    };
  }
}
