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
    };

    const telegram = {
      sendMessageUser: jest.fn().mockResolvedValue(undefined),
    };

    const service = new NotificationService(
      prisma as never,
      telegram as never,
      {} as never,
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
});
