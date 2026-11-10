import { NotificationService } from "./notification.service";

describe("NotificationService", () => {
  it("sends telegram messages to users with telegram id", async () => {
    const prisma = {
      user: {
        findMany: jest.fn().mockResolvedValue([
          { id: "user-with-telegram", telegramId: "tg-1" },
          { id: "user-without-telegram", telegramId: null },
        ]),
      },
      supportMessage: {
        create: jest.fn().mockResolvedValue({ id: "message" }),
      },
      userSupportTopic: { findFirst: jest.fn().mockResolvedValue(null) },
    };

    const telegram = {
      sendMessageUser: jest.fn().mockResolvedValue(undefined),
    };

    const service = new NotificationService(
      prisma as never,
      telegram as never,
      {} as never,
      {} as never,
      { emitSupportMessage: jest.fn() } as never,
      {} as never,
      {} as never,
      {} as never,
    );

    await (service as any).sendMessages({
      messageUser: "Test message",
      userIds: ["user-with-telegram", "user-without-telegram"],
    });

    expect(telegram.sendMessageUser).toHaveBeenCalledWith(
      "tg-1",
      "Test message",
      undefined,
    );
  });

  it("delivers an ARBIPAY QR as an image buffer instead of a provider URL", async () => {
    const prisma = {
      user: {
        findUnique: jest.fn().mockResolvedValue({
          telegramId: "tg-1",
          telegramLanguage: "ru",
        }),
      },
      supportMessage: {
        findFirst: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({ id: "message" }),
      },
      userSupportTopic: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    const telegram = {
      sendPhotoBufferUser: jest.fn().mockResolvedValue(undefined),
    };
    const qrImages = {
      resolveImage: jest.fn().mockResolvedValue({
        buffer: Buffer.from("qr-image"),
        contentType: "image/png",
      }),
    };
    const service = new NotificationService(
      prisma as never,
      telegram as never,
      {
        exchangePaymentCreated: jest.fn().mockResolvedValue("Оплата"),
        qrPaymentCaption: jest.fn().mockResolvedValue("QR"),
      } as never,
      { goToAppHistory: jest.fn().mockResolvedValue([]) } as never,
      { emitSupportMessage: jest.fn() } as never,
      {} as never,
      {} as never,
      qrImages as never,
    );

    await expect(
      service.exchangePaymentCreated(
        { id: "exchange-id", userId: "user-id" } as never,
        { id: "payment-id", qrUrl: "https://arbipay.test/qr" } as never,
      ),
    ).resolves.toBeUndefined();

    expect(telegram.sendPhotoBufferUser).toHaveBeenCalledWith(
      "tg-1",
      expect.objectContaining({
        buffer: expect.any(Buffer),
        filename: "payment-qr.png",
      }),
      expect.any(String),
      [],
    );
    expect(qrImages.resolveImage).toHaveBeenCalledWith(
      "https://arbipay.test/qr",
      { cookie: undefined },
    );
  });
});
