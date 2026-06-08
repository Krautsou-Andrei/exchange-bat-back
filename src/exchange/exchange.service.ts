import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import {
  Prisma,
  STATUS_EXCHANGE,
  TYPE_EXCHANGE,
} from "@prisma/client";
import { randomUUID } from "crypto";
import { NotificationService } from "src/notification/notification.service";
import { PrismaService } from "src/prisma/prisma.service";
import { RatesService } from "src/rates/rates.service";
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
  ) {}

  async calculate(dto: CalculateExchangeDto) {
    const amount = Number(dto.amount);

    if (!Number.isFinite(amount) || amount <= 0) {
      throw new BadRequestException("Сумма обмена должна быть больше нуля");
    }

    const [ratePair] = await this.ratesService.getRates({
      fromCurrency: dto.fromCurrency,
      toCurrency: dto.toCurrency,
      amount: String(amount),
    });

    if (!ratePair) {
      throw new BadRequestException("Курс для выбранной валютной пары не найден");
    }

    if (!ratePair.selectedRange) {
      throw new BadRequestException("Для указанной суммы не задан диапазон курса");
    }

    const rate = Number(ratePair.selectedRange.fromRate);

    if (!Number.isFinite(rate) || rate <= 0) {
      throw new BadRequestException("Для выбранного диапазона задан некорректный курс");
    }

    const isReceiveAmount = dto.amountCurrency === dto.toCurrency;
    const fromAmount = isReceiveAmount ? amount / rate : amount;
    const toAmount = isReceiveAmount ? amount : amount * rate;

    return {
      fromCurrency: ratePair.fromCurrency,
      toCurrency: ratePair.toCurrency,
      fromAmount,
      toAmount,
      rate: ratePair.selectedRange.fromRate,
      reverseRate: ratePair.selectedRange.toRate,
      rateId: ratePair.selectedRange.id,
      range: ratePair.selectedRange,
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

    if (dto.fromCurrency.toUpperCase() === "RUB") {
      return this.createRubPayment(exchange.id, payment.id);
    }

    if (dto.fromCurrency.toUpperCase() === "USDT") {
      return this.createUsdtPayment(exchange.id, payment.id, userId);
    }

    await this.notification.exchangePaymentCreated(exchange, payment, {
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

    const status = this.mapCallbackStatus(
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
        },
      );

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
    const walletAddress = process.env.USDT_TRC20_WALLET_ADDRESS?.trim();

    if (!walletAddress) {
      await this.markPaymentInitError(exchangeId, paymentId);
      throw new BadRequestException("USDT_TRC20_WALLET_ADDRESS is not set");
    }

    const updatedPayment = await this.prisma.payment.update({
      where: { id: paymentId },
      data: {
        provider: "usdt-wallet",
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
        paymentCurrency: "USDT",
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

  private mapCallbackStatus(status?: string): STATUS_EXCHANGE {
    const normalizedStatus = status?.toUpperCase();

    if (!normalizedStatus) {
      return STATUS_EXCHANGE.IN_PROGRESS;
    }

    if (
      ["OK", "SUCCESS", "SUCCEEDED", "PAID", "COMPLETED", "CONFIRMED"].includes(
        normalizedStatus,
      )
    ) {
      return STATUS_EXCHANGE.OK;
    }

    if (["CREATED", "PENDING", "PROCESSING", "WAITING"].includes(normalizedStatus)) {
      return STATUS_EXCHANGE.WAIT_BANK;
    }

    if (["CANCELED", "CANCELLED", "FAILED", "DECLINED"].includes(normalizedStatus)) {
      return STATUS_EXCHANGE.CANCELED;
    }

    if (["HOLD", "HELD"].includes(normalizedStatus)) {
      return STATUS_EXCHANGE.HOLD;
    }

    if (["TIMEOUT", "EXPIRED"].includes(normalizedStatus)) {
      return STATUS_EXCHANGE.TIMEOUT;
    }

    if (["ERROR_BANK", "BANK_ERROR"].includes(normalizedStatus)) {
      return STATUS_EXCHANGE.ERROR_BANK;
    }

    if (["ERROR_ANTIFRAUD", "ANTIFRAUD_ERROR"].includes(normalizedStatus)) {
      return STATUS_EXCHANGE.ERROR_ANTIFRAUD;
    }

    return STATUS_EXCHANGE.IN_PROGRESS;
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
