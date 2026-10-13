import { ForbiddenException } from "@nestjs/common";
import { EXTERNAL_PAYMENT_STATUS } from "@prisma/client";
import { createHmac } from "crypto";

import { ExternalPaymentsService } from "./external-payments.service";

const partnerSecret = "partner-hmac-secret";
const path = "/api/partner/payments/order-1042";
const timestamp = Math.floor(Date.now() / 1000).toString();

const sign = (signatureTimestamp = timestamp) =>
  createHmac("sha256", partnerSecret)
    .update(["GET", path, "", "", signatureTimestamp, ""].join("\n"))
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
  const prisma = {
    externalPaymentPartner: { findFirst: jest.fn() },
    externalPaymentInvoice: { findFirst: jest.fn(), update: jest.fn() },
    diditConfig: { upsert: jest.fn() },
    externalPaymentService: { updateMany: jest.fn() },
  };
  const exchangeService = { refreshExternalPaymentStatus: jest.fn() };
  const rubPaymentProvider = { validateConfiguration: jest.fn() };
  const service = new ExternalPaymentsService(
    prisma as never,
    exchangeService as never,
    rubPaymentProvider as never,
    { decrypt: jest.fn().mockReturnValue(partnerSecret) } as never,
    { toImageSrc: jest.fn((value: string) => value) } as never,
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
    exchangeService.refreshExternalPaymentStatus.mockResolvedValue(null);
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
      status: "wait",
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
    expect(result.data.status).toBe("paid");
  });
});
