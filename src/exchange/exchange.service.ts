/* eslint-disable no-console */
import {
  BadRequestException,
  HttpException,
  Injectable,
  OnModuleDestroy,
  OnModuleInit,
  NotFoundException,
} from "@nestjs/common";
import {
  EXTERNAL_PAYMENT_STATUS,
  Prisma,
  START_VERIFY,
  STATUS_EXCHANGE,
  TYPE_EXCHANGE,
  User,
} from "@prisma/client";
import axios from "axios";
import { randomUUID } from "crypto";
import { NotificationService } from "src/notification/notification.service";
import { PrismaService } from "src/prisma/prisma.service";
import { ReferralService } from "src/referral/referral.service";
import { RatesService } from "src/rates/rates.service";
import { CURRENCIES, PAYMENT_PROVIDERS } from "src/shared/constants/currencies";
import { mapCallbackStatus } from "src/shared/lib/map-callback-status";
import { signDigisellerPayload } from "src/external-payments/lib/digiseller-signature";
import { SecretCryptoService } from "src/shared/services/secret-crypto.service";
import { DiditVerificationService } from "src/user/didit-verification.service";
import {
  CalculateExchangeDto,
  CreateExchangeDto,
  GetExchangeHistoryDto,
} from "./dto/exchange.dto";
import {
  NspkPaymentStatusItem,
  RubPaymentEnv,
  RubPaymentProvider,
  RubPaymentProviderService,
  RubPaymentRateSource,
  QrPaymentProviderScope,
} from "./rub-payment-provider.service";

type PaymentCallbackBody = Record<string, unknown>;
type ExchangeDeliveryOptions = {
  paymentMethod?: string;
  suppressNotifications?: boolean;
  telegramBotId?: string;
  qrBotStaffId?: string;
  qrBotCreatorTelegramId?: string;
  qrPaymentProviderScope?: QrPaymentProviderScope;
  qrSystemRate?: number;
  qrSoldRate?: number;
  notificationChatId?: string;
  skipUserVerificationCheck?: boolean;
  skipReferralProcessing?: boolean;
  rubPaymentRateSource?: RubPaymentRateSource;
  rubPaymentProvider?: RubPaymentProvider;
  rubPaymentEnv?: RubPaymentEnv;
  externalPaymentServiceId?: string;
  externalPaymentCostPercent?: number;
  externalPaymentMarginPercent?: number;
  multiflowKycUserId?: string | null;
};

type ExternalRubQrPaymentInput = {
  userId: string;
  externalId?: string;
  amount: number;
  description?: string | null;
};

type CalculationRateRange = {
  id: string;
  minAmount: number | null;
  maxAmount: number | null;
  fromRate: string;
  toRate: string;
  rateFromAmount?: string;
  rateToAmount?: string;
  receiveMethodId?: string | null;
};

type ProviderPaymentResponseValues = {
  payerName: string | null;
  responseAmount: number | null;
  responseCurrency: string | null;
};

@Injectable()
export class ExchangeService implements OnModuleInit, OnModuleDestroy {
  private readonly qrSendOperations = new Map<string, Promise<unknown>>();
  private holdPayerPollTimer?: NodeJS.Timeout;
  private holdPayerPollRunning = false;
  constructor(
    private readonly prisma: PrismaService,
    private readonly ratesService: RatesService,
    private readonly rubPaymentProvider: RubPaymentProviderService,
    private readonly notification: NotificationService,
    private readonly referralService: ReferralService,
    private readonly secretCrypto: SecretCryptoService,
    private readonly diditVerification: DiditVerificationService,
  ) {}

  async onModuleInit() {
    await (async () => {
      await this.ensureHeldPayerPolling();
      await this.pollHeldPayerDetails();
    })().catch((error) => {
      console.error("[payment-manual-review] initial bank check failed", {
        message: error instanceof Error ? error.message : String(error),
      });
    });
  }

  onModuleDestroy() {
    this.stopHeldPayerPolling();
  }

  async calculate(dto: CalculateExchangeDto) {
    const amount = Number(dto.amount);

    if (!Number.isFinite(amount) || amount <= 0) {
      throw new BadRequestException("Сумма обмена должна быть больше нуля");
    }

    const [ratePair] = await this.ratesService.getRates({
      fromCurrency: dto.fromCurrency,
      toCurrency: dto.toCurrency,
      receiveMethodId: dto.receiveMethodId,
    });

    if (!ratePair) {
      throw new BadRequestException(
        "Курс для выбранной валютной пары не найден",
      );
    }

    const calculation = await this.resolveRateCalculation(dto, amount);
    const selectedRange = calculation?.selectedRange;
    const displayRange = calculation?.displayRange;
    const exchangeRate = calculation?.exchangeRate;
    const calculationFromCurrency = calculation?.fromCurrency;
    const calculationToCurrency = calculation?.toCurrency;
    const rateFromCurrency = calculation?.rateFromCurrency;
    const rateToCurrency = calculation?.rateToCurrency;
    const calculationExchangeMinAmount = calculation?.exchangeMinAmount;

    if (
      !selectedRange ||
      !displayRange ||
      !calculationFromCurrency ||
      !calculationToCurrency ||
      !rateFromCurrency ||
      !rateToCurrency ||
      exchangeRate === undefined
    ) {
      throw new BadRequestException(
        "Для указанной суммы не задан диапазон курса",
      );
    }

    if (!Number.isFinite(exchangeRate) || exchangeRate <= 0) {
      throw new BadRequestException(
        "Для выбранного диапазона задан некорректный курс",
      );
    }

    const calculatedToAmount = amount * exchangeRate;
    const selectedMethodId =
      dto.paymentMethod?.trim() ||
      dto.receiveMethodId?.trim() ||
      (ratePair.paymentMethodIds.length === 1
        ? ratePair.paymentMethodIds[0]
        : undefined);
    const selectedMethod = selectedMethodId
      ? await this.prisma.exchangeMethod.findUnique({
          where: { id: selectedMethodId },
          select: { id: true, type: true, rounded: true },
        })
      : null;

    if (selectedMethodId && !selectedMethod) {
      throw new BadRequestException("Метод оплаты не найден");
    }

    const shouldRound = Boolean(ratePair.rounded && selectedMethod?.rounded);
    const calculationProducesReceiveAmount =
      this.normalizeCurrency(calculationToCurrency) ===
      this.normalizeCurrency(dto.toCurrency);
    const roundedReceiveAmount = shouldRound
      ? this.roundAmountDown(
          calculationProducesReceiveAmount ? calculatedToAmount : amount,
          ratePair.roundingStep,
        )
      : calculationProducesReceiveAmount
        ? calculatedToAmount
        : amount;
    const fromAmount = calculationProducesReceiveAmount
      ? this.normalizeCalculatedAmount(roundedReceiveAmount / exchangeRate)
      : roundedReceiveAmount;
    const toAmount = calculationProducesReceiveAmount
      ? roundedReceiveAmount
      : this.normalizeCalculatedAmount(roundedReceiveAmount * exchangeRate);
    const exchangeMinAmount = Number(calculationExchangeMinAmount || 0);

    if (exchangeMinAmount > 0 && fromAmount < exchangeMinAmount) {
      throw new BadRequestException(
        `Minimum exchange amount is ${exchangeMinAmount} ${calculationFromCurrency}`,
      );
    }

    return {
      fromCurrency: calculationFromCurrency,
      toCurrency: calculationToCurrency,
      fromAmount,
      toAmount,
      rate: `${displayRange.fromRate}/${displayRange.toRate}`,
      reverseRate: displayRange.toRate,
      rateFromAmount: displayRange.fromRate,
      rateToAmount: displayRange.toRate,
      rateFromCurrency,
      rateToCurrency,
      rateId: selectedRange.id,
      receiveMethodId: selectedRange.receiveMethodId,
      exchangeMinAmount,
      range: displayRange,
      rounded: shouldRound,
      roundingStep: ratePair.roundingStep,
      paymentMethod: selectedMethod?.id || null,
    };
  }

  async processReferralPaymentForCompletedExchange(exchangeId: string) {
    const exchange = await this.prisma.exchange.findUnique({
      where: { id: exchangeId },
    });
    if (!exchange || exchange.statusExchange !== STATUS_EXCHANGE.OK) return;
    await this.referralService.processReferralPayment(exchange);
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

  async create(
    userId: string,
    dto: CreateExchangeDto,
    deliveryOptions?: ExchangeDeliveryOptions,
  ) {
    const externalId = randomUUID();
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
    });

    if (!user) {
      throw new BadRequestException("User not found");
    }

    const exchangeUser = await this.refreshMissingUserNameFromDidit(user);

    if (
      !deliveryOptions?.skipUserVerificationCheck &&
      this.isUserMiniAppExchange(deliveryOptions) &&
      this.normalizeCurrency(dto.fromCurrency) === CURRENCIES.RUB &&
      exchangeUser.startVerify !== START_VERIFY.SUCCESS
    ) {
      throw new BadRequestException(
        "Для обмена из RUB нужно пройти верификацию",
      );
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
          telegramBotId: deliveryOptions?.telegramBotId,
          qrBotStaffId: deliveryOptions?.qrBotStaffId,
          qrBotCreatorTelegramId: deliveryOptions?.qrBotCreatorTelegramId,
          qrPaymentProviderScope:
            deliveryOptions?.qrPaymentProviderScope || "staff",
          qrSystemRate: deliveryOptions?.qrSystemRate,
          qrSoldRate: deliveryOptions?.qrSoldRate,
          notificationChatId: deliveryOptions?.notificationChatId,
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

    const workingHoursStatus = await this.notification.getWorkingHoursStatus(
      exchangeUser.telegramLanguage,
    );

    if (!deliveryOptions?.suppressNotifications) {
      await this.notification.exchangeCreated(exchange, payment, exchangeUser, {
        paymentCurrency: dto.fromCurrency,
        receiveMethodId: dto.receiveMethodId,
      });
    }

    return {
      data: exchange,
      offHoursMessage: workingHoursStatus.isOffHours
        ? workingHoursStatus.message
        : null,
    };
  }

  private async refreshMissingUserNameFromDidit(user: User) {
    if (
      (user.firstName?.trim() && user.lastName?.trim()) ||
      !user.diditSessionId
    ) {
      return user;
    }

    try {
      const synced = await this.diditVerification.syncUser(user);
      return synced.data;
    } catch (error) {
      // The exchange flow must preserve its previous KYC rules. A temporary
      // Didit lookup failure must not turn a valid session into a local error.
      console.warn("[exchange] Didit name refresh failed", {
        userId: user.id,
        message: error instanceof Error ? error.message : String(error),
      });
      return user;
    }
  }

  async createExternalRubQrPayment(
    input: ExternalRubQrPaymentInput,
    deliveryOptions: ExchangeDeliveryOptions = {},
  ) {
    const amount = Number(input.amount);

    if (!Number.isFinite(amount) || amount <= 0) {
      throw new BadRequestException("Payment amount must be greater than zero");
    }

    const externalId = input.externalId || randomUUID();
    const user = await this.prisma.user.findUnique({
      where: { id: input.userId },
    });

    if (!user) {
      throw new BadRequestException("User not found");
    }
    await this.refreshMissingUserNameFromDidit(user);

    const { exchange, payment } = await this.prisma.$transaction(async (tx) => {
      const createdExchange = await tx.exchange.create({
        data: {
          externalId,
          userId: input.userId,
          type: TYPE_EXCHANGE.SELL,
          fromCurrency: CURRENCIES.RUB,
          toCurrency: CURRENCIES.RUB,
          fromAmount: amount,
          toAmount: amount,
          rate: "1",
          wallet: input.description || null,
          statusExchange: STATUS_EXCHANGE.IN_PROGRESS,
        },
      });
      const createdPayment = await tx.payment.create({
        data: {
          externalId,
          exchangeId: createdExchange.id,
          userId: input.userId,
          type: TYPE_EXCHANGE.SELL,
          fromCurrency: CURRENCIES.RUB,
          toCurrency: CURRENCIES.RUB,
          fromAmount: amount,
          toAmount: amount,
          rate: "1",
          paymentMethod: deliveryOptions.paymentMethod || "DIGISELLER",
          statusPayment: STATUS_EXCHANGE.IN_PROGRESS,
        },
      });
      const updatedExchange = await tx.exchange.update({
        where: { id: createdExchange.id },
        data: { paymentId: createdPayment.id },
      });

      return { exchange: updatedExchange, payment: createdPayment };
    });

    return this.createRubPayment(exchange.id, payment.id, amount, {
      suppressNotifications: true,
      skipUserVerificationCheck: true,
      skipReferralProcessing: true,
      ...deliveryOptions,
    });
  }

  async handlePaymentCallback(body: PaymentCallbackBody) {
    const payload = this.getPaymentCallbackPayload(body);
    const order =
      this.getObject(body, "order") || this.getObject(payload, "order");
    const metadata =
      this.getObject(body, "metadata") || this.getObject(payload, "metadata");
    const lookupId = this.firstStringFromSources(
      [payload, order, metadata],
      [
        "id_order",
        "idOrder",
        "external_id",
        "externalId",
        "order_id",
        "orderId",
        "order_transaction_id",
        "orderTransactionId",
        "payment_id",
        "paymentId",
        "externalPaymentId",
        "external_payment_id",
        "transaction_id",
        "transactionId",
        "uid",
        "tracking_id",
        "trackingId",
        "global_id",
        "order_number",
        "payment_reference",
        "id",
      ],
    );

    if (!lookupId) {
      throw new BadRequestException("Payment callback id is required");
    }

    const event = this.firstString(body, ["event"]);
    const rawStatus =
      this.firstStringFromSources(
        [order, payload],
        [
          "Status",
          "status",
          "state",
          "payment_status",
          "providerStatus",
          "result",
        ],
      ) ||
      (event === "order.paid"
        ? "PAID"
        : event === "order.cancelled"
          ? "CANCELED"
          : event === "order.refunded"
            ? "REFUNDED"
            : undefined);
    const status = mapCallbackStatus(rawStatus);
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

    if (
      status === STATUS_EXCHANGE.OK &&
      this.requiresPayerIdentityReview(payment.provider)
    ) {
      return this.moveProviderPaymentToManualReview(
        payment,
        body,
        this.firstStringFromSources(
          [order, payload],
          [
            "order_transaction_id",
            "orderTransactionId",
            "id_order_glob",
            "providerPaymentId",
            "payment_id",
            "paymentId",
            "transaction_id",
            "transactionId",
            "uid",
            "id",
          ],
        ),
      );
    }
    // A DoverkaPay refund can emit an intermediate PENDING callback. It is not
    // a new payment attempt and must not release the manual-review hold.
    if (
      this.isProviderPaymentAwaitingPayerData(payment.statusPayment) &&
      this.requiresPayerIdentityReview(payment.provider) &&
      status === STATUS_EXCHANGE.WAIT_BANK
    ) {
      return this.moveProviderPaymentToManualReview(
        payment,
        body,
        this.firstStringFromSources(
          [order, payload],
          [
            "order_transaction_id",
            "id_order_glob",
            "providerPaymentId",
            "payment_id",
            "paymentId",
            "transaction_id",
            "transactionId",
            "uid",
            "id",
          ],
        ),
      );
    }

    const isMultiflow = payment.provider === PAYMENT_PROVIDERS.RUB_MULTIFLOW;
    let payerName = isMultiflow
      ? this.firstStringFromSources(
          [order, payload],
          ["payer_info.name", "payerName", "payer_name"],
        )
      : undefined;
    let multiflowOrderPayload: Record<string, unknown> | undefined;

    if (isMultiflow && status === STATUS_EXCHANGE.OK) {
      try {
        const orderStatus =
          await this.rubPaymentProvider.getMultiflowPaymentStatus(
            payment.providerPaymentId || payment.paymentId || lookupId,
            this.getMultiflowPaymentTestMode(payment.providerPayload),
          );
        multiflowOrderPayload = orderStatus?.raw;
        const fetchedOrder = multiflowOrderPayload
          ? this.getObject(multiflowOrderPayload, "order") ||
            multiflowOrderPayload
          : undefined;
        payerName =
          this.firstStringFromSources(
            [fetchedOrder],
            ["payer_info.name", "payerName", "payer_name"],
          ) || payerName;
        console.info("[multiflow:webhook] order fetched after paid webhook", {
          paymentId: payment.id,
          orderFound: Boolean(multiflowOrderPayload),
          payerNamePresent: Boolean(payerName),
        });
      } catch (error) {
        console.error("[multiflow:webhook] order lookup failed", {
          paymentId: payment.id,
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }
    if (isMultiflow) {
      console.info("[multiflow:webhook] received", {
        event,
        timestamp: this.firstString(body, ["timestamp"]),
        orderId: lookupId,
        status: rawStatus,
        payloadKeys: Object.keys(body).sort(),
        orderKeys: order ? Object.keys(order).sort() : [],
        payerInfoPresent: Boolean(order && this.getObject(order, "payer_info")),
        payerNamePresent: Boolean(payerName),
      });
    }

    const providerPaymentId = this.firstStringFromSources(
      [order, payload],
      [
        "order_transaction_id",
        "orderTransactionId",
        "id_order_glob",
        "providerPaymentId",
        "payment_id",
        "paymentId",
        "transaction_id",
        "transactionId",
        "uid",
        "id",
      ],
    );
    const paymentUpdateData = {
      statusPayment: status,
      callbackPayload: this.toJsonInput(
        multiflowOrderPayload
          ? { webhook: body, orderLookup: multiflowOrderPayload }
          : body,
      ),
      ...(providerPaymentId
        ? { paymentId: providerPaymentId, providerPaymentId }
        : {}),
    };
    const statusUpdate = await this.prisma.payment.updateMany({
      where: {
        id: payment.id,
        statusPayment: { not: status },
      },
      data: paymentUpdateData,
    });

    if (statusUpdate.count === 0) {
      const updatedPayment = await this.prisma.payment.update({
        where: { id: payment.id },
        data: {
          callbackPayload: this.toJsonInput(
            multiflowOrderPayload
              ? { webhook: body, orderLookup: multiflowOrderPayload }
              : body,
          ),
          ...(providerPaymentId
            ? { paymentId: providerPaymentId, providerPaymentId }
            : {}),
        },
      });

      // A prior version left API invoices stale. Reconcile them even when a
      // provider retries an already-applied callback.
      await this.syncExternalPaymentStatus(
        updatedPayment.id,
        updatedPayment.statusPayment,
      );

      return {
        success: true,
        duplicate: true,
        status,
        paymentId: updatedPayment.id,
        exchangeId: updatedPayment.exchangeId,
      };
    }

    const updatedPayment = await this.prisma.payment.findUniqueOrThrow({
      where: { id: payment.id },
    });
    const updatedExchange = payment.exchange
      ? await this.prisma.exchange.update({
          where: { id: payment.exchange.id },
          data: { statusExchange: status },
        })
      : null;

    const multiflowKycUserId = isMultiflow
      ? this.findClientExternalId(updatedPayment.providerPayload)
      : undefined;
    const multiflowIdentity =
      isMultiflow && status === STATUS_EXCHANGE.OK && multiflowKycUserId
        ? await this.getMultiflowIdentityForPayment(updatedPayment, payerName)
        : undefined;

    await this.notification.updatePaymentByStatus(
      { ...updatedPayment, exchange: updatedExchange || payment.exchange },
      status,
      {
        userIds: [updatedPayment.userId],
        multiflowPayerName: payerName,
        multiflowKycName: multiflowIdentity?.fullName,
        multiflowKycUserId,
      },
    );
    if (status === STATUS_EXCHANGE.OK && updatedExchange) {
      await this.referralService.processReferralPayment(updatedExchange);
    }

    if (isMultiflow) {
      console.info("[multiflow:webhook] processed", {
        paymentId: updatedPayment.id,
        exchangeId: updatedPayment.exchangeId,
        status,
        payerNamePresent: Boolean(payerName),
        kycIdentityPresent: Boolean(multiflowIdentity),
      });
    }

    await this.syncExternalPaymentStatus(updatedPayment.id, status);

    return {
      success: true,
      status,
      paymentId: updatedPayment.id,
      exchangeId: updatedPayment.exchangeId,
    };
  }

  /**
   * ArbiPay and DoverkaPay expose the payer identity only after payment. Keep
   * the payment on hold until a human has compared it with the QR recipient.
   */
  private requiresPayerIdentityReview(provider?: string | null) {
    return (
      provider === PAYMENT_PROVIDERS.RUB_ARBIPAY ||
      provider === PAYMENT_PROVIDERS.RUB_DOVERKAPAY
    );
  }

  private isProviderPaymentAwaitingPayerData(status: STATUS_EXCHANGE) {
    return (
      status === STATUS_EXCHANGE.PAYMENT_RECEIVED_NO_PAYER_DATA ||
      status === STATUS_EXCHANGE.HOLD
    );
  }

  private getProviderManualReviewStatus(
    provider: string | null | undefined,
    callbackPayload: unknown,
  ) {
    return this.hasManualProviderPayerIdentity(provider, callbackPayload)
      ? STATUS_EXCHANGE.PAYMENT_RECEIVED_WITH_PAYER_DATA
      : STATUS_EXCHANGE.PAYMENT_RECEIVED_NO_PAYER_DATA;
  }

  hasManualProviderPayerIdentity(
    provider: string | null | undefined,
    callbackPayload: unknown,
  ) {
    const callbacks = this.getManualProviderCallbacks(callbackPayload);
    if (provider === PAYMENT_PROVIDERS.RUB_ARBIPAY) {
      return callbacks.some((callback) =>
        Boolean(
          this.firstString(callback, ["payer_name", "declared_name"]) ||
            this.firstString(this.getObject(callback, "payer") || {}, [
              "declared_name",
              "provider_name",
              "name",
            ]),
        ),
      );
    }
    return callbacks.some((callback) =>
      Boolean(
        this.firstString(callback, ["payer_name"]) ||
          this.firstString(this.getObject(callback, "payer") || {}, ["name"]),
      ),
    );
  }

  private getManualProviderPayerName(
    provider: string | null | undefined,
    callbackPayload: unknown,
  ) {
    const callbacks = this.getManualProviderCallbacks(callbackPayload);
    for (const callback of callbacks) {
      const payer = this.getObject(callback, "payer") || {};
      const name =
        provider === PAYMENT_PROVIDERS.RUB_ARBIPAY
          ? this.firstString(callback, ["payer_name", "declared_name"]) ||
            this.firstString(payer, ["declared_name", "provider_name", "name"])
          : this.firstString(callback, ["payer_name"]) ||
            this.firstString(payer, ["name"]);
      if (name) return name;
    }
    return null;
  }

  private getProviderPaymentResponseValues(
    provider: string | null | undefined,
    callbackPayload: unknown,
  ): ProviderPaymentResponseValues {
    const callbacks = this.getManualProviderCallbacks(callbackPayload);
    const payerName = this.getManualProviderPayerName(
      provider,
      callbackPayload,
    );

    for (const callback of callbacks) {
      const amount = this.firstFiniteNumber(
        callback,
        provider === PAYMENT_PROVIDERS.RUB_DOVERKAPAY ? ["amount_to"] : [],
      );
      const currency = this.firstString(
        callback,
        provider === PAYMENT_PROVIDERS.RUB_DOVERKAPAY
          ? ["currency_symbol"]
          : [],
      );
      if (amount !== null || currency) {
        return {
          payerName,
          responseAmount: amount,
          responseCurrency: currency || null,
        };
      }
    }

    return { payerName, responseAmount: null, responseCurrency: null };
  }

  private firstFiniteNumber(source: PaymentCallbackBody, keys: string[]) {
    for (const key of keys) {
      const value = source[key];
      const parsed =
        typeof value === "number"
          ? value
          : typeof value === "string"
            ? Number(value.replace(",", "."))
            : Number.NaN;
      if (Number.isFinite(parsed)) return parsed;
    }
    return null;
  }

  private getManualProviderCallbacks(callbackPayload: unknown) {
    const payload = this.getObjectFromUnknown(callbackPayload);
    if (!payload) return [];
    const data = this.getObjectFromUnknown(payload.data);

    const candidates = [
      payload.latestCallback,
      payload.previousCallback,
      payload.callback,
      payload.data,
      payload.response,
      payload.payment,
      payload.order,
      data?.payment,
      data?.order,
      payload,
    ];
    return candidates
      .map((value) => this.getObjectFromUnknown(value))
      .filter((value): value is Record<string, unknown> => Boolean(value));
  }

  private getObjectFromUnknown(value: unknown) {
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  }

  async moveProviderPaymentToManualReview(
    payment: {
      id: string;
      userId: string;
      exchangeId: string;
      paymentId: string | null;
      providerPaymentId: string | null;
      statusPayment: STATUS_EXCHANGE;
      exchange: any;
      provider?: string | null;
      callbackPayload?: unknown;
    },
    callbackPayload: PaymentCallbackBody | Record<string, unknown>,
    providerPaymentId?: string,
  ) {
    // Providers can first confirm the payment and deliver the payer name in a
    // later callback. Preserve all received payloads so an older retry cannot
    // move the payment back to the "no payer data" state.
    const mergedCallbackPayload = this.mergeManualCallbackPayload(
      payment.callbackPayload,
      callbackPayload,
    );
    const nextStatus = this.getProviderManualReviewStatus(
      payment.provider,
      mergedCallbackPayload,
    );
    const responseValues = this.getProviderPaymentResponseValues(
      payment.provider,
      mergedCallbackPayload,
    );
    const allowedCurrentStatuses =
      nextStatus === STATUS_EXCHANGE.PAYMENT_RECEIVED_WITH_PAYER_DATA
        ? [
            STATUS_EXCHANGE.IN_PROGRESS,
            STATUS_EXCHANGE.WAIT_BANK,
            STATUS_EXCHANGE.HOLD,
            STATUS_EXCHANGE.PAYMENT_RECEIVED_NO_PAYER_DATA,
          ]
        : [
            STATUS_EXCHANGE.IN_PROGRESS,
            STATUS_EXCHANGE.WAIT_BANK,
            STATUS_EXCHANGE.HOLD,
          ];
    const update = await this.prisma.payment.updateMany({
      where: {
        id: payment.id,
        statusPayment: {
          in: allowedCurrentStatuses,
        },
      },
      data: {
        statusPayment: nextStatus,
        callbackPayload: this.toJsonInput(mergedCallbackPayload),
        ...(responseValues.payerName
          ? { payerName: responseValues.payerName }
          : {}),
        ...(responseValues.responseAmount !== null
          ? { responseAmount: responseValues.responseAmount }
          : {}),
        ...(responseValues.responseCurrency
          ? { responseCurrency: responseValues.responseCurrency }
          : {}),
        ...(providerPaymentId
          ? { paymentId: providerPaymentId, providerPaymentId }
          : {}),
      },
    });

    if (update.count === 0) {
      const duplicateStatus =
        payment.statusPayment ===
          STATUS_EXCHANGE.PAYMENT_RECEIVED_NO_PAYER_DATA &&
        nextStatus === STATUS_EXCHANGE.PAYMENT_RECEIVED_WITH_PAYER_DATA
          ? nextStatus
          : payment.statusPayment;
      const duplicateData = {
        callbackPayload: this.toJsonInput(mergedCallbackPayload),
        ...(responseValues.payerName
          ? { payerName: responseValues.payerName }
          : {}),
        ...(responseValues.responseAmount !== null
          ? { responseAmount: responseValues.responseAmount }
          : {}),
        ...(responseValues.responseCurrency
          ? { responseCurrency: responseValues.responseCurrency }
          : {}),
        ...(providerPaymentId
          ? { paymentId: providerPaymentId, providerPaymentId }
          : {}),
      };
      let duplicate;
      if (
        duplicateStatus === STATUS_EXCHANGE.PAYMENT_RECEIVED_WITH_PAYER_DATA &&
        payment.statusPayment === STATUS_EXCHANGE.PAYMENT_RECEIVED_NO_PAYER_DATA
      ) {
        const promotion = await this.prisma.payment.updateMany({
          where: {
            id: payment.id,
            statusPayment: STATUS_EXCHANGE.PAYMENT_RECEIVED_NO_PAYER_DATA,
          },
          data: {
            ...duplicateData,
            statusPayment: duplicateStatus,
          },
        });
        duplicate = promotion.count
          ? await this.prisma.payment.findUniqueOrThrow({
              where: { id: payment.id },
            })
          : await this.prisma.payment.update({
              where: { id: payment.id },
              data: duplicateData,
            });
      } else {
        duplicate = await this.prisma.payment.update({
          where: { id: payment.id },
          data: duplicateData,
        });
      }
      if (
        duplicate.statusPayment ===
          STATUS_EXCHANGE.PAYMENT_RECEIVED_WITH_PAYER_DATA &&
        payment.statusPayment ===
          STATUS_EXCHANGE.PAYMENT_RECEIVED_NO_PAYER_DATA &&
        payment.exchange
      ) {
        await this.prisma.exchange.update({
          where: { id: payment.exchange.id },
          data: { statusExchange: duplicateStatus },
        });
      }
      await this.notification.updatePaymentManualReviewMessages(
        { ...duplicate, exchange: payment.exchange },
        "review",
      );
      await this.syncExternalPaymentStatus(
        duplicate.id,
        duplicate.statusPayment,
      );
      this.startHeldPayerPolling();
      return {
        success: true,
        duplicate: true,
        manualReview: this.isProviderPaymentAwaitingPayerData(
          duplicate.statusPayment,
        ),
        status: duplicate.statusPayment,
        paymentId: duplicate.id,
        exchangeId: duplicate.exchangeId,
      };
    }

    const updatedPayment = await this.prisma.payment.findUniqueOrThrow({
      where: { id: payment.id },
      include: { exchange: true },
    });
    const updatedExchange = updatedPayment.exchange
      ? await this.prisma.exchange.update({
          where: { id: updatedPayment.exchange.id },
          data: { statusExchange: updatedPayment.statusPayment },
        })
      : null;

    const externalInvoice = await this.prisma.externalPaymentInvoice.findUnique(
      {
        where: { paymentId: updatedPayment.id },
        select: { partnerId: true },
      },
    );
    if (!externalInvoice?.partnerId) {
      const paymentForNotification = {
        ...updatedPayment,
        exchange: updatedExchange || updatedPayment.exchange,
      };
      if (
        payment.statusPayment === STATUS_EXCHANGE.PAYMENT_RECEIVED_NO_PAYER_DATA
      ) {
        await this.notification.updatePaymentManualReviewMessages(
          paymentForNotification,
          "review",
        );
      } else {
        await this.notification
          .paymentManualReviewRequired(paymentForNotification)
          .catch((error) => {
            // A provider callback must be acknowledged even when Telegram is
            // temporarily unavailable; the payment remains visible for review.
            console.error("[payment-manual-review] notification failed", {
              paymentId: updatedPayment.id,
              message: error instanceof Error ? error.message : String(error),
            });
          });
      }
    }

    await this.syncExternalPaymentStatus(
      updatedPayment.id,
      updatedPayment.statusPayment,
    );

    this.startHeldPayerPolling();

    return {
      success: true,
      manualReview: true,
      status: updatedPayment.statusPayment,
      paymentId: updatedPayment.id,
      exchangeId: updatedPayment.exchangeId,
    };
  }

  private mergeManualCallbackPayload(
    previous: unknown,
    callback: PaymentCallbackBody | Record<string, unknown>,
  ) {
    const previousObject =
      previous && typeof previous === "object" && !Array.isArray(previous)
        ? (previous as Record<string, unknown>)
        : {};
    const previousCallback = this.getObjectFromUnknown(
      previousObject.latestCallback,
    );
    const incomingCallback = this.getObjectFromUnknown(callback);
    return {
      ...previousObject,
      latestCallback: callback,
      ...(previousCallback && incomingCallback ? { previousCallback } : {}),
    };
  }

  async confirmManualProviderPayment(
    paymentId: string,
    options: { allowMissingPayerIdentity?: boolean } = {},
  ) {
    const payment = await this.prisma.payment.findUnique({
      where: { id: paymentId },
      include: { exchange: true },
    });
    if (!payment || !this.requiresPayerIdentityReview(payment.provider)) {
      throw new NotFoundException(
        "Payment awaiting manual review was not found",
      );
    }
    if (payment.statusPayment === STATUS_EXCHANGE.OK) {
      return payment;
    }
    const allowedStatuses: STATUS_EXCHANGE[] = [
      STATUS_EXCHANGE.PAYMENT_RECEIVED_WITH_PAYER_DATA,
      ...(options.allowMissingPayerIdentity
        ? [STATUS_EXCHANGE.PAYMENT_RECEIVED_NO_PAYER_DATA]
        : []),
    ];
    if (!allowedStatuses.includes(payment.statusPayment)) {
      throw new BadRequestException("Payment is not awaiting manual review");
    }
    if (
      !options.allowMissingPayerIdentity &&
      !payment.payerName?.trim() &&
      !this.hasManualProviderPayerIdentity(
        payment.provider,
        payment.callbackPayload,
      )
    ) {
      throw new BadRequestException(
        "Payer identity data is not available from the bank yet",
      );
    }

    const update = await this.prisma.payment.updateMany({
      where: {
        id: payment.id,
        statusPayment: payment.statusPayment,
      },
      data: { statusPayment: STATUS_EXCHANGE.OK },
    });
    if (update.count === 0) {
      throw new BadRequestException("Payment status was changed concurrently");
    }

    const updatedPayment = await this.prisma.payment.findUniqueOrThrow({
      where: { id: payment.id },
    });
    const updatedExchange = payment.exchange
      ? await this.prisma.exchange.update({
          where: { id: payment.exchange.id },
          data: { statusExchange: STATUS_EXCHANGE.OK },
        })
      : null;
    await this.notification.updatePaymentByStatus(
      { ...updatedPayment, exchange: updatedExchange || payment.exchange },
      STATUS_EXCHANGE.OK,
      {
        userIds: [updatedPayment.userId],
        suppressBotExchangeStatusMessage: true,
      },
    );
    if (updatedExchange) {
      await this.referralService.processReferralPayment(updatedExchange);
    }
    await this.notification.updatePaymentManualReviewMessages(
      { ...updatedPayment, exchange: updatedExchange || payment.exchange },
      "confirmed",
    );
    await this.syncExternalPaymentStatus(updatedPayment.id, STATUS_EXCHANGE.OK);
    return updatedPayment;
  }

  async refreshManualProviderPaymentDetails(paymentId: string) {
    const payment = await this.prisma.payment.findUnique({
      where: { id: paymentId },
      include: { exchange: true },
    });
    if (!payment || !this.requiresPayerIdentityReview(payment.provider)) {
      throw new NotFoundException(
        "Payment awaiting manual review was not found",
      );
    }
    if (!this.isProviderPaymentAwaitingPayerData(payment.statusPayment)) {
      throw new BadRequestException("Payment is not awaiting manual review");
    }

    const providerStatus =
      payment.provider === PAYMENT_PROVIDERS.RUB_ARBIPAY
        ? await this.rubPaymentProvider.getArbipayPaymentStatus(
            payment.providerPaymentId || payment.paymentId || "",
          )
        : await this.rubPaymentProvider.getDoverkaPayPaymentStatus(
            payment.externalId,
          );
    if (!providerStatus) {
      throw new BadRequestException("Provider payment details were not found");
    }

    const callbackPayload = this.mergeManualCallbackPayload(
      payment.callbackPayload,
      providerStatus.raw,
    );
    const nextStatus = this.getProviderManualReviewStatus(
      payment.provider,
      callbackPayload,
    );
    const responseValues = this.getProviderPaymentResponseValues(
      payment.provider,
      callbackPayload,
    );
    const statusChanged = nextStatus !== payment.statusPayment;
    const updatedPayment = await this.prisma.payment.update({
      where: { id: payment.id },
      data: {
        statusPayment: nextStatus,
        callbackPayload: this.toJsonInput(callbackPayload),
        ...(responseValues.payerName
          ? { payerName: responseValues.payerName }
          : {}),
        ...(responseValues.responseAmount !== null
          ? { responseAmount: responseValues.responseAmount }
          : {}),
        ...(responseValues.responseCurrency
          ? { responseCurrency: responseValues.responseCurrency }
          : {}),
        ...(providerStatus.id || providerStatus.providerPaymentId
          ? {
              paymentId:
                providerStatus.id ||
                providerStatus.providerPaymentId ||
                payment.paymentId,
              providerPaymentId:
                providerStatus.providerPaymentId ||
                providerStatus.id ||
                payment.providerPaymentId,
            }
          : {}),
      },
      include: { exchange: true },
    });
    if (statusChanged && updatedPayment.exchange) {
      await this.prisma.exchange.update({
        where: { id: updatedPayment.exchange.id },
        data: { statusExchange: nextStatus },
      });
      updatedPayment.exchange.statusExchange = nextStatus;
    }
    if (statusChanged) {
      await this.notification.updatePaymentManualReviewMessages(
        updatedPayment,
        "review",
      );
    }
    // The payer name may arrive while the provider status remains the same;
    // the linked partner invoice must receive it in either case.
    await this.syncExternalPaymentStatus(updatedPayment.id, nextStatus);
    return updatedPayment;
  }

  private async ensureHeldPayerPolling() {
    if (this.holdPayerPollTimer) return;
    const hasPendingIdentity = await this.hasHeldPaymentsWithoutPayerIdentity();
    if (!hasPendingIdentity) return;

    this.holdPayerPollTimer = setInterval(
      () => void this.pollHeldPayerDetails(),
      30_000,
    );
  }

  private startHeldPayerPolling() {
    void (async () => {
      await this.ensureHeldPayerPolling();
      await this.pollHeldPayerDetails();
    })().catch((error) => {
      console.error("[payment-manual-review] bank check start failed", {
        message: error instanceof Error ? error.message : String(error),
      });
    });
  }

  private stopHeldPayerPolling() {
    if (!this.holdPayerPollTimer) return;
    clearInterval(this.holdPayerPollTimer);
    this.holdPayerPollTimer = undefined;
  }

  private async pollHeldPayerDetails() {
    if (this.holdPayerPollRunning) return;
    this.holdPayerPollRunning = true;
    try {
      const payments = await this.prisma.payment.findMany({
        where: {
          statusPayment: STATUS_EXCHANGE.PAYMENT_RECEIVED_NO_PAYER_DATA,
          provider: {
            in: [
              PAYMENT_PROVIDERS.RUB_ARBIPAY,
              PAYMENT_PROVIDERS.RUB_DOVERKAPAY,
            ],
          },
        },
        select: { id: true, provider: true, callbackPayload: true },
        orderBy: { updatedAt: "asc" },
      });
      if (!payments.length) {
        this.stopHeldPayerPolling();
        return;
      }

      for (const payment of payments) {
        await this.refreshManualProviderPaymentDetails(payment.id).catch(
          (error) => {
            console.error(
              "[payment-manual-review] automatic bank check failed",
              {
                paymentId: payment.id,
                message: error instanceof Error ? error.message : String(error),
              },
            );
          },
        );
      }

      if (!(await this.hasHeldPaymentsWithoutPayerIdentity())) {
        this.stopHeldPayerPolling();
      }
    } finally {
      this.holdPayerPollRunning = false;
    }
  }

  private async hasHeldPaymentsWithoutPayerIdentity() {
    const payments = await this.prisma.payment.findMany({
      where: {
        statusPayment: STATUS_EXCHANGE.PAYMENT_RECEIVED_NO_PAYER_DATA,
        provider: {
          in: [PAYMENT_PROVIDERS.RUB_ARBIPAY, PAYMENT_PROVIDERS.RUB_DOVERKAPAY],
        },
      },
      select: { provider: true, callbackPayload: true },
    });
    return payments.length > 0;
  }

  async requestDoverkaPayRefund(paymentId: string) {
    const payment = await this.prisma.payment.findUnique({
      where: { id: paymentId },
      include: { exchange: true },
    });
    if (
      !payment ||
      payment.provider !== PAYMENT_PROVIDERS.RUB_DOVERKAPAY ||
      payment.statusPayment !== STATUS_EXCHANGE.PAYMENT_RECEIVED_WITH_PAYER_DATA
    ) {
      throw new BadRequestException(
        "Only a DoverkaPay payment awaiting manual review can be refunded",
      );
    }
    const payload =
      payment.callbackPayload &&
      typeof payment.callbackPayload === "object" &&
      !Array.isArray(payment.callbackPayload)
        ? (payment.callbackPayload as Record<string, unknown>)
        : null;
    const priorPayload = this.getObject(payload || {}, "refund");
    if (priorPayload) {
      return { alreadyRequested: true, response: priorPayload };
    }
    const response = await this.rubPaymentProvider.createDoverkaPayRefund(
      payment.externalId,
    );
    const updatedPayment = await this.prisma.payment.update({
      where: { id: payment.id },
      data: {
        callbackPayload: this.toJsonInput({
          callback: payment.callbackPayload,
          refund: response,
          refundRequestedAt: new Date().toISOString(),
        }),
      },
      include: { exchange: true },
    });
    await this.notification.updatePaymentManualReviewMessages(
      updatedPayment,
      "refund-requested",
    );
    return { alreadyRequested: false, response };
  }

  /**
   * 2can may deliver a webhook while a transient local failure prevents its
   * normal handling. Re-read the authoritative provider state by UID and
   * synchronize the local payment before acknowledging that webhook.
   */
  async recoverTwoCanWebhook(body: PaymentCallbackBody) {
    const payload = this.getPaymentCallbackPayload(body);
    const identifiers = [
      this.firstString(payload, ["uid", "id"]),
      this.firstString(payload, ["tracking_id", "trackingId"]),
    ].filter((value): value is string => Boolean(value));

    if (identifiers.length === 0) {
      throw new BadRequestException(
        "2can webhook contains no payment identifier",
      );
    }

    const payment = await this.prisma.payment.findFirst({
      where: {
        provider: PAYMENT_PROVIDERS.RUB_2CAN,
        OR: identifiers.flatMap((identifier) => [
          { externalId: identifier },
          { paymentId: identifier },
          { providerPaymentId: identifier },
        ]),
      },
      select: { id: true, externalId: true, providerPaymentId: true },
    });

    if (!payment) {
      throw new NotFoundException("2can payment was not found for webhook");
    }

    const status = await this.refreshExternalPaymentStatus(payment.id);

    return {
      success: true,
      recovered: true,
      status,
      paymentId: payment.id,
      externalId: payment.externalId,
      providerPaymentId: payment.providerPaymentId,
    };
  }

  async handleArbipayCallback(
    body: PaymentCallbackBody,
    signature?: string,
    rawBody?: string,
  ) {
    const signatureInspection =
      this.rubPaymentProvider.inspectArbipayWebhookSignature(
        body,
        signature,
        rawBody,
      );

    if (!signatureInspection.accepted) {
      const payload = this.getPaymentCallbackPayload(body);
      console.warn("[arbipay:webhook] rejected", {
        paymentId: this.firstString(payload, ["id", "payment_id"]),
        status: this.firstString(payload, ["payment_status", "status"]),
        ...signatureInspection,
      });
      throw new BadRequestException("Invalid ARBIPAY webhook signature");
    }

    const result = await this.handlePaymentCallback(body);
    console.info("[arbipay:webhook] accepted", {
      paymentId: result.paymentId,
      status: result.status,
    });
    return result;
  }

  inspectMultiflowWebhookSignature(
    rawBody: string | undefined,
    timestamp: string | undefined,
    signatureV2: string | undefined,
    legacySignature: string | undefined,
  ) {
    return this.rubPaymentProvider.inspectMultiflowWebhookSignature(
      rawBody,
      timestamp,
      signatureV2,
      legacySignature,
    );
  }

  async cancelLatestExchangeForUser(userId: string) {
    const exchange = await this.prisma.exchange.findFirst({
      where: {
        userId,
        statusExchange: {
          notIn: [
            STATUS_EXCHANGE.OK,
            STATUS_EXCHANGE.COMPLETED,
            STATUS_EXCHANGE.CANCELED,
          ],
        },
      },
      orderBy: { createdAt: "desc" },
      select: { id: true },
    });

    if (!exchange) {
      throw new NotFoundException("Active exchange was not found");
    }

    return this.cancelExchange(exchange.id);
  }

  async findLatestRubQrExchangeIdForUser(userId: string) {
    const exchange = await this.prisma.exchange.findFirst({
      where: {
        userId,
        fromCurrency: { equals: CURRENCIES.RUB, mode: "insensitive" },
        statusExchange: {
          notIn: [
            STATUS_EXCHANGE.OK,
            STATUS_EXCHANGE.COMPLETED,
            STATUS_EXCHANGE.CANCELED,
          ],
        },
      },
      orderBy: { createdAt: "desc" },
      select: { id: true },
    });

    if (!exchange) {
      throw new NotFoundException("Active RUB exchange was not found");
    }

    return exchange.id;
  }

  async cancelExchange(exchangeId: string) {
    const exchange = await this.prisma.exchange.findUnique({
      where: { id: exchangeId },
      include: { payment: true },
    });

    if (!exchange || !exchange.payment) {
      throw new NotFoundException("Exchange payment was not found");
    }

    if (exchange.statusExchange === STATUS_EXCHANGE.CANCELED) {
      return { success: true, status: STATUS_EXCHANGE.CANCELED };
    }

    const providerCancelPayload =
      await this.cancelProviderPaymentBeforeLocalCancel(exchange.payment);

    if (providerCancelPayload?.status === STATUS_EXCHANGE.OK) {
      const updatedPayment = await this.prisma.payment.update({
        where: { id: exchange.payment.id },
        data: {
          statusPayment: STATUS_EXCHANGE.OK,
          callbackPayload: this.toJsonInput(providerCancelPayload.payload),
          ...(providerCancelPayload.providerPaymentId
            ? {
                paymentId: providerCancelPayload.providerPaymentId,
                providerPaymentId: providerCancelPayload.providerPaymentId,
              }
            : {}),
        },
      });
      const updatedExchange = await this.prisma.exchange.update({
        where: { id: exchange.id },
        data: { statusExchange: STATUS_EXCHANGE.OK },
      });

      await this.notification.updatePaymentByStatus(
        { ...updatedPayment, exchange: updatedExchange },
        STATUS_EXCHANGE.OK,
        { userIds: [exchange.userId] },
      );
      await this.referralService.processReferralPayment(updatedExchange);

      await this.syncExternalPaymentStatus(
        updatedPayment.id,
        STATUS_EXCHANGE.OK,
      );

      return {
        success: true,
        status: STATUS_EXCHANGE.OK,
        exchangeId: exchange.id,
      };
    }

    const [updatedPayment, updatedExchange] = await this.prisma.$transaction([
      this.prisma.payment.update({
        where: { id: exchange.payment.id },
        data: {
          statusPayment: STATUS_EXCHANGE.CANCELED,
          ...(providerCancelPayload
            ? {
                callbackPayload: this.toJsonInput(
                  providerCancelPayload.payload,
                ),
                ...(providerCancelPayload.providerPaymentId
                  ? {
                      paymentId: providerCancelPayload.providerPaymentId,
                      providerPaymentId:
                        providerCancelPayload.providerPaymentId,
                    }
                  : {}),
              }
            : {}),
        },
      }),
      this.prisma.exchange.update({
        where: { id: exchange.id },
        data: { statusExchange: STATUS_EXCHANGE.CANCELED },
      }),
    ]);

    await this.notification.updatePaymentByStatus(
      { ...updatedPayment, exchange: updatedExchange },
      STATUS_EXCHANGE.CANCELED,
      { userIds: [exchange.userId] },
    );

    await this.syncExternalPaymentStatus(
      updatedPayment.id,
      STATUS_EXCHANGE.CANCELED,
    );

    return {
      success: true,
      status: STATUS_EXCHANGE.CANCELED,
      exchangeId: exchange.id,
    };
  }

  private async cancelProviderPaymentBeforeLocalCancel(payment: {
    id: string;
    provider: string | null;
    externalId: string;
    paymentId: string | null;
    providerPaymentId: string | null;
  }): Promise<{
    status?: STATUS_EXCHANGE;
    providerPaymentId?: string;
    payload: Record<string, unknown>;
  } | null> {
    if (payment.provider !== PAYMENT_PROVIDERS.RUB_NSPK) {
      return null;
    }

    const providerStatus = await this.rubPaymentProvider.getNspkPaymentStatus(
      payment.externalId,
    );
    const mappedStatus = this.mapNspkPaymentStatus(providerStatus);

    if (mappedStatus === STATUS_EXCHANGE.OK) {
      return {
        status: STATUS_EXCHANGE.OK,
        providerPaymentId: providerStatus?.id,
        payload: {
          status: providerStatus?.raw || null,
          reason: "provider_payment_was_already_paid_before_cancel",
        },
      };
    }

    const providerPaymentId =
      providerStatus?.id || payment.providerPaymentId || payment.paymentId;

    if (!providerPaymentId) {
      throw new BadRequestException("NSPK payment id is required for cancel");
    }

    const cancelResponse =
      await this.rubPaymentProvider.cancelNspkPayment(providerPaymentId);

    return {
      status: STATUS_EXCHANGE.CANCELED,
      providerPaymentId,
      payload: {
        status: providerStatus?.raw || null,
        cancel: cancelResponse,
        reason: "manual_cancel",
      },
    };
  }

  private mapNspkPaymentStatus(statusItem: NspkPaymentStatusItem | null) {
    if (!statusItem || statusItem.error) {
      return STATUS_EXCHANGE.IN_PROGRESS;
    }

    return mapCallbackStatus(
      statusItem.status || statusItem.providerStatus || undefined,
    );
  }

  private mapArbipayPaymentStatus(
    statusItem: { status?: string; error?: unknown } | null,
  ) {
    if (!statusItem || statusItem.error) {
      return STATUS_EXCHANGE.IN_PROGRESS;
    }

    return mapCallbackStatus(statusItem.status);
  }

  /**
   * Reconciles a pending NSPK payment with the provider. This closes the gap
   * when the provider callback was delayed or never reached this backend.
   */
  async refreshExternalPaymentStatus(paymentId: string) {
    const payment = await this.prisma.payment.findUnique({
      where: { id: paymentId },
      include: { exchange: true },
    });

    if (
      !payment ||
      (payment.provider !== PAYMENT_PROVIDERS.RUB_NSPK &&
        payment.provider !== PAYMENT_PROVIDERS.RUB_ARBIPAY &&
        payment.provider !== PAYMENT_PROVIDERS.RUB_2CAN &&
        payment.provider !== PAYMENT_PROVIDERS.RUB_MULTIFLOW &&
        payment.provider !== PAYMENT_PROVIDERS.RUB_DOVERKAPAY)
    ) {
      return payment?.statusPayment || null;
    }

    if (
      payment.statusPayment !== STATUS_EXCHANGE.IN_PROGRESS &&
      payment.statusPayment !== STATUS_EXCHANGE.WAIT_BANK
    ) {
      return payment.statusPayment;
    }

    const providerStatus =
      payment.provider === PAYMENT_PROVIDERS.RUB_ARBIPAY
        ? await this.rubPaymentProvider.getArbipayPaymentStatus(
            payment.providerPaymentId || payment.paymentId || "",
          )
        : payment.provider === PAYMENT_PROVIDERS.RUB_2CAN
          ? await this.rubPaymentProvider.getTwoCanPaymentStatus(
              payment.providerPaymentId || payment.paymentId || "",
            )
          : payment.provider === PAYMENT_PROVIDERS.RUB_MULTIFLOW
            ? await this.rubPaymentProvider.getMultiflowPaymentStatus(
                payment.providerPaymentId || payment.paymentId || "",
                this.getMultiflowPaymentTestMode(payment.providerPayload),
              )
            : payment.provider === PAYMENT_PROVIDERS.RUB_DOVERKAPAY
              ? await this.rubPaymentProvider.getDoverkaPayPaymentStatus(
                  payment.externalId,
                )
              : await this.rubPaymentProvider.getNspkPaymentStatus(
                  payment.externalId,
                );
    const status =
      payment.provider === PAYMENT_PROVIDERS.RUB_ARBIPAY ||
      payment.provider === PAYMENT_PROVIDERS.RUB_2CAN ||
      payment.provider === PAYMENT_PROVIDERS.RUB_MULTIFLOW ||
      payment.provider === PAYMENT_PROVIDERS.RUB_DOVERKAPAY
        ? this.mapArbipayPaymentStatus(providerStatus)
        : this.mapNspkPaymentStatus(providerStatus);
    if (
      status === STATUS_EXCHANGE.OK &&
      this.requiresPayerIdentityReview(payment.provider)
    ) {
      const review = await this.moveProviderPaymentToManualReview(
        payment,
        providerStatus?.raw || {},
        providerStatus?.id || providerStatus?.providerPaymentId || undefined,
      );
      return review.status;
    }
    const providerPaymentId =
      providerStatus?.id ||
      providerStatus?.providerPaymentId ||
      payment.providerPaymentId ||
      payment.paymentId;
    const statusChanged = status !== payment.statusPayment;
    const providerIdChanged =
      Boolean(providerPaymentId) &&
      providerPaymentId !== payment.providerPaymentId;

    if (!statusChanged && !providerIdChanged) {
      return payment.statusPayment;
    }

    const updatedPayment = await this.prisma.payment.update({
      where: { id: payment.id },
      data: {
        ...(statusChanged ? { statusPayment: status } : {}),
        ...(providerPaymentId
          ? { paymentId: providerPaymentId, providerPaymentId }
          : {}),
        ...(providerStatus?.raw
          ? { callbackPayload: this.toJsonInput(providerStatus.raw) }
          : {}),
      },
      include: { exchange: true },
    });

    const updatedExchange =
      statusChanged && updatedPayment.exchange
        ? await this.prisma.exchange.update({
            where: { id: updatedPayment.exchange.id },
            data: { statusExchange: status },
          })
        : updatedPayment.exchange;

    if (statusChanged) {
      await this.notification.updatePaymentByStatus(
        { ...updatedPayment, exchange: updatedExchange },
        status,
        { userIds: [updatedPayment.userId] },
      );
      await this.syncExternalPaymentStatus(updatedPayment.id, status);
      if (status === STATUS_EXCHANGE.OK && updatedExchange) {
        await this.referralService.processReferralPayment(updatedExchange);
      }
    }

    return status;
  }

  async sendRubQr(
    exchangeId: string,
    deliveryOptions?: ExchangeDeliveryOptions,
  ) {
    const activeOperation = this.qrSendOperations.get(exchangeId);

    if (activeOperation) {
      return activeOperation;
    }

    const operation = this.sendRubQrOnce(exchangeId, deliveryOptions).finally(
      () => {
        if (this.qrSendOperations.get(exchangeId) === operation) {
          this.qrSendOperations.delete(exchangeId);
        }
      },
    );

    this.qrSendOperations.set(exchangeId, operation);

    return operation;
  }

  private async sendRubQrOnce(
    exchangeId: string,
    deliveryOptions?: ExchangeDeliveryOptions,
  ) {
    const exchange = await this.prisma.exchange.findUnique({
      where: { id: exchangeId },
      include: { payment: true },
    });

    if (!exchange) {
      throw new NotFoundException("Exchange was not found");
    }

    const rubPaymentAmount = this.getRubPaymentAmount(exchange);

    if (rubPaymentAmount === undefined) {
      throw new BadRequestException(
        "QR can be sent only for exchanges with RUB",
      );
    }

    const qrBlockedStatuses: STATUS_EXCHANGE[] = [
      STATUS_EXCHANGE.OK,
      STATUS_EXCHANGE.CANCELED,
    ];

    if (qrBlockedStatuses.includes(exchange.statusExchange)) {
      throw new BadRequestException(
        "QR cannot be sent for completed or canceled exchanges",
      );
    }

    if (!exchange.payment) {
      throw new BadRequestException("Exchange payment was not found");
    }

    if (exchange.payment.qrUrl) {
      if (!deliveryOptions?.suppressNotifications) {
        await this.notification.exchangePaymentCreated(
          exchange,
          exchange.payment,
          {
            paymentCurrency: CURRENCIES.RUB,
            paymentUrl: exchange.payment.paymentUrl || undefined,
            qrUrl: exchange.payment.qrUrl,
            qrCookie: this.getStoredQrCookie(exchange.payment),
          },
        );
      }

      return {
        success: true,
        exchangeId: exchange.id,
        paymentId: exchange.payment.id,
      };
    }

    if (exchange.payment.providerPaymentId || exchange.payment.paymentUrl) {
      throw new BadRequestException(
        "Payment was created, but the QR URL is missing",
      );
    }

    return this.createRubPayment(
      exchange.id,
      exchange.payment.id,
      rubPaymentAmount,
      deliveryOptions,
    );
  }

  private getRubPaymentAmount(exchange: {
    fromCurrency: string;
    toCurrency: string;
    fromAmount: number;
    toAmount: number;
  }) {
    if (exchange.fromCurrency.toUpperCase() === CURRENCIES.RUB) {
      return exchange.fromAmount;
    }

    if (exchange.toCurrency.toUpperCase() === CURRENCIES.RUB) {
      return exchange.toAmount;
    }

    return undefined;
  }

  private getStoredQrCookie(payment: {
    providerPayload?: Prisma.JsonValue | null;
  }) {
    const payload = payment.providerPayload;

    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      return undefined;
    }

    const cookie = (payload as Record<string, unknown>).__setCookie;

    return typeof cookie === "string" && cookie.trim() ? cookie : undefined;
  }

  private getMultiflowPaymentTestMode(
    value: Prisma.JsonValue | null | undefined,
  ): boolean | undefined {
    const payload = this.asObject(value);
    if (!payload) return undefined;
    if (typeof payload.testMode === "boolean") return payload.testMode;
    for (const child of Object.values(payload)) {
      const testMode = this.getMultiflowPaymentTestMode(
        child as Prisma.JsonValue,
      );
      if (testMode !== undefined) return testMode;
    }
    return undefined;
  }

  private async assertExchangeMinAmount(dto: CreateExchangeDto) {
    const [ratePair] = await this.ratesService.getRates({
      fromCurrency: dto.fromCurrency,
      toCurrency: dto.toCurrency,
    });
    const exchangeMinAmount = ratePair
      ? Number(ratePair.exchangeMinAmount || 0)
      : await this.getFallbackExchangeMinAmount(dto);

    if (exchangeMinAmount === undefined) {
      throw new BadRequestException("Exchange rate was not found");
    }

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

  private async getFallbackExchangeMinAmount(dto: CreateExchangeDto) {
    const [reverseRatePair] = await this.ratesService.getRates({
      fromCurrency: dto.toCurrency,
      toCurrency: dto.fromCurrency,
    });

    if (!reverseRatePair) {
      return undefined;
    }

    const selectedRange =
      reverseRatePair.ranges.find((range) => range.id === dto.rateId) ??
      this.findRangeByToAmount(reverseRatePair.ranges, dto.fromAmount);

    if (!selectedRange) {
      return Number(reverseRatePair.exchangeMinAmount || 0);
    }

    return (
      Number(reverseRatePair.exchangeMinAmount || 0) *
      this.getExchangeRate(selectedRange)
    );
  }

  private async resolveRateCalculation(
    dto: CalculateExchangeDto,
    amount: number,
  ) {
    const amountCurrency = this.normalizeCurrency(dto.amountCurrency);
    const selectedFromCurrency = this.normalizeCurrency(dto.fromCurrency);
    const selectedToCurrency = this.normalizeCurrency(dto.toCurrency);

    if (
      amountCurrency !== selectedFromCurrency &&
      amountCurrency !== selectedToCurrency
    ) {
      return undefined;
    }

    const calculationFromCurrency =
      dto.calculationFromCurrency ?? dto.amountCurrency;
    const calculationToCurrency =
      dto.calculationToCurrency ??
      (amountCurrency === selectedFromCurrency
        ? dto.toCurrency
        : dto.fromCurrency);
    const normalizedCalculationFromCurrency = this.normalizeCurrency(
      calculationFromCurrency,
    );
    const normalizedCalculationToCurrency = this.normalizeCurrency(
      calculationToCurrency,
    );

    if (
      normalizedCalculationFromCurrency !== selectedFromCurrency &&
      normalizedCalculationFromCurrency !== selectedToCurrency
    ) {
      return undefined;
    }

    if (
      normalizedCalculationToCurrency !== selectedFromCurrency &&
      normalizedCalculationToCurrency !== selectedToCurrency
    ) {
      return undefined;
    }

    if (normalizedCalculationFromCurrency === normalizedCalculationToCurrency) {
      return undefined;
    }
    const ratePair = await this.findRatePair(dto.fromCurrency, dto.toCurrency);

    if (!ratePair) {
      return undefined;
    }

    const isFallbackDirect =
      normalizedCalculationFromCurrency === selectedFromCurrency &&
      normalizedCalculationToCurrency === selectedToCurrency;
    const isFallbackReverse =
      normalizedCalculationFromCurrency === selectedToCurrency &&
      normalizedCalculationToCurrency === selectedFromCurrency;

    if (!isFallbackDirect && !isFallbackReverse) {
      return undefined;
    }

    const scopedRanges = this.scopeRangesByReceiveMethod(
      ratePair.ranges,
      dto.receiveMethodId,
    );
    const selectedRange = isFallbackDirect
      ? this.findRangeByFromAmount(scopedRanges, amount)
      : this.findRangeByToAmount(scopedRanges, amount);

    if (!selectedRange) {
      return undefined;
    }

    return {
      fromCurrency: isFallbackDirect
        ? ratePair.fromCurrency
        : ratePair.toCurrency,
      toCurrency: isFallbackDirect
        ? ratePair.toCurrency
        : ratePair.fromCurrency,
      rateFromCurrency: ratePair.fromCurrency,
      rateToCurrency: ratePair.toCurrency,
      selectedRange,
      displayRange: this.normalizeRange(selectedRange),
      exchangeRate: isFallbackDirect
        ? this.getExchangeRate(selectedRange)
        : 1 / this.getExchangeRate(selectedRange),
      exchangeMinAmount: isFallbackDirect
        ? ratePair.exchangeMinAmount
        : ratePair.exchangeMinAmount * this.getExchangeRate(selectedRange),
    };
  }

  private async findRatePair(fromCurrency: string, toCurrency: string) {
    const [strictPair] = await this.ratesService.getRates({
      fromCurrency,
      toCurrency,
    });

    if (strictPair) {
      return strictPair;
    }

    const normalizedFromCurrency = this.normalizeCurrency(fromCurrency);
    const normalizedToCurrency = this.normalizeCurrency(toCurrency);
    const ratePairs = await this.ratesService.getRates();

    return ratePairs.find(
      (ratePair) =>
        this.normalizeCurrency(ratePair.fromCurrency) ===
          normalizedFromCurrency &&
        this.normalizeCurrency(ratePair.toCurrency) === normalizedToCurrency,
    );
  }

  private normalizeCurrency(currency: string) {
    return currency.trim().toUpperCase();
  }

  private normalizeTwoCanPhone(phone?: string | null) {
    const normalized = String(phone || "")
      .trim()
      .replace(/[\s()-]/g, "");
    const withCountryCode = normalized.startsWith("8")
      ? `+7${normalized.slice(1)}`
      : normalized.startsWith("7")
        ? `+${normalized}`
        : normalized;

    return /^\+\d{10,15}$/.test(withCountryCode) ? withCountryCode : undefined;
  }

  private roundAmountDown(value: number, stepValue: number) {
    const step = Number(stepValue);
    if (!Number.isFinite(step) || step <= 0) return value;

    return Math.floor((value + Number.EPSILON) / step) * step;
  }

  private normalizeCalculatedAmount(value: number) {
    return Number(value.toFixed(8));
  }

  private isUserMiniAppExchange(deliveryOptions?: ExchangeDeliveryOptions) {
    return !deliveryOptions?.telegramBotId && !deliveryOptions?.qrBotStaffId;
  }

  private normalizeRange<T extends CalculationRateRange>(range: T) {
    return {
      ...range,
      rateFromAmount: range.fromRate,
      rateToAmount: range.toRate,
    };
  }

  private scopeRangesByReceiveMethod<T extends CalculationRateRange>(
    ranges: T[],
    receiveMethodId?: string,
  ) {
    const normalizedReceiveMethodId = receiveMethodId?.trim();

    if (!normalizedReceiveMethodId || ranges.length <= 1) {
      return ranges;
    }

    const specificRanges = ranges.filter(
      (range) => range.receiveMethodId === normalizedReceiveMethodId,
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

  private getBankFavorableRange<T extends CalculationRateRange>(ranges: T[]) {
    return [...ranges].sort((first, second) => {
      const firstRate = this.getExchangeRate(first);
      const secondRate = this.getExchangeRate(second);

      if (firstRate !== secondRate) {
        return firstRate - secondRate;
      }

      return (first.minAmount ?? 0) - (second.minAmount ?? 0);
    })[0];
  }

  private getExchangeRate(range: CalculationRateRange) {
    const fromRateAmount = Number(range.fromRate);
    const toRateAmount = Number(range.toRate);
    const exchangeRate = toRateAmount / fromRateAmount;

    if (
      !Number.isFinite(fromRateAmount) ||
      !Number.isFinite(toRateAmount) ||
      !Number.isFinite(exchangeRate) ||
      fromRateAmount <= 0 ||
      toRateAmount <= 0 ||
      exchangeRate <= 0
    ) {
      return Number.NaN;
    }

    return exchangeRate;
  }

  private findRangeByFromAmount<
    T extends {
      minAmount: number | null;
      maxAmount: number | null;
    },
  >(ranges: T[], amount: number) {
    const sortedRanges = this.sortRangesByMinAmount(ranges);
    const matchedRange = sortedRanges.find((range) =>
      this.isAmountInRange(amount, range),
    );

    if (matchedRange) {
      return matchedRange;
    }

    return this.findNearestRange(sortedRanges, amount);
  }

  private findRangeByToAmount<
    T extends {
      minAmount: number | null;
      maxAmount: number | null;
      fromRate: string;
      toRate: string;
    },
  >(ranges: T[], amount: number) {
    const sortedRanges = this.sortRangesByMinAmount(ranges);
    const rangeDistances = sortedRanges
      .map((range) => {
        const fromRateAmount = Number(range.fromRate);
        const toRateAmount = Number(range.toRate);
        const exchangeRate = toRateAmount / fromRateAmount;

        if (
          !Number.isFinite(fromRateAmount) ||
          !Number.isFinite(toRateAmount) ||
          !Number.isFinite(exchangeRate) ||
          fromRateAmount <= 0 ||
          toRateAmount <= 0 ||
          exchangeRate <= 0
        ) {
          return null;
        }

        const fromAmount = amount / exchangeRate;

        return {
          range,
          fromAmount,
          distance: this.getDistanceToRange(fromAmount, range),
        };
      })
      .filter(
        (
          item,
        ): item is {
          range: T;
          fromAmount: number;
          distance: number;
        } => item !== null,
      );

    const matchedRange = rangeDistances.find((item) => item.distance === 0);

    if (matchedRange) {
      return matchedRange.range;
    }

    return rangeDistances.sort((first, second) => {
      if (first.distance !== second.distance) {
        return first.distance - second.distance;
      }

      return (first.range.minAmount ?? 0) - (second.range.minAmount ?? 0);
    })[0]?.range;
  }

  private sortRangesByMinAmount<
    T extends {
      minAmount: number | null;
    },
  >(ranges: T[]) {
    return [...ranges].sort(
      (first, second) => (first.minAmount ?? 0) - (second.minAmount ?? 0),
    );
  }

  private findNearestRange<
    T extends {
      minAmount: number | null;
      maxAmount: number | null;
    },
  >(sortedRanges: T[], amount: number) {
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
    amount: number,
    deliveryOptions?: ExchangeDeliveryOptions,
  ) {
    const exchange = await this.prisma.exchange.findUniqueOrThrow({
      where: { id: exchangeId },
      include: { user: true },
    });
    const configuredRateSource =
      deliveryOptions?.rubPaymentRateSource ||
      (await this.rubPaymentProvider.resolveRubPaymentRateSource());
    const provider =
      deliveryOptions?.rubPaymentProvider ||
      (await this.rubPaymentProvider.resolveQrPaymentProvider(
        (exchange.qrPaymentProviderScope as QrPaymentProviderScope) ||
          deliveryOptions?.qrPaymentProviderScope ||
          "staff",
      ));
    const rateSource =
      provider === "ARBIPAY" ||
      provider === "TWO_CAN" ||
      provider === "MULTIFLOW"
        ? "RAPIRA"
        : configuredRateSource;
    const useCustomRubPaymentEnv =
      Boolean(deliveryOptions?.rubPaymentEnv) && provider === "CBR";
    const useExternalSbpPaymentEnv =
      Boolean(deliveryOptions?.externalPaymentServiceId) && provider === "CBR";
    const callbackUrl = useExternalSbpPaymentEnv
      ? this.rubPaymentProvider.getExternalSbpBusinessCallbackUrl()
      : useCustomRubPaymentEnv
        ? this.rubPaymentProvider.getSbpBusinessCallbackUrl()
        : await this.rubPaymentProvider.getCallbackUrl(provider, rateSource);
    const providerName =
      provider === "RAPIRA"
        ? PAYMENT_PROVIDERS.RUB_NSPK
        : provider === "ARBIPAY"
          ? PAYMENT_PROVIDERS.RUB_ARBIPAY
          : provider === "TWO_CAN"
            ? PAYMENT_PROVIDERS.RUB_2CAN
            : provider === "MULTIFLOW"
              ? PAYMENT_PROVIDERS.RUB_MULTIFLOW
              : provider === "DOVERKAPAY"
                ? PAYMENT_PROVIDERS.RUB_DOVERKAPAY
                : PAYMENT_PROVIDERS.RUB_SBP_BUSINESS;

    let providerPayment: Awaited<
      ReturnType<RubPaymentProviderService["createPayment"]>
    >;

    try {
      const source = this.getRubQrCreationSource(deliveryOptions);
      const multiflowKycUserId =
        deliveryOptions?.multiflowKycUserId ||
        (source === "mini-app" ? exchange.user.id : undefined);
      if (provider === "MULTIFLOW" && !multiflowKycUserId) {
        throw new BadRequestException(
          source === "telegram-qr-bot"
            ? "Для QR-бота не задан специальный пользователь Didit для MultiFlow"
            : "Для внешнего платежного сервиса не задан пользователь Didit для MultiFlow",
        );
      }
      const multiflowKyc =
        provider === "MULTIFLOW"
          ? await this.loadMultiflowKycForQr({
              exchangeId,
              paymentId,
              userId: multiflowKycUserId!,
              source,
            })
          : undefined;

      // DoverkaPay KYC is deliberately disabled. EX88's own verification,
      // when required by the caller, is completed before this provider call.

      const useDedicatedQrIdentity =
        provider === "TWO_CAN" &&
        Boolean(deliveryOptions?.telegramBotId) &&
        ((exchange.qrPaymentProviderScope as QrPaymentProviderScope) ||
          deliveryOptions?.qrPaymentProviderScope) === "admin";
      if (useDedicatedQrIdentity && !deliveryOptions?.multiflowKycUserId) {
        throw new BadRequestException(
          "Для QR-бота не задан специальный пользователь Didit для 2can",
        );
      }
      const providerIdentityUserId = useDedicatedQrIdentity
        ? deliveryOptions!.multiflowKycUserId!
        : exchange.user.id;
      const providerIdentity =
        providerIdentityUserId === exchange.user.id
          ? exchange.user
          : await this.prisma.user.findUnique({
              where: { id: providerIdentityUserId },
            });

      if (!providerIdentity) {
        throw new BadRequestException(
          "Не найден специальный пользователь для создания QR",
        );
      }
      if (
        useDedicatedQrIdentity &&
        providerIdentity.startVerify !== START_VERIFY.SUCCESS
      ) {
        throw new BadRequestException(
          "Специальный пользователь для создания QR не прошёл верификацию",
        );
      }

      const payerPhone = this.normalizeTwoCanPhone(exchange.phone);
      if (provider === "TWO_CAN" && !payerPhone) {
        throw new BadRequestException(
          "Для создания QR через 2can нужен номер телефона плательщика",
        );
      }

      console.info("[rub-payment] QR provider request", {
        exchangeId,
        paymentId,
        provider,
        amount,
        source,
        externalId: exchange.externalId,
      });
      providerPayment = await this.rubPaymentProvider.createPayment({
        externalId: exchange.externalId,
        amount,
        currency: exchange.fromCurrency,
        callbackUrl,
        description: exchange.wallet,
        customer: {
          id: providerIdentity.id,
          externalId: providerIdentity.telegramId || providerIdentity.id,
          firstName: providerIdentity.firstName,
          lastName: providerIdentity.lastName,
          email: providerIdentity.email,
          phone: provider === "TWO_CAN" ? payerPhone : providerIdentity.phone,
          address: providerIdentity.address,
          idNumber: providerIdentity.passport,
        },
        multiflowKyc,
        rateSource,
        provider,
        rubPaymentEnv: useExternalSbpPaymentEnv
          ? this.rubPaymentProvider.getExternalSbpBusinessEnv()
          : useCustomRubPaymentEnv
            ? deliveryOptions?.rubPaymentEnv
            : undefined,
      });
      console.info("[rub-payment] QR provider response", {
        exchangeId,
        paymentId,
        provider,
        providerPaymentId: providerPayment.providerPaymentId,
        hasPaymentUrl: Boolean(providerPayment.paymentUrl),
        hasQrUrl: Boolean(providerPayment.qrUrl),
        status: providerPayment.status,
      });
    } catch (error) {
      console.error("[rub-payment] QR provider request failed", {
        exchangeId,
        paymentId,
        provider,
        source: this.getRubQrCreationSource(deliveryOptions),
        message: error instanceof Error ? error.message : String(error),
      });
      await this.markPaymentInitErrorSafe(exchangeId, paymentId, error);

      if (error instanceof HttpException) {
        throw error;
      }

      throw new BadRequestException("Failed to create RUB payment");
    }

    const updatedPayment = await this.prisma.payment.update({
      where: { id: paymentId },
      data: {
        provider: providerPayment.provider,
        paymentId: providerPayment.providerPaymentId,
        providerPaymentId: providerPayment.providerPaymentId,
        paymentUrl: providerPayment.paymentUrl,
        qrUrl: providerPayment.qrUrl,
        callbackUrl,
        providerPayload: this.toJsonInput({
          ...providerPayment.raw,
          rateSource,
          ...(deliveryOptions?.externalPaymentServiceId
            ? {
                externalPaymentServiceId:
                  deliveryOptions.externalPaymentServiceId,
              }
            : {}),
          ...(deliveryOptions?.externalPaymentCostPercent !== undefined
            ? {
                externalPaymentCostPercent:
                  deliveryOptions.externalPaymentCostPercent,
              }
            : {}),
          ...(deliveryOptions?.externalPaymentMarginPercent !== undefined
            ? {
                externalPaymentMarginPercent:
                  deliveryOptions.externalPaymentMarginPercent,
              }
            : {}),
        }),
        statusPayment: STATUS_EXCHANGE.WAIT_BANK,
      },
      include: { exchange: true },
    });
    const updatedExchange = await this.prisma.exchange.update({
      where: { id: exchangeId },
      data: { statusExchange: STATUS_EXCHANGE.WAIT_BANK },
    });

    if (!deliveryOptions?.suppressNotifications) {
      await this.notification.exchangePaymentCreated(
        updatedExchange,
        updatedPayment,
        {
          paymentCurrency: CURRENCIES.RUB,
          paymentUrl: providerPayment.paymentUrl,
          qrUrl: providerPayment.qrUrl,
          qrCookie: providerPayment.qrCookie,
        },
      );
    }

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
  }

  private async loadMultiflowKycForQr(input: {
    exchangeId: string;
    paymentId: string;
    userId: string;
    source: string;
  }) {
    console.info("[rub-payment:multiflow] Didit KYC requested for QR", input);
    const kyc = await this.diditVerification.getVerifiedKycForPayment(
      input.userId,
    );
    console.info("[rub-payment:multiflow] Didit KYC prepared for QR", {
      ...input,
      hasFullName: Boolean(kyc.fullName),
      hasPhone: Boolean(kyc.phone),
      document: {
        filename: kyc.document.filename,
        bytes: kyc.document.buffer.length,
      },
      selfie: {
        filename: kyc.selfie.filename,
        bytes: kyc.selfie.buffer.length,
      },
    });
    return kyc;
  }

  private getRubQrCreationSource(deliveryOptions?: ExchangeDeliveryOptions) {
    if (deliveryOptions?.telegramBotId) return "telegram-qr-bot";
    if (deliveryOptions?.externalPaymentServiceId) return "external-payment";
    return "mini-app";
  }

  private async markPaymentInitErrorSafe(
    exchangeId: string,
    paymentId: string,
    sourceError: unknown,
  ) {
    try {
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
    } catch (error) {
      console.error("[exchange] mark QR init error failed", {
        exchangeId,
        paymentId,
        sourceMessage:
          sourceError instanceof Error
            ? sourceError.message
            : String(sourceError),
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  async syncExternalPaymentStatus(paymentId: string, status: STATUS_EXCHANGE) {
    const invoice = await this.prisma.externalPaymentInvoice.findUnique({
      where: { paymentId },
      include: { service: true },
    });

    if (!invoice) {
      return;
    }

    const externalStatus = this.toExternalPaymentStatus(status);
    const payment = this.prisma.payment.findUnique
      ? await this.prisma.payment.findUnique({
          where: { id: paymentId },
          select: {
            payerName: true,
            responseAmount: true,
            responseCurrency: true,
          },
        })
      : null;
    await this.prisma.externalPaymentInvoice.update({
      where: { id: invoice.id },
      data: {
        status: externalStatus,
        ...(payment?.payerName ? { payerName: payment.payerName } : {}),
        ...(payment?.responseAmount !== null &&
        payment?.responseAmount !== undefined
          ? { responseAmount: payment.responseAmount }
          : {}),
        ...(payment?.responseCurrency
          ? { responseCurrency: payment.responseCurrency }
          : {}),
      },
    });

    await this.notification
      .externalPaymentChannelStatus(paymentId, status)
      .catch((error) => {
        console.error("[external-payments:telegram] status delivery failed", {
          invoiceId: invoice.id,
          paymentId,
          status,
          message: error instanceof Error ? error.message : String(error),
        });
      });

    if (invoice.service.type !== "DIGISELLER") {
      return;
    }

    if (
      invoice.status === externalStatus &&
      invoice.lastStatusSentAt &&
      invoice.lastStatusSendError === null
    ) {
      return;
    }

    if (!invoice.service.isActive) {
      return;
    }

    const secret = this.secretCrypto.decrypt(invoice.service.secret);

    if (!secret) {
      await this.prisma.externalPaymentInvoice.update({
        where: { id: invoice.id },
        data: { lastStatusSendError: "Digiseller secret is empty" },
      });
      return;
    }

    const payload = {
      invoice_id: invoice.invoiceId,
      amount: this.formatExternalPaymentAmount(invoice.amount),
      currency: invoice.currency,
      status: this.toDigisellerStatus(externalStatus),
    };
    const signature = signDigisellerPayload(payload, secret);

    try {
      await axios.get("https://oplata.info/callback/api", {
        params: { ...payload, signature },
        timeout: 15000,
      });

      await this.prisma.externalPaymentInvoice.update({
        where: { id: invoice.id },
        data: {
          lastStatusSentAt: new Date(),
          lastStatusSendError: null,
        },
      });
    } catch (error) {
      const message = axios.isAxiosError(error)
        ? JSON.stringify(error.response?.data || error.message)
        : error instanceof Error
          ? error.message
          : String(error);

      await this.prisma.externalPaymentInvoice.update({
        where: { id: invoice.id },
        data: { lastStatusSendError: message },
      });

      console.error("[external-payments:digiseller] status callback failed", {
        invoiceId: invoice.invoiceId,
        paymentId,
        status: payload.status,
        message,
      });
    }
  }

  private toExternalPaymentStatus(status: STATUS_EXCHANGE) {
    const map: Partial<Record<STATUS_EXCHANGE, EXTERNAL_PAYMENT_STATUS>> = {
      [STATUS_EXCHANGE.OK]: EXTERNAL_PAYMENT_STATUS.PAID,
      [STATUS_EXCHANGE.CANCELED]: EXTERNAL_PAYMENT_STATUS.CANCELED,
      [STATUS_EXCHANGE.REFUNDED]: EXTERNAL_PAYMENT_STATUS.REFUNDED,
      [STATUS_EXCHANGE.ERROR_ANTIFRAUD]: EXTERNAL_PAYMENT_STATUS.ERROR,
      [STATUS_EXCHANGE.ERROR_BANK]: EXTERNAL_PAYMENT_STATUS.ERROR,
      [STATUS_EXCHANGE.ERROR_INIT]: EXTERNAL_PAYMENT_STATUS.ERROR,
      [STATUS_EXCHANGE.TIMEOUT]: EXTERNAL_PAYMENT_STATUS.ERROR,
    };

    return map[status] || EXTERNAL_PAYMENT_STATUS.WAIT;
  }

  private toDigisellerStatus(status: EXTERNAL_PAYMENT_STATUS) {
    const map: Record<EXTERNAL_PAYMENT_STATUS, string> = {
      WAIT: "wait",
      PAID: "paid",
      CANCELED: "canceled",
      REFUNDED: "refunded",
      ERROR: "error",
    };

    return map[status] || "wait";
  }

  private formatExternalPaymentAmount(value: number) {
    return Number(value || 0).toFixed(2);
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

  private firstStringFromSources(
    sources: Array<PaymentCallbackBody | null | undefined>,
    keys: string[],
  ) {
    for (const key of keys) {
      const [parent, child] = key.split(".");
      for (const source of sources) {
        if (!source) continue;
        const value = child
          ? this.getObject(source, parent)?.[child]
          : source[parent];
        if (typeof value === "string" && value.trim()) return value;
        if (typeof value === "number") return String(value);
      }
    }
    return undefined;
  }

  private async getMultiflowIdentityForPayment(
    payment: {
      id: string;
      providerPayload: Prisma.JsonValue | null;
      userId: string;
    },
    payerName?: string,
  ) {
    const payload = payment.providerPayload;
    const providerPayload =
      payload && typeof payload === "object" && !Array.isArray(payload)
        ? (payload as Record<string, unknown>)
        : {};
    const userId = this.findClientExternalId(providerPayload);

    if (!userId) {
      console.warn(
        "[multiflow:webhook] payment has no persisted KYC reference",
        {
          payerNamePresent: Boolean(payerName),
        },
      );
      return undefined;
    }
    const identity =
      await this.diditVerification.getVerifiedKycIdentity(userId);
    if (!identity) {
      console.warn("[multiflow:webhook] KYC identity unavailable", {
        paymentId: payment.id,
        payerNamePresent: Boolean(payerName),
      });
    }
    return identity || undefined;
  }

  private findClientExternalId(value: unknown): string | undefined {
    if (!value || typeof value !== "object" || Array.isArray(value))
      return undefined;
    const object = value as Record<string, unknown>;
    for (const key of ["clientExternalId", "client_external_id"]) {
      if (typeof object[key] === "string" && object[key].trim())
        return object[key];
    }
    for (const child of Object.values(object)) {
      const found = this.findClientExternalId(child);
      if (found) return found;
    }
    return undefined;
  }

  private asObject(value: unknown): Record<string, unknown> | undefined {
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined;
  }

  private getPaymentCallbackPayload(body: PaymentCallbackBody) {
    const directItem = this.getFirstObject(body, "items");

    if (directItem) {
      return directItem;
    }

    const nestedPayload =
      this.getObject(body, "transaction") ||
      this.getObject(body, "value") ||
      this.getObject(body, "payment") ||
      this.getObject(body, "data") ||
      this.getObject(body, "payload");

    if (!nestedPayload) {
      return body;
    }

    return this.getFirstObject(nestedPayload, "items") || nestedPayload;
  }

  private getObject(source: PaymentCallbackBody, key: string) {
    const value = source[key];

    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as PaymentCallbackBody)
      : null;
  }

  private getFirstObject(source: PaymentCallbackBody, key: string) {
    const value = source[key];
    const item = Array.isArray(value) ? value[0] : null;

    return item && typeof item === "object" && !Array.isArray(item)
      ? (item as PaymentCallbackBody)
      : null;
  }

  private toJsonInput(value: unknown): Prisma.InputJsonValue {
    return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
  }

  private normalizePaginationValue(
    value: number | undefined,
    fallback: number,
  ) {
    const numberValue = Number(value);

    if (!Number.isFinite(numberValue) || numberValue <= 0) {
      return fallback;
    }

    return Math.floor(numberValue);
  }
}
