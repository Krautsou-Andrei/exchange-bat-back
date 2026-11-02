import { EXTERNAL_PAYMENT_STATUS, STATUS_EXCHANGE } from "@prisma/client";

jest.mock("uuid", () => ({ v4: () => "test-uuid" }));

import { ExchangeService } from "./exchange.service";

describe("ExchangeService external payment status reconciliation", () => {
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
    const service = new ExchangeService(
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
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
