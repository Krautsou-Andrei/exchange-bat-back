import { TelegramErrorLogService } from "./telegram-error-log.service";

describe("TelegramErrorLogService", () => {
  it("creates one HTTP topic and reuses it for concurrent errors", async () => {
    let resolveTopic: (value: { message_thread_id: number }) => void;
    const createForumTopic = jest.fn(
      () =>
        new Promise<{ message_thread_id: number }>((resolve) => {
          resolveTopic = resolve;
        }),
    );
    const prisma = {
      diditConfig: {
        findUnique: jest
          .fn()
          .mockResolvedValue({ errorLogTelegramChatId: "-1001234567890" }),
      },
      telegramErrorLogTopic: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest
          .fn()
          .mockImplementation(({ data }) => Promise.resolve(data)),
      },
    };
    const telegram = {
      createForumTopic,
      sendMessageToThread: jest.fn().mockResolvedValue(undefined),
    };
    const service = new TelegramErrorLogService(
      prisma as never,
      telegram as never,
    );

    const first = service.reportHttp({
      statusCode: 400,
      method: "POST",
      path: "/api/example",
      message: "Bad request",
    });
    const second = service.reportHttp({
      statusCode: 400,
      method: "POST",
      path: "/api/example",
      message: "Bad request",
    });

    await new Promise((resolve) => setImmediate(resolve));
    expect(createForumTopic).toHaveBeenCalledTimes(1);
    resolveTopic!({ message_thread_id: 42 });
    await Promise.all([first, second]);

    expect(prisma.telegramErrorLogTopic.create).toHaveBeenCalledWith({
      data: { chatId: "-1001234567890", key: "http-400", threadId: 42 },
    });
    expect(telegram.sendMessageToThread).toHaveBeenCalledTimes(2);
    expect(telegram.sendMessageToThread).toHaveBeenCalledWith(
      "-1001234567890",
      42,
      expect.stringContaining("HTTP 400"),
    );
  });

  it("does not send credentials or personal data to Telegram", async () => {
    const prisma = {
      diditConfig: {
        findUnique: jest
          .fn()
          .mockResolvedValue({ errorLogTelegramChatId: "-1001234567890" }),
      },
      telegramErrorLogTopic: {
        findUnique: jest.fn().mockResolvedValue({ threadId: 42 }),
      },
    };
    const telegram = {
      createForumTopic: jest.fn(),
      sendMessageToThread: jest.fn().mockResolvedValue(undefined),
    };
    const service = new TelegramErrorLogService(
      prisma as never,
      telegram as never,
    );

    await service.reportBackground({
      apiKey: "top-secret",
      payer_name: "Иван Иванов",
      email: "ivan@example.test",
      phone: "+79990001122",
    });

    const message = telegram.sendMessageToThread.mock.calls[0][2] as string;
    expect(message).not.toContain("top-secret");
    expect(message).not.toContain("Иван Иванов");
    expect(message).not.toContain("ivan@example.test");
    expect(message).not.toContain("79990001122");
  });
});
