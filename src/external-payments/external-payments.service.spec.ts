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
    externalPaymentInvoice: { findFirst: jest.fn() },
  };
  const service = new ExternalPaymentsService(
    prisma as never,
    {} as never,
    { decrypt: jest.fn().mockReturnValue(partnerSecret) } as never,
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
});
