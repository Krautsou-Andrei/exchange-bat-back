import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import {
  Prisma,
  STATUS_EXCHANGE,
  TYPE_EXCHANGE,
} from "@prisma/client";
import { randomUUID } from "crypto";
import { NotificationService } from "src/notification/notification.service";
import { PrismaService } from "src/prisma/prisma.service";
import { ReferralService } from "src/referral/referral.service";
import { RatesService } from "src/rates/rates.service";
import {
  CURRENCIES,
  ENV_KEYS,
  PAYMENT_PROVIDERS,
} from "src/shared/constants/currencies";
import { mapCallbackStatus } from "src/shared/lib/map-callback-status";
import {
  CalculateExchangeDto,
  CreateExchangeDto,
  GetExchangeHistoryDto,
} from "./dto/exchange.dto";
import { RubPaymentProviderService } from "./rub-payment-provider.service";

type PaymentCallbackBody = Record<string, unknown>;

@Injectable()
export class ExchangeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ratesService: RatesService,
    private readonly rubPaymentProvider: RubPaymentProviderService,
    private readonly notification: NotificationService,
    private readonly referralService: ReferralService,
  ) {}

  async calculate(dto: CalculateExchangeDto) {
    const amount = Number(dto.amount);

    if (!Number.isFinite(amount) || amount <= 0) {
      throw new BadRequestException("Сумма обмена должна быть больше нуля");
    }

    const [ratePair] = await this.ratesService.getRates({
      fromCurrency: dto.fromCurrency,
      toCurrency: dto.toCurrency,
    });

    if (!ratePair) {
      throw new BadRequestException("Курс для выбранной валютной пары не найден");
    }

    const selectedRange = this.selectRangeForCalculation(
      ratePair.ranges,
      amount,
      dto.amountCurrency,
      ratePair.fromCurrency,
      ratePair.toCurrency,
    );

    if (!selectedRange) {
      throw new BadRequestException("Для указанной суммы не задан диапазон курса");
    }

    const directRate = Number(selectedRange.fromRate);
    const reverseRate = Number(selectedRange.toRate);

    if (!Number.isFinite(directRate) || directRate <= 0) {
      throw new BadRequestException("Для выбранного диапазона задан некорректный курс");
    }

    const isReceiveAmount = dto.amountCurrency === dto.toCurrency;

    if (isReceiveAmount && (!Number.isFinite(reverseRate) || reverseRate <= 0)) {
      throw new BadRequestException("Invalid reverse rate");
    }

    const fromAmount = isReceiveAmount ? amount / reverseRate : amount;
    const toAmount = isReceiveAmount ? amount : amount * directRate;
    const exchangeMinAmount = Number(ratePair.exchangeMinAmount || 0);

    if (exchangeMinAmount > 0 && fromAmount < exchangeMinAmount) {
      throw new BadRequestException(
        `Minimum exchange amount is ${exchangeMinAmount} ${ratePair.fromCurrency}`,
      );
    }

    return {
      fromCurrency: ratePair.fromCurrency,
      toCurrency: ratePair.toCurrency,
      fromAmount,
      toAmount,
      rate: selectedRange.fromRate,
      reverseRate: selectedRange.toRate,
      rateId: selectedRange.id,
      exchangeMinAmount,
      range: selectedRange,
    };
  }

  async findMyHistory(userId: string, query: GetExchangeHistoryDto) {
    const page = this.normalizePaginationValue(query.page, 1);
    const limit = this.normalizePaginationValue(query.limit, 10);
    const skip = (page - 1) * limit;
    const where = { userId };

    const [data, total] = await Promise.all([
      this.prisma.exchange.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: "desc" },
        include: { payment: true },
      }),
      this.prisma.exchange.count({ where }),
    ]);

    return {
      data,
      meta: {
        total,
        page,
        limit,
      },
    };
  }

  async findMyOne(userId: string, id: string) {
    const exchange = await this.prisma.exchange.findFirst({
      where: { id, userId },
      include: { payment: true },
    });

    if (!exchange) {
      throw new NotFoundException("Exchange was not found");
    }

    return { data: exchange };
  }

  async create(userId: string, dto: CreateExchangeDto) {
    const externalId = randomUUID();
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
    });

    if (!user) {
      throw new BadRequestException("User not found");
    }

    await this.assertExchangeMinAmount(dto);

    const { exchange, payment } = await this.prisma.$transaction(async (tx) => {
      const createdExchange = await tx.exchange.create({
        data: {
          externalId,
          userId,
          type: dto.type || TYPE_EXCHANGE.SELL,
          fromCurrency: dto.fromCurrency,
          toCurrency: dto.toCurrency,
          fromAmount: dto.fromAmount,
          toAmount: dto.toAmount,
          rate: dto.rate,
          rateId: dto.rateId,
          bank: dto.bank,
          bankId: dto.bankId,
          phone: dto.phone,
          wallet: dto.wallet,
          card: dto.card,
          commission: dto.commission,
          commissionBlockChein: dto.commissionBlockChein,
          statusExchange: STATUS_EXCHANGE.IN_PROGRESS,
        },
      });
      const createdPayment = await tx.payment.create({
        data: {
          externalId,
          exchangeId: createdExchange.id,
          userId,
          type: dto.type || TYPE_EXCHANGE.SELL,
          fromCurrency: dto.fromCurrency,
          toCurrency: dto.toCurrency,
          fromAmount: dto.fromAmount,
          toAmount: dto.toAmount,
          rate: dto.rate,
          paymentMethod: dto.paymentMethod,
          statusPayment: STATUS_EXCHANGE.IN_PROGRESS,
        },
      });
      const updatedExchange = await tx.exchange.update({
        where: { id: createdExchange.id },
        data: { paymentId: createdPayment.id },
      });

      return { exchange: updatedExchange, payment: createdPayment };
    });

    await this.notification.exchangeCreated(exchange, payment, user, {
      paymentCurrency: dto.fromCurrency,
    });

    return {
      data: exchange,
    };
  }

  async handlePaymentCallback(body: PaymentCallbackBody) {
    const lookupId = this.firstString(body, [
      "id_order",
      "idOrder",
      "external_id",
      "externalId",
      "order_id",
      "orderId",
      "payment_id",
      "paymentId",
      "transaction_id",
      "transactionId",
      "id",
    ]);

    if (!lookupId) {
      throw new BadRequestException("Payment callback id is required");
    }

    const status = mapCallbackStatus(
      this.firstString(body, [
        "Status",
        "status",
        "state",
        "payment_status",
        "result",
      ]),
    );
    const payment = await this.prisma.payment.findFirst({
      where: {
        OR: [
          { externalId: lookupId },
          { paymentId: lookupId },
          { providerPaymentId: lookupId },
        ],
      },
      include: { exchange: true },
    });

    if (!payment) {
      throw new BadRequestException("Payment was not found");
    }

    const providerPaymentId = this.firstString(body, [
      "id_order_glob",
      "payment_id",
      "paymentId",
      "transaction_id",
      "transactionId",
      "id",
    ]);
    const updatedPayment = await this.prisma.payment.update({
      where: { id: payment.id },
      data: {
        statusPayment: status,
        callbackPayload: this.toJsonInput(body),
        ...(providerPaymentId
          ? { paymentId: providerPaymentId, providerPaymentId }
          : {}),
      },
    });

    if (payment.exchange) {
      await this.prisma.exchange.update({
        where: { id: payment.exchange.id },
        data: { statusExchange: status },
      });
    }

    await this.notification.updatePaymentByStatus(
      { ...updatedPayment, exchange: payment.exchange },
      status,
      {
        userIds: [updatedPayment.userId],
      },
    );

    return {
      success: true,
      status,
      paymentId: updatedPayment.id,
      exchangeId: updatedPayment.exchangeId,
    };
  }

  async sendRubQr(exchangeId: string) {
    const exchange = await this.prisma.exchange.findUnique({
      where: { id: exchangeId },
      include: { payment: true },
    });

    if (!exchange) {
      throw new NotFoundException("Exchange was not found");
    }

    if (exchange.fromCurrency.toUpperCase() !== CURRENCIES.RUB) {
      throw new BadRequestException("QR can be sent only for RUB exchanges");
    }

    if (exchange.statusExchange !== STATUS_EXCHANGE.IN_PROGRESS) {
      throw new BadRequestException("QR can be sent only for exchanges in progress");
    }

    if (!exchange.payment) {
      throw new BadRequestException("Exchange payment was not found");
    }

    if (exchange.payment.paymentUrl || exchange.payment.qrUrl) {
      throw new BadRequestException("QR has already been created for this exchange");
    }

    return this.createRubPayment(exchange.id, exchange.payment.id);
  }

  private async assertExchangeMinAmount(dto: CreateExchangeDto) {
    const [ratePair] = await this.ratesService.getRates({
      fromCurrency: dto.fromCurrency,
      toCurrency: dto.toCurrency,
    });

    if (!ratePair) {
      throw new BadRequestException("Exchange rate was not found");
    }

    const exchangeMinAmount = Number(ratePair?.exchangeMinAmount || 0);

    if (
      exchangeMinAmount > 0 &&
      Number.isFinite(exchangeMinAmount) &&
      dto.fromAmount < exchangeMinAmount
    ) {
      throw new BadRequestException(
        `Minimum exchange amount is ${exchangeMinAmount} ${dto.fromCurrency}`,
      );
    }
  }

  private selectRangeForCalculation(
    ranges: Array<{
      id: string;
      minAmount: number | null;
      maxAmount: number | null;
      fromRate: string;
      toRate: string;
    }>,
    amount: number,
    amountCurrency: string,
    fromCurrency: string,
    toCurrency: string,
  ) {
    if (amountCurrency === fromCurrency) {
      return this.findRangeByFromAmount(ranges, amount);
    }

    if (amountCurrency === toCurrency) {
      return this.findRangeByToAmount(ranges, amount);
    }

    return undefined;
  }

  private findRangeByFromAmount<T extends {
      minAmount: number | null;
      maxAmount: number | null;
    }>(
    ranges: T[],
    amount: number,
  ) {
    const sortedRanges = this.sortRangesByMinAmount(ranges);
    const matchedRange = sortedRanges.find((range) =>
      this.isAmountInRange(amount, range),
    );

    if (matchedRange) {
      return matchedRange;
    }

    return this.findNearestRange(sortedRanges, amount);
  }

  private findRangeByToAmount<T extends {
      minAmount: number | null;
      maxAmount: number | null;
      toRate: string;
    }>(
    ranges: T[],
    amount: number,
  ) {
    const sortedRanges = this.sortRangesByMinAmount(ranges);
    const rangeDistances = sortedRanges
      .map((range) => {
        const reverseRate = Number(range.toRate);

        if (!Number.isFinite(reverseRate) || reverseRate <= 0) {
          return null;
        }

        const fromAmount = amount / reverseRate;

        return {
          range,
          fromAmount,
          distance: this.getDistanceToRange(fromAmount, range),
        };
      })
      .filter((item): item is {
        range: T;
        fromAmount: number;
        distance: number;
      } => item !== null);

    const matchedRange = rangeDistances.find((item) => item.distance === 0);

    if (matchedRange) {
      return matchedRange.range;
    }

    return rangeDistances.sort((first, second) => {
      if (first.distance !== second.distance) {
        return first.distance - second.distance;
      }

      return (
        (first.range.minAmount ?? 0) - (second.range.minAmount ?? 0)
      );
    })[0]?.range;
  }

  private sortRangesByMinAmount<T extends {
      minAmount: number | null;
    }>(ranges: T[]) {
    return [...ranges].sort(
      (first, second) => (first.minAmount ?? 0) - (second.minAmount ?? 0),
    );
  }

  private findNearestRange<T extends {
      minAmount: number | null;
      maxAmount: number | null;
    }>(
    sortedRanges: T[],
    amount: number,
  ) {
    const firstRange = sortedRanges[0];
    const lastRange = sortedRanges[sortedRanges.length - 1];

    if (!firstRange || !lastRange) {
      return undefined;
    }

    if (firstRange.minAmount !== null && amount < firstRange.minAmount) {
      return firstRange;
    }

    if (lastRange.maxAmount !== null && amount > lastRange.maxAmount) {
      return lastRange;
    }

    return [...sortedRanges].sort(
      (first, second) =>
        this.getDistanceToRange(amount, first) -
        this.getDistanceToRange(amount, second),
    )[0];
  }

  private getDistanceToRange(
    amount: number,
    range: {
      minAmount: number | null;
      maxAmount: number | null;
    },
  ) {
    if (this.isAmountInRange(amount, range)) {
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

  private isAmountInRange(
    amount: number,
    range: {
      minAmount: number | null;
      maxAmount: number | null;
    },
  ) {
    return (
      (range.minAmount === null || range.minAmount <= amount) &&
      (range.maxAmount === null || range.maxAmount >= amount)
    );
  }

  private async createRubPayment(
    exchangeId: string,
    paymentId: string,
  ) {
    const exchange = await this.prisma.exchange.findUniqueOrThrow({
      where: { id: exchangeId },
      include: { user: true },
    });
    const callbackUrl = this.rubPaymentProvider.getCallbackUrl();

    try {
      const providerPayment = await this.rubPaymentProvider.createPayment({
        externalId: exchange.externalId,
        amount: exchange.fromAmount,
        callbackUrl,
      });
      const updatedPayment = await this.prisma.payment.update({
        where: { id: paymentId },
        data: {
          provider: this.rubPaymentProvider.getProviderName(),
          paymentId: providerPayment.providerPaymentId,
          providerPaymentId: providerPayment.providerPaymentId,
          paymentUrl: providerPayment.paymentUrl,
          qrUrl: providerPayment.qrUrl,
          callbackUrl,
          providerPayload: this.toJsonInput(providerPayment.raw),
          statusPayment: STATUS_EXCHANGE.WAIT_BANK,
        },
        include: { exchange: true },
      });
      const updatedExchange = await this.prisma.exchange.update({
        where: { id: exchangeId },
        data: { statusExchange: STATUS_EXCHANGE.WAIT_BANK },
      });

      await this.notification.exchangePaymentCreated(
        updatedExchange,
        updatedPayment,
        {
          paymentCurrency: exchange.fromCurrency,
          paymentUrl: providerPayment.paymentUrl,
          qrUrl: providerPayment.qrUrl,
          qrCookie: providerPayment.qrCookie,
        },
      );
      await this.referralService.processReferralPayment(updatedExchange);

      return {
        data: {
          ...updatedExchange,
          payment: updatedPayment,
          paymentUrl: providerPayment.paymentUrl,
          qrUrl: providerPayment.qrUrl,
          paymentUrl2: providerPayment.paymentUrl2,
          qrUrl2: providerPayment.qrUrl2,
          payment_url: providerPayment.paymentUrl,
          qr_url: providerPayment.qrUrl,
          payment_url2: providerPayment.paymentUrl2,
          qr_url2: providerPayment.qrUrl2,
          external_id: updatedExchange.externalId,
          id_order: updatedExchange.externalId,
          id_order_glob: providerPayment.providerPaymentId,
          providerOrderId: providerPayment.providerPaymentId,
        },
      };
    } catch (error) {
      await this.markPaymentInitError(exchangeId, paymentId);
      throw error;
    }
  }

  private async createUsdtPayment(
    exchangeId: string,
    paymentId: string,
    userId: string,
  ) {
    const walletAddress = process.env[ENV_KEYS.USDT_TRC20_WALLET_ADDRESS]?.trim();

    if (!walletAddress) {
      await this.markPaymentInitError(exchangeId, paymentId);
      throw new BadRequestException(
        `${ENV_KEYS.USDT_TRC20_WALLET_ADDRESS} is not set`,
      );
    }

    const updatedPayment = await this.prisma.payment.update({
      where: { id: paymentId },
      data: {
        provider: PAYMENT_PROVIDERS.USDT_WALLET,
        walletAddress,
        statusPayment: STATUS_EXCHANGE.WAIT_BANK,
      },
      include: { exchange: true },
    });
    const updatedExchange = await this.prisma.exchange.update({
      where: { id: exchangeId },
      data: {
        wallet: walletAddress,
        statusExchange: STATUS_EXCHANGE.WAIT_BANK,
      },
    });

    await this.notification.exchangePaymentCreated(
      updatedExchange,
      updatedPayment,
      {
        paymentCurrency: CURRENCIES.USDT,
        walletAddress,
      },
    );

    return {
      data: {
        ...updatedExchange,
        payment: updatedPayment,
        walletAddress,
        wallet_address: walletAddress,
        external_id: updatedExchange.externalId,
      },
    };
  }

  private async markPaymentInitError(exchangeId: string, paymentId: string) {
    await this.prisma.$transaction([
      this.prisma.payment.update({
        where: { id: paymentId },
        data: { statusPayment: STATUS_EXCHANGE.ERROR_INIT },
      }),
      this.prisma.exchange.update({
        where: { id: exchangeId },
        data: { statusExchange: STATUS_EXCHANGE.ERROR_INIT },
      }),
    ]);
  }

  private firstString(source: PaymentCallbackBody, keys: string[]) {
    for (const key of keys) {
      const value = source[key];

      if (typeof value === "string" && value.trim()) {
        return value;
      }

      if (typeof value === "number") {
        return String(value);
      }
    }

    return undefined;
  }

  private toJsonInput(value: unknown): Prisma.InputJsonValue {
    return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
  }

  private normalizePaginationValue(value: number | undefined, fallback: number) {
    const numberValue = Number(value);

    if (!Number.isFinite(numberValue) || numberValue <= 0) {
      return fallback;
    }

    return Math.floor(numberValue);
  }
}
