import { ForbiddenException } from "@nestjs/common";
import { EXTERNAL_PAYMENT_STATUS, STATUS_EXCHANGE } from "@prisma/client";
import { createHmac } from "crypto";

jest.mock("uuid", () => ({ v4: () => "test-uuid" }));

import { ExternalPaymentsService } from "./external-payments.service";

const partnerSecret = "partner-hmac-secret";
const path = "/api/partner/payments/order-1042";
const timestamp = Math.floor(Date.now() / 1000).toString();

const sign = (signatureTimestamp = timestamp) =>
  createHmac("sha256", partnerSecret)
    .update(["GET", path, "", "", signatureTimestamp, ""].join("\n"))
    .digest("hex");

const calculationPath = "/api/partner/payments/calculate";
const calculationBody = JSON.stringify({
  fromCurrency: "RUB",
  toCurrency: "THB",
  amount: 15000,
  amountCurrency: "RUB",
  receiveMethodId: "receive-atm",
});
const signCalculation = () =>
  createHmac("sha256", partnerSecret)
    .update(
      ["POST", calculationPath, "", calculationBody, timestamp, ""].join("\n"),
    )
    .digest("hex");

const methodsPath = "/api/partner/payments/exchange-methods?type=RECEIVE";
const signMethods = () =>
  createHmac("sha256", partnerSecret)
    .update(
      [
        "GET",
        "/api/partner/payments/exchange-methods",
        "type=RECEIVE",
        "",
        timestamp,
        "",
      ].join("\n"),
    )
    .digest("hex");

const decisionPath = "/api/partner/payments/order-1042/verification-decision";
const decisionIdempotencyKey = "partner-decision-request-1042";
const decisionBody = JSON.stringify({
  decision: "approve",
  decision_id: "partner-decision-1042",
  external_user_id: "customer-78421",
});
const signDecision = () =>
  createHmac("sha256", partnerSecret)
    .update(
      [
        "POST",
        decisionPath,
        "",
        decisionBody,
        timestamp,
        decisionIdempotencyKey,
      ].join("\n"),
    )
    .digest("hex");

describe("ExternalPaymentsService partner API", () => {
  const partner = {
    id: "partner-id",
    apiKey: "partner-api-key",
    secret: "encrypted-secret",
    isActive: true,
    service: {
      id: "service-id",
      title: "Partner API",
      type: "API",
      isActive: true,
    },
  };
  const invoice = {
    id: "invoice-id",
    invoiceId: "idempotency-key",
    amount: 1500,
    currency: "RUB",
    status: EXTERNAL_PAYMENT_STATUS.WAIT,
    description: null,
    standaloneExternalId: "order-1042",
    paymentId: null,
    providerPaymentId: "provider-payment-id",
    paymentUrl: "https://payments.example/pay",
    qrUrl: "https://payments.example/qr",
    returnUrl: null,
    lastStatusSendError: null,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-01T00:00:00.000Z"),
  };
  const transaction = {
    externalPaymentInvoice: { findUnique: jest.fn() },
    externalPaymentPartnerUser: { upsert: jest.fn() },
    payment: { update: jest.fn() },
    exchange: { update: jest.fn() },
  };
  const prisma = {
    $transaction: jest.fn(),
    externalPaymentPartner: { findFirst: jest.fn() },
    externalPaymentInvoice: {
      findFirst: jest.fn(),
      findUniqueOrThrow: jest.fn(),
      update: jest.fn(),
    },
    diditConfig: { upsert: jest.fn() },
    externalPaymentService: { updateMany: jest.fn() },
    payment: { findUnique: jest.fn() },
  };
  const exchangeService = {
    calculate: jest.fn(),
    confirmManualProviderPayment: jest.fn(),
    refreshExternalPaymentStatus: jest.fn(),
  };
  const ratesService = { getExchangeMethods: jest.fn() };
  const rubPaymentProvider = { validateConfiguration: jest.fn() };
  const service = new ExternalPaymentsService(
    prisma as never,
    exchangeService as never,
    ratesService as never,
    rubPaymentProvider as never,
    { decrypt: jest.fn().mockReturnValue(partnerSecret) } as never,
    { toImageSrc: jest.fn((value: string) => value) } as never,
    { renderTemplate: jest.fn() } as never,
    { callbackButton: jest.fn() } as never,
  );
  const request = {
    method: "GET",
    originalUrl: path,
    headers: {},
  } as never;

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.externalPaymentPartner.findFirst.mockResolvedValue(partner);
    prisma.externalPaymentInvoice.findFirst.mockResolvedValue(invoice);
    prisma.payment.findUnique.mockResolvedValue(null);
    prisma.$transaction.mockImplementation((callback) => callback(transaction));
    exchangeService.refreshExternalPaymentStatus.mockResolvedValue(null);
    exchangeService.confirmManualProviderPayment.mockResolvedValue(undefined);
    rubPaymentProvider.validateConfiguration.mockReturnValue(undefined);
  });

  it("returns a partner payment with a valid HMAC and no IP address", async () => {
    const result = await service.getPartnerPayment(
      "order-1042",
      {
        "x-api-key": partner.apiKey,
        "x-timestamp": timestamp,
        "x-signature": sign(),
      },
      request,
    );

    expect(result.data).toMatchObject({
      externalId: "order-1042",
      status: "in_progress",
      qrUrl: invoice.qrUrl,
    });
    expect(prisma.externalPaymentInvoice.findFirst).toHaveBeenCalledWith({
      where: { partnerId: partner.id, standaloneExternalId: "order-1042" },
    });
  });

  it("rejects an invalid HMAC", async () => {
    await expect(
      service.getPartnerPayment(
        "order-1042",
        {
          "x-api-key": partner.apiKey,
          "x-timestamp": timestamp,
          "x-signature": "invalid",
        },
        request,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it("returns the exchange calculation through the signed partner API", async () => {
    const calculation = {
      fromCurrency: "RUB",
      toCurrency: "THB",
      fromAmount: 15000,
      toAmount: 5700,
      rate: "2.62/1",
      rateFromAmount: "2.62",
      rateToAmount: "1",
      rateId: "internal-rate-range-id",
      receiveMethodId: "receive-atm",
      exchangeMinAmount: 1000,
      rounded: true,
      roundingStep: 100,
      range: { id: "internal-rate-range-id" },
    };
    const request = {
      method: "POST",
      originalUrl: calculationPath,
      rawBody: Buffer.from(calculationBody),
      headers: {},
    } as never;
    const dto = JSON.parse(calculationBody);
    exchangeService.calculate.mockResolvedValue(calculation);

    await expect(
      service.calculatePartnerExchange(
        dto,
        {
          "x-api-key": partner.apiKey,
          "x-timestamp": timestamp,
          "x-signature": signCalculation(),
        },
        request,
      ),
    ).resolves.toEqual({
      data: {
        fromCurrency: "RUB",
        toCurrency: "THB",
        fromAmount: 15000,
        toAmount: 5700,
        rate: "2.62/1",
        rateFromAmount: "2.62",
        rateToAmount: "1",
        rateId: "internal-rate-range-id",
        receiveMethodId: "receive-atm",
        exchangeMinAmount: 1000,
        rounded: true,
        roundingStep: 100,
      },
    });

    expect(exchangeService.calculate).toHaveBeenCalledWith(dto);
  });

  it("returns exchange methods through the signed partner API", async () => {
    const methods = [{ id: "receive-atm", type: "RECEIVE" }];
    const request = {
      method: "GET",
      originalUrl: methodsPath,
      headers: {},
    } as never;
    ratesService.getExchangeMethods.mockResolvedValue(methods);

    await expect(
      service.getPartnerExchangeMethods(
        "RECEIVE",
        {
          "x-api-key": partner.apiKey,
          "x-timestamp": timestamp,
          "x-signature": signMethods(),
        },
        request,
      ),
    ).resolves.toEqual({ data: methods });

    expect(ratesService.getExchangeMethods).toHaveBeenCalledWith({
      type: "RECEIVE",
    });
  });

  it("does not activate ARBIPAY when its local configuration is incomplete", async () => {
    rubPaymentProvider.validateConfiguration.mockImplementation(() => {
      throw new Error("ARBIPAY payment env is not configured");
    });

    await expect(service.updateRubPaymentRateSource("ARBIPAY")).rejects.toThrow(
      "ARBIPAY payment env is not configured",
    );

    expect(prisma.diditConfig.upsert).not.toHaveBeenCalled();
    expect(prisma.externalPaymentService.updateMany).not.toHaveBeenCalled();
  });

  it("repairs a waiting partner invoice from the already-paid internal payment", async () => {
    const waitingInvoice = {
      ...invoice,
      paymentId: "payment-id",
      status: EXTERNAL_PAYMENT_STATUS.WAIT,
    };
    const paidInvoice = {
      ...waitingInvoice,
      status: EXTERNAL_PAYMENT_STATUS.PAID,
    };
    prisma.externalPaymentInvoice.findFirst.mockResolvedValue(waitingInvoice);
    prisma.externalPaymentInvoice.update.mockResolvedValue(paidInvoice);
    exchangeService.refreshExternalPaymentStatus.mockResolvedValue("OK");

    const result = await service.getPartnerPayment(
      "order-1042",
      {
        "x-api-key": partner.apiKey,
        "x-timestamp": timestamp,
        "x-signature": sign(),
      },
      request,
    );

    expect(exchangeService.refreshExternalPaymentStatus).toHaveBeenCalledWith(
      "payment-id",
    );
    expect(prisma.externalPaymentInvoice.update).toHaveBeenCalledWith({
      where: { id: waitingInvoice.id },
      data: { status: EXTERNAL_PAYMENT_STATUS.PAID },
    });
    expect(result.data.status).toBe("ok");
  });

  it("confirms a partner payment decision without a Didit session", async () => {
    const pendingInvoice = {
      ...invoice,
      paymentId: "payment-id",
      exchangeId: "exchange-id",
      partnerId: partner.id,
      externalDecisionId: null,
      externalDecision: null,
    };
    const approvedInvoice = {
      ...pendingInvoice,
      externalDecisionId: "partner-decision-1042",
      externalDecision: "APPROVED",
    };
    prisma.externalPaymentInvoice.findFirst.mockResolvedValue(pendingInvoice);
    prisma.externalPaymentInvoice.update.mockResolvedValue(approvedInvoice);
    prisma.externalPaymentInvoice.findUniqueOrThrow.mockResolvedValue(
      approvedInvoice,
    );
    transaction.externalPaymentInvoice.findUnique.mockResolvedValue(
      pendingInvoice,
    );
    transaction.externalPaymentPartnerUser.upsert.mockResolvedValue({
      userId: "user-id",
    });
    prisma.payment.findUnique.mockResolvedValue({
      id: "payment-id",
      statusPayment: STATUS_EXCHANGE.OK,
      exchange: null,
    });
    const request = {
      method: "POST",
      originalUrl: decisionPath,
      rawBody: Buffer.from(decisionBody),
      headers: {},
    } as never;

    await service.submitPartnerPaymentDecision(
      "order-1042",
      {
        decision: "approve",
        decision_id: "partner-decision-1042",
        external_user_id: "customer-78421",
      },
      {
        "x-api-key": partner.apiKey,
        "x-timestamp": timestamp,
        "x-signature": signDecision(),
        "x-idempotency-key": decisionIdempotencyKey,
      },
      request,
    );

    expect(exchangeService.confirmManualProviderPayment).toHaveBeenCalledWith(
      "payment-id",
      { allowMissingPayerIdentity: true },
    );
    expect(prisma.externalPaymentInvoice.update).toHaveBeenCalledWith({
      where: { id: pendingInvoice.id },
      data: {
        externalDecisionId: "partner-decision-1042",
        externalDecision: "APPROVED",
      },
    });
    expect(transaction.externalPaymentPartnerUser.upsert).toHaveBeenCalledWith({
      where: {
        partnerId_externalUserId: {
          partnerId: partner.id,
          externalUserId: "customer-78421",
        },
      },
      create: {
        externalUserId: "customer-78421",
        partner: { connect: { id: partner.id } },
        user: { create: {} },
      },
      update: {},
    });
    expect(transaction.payment.update).toHaveBeenCalledWith({
      where: { id: "payment-id" },
      data: { userId: "user-id" },
    });
    expect(transaction.exchange.update).toHaveBeenCalledWith({
      where: { id: "exchange-id" },
      data: { userId: "user-id" },
    });
  });
});
