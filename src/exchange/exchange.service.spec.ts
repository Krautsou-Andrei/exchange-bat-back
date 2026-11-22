import { EXTERNAL_PAYMENT_STATUS, STATUS_EXCHANGE } from "@prisma/client";

jest.mock("uuid", () => ({ v4: () => "test-uuid" }));

import { ExchangeService } from "./exchange.service";

describe("ExchangeService external payment status reconciliation", () => {
  it("refreshes a missing name from Didit before creating an exchange", async () => {
    const user = {
      id: "user-id",
      firstName: null,
      lastName: null,
      diditSessionId: "didit-session-id",
      startVerify: "SUCCESS",
      telegramLanguage: "ru",
    };
    const refreshedUser = {
      ...user,
      firstName: "Ксения",
      lastName: "Игоревна",
    };
    const exchange = { id: "exchange-id" };
    const payment = { id: "payment-id" };
    const transaction = {
      exchange: {
        create: jest.fn().mockResolvedValue(exchange),
        update: jest.fn().mockResolvedValue(exchange),
      },
      payment: { create: jest.fn().mockResolvedValue(payment) },
    };
    const prisma = {
      user: { findUnique: jest.fn().mockResolvedValue(user) },
      $transaction: jest.fn((callback) => callback(transaction)),
    };
    const notification = {
      getWorkingHoursStatus: jest
        .fn()
        .mockResolvedValue({ isOffHours: false }),
      exchangeCreated: jest.fn().mockResolvedValue(undefined),
    };
    const diditVerification = {
      syncUser: jest.fn().mockResolvedValue({ data: refreshedUser }),
    };
    const service = new ExchangeService(
      prisma as never,
      { getRates: jest.fn().mockResolvedValue([{ minAmount: 0 }]) } as never,
      {} as never,
      notification as never,
      {} as never,
      {} as never,
      diditVerification as never,
    );

    await service.create(
      "user-id",
      {
        fromCurrency: "RUB",
        toCurrency: "THB",
        fromAmount: 1500,
        toAmount: 5700,
        rate: "2.62/1",
      } as never,
    );

    expect(diditVerification.syncUser).toHaveBeenCalledWith(user);
    expect(notification.exchangeCreated).toHaveBeenCalledWith(
      exchange,
      payment,
      refreshedUser,
      expect.anything(),
    );
  });

  it("recognizes ArbiPay provider_name as received payer identity", async () => {
    const payment = {
      id: "payment-id",
      externalId: "order-id",
      paymentId: "provider-id",
      providerPaymentId: "provider-id",
      provider: "arbipay",
      userId: "user-id",
      exchangeId: "exchange-id",
      statusPayment: STATUS_EXCHANGE.WAIT_BANK,
      exchange: { id: "exchange-id" },
    };
    const updatedPayment = {
      ...payment,
      statusPayment: STATUS_EXCHANGE.PAYMENT_RECEIVED_WITH_PAYER_DATA,
      callbackPayload: { payment_status: "SUCCESS" },
      exchange: payment.exchange,
    };
    const prisma = {
      payment: {
        findFirst: jest.fn().mockResolvedValue(payment),
        findMany: jest.fn().mockResolvedValue([]),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findUniqueOrThrow: jest.fn().mockResolvedValue(updatedPayment),
      },
      exchange: {
        update: jest.fn().mockResolvedValue({
          ...payment.exchange,
          statusExchange: STATUS_EXCHANGE.PAYMENT_RECEIVED_WITH_PAYER_DATA,
        }),
      },
      externalPaymentInvoice: { findUnique: jest.fn().mockResolvedValue(null) },
    };
    const notification = {
      paymentManualReviewRequired: jest.fn().mockResolvedValue(undefined),
      externalPaymentChannelStatus: jest.fn().mockResolvedValue(undefined),
    };
    const service = new ExchangeService(
      prisma as never,
      {} as never,
      {} as never,
      notification as never,
      { processReferralPayment: jest.fn() } as never,
      {} as never,
      {} as never,
    );

    await expect(
      service.handlePaymentCallback({
        metadata: { order_id: "order-id" },
        payment_status: "SUCCESS",
        payer: { provider_name: "Ivan Petrov" },
      }),
    ).resolves.toMatchObject({
      manualReview: true,
      status: STATUS_EXCHANGE.PAYMENT_RECEIVED_WITH_PAYER_DATA,
    });

    expect(prisma.payment.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          statusPayment: STATUS_EXCHANGE.PAYMENT_RECEIVED_WITH_PAYER_DATA,
        }),
      }),
    );
    expect(notification.paymentManualReviewRequired).toHaveBeenCalledTimes(1);
  });

  it("checks payer data immediately after payment receipt and then every 30 seconds", async () => {
    jest.useFakeTimers();
    const payment = {
      id: "payment-id",
      externalId: "order-id",
      paymentId: "provider-id",
      providerPaymentId: "provider-id",
      provider: "arbipay",
      userId: "user-id",
      exchangeId: "exchange-id",
      statusPayment: STATUS_EXCHANGE.WAIT_BANK,
      exchange: { id: "exchange-id" },
    };
    const updatedPayment = {
      ...payment,
      statusPayment: STATUS_EXCHANGE.PAYMENT_RECEIVED_NO_PAYER_DATA,
      callbackPayload: { payment_status: "SUCCESS" },
      exchange: payment.exchange,
    };
    const prisma = {
      payment: {
        findFirst: jest.fn().mockResolvedValue(payment),
        findMany: jest.fn().mockResolvedValue([
          {
            id: payment.id,
            provider: payment.provider,
            callbackPayload: updatedPayment.callbackPayload,
          },
        ]),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findUniqueOrThrow: jest.fn().mockResolvedValue(updatedPayment),
      },
      exchange: {
        update: jest.fn().mockResolvedValue({
          ...payment.exchange,
          statusExchange: STATUS_EXCHANGE.PAYMENT_RECEIVED_NO_PAYER_DATA,
        }),
      },
      externalPaymentInvoice: { findUnique: jest.fn().mockResolvedValue(null) },
    };
    const service = new ExchangeService(
      prisma as never,
      {} as never,
      {} as never,
      {
        paymentManualReviewRequired: jest.fn().mockResolvedValue(undefined),
        externalPaymentChannelStatus: jest.fn().mockResolvedValue(undefined),
      } as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const refresh = jest
      .spyOn(service, "refreshManualProviderPaymentDetails")
      .mockResolvedValue(updatedPayment as never);

    try {
      await service.handlePaymentCallback({
        metadata: { order_id: "order-id" },
        payment_status: "SUCCESS",
      });
      await jest.advanceTimersByTimeAsync(1);
      expect(refresh).toHaveBeenCalledWith(payment.id);

      await jest.advanceTimersByTimeAsync(30_000);
      expect(refresh).toHaveBeenCalledTimes(2);
    } finally {
      (service as any).stopHeldPayerPolling();
      jest.useRealTimers();
    }
  });

  it("updates the existing manual-review message for a duplicate provider callback", async () => {
    const payment = {
      id: "payment-id",
      externalId: "order-id",
      paymentId: "provider-id",
      providerPaymentId: "provider-id",
      provider: "arbipay",
      userId: "user-id",
      exchangeId: "exchange-id",
      statusPayment: STATUS_EXCHANGE.PAYMENT_RECEIVED_NO_PAYER_DATA,
      callbackPayload: { payer: { declared_name: null } },
      exchange: { id: "exchange-id" },
    };
    const duplicate = { ...payment };
    const prisma = {
      payment: {
        updateMany: jest
          .fn()
          .mockResolvedValueOnce({ count: 0 })
          .mockResolvedValueOnce({ count: 0 }),
        update: jest.fn().mockResolvedValue(duplicate),
        findMany: jest.fn().mockResolvedValue([]),
      },
      externalPaymentInvoice: { findUnique: jest.fn().mockResolvedValue(null) },
    };
    const notification = {
      paymentManualReviewRequired: jest.fn(),
      updatePaymentManualReviewMessages: jest.fn().mockResolvedValue(undefined),
      externalPaymentChannelStatus: jest.fn().mockResolvedValue(undefined),
    };
    const service = new ExchangeService(
      prisma as never,
      {} as never,
      {} as never,
      notification as never,
      { processReferralPayment: jest.fn() } as never,
      {} as never,
      {} as never,
    );

    await expect(
      service.moveProviderPaymentToManualReview(payment, {
        payer: { declared_name: null },
      }),
    ).resolves.toMatchObject({ duplicate: true });

    expect(notification.paymentManualReviewRequired).not.toHaveBeenCalled();
    expect(notification.updatePaymentManualReviewMessages).toHaveBeenCalledWith(
      expect.objectContaining({ id: payment.id }),
      "review",
    );
  });

  it("promotes a no-payer payment when a later callback includes payer data", async () => {
    const payment = {
      id: "payment-id",
      externalId: "order-id",
      paymentId: "provider-id",
      providerPaymentId: "provider-id",
      provider: "arbipay",
      userId: "user-id",
      exchangeId: "exchange-id",
      statusPayment: STATUS_EXCHANGE.PAYMENT_RECEIVED_NO_PAYER_DATA,
      callbackPayload: { payer: { declared_name: null } },
      exchange: { id: "exchange-id" },
    };
    const duplicate = {
      ...payment,
      statusPayment: STATUS_EXCHANGE.PAYMENT_RECEIVED_WITH_PAYER_DATA,
      callbackPayload: {
        ...payment.callbackPayload,
        latestCallback: { payer: { declared_name: "Ivan Petrov" } },
      },
    };
    const prisma = {
      payment: {
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        update: jest.fn().mockResolvedValue(duplicate),
      },
      exchange: { update: jest.fn().mockResolvedValue(duplicate.exchange) },
      externalPaymentInvoice: { findUnique: jest.fn().mockResolvedValue(null) },
    };
    const notification = {
      updatePaymentManualReviewMessages: jest.fn().mockResolvedValue(undefined),
      externalPaymentChannelStatus: jest.fn().mockResolvedValue(undefined),
    };
    const service = new ExchangeService(
      prisma as never,
      {} as never,
      {} as never,
      notification as never,
      {} as never,
      {} as never,
      {} as never,
    );

    await expect(
      service.moveProviderPaymentToManualReview(payment, {
        payer: { declared_name: "Ivan Petrov" },
      }),
    ).resolves.toMatchObject({
      duplicate: true,
      status: STATUS_EXCHANGE.PAYMENT_RECEIVED_WITH_PAYER_DATA,
    });

    expect(prisma.payment.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          statusPayment: STATUS_EXCHANGE.PAYMENT_RECEIVED_WITH_PAYER_DATA,
        }),
      }),
    );
    expect(prisma.exchange.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          statusExchange: STATUS_EXCHANGE.PAYMENT_RECEIVED_WITH_PAYER_DATA,
        },
      }),
    );
  });

  it("does not lose payer data when an older callback arrives later", async () => {
    const payment = {
      id: "payment-id",
      externalId: "order-id",
      paymentId: "provider-id",
      providerPaymentId: "provider-id",
      provider: "arbipay",
      userId: "user-id",
      exchangeId: "exchange-id",
      statusPayment: STATUS_EXCHANGE.PAYMENT_RECEIVED_WITH_PAYER_DATA,
      callbackPayload: {
        latestCallback: { payer: { declared_name: "Ivan Petrov" } },
      },
      exchange: { id: "exchange-id" },
    };
    const duplicate = { ...payment };
    const prisma = {
      payment: {
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        update: jest.fn().mockResolvedValue(duplicate),
      },
      externalPaymentInvoice: { findUnique: jest.fn().mockResolvedValue(null) },
    };
    const notification = {
      updatePaymentManualReviewMessages: jest.fn().mockResolvedValue(undefined),
      externalPaymentChannelStatus: jest.fn().mockResolvedValue(undefined),
    };
    const service = new ExchangeService(
      prisma as never,
      {} as never,
      {} as never,
      notification as never,
      {} as never,
      {} as never,
      {} as never,
    );

    await expect(
      service.moveProviderPaymentToManualReview(payment, {
        payer: { declared_name: null },
      }),
    ).resolves.toMatchObject({
      duplicate: true,
      status: STATUS_EXCHANGE.PAYMENT_RECEIVED_WITH_PAYER_DATA,
    });

    expect(prisma.payment.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          callbackPayload: expect.objectContaining({
            previousCallback: { payer: { declared_name: "Ivan Petrov" } },
          }),
        }),
      }),
    );
  });

  it("marks a held provider payment as paid only after explicit confirmation", async () => {
    const payment = {
      id: "payment-id",
      externalId: "order-id",
      provider: "doverkapay",
      userId: "user-id",
      exchangeId: "exchange-id",
      statusPayment: STATUS_EXCHANGE.PAYMENT_RECEIVED_WITH_PAYER_DATA,
      callbackPayload: { payer_name: "Bank payer" },
      exchange: { id: "exchange-id" },
    };
    const updatedPayment = {
      ...payment,
      statusPayment: STATUS_EXCHANGE.OK,
    };
    const prisma = {
      payment: {
        findUnique: jest.fn().mockResolvedValue(payment),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findUniqueOrThrow: jest.fn().mockResolvedValue(updatedPayment),
      },
      exchange: {
        update: jest.fn().mockResolvedValue({
          ...payment.exchange,
          statusExchange: STATUS_EXCHANGE.OK,
        }),
      },
      externalPaymentInvoice: { findUnique: jest.fn().mockResolvedValue(null) },
    };
    const notification = {
      updatePaymentByStatus: jest.fn(),
      updatePaymentManualReviewMessages: jest.fn(),
      externalPaymentChannelStatus: jest.fn().mockResolvedValue(undefined),
    };
    const service = new ExchangeService(
      prisma as never,
      {} as never,
      {} as never,
      notification as never,
      { processReferralPayment: jest.fn() } as never,
      {} as never,
      {} as never,
    );

    await service.confirmManualProviderPayment(payment.id);

    expect(prisma.payment.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { statusPayment: STATUS_EXCHANGE.OK },
      }),
    );
    expect(notification.updatePaymentByStatus).toHaveBeenCalledWith(
      expect.anything(),
      STATUS_EXCHANGE.OK,
      {
        userIds: [payment.userId],
        suppressBotExchangeStatusMessage: true,
      },
    );
  });

  it("treats repeated manual confirmation as an already completed payment", async () => {
    const payment = {
      id: "payment-id",
      provider: "arbipay",
      statusPayment: STATUS_EXCHANGE.OK,
      exchange: { id: "exchange-id" },
    };
    const prisma = {
      payment: { findUnique: jest.fn().mockResolvedValue(payment) },
    };
    const service = new ExchangeService(
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    await expect(
      service.confirmManualProviderPayment(payment.id),
    ).resolves.toBe(payment);
  });

  it("moves an ArbiPay payment to payer-data-received after bank data arrives", async () => {
    const payment = {
      id: "payment-id",
      externalId: "order-id",
      paymentId: "provider-id",
      providerPaymentId: "provider-id",
      provider: "arbipay",
      userId: "user-id",
      exchangeId: "exchange-id",
      statusPayment: STATUS_EXCHANGE.PAYMENT_RECEIVED_NO_PAYER_DATA,
      callbackPayload: { payer: { declared_name: null } },
      exchange: { id: "exchange-id" },
    };
    const provider = {
      getArbipayPaymentStatus: jest.fn().mockResolvedValue({
        id: "provider-id",
        providerPaymentId: "provider-id",
        raw: { payer: { declared_name: "Updated payer name" } },
      }),
    };
    const updatedPayment = {
      ...payment,
      statusPayment: STATUS_EXCHANGE.PAYMENT_RECEIVED_WITH_PAYER_DATA,
      callbackPayload: {
        payer: { declared_name: "Old name" },
        latestCallback: { payer: { declared_name: "Updated payer name" } },
      },
    };
    const prisma = {
      payment: {
        findUnique: jest.fn().mockResolvedValue(payment),
        update: jest.fn().mockResolvedValue(updatedPayment),
      },
      exchange: { update: jest.fn() },
      externalPaymentInvoice: { findUnique: jest.fn().mockResolvedValue(null) },
    };
    const service = new ExchangeService(
      prisma as never,
      {} as never,
      provider as never,
      {
        updatePaymentManualReviewMessages: jest.fn(),
        externalPaymentChannelStatus: jest.fn().mockResolvedValue(undefined),
      } as never,
      { processReferralPayment: jest.fn() } as never,
      {} as never,
      {} as never,
    );

    await expect(
      service.refreshManualProviderPaymentDetails(payment.id),
    ).resolves.toEqual(updatedPayment);

    expect(provider.getArbipayPaymentStatus).toHaveBeenCalledWith(
      "provider-id",
    );
    expect(prisma.payment.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          payerName: "Updated payer name",
          callbackPayload: expect.objectContaining({
            latestCallback: { payer: { declared_name: "Updated payer name" } },
          }),
        }),
      }),
    );
  });

  it("reads ArbiPay declared_name from the provider response", async () => {
    const service = new ExchangeService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    expect(
      service.hasManualProviderPayerIdentity("arbipay", {
        payment_status: "SUCCESS",
        payer: { declared_name: "Иван Петров", provider_name: null },
      }),
    ).toBe(true);
  });

  it("stores DoverkaPay payer and response amount/currency after polling", async () => {
    const payment = {
      id: "payment-id",
      externalId: "order-id",
      paymentId: "492626",
      providerPaymentId: "492626",
      provider: "doverkapay",
      userId: "user-id",
      exchangeId: "exchange-id",
      statusPayment: STATUS_EXCHANGE.PAYMENT_RECEIVED_NO_PAYER_DATA,
      callbackPayload: { payer_name: null },
      exchange: { id: "exchange-id" },
    };
    const updatedPayment = {
      ...payment,
      statusPayment: STATUS_EXCHANGE.PAYMENT_RECEIVED_WITH_PAYER_DATA,
      payerName: "Иван Петров",
      responseAmount: 125.5,
      responseCurrency: "USDT",
      callbackPayload: {
        latestCallback: {
          payer_name: "Иван Петров",
          amount_to: "125.50",
          currency_symbol: "USDT",
        },
      },
    };
    const provider = {
      getDoverkaPayPaymentStatus: jest.fn().mockResolvedValue({
        raw: {
          payer_name: "Иван Петров",
          amount_to: "125.50",
          currency_symbol: "USDT",
        },
      }),
    };
    const prisma = {
      payment: {
        findUnique: jest.fn().mockResolvedValue(payment),
        update: jest.fn().mockResolvedValue(updatedPayment),
      },
      exchange: { update: jest.fn().mockResolvedValue(payment.exchange) },
      externalPaymentInvoice: { findUnique: jest.fn().mockResolvedValue(null) },
    };
    const notification = {
      updatePaymentManualReviewMessages: jest.fn().mockResolvedValue(undefined),
      externalPaymentChannelStatus: jest.fn().mockResolvedValue(undefined),
    };
    const service = new ExchangeService(
      prisma as never,
      {} as never,
      provider as never,
      notification as never,
      {} as never,
      {} as never,
      {} as never,
    );

    await service.refreshManualProviderPaymentDetails(payment.id);

    expect(provider.getDoverkaPayPaymentStatus).toHaveBeenCalledWith(
      "order-id",
    );

    expect(prisma.payment.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          payerName: "Иван Петров",
          responseAmount: 125.5,
          responseCurrency: "USDT",
        }),
      }),
    );
    expect(notification.updatePaymentManualReviewMessages).toHaveBeenCalledWith(
      updatedPayment,
      "review",
    );
  });

  it("does not confirm a payment before the bank returns payer name", async () => {
    const payment = {
      id: "payment-id",
      externalId: "order-id",
      provider: "doverkapay",
      userId: "user-id",
      exchangeId: "exchange-id",
      statusPayment: STATUS_EXCHANGE.PAYMENT_RECEIVED_NO_PAYER_DATA,
      callbackPayload: { payer_name: null },
      exchange: { id: "exchange-id" },
    };
    const prisma = {
      payment: { findUnique: jest.fn().mockResolvedValue(payment) },
    };
    const service = new ExchangeService(
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    await expect(
      service.confirmManualProviderPayment(payment.id),
    ).rejects.toThrow("Payment is not awaiting manual review");
  });

  it("rejects a 2can QR without the payer phone before calling the provider", async () => {
    const rubPaymentProvider = {
      getCallbackUrl: jest
        .fn()
        .mockResolvedValue("https://example.test/callback"),
      createPayment: jest.fn(),
    };
    const exchange = {
      id: "exchange-id",
      externalId: "external-id",
      wallet: null,
      qrPaymentProviderScope: "staff",
      user: {
        id: "user-id",
        telegramId: "telegram-id",
        firstName: "First",
        lastName: "Last",
        email: null,
        phone: null,
        address: null,
        passport: null,
      },
    };
    const prisma = {
      exchange: { findUniqueOrThrow: jest.fn().mockResolvedValue(exchange) },
    };
    const service = new ExchangeService(
      prisma as never,
      {} as never,
      rubPaymentProvider as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    (service as any).markPaymentInitErrorSafe = jest.fn();

    await expect(
      (service as any).createRubPayment("exchange-id", "payment-id", 1000, {
        rubPaymentProvider: "TWO_CAN",
        rubPaymentRateSource: "RAPIRA",
      }),
    ).rejects.toThrow(
      "Для создания QR через 2can нужен номер телефона плательщика",
    );

    expect(rubPaymentProvider.createPayment).not.toHaveBeenCalled();
  });

  it("falls back to the 2can status check after a failed webhook", async () => {
    const payment = {
      id: "payment-id",
      externalId: "order-id",
      providerPaymentId: "2can-uid",
    };
    const prisma = {
      payment: { findFirst: jest.fn().mockResolvedValue(payment) },
    };
    const service = new ExchangeService(
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const refresh = jest
      .spyOn(service, "refreshExternalPaymentStatus")
      .mockResolvedValue(STATUS_EXCHANGE.OK);

    await expect(
      service.recoverTwoCanWebhook({
        transaction: { uid: "2can-uid", tracking_id: "order-id" },
      }),
    ).resolves.toMatchObject({
      success: true,
      recovered: true,
      status: STATUS_EXCHANGE.OK,
      paymentId: payment.id,
    });
    expect(prisma.payment.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ provider: "2can" }),
      }),
    );
    expect(refresh).toHaveBeenCalledWith(payment.id);
  });

  it("updates the API invoice when the provider webhook updates Payment", async () => {
    const payment = {
      id: "payment-id",
      externalId: "external-payment-id",
      paymentId: "old-provider-id",
      providerPaymentId: "old-provider-id",
      userId: "user-id",
      exchangeId: "exchange-id",
      exchange: { id: "exchange-id" },
    };
    const updatedPayment = {
      ...payment,
      paymentId: "provider-payment-id",
      providerPaymentId: "provider-payment-id",
      statusPayment: STATUS_EXCHANGE.OK,
    };
    const invoice = {
      id: "invoice-id",
      paymentId: payment.id,
      status: EXTERNAL_PAYMENT_STATUS.WAIT,
      service: { type: "API", isActive: true, secret: "encrypted" },
    };
    const prisma = {
      payment: {
        findFirst: jest.fn().mockResolvedValue(payment),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        findUniqueOrThrow: jest.fn().mockResolvedValue(updatedPayment),
      },
      exchange: {
        update: jest.fn().mockResolvedValue({ id: payment.exchangeId }),
      },
      externalPaymentInvoice: {
        findUnique: jest.fn().mockResolvedValue(invoice),
        update: jest.fn().mockResolvedValue({
          ...invoice,
          status: EXTERNAL_PAYMENT_STATUS.PAID,
        }),
      },
    };
    const notification = {
      updatePaymentByStatus: jest.fn().mockResolvedValue(undefined),
      externalPaymentChannelStatus: jest.fn().mockResolvedValue(undefined),
    };
    const service = new ExchangeService(
      prisma as never,
      {} as never,
      {} as never,
      notification as never,
      { processReferralPayment: jest.fn() } as never,
      {} as never,
      {} as never,
    );

    await service.handlePaymentCallback({
      externalPaymentId: payment.externalId,
      providerPaymentId: "provider-payment-id",
      status: "PAID",
    });

    expect(prisma.externalPaymentInvoice.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: invoice.id },
        data: expect.objectContaining({ status: EXTERNAL_PAYMENT_STATUS.PAID }),
      }),
    );
  });

  it("repairs a stale API invoice when the provider retries a paid callback", async () => {
    const payment = {
      id: "payment-id",
      externalId: "external-payment-id",
      paymentId: "provider-payment-id",
      providerPaymentId: "provider-payment-id",
      userId: "user-id",
      exchangeId: "exchange-id",
      statusPayment: STATUS_EXCHANGE.OK,
      exchange: { id: "exchange-id" },
    };
    const invoice = {
      id: "invoice-id",
      paymentId: payment.id,
      status: EXTERNAL_PAYMENT_STATUS.WAIT,
      service: { type: "API", isActive: true, secret: "encrypted" },
    };
    const prisma = {
      payment: {
        findFirst: jest.fn().mockResolvedValue(payment),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        update: jest.fn().mockResolvedValue(payment),
      },
      externalPaymentInvoice: {
        findUnique: jest.fn().mockResolvedValue(invoice),
        update: jest.fn().mockResolvedValue({
          ...invoice,
          status: EXTERNAL_PAYMENT_STATUS.PAID,
        }),
      },
    };
    const notification = {
      externalPaymentChannelStatus: jest.fn().mockResolvedValue(undefined),
    };
    const service = new ExchangeService(
      prisma as never,
      {} as never,
      {} as never,
      notification as never,
      {} as never,
      {} as never,
      {} as never,
    );

    await service.handlePaymentCallback({
      externalPaymentId: payment.externalId,
      providerPaymentId: payment.providerPaymentId,
      status: "PAID",
    });

    expect(prisma.externalPaymentInvoice.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: invoice.id },
        data: expect.objectContaining({ status: EXTERNAL_PAYMENT_STATUS.PAID }),
      }),
    );
  });
});
