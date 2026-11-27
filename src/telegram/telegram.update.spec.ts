jest.mock("uuid", () => ({ v4: () => "test-uuid" }));

import { TelegramUpdate } from "./telegram.update";

describe("TelegramUpdate support quick replies", () => {
  it("releases the callback lock when a quick reply cannot be sent", async () => {
    const previousAdminChatId = process.env.TELEGRAM_ADMIN_CHAT_ID;
    process.env.TELEGRAM_ADMIN_CHAT_ID = "-1001";
    const telegram = {
      normalizeTelegramGroupChatId: jest.fn((chatId: string) => chatId),
      sendMessageToThread: jest
        .fn()
        .mockRejectedValue(new Error("Telegram rejected the message")),
      sendMessageUser: jest.fn(),
    };
    const service = new TelegramUpdate(
      {} as never,
      {
        canAccessAdminByTelegramId: jest.fn().mockResolvedValue(true),
      } as never,
      {} as never,
      {
        supportQuickReply: jest.fn().mockResolvedValue("<\\code>"),
      } as never,
      {} as never,
      telegram as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {
        userSupportTopic: {
          findFirst: jest.fn().mockResolvedValue({
            userId: "user-1",
            telegramId: "1",
            adminChatId: "-1001",
            messageThreadId: 77,
            user: { telegramLanguage: "ru" },
          }),
        },
      } as never,
    );
    const context = {
      from: { id: 1 },
      callbackQuery: {
        data: "support_quick_reply:CUSTOM_1",
        message: {
          chat: { id: -1001 },
          message_id: 99,
          message_thread_id: 77,
        },
      },
      answerCbQuery: jest.fn(),
    };

    try {
      await expect(
        service.onSupportQuickReply(context as never),
      ).rejects.toThrow("Telegram rejected the message");

      expect(context.answerCbQuery).toHaveBeenCalledWith(
        "Не удалось отправить сообщение",
      );
      expect((service as any).actionLocks.size).toBe(0);
    } finally {
      if (previousAdminChatId === undefined) {
        delete process.env.TELEGRAM_ADMIN_CHAT_ID;
      } else {
        process.env.TELEGRAM_ADMIN_CHAT_ID = previousAdminChatId;
      }
    }
  });
});
