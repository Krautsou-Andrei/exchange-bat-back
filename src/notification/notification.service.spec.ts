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

  it("edits the API service channel card when the external payment status changes", async () => {
    const prisma = {
      externalPaymentInvoice: {
        findUnique: jest.fn().mockResolvedValue({
          id: "invoice-id",
          amount: 1500,
          currency: "RUB",
          description: "Order 1042",
          standaloneExternalId: "order-1042",
          providerPaymentId: "provider-id",
          lastStatusSendError: null,
          telegramStatusChatId: "-1001234567890",
          telegramStatusMessageId: 42,
          telegramStatusValue: "IN_PROGRESS",
          service: {
            type: "API",
            title: "Partner API",
            telegramStatusChatId: "-1001234567890",
          },
          partner: { title: "Partner" },
        }),
        update: jest.fn().mockResolvedValue(undefined),
      },
      payment: {
        findUnique: jest.fn().mockResolvedValue({
          id: "payment-id",
          provider: "doverkapay",
          providerPaymentId: "provider-id",
          fromAmount: 1500,
          fromCurrency: "RUB",
          toAmount: 5700,
          toCurrency: "THB",
          rate: "2.62/1",
          callbackPayload: { payer_name: "Ivan Petrov" },
          exchange: null,
        }),
      },
    };
    const telegram = {
      editChannelMessage: jest.fn().mockResolvedValue(undefined),
      sendMessageToChannel: jest.fn(),
    };
    const message = {
      renderTemplate: jest.fn().mockResolvedValue("Status card"),
    };
    const service = new NotificationService(
      prisma as never,
      telegram as never,
      message as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    await service.externalPaymentChannelStatus(
      "payment-id",
      "WAIT_BANK" as never,
    );

    expect(telegram.editChannelMessage).toHaveBeenCalledWith(
      "-1001234567890",
      42,
      "Status card",
    );
    expect(telegram.sendMessageToChannel).not.toHaveBeenCalled();
    expect(prisma.externalPaymentInvoice.update).toHaveBeenCalledWith({
      where: { id: "invoice-id" },
      data: { telegramStatusValue: "WAIT_BANK" },
    });
  });

  it("shows review actions when the payer name has already been saved", async () => {
    const service = new NotificationService(
      {} as never,
      {} as never,
      {} as never,
      {
        callbackButton: jest.fn((text, callbackData) =>
          Promise.resolve({ text, callback_data: callbackData }),
        ),
      } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    await expect(
      service.paymentManualReviewKeyboard({
        id: "payment-id",
        provider: "arbipay",
        payerName: "Иван Петров",
        callbackPayload: { response: { payer: { declared_name: null } } },
      } as never),
    ).resolves.toEqual([
      [
        expect.objectContaining({
          callback_data: "payrev:confirm:payment-id",
        }),
      ],
      [
        expect.objectContaining({
          callback_data: "payrev:admin:payment-id",
        }),
      ],
    ]);
  });

  it("renders pending bank data instructions with payment and exchange details", async () => {
    const prisma = {
      user: {
        findUnique: jest.fn().mockResolvedValue({
          firstName: "Verified",
          lastName: "Client",
        }),
      },
    };
    const renderTemplate = jest.fn().mockResolvedValue("Review message");
    const service = new NotificationService(
      prisma as never,
      {} as never,
      { renderTemplate } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    await service.renderPaymentManualReviewMessage({
      id: "payment-id",
      exchangeId: "exchange-id",
      userId: "user-id",
      provider: "doverkapay",
      externalId: "provider-order-id",
      fromAmount: 1500,
      fromCurrency: "RUB",
      toAmount: 20,
      toCurrency: "USDT",
      payerName: null,
      callbackPayload: { payer_name: null },
      exchange: {
        id: "exchange-id",
        fromAmount: 1500,
        fromCurrency: "RUB",
        toAmount: 20,
        toCurrency: "USDT",
      },
    } as never);

    expect(renderTemplate).toHaveBeenCalledWith(
      "PAYMENT_MANUAL_REVIEW_BANK_DATA_PENDING",
      expect.objectContaining({
        paymentId: "provider-order-id",
        exchangeId: "exchange-id",
        amount: "1500 RUB",
        toAmount: "20",
        toCurrency: "USDT",
      }),
    );
  });

  it("passes receive amount to the payer-data review template", async () => {
    const renderTemplate = jest.fn().mockResolvedValue("Review message");
    const service = new NotificationService(
      {
        user: {
          findUnique: jest.fn().mockResolvedValue({
            firstName: "Verified",
            lastName: "Client",
          }),
        },
      } as never,
      {} as never,
      { renderTemplate } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    await service.renderPaymentManualReviewMessage({
      id: "payment-id",
      exchangeId: "exchange-id",
      userId: "user-id",
      provider: "doverkapay",
      externalId: "provider-order-id",
      fromAmount: 50000,
      fromCurrency: "RUB",
      toAmount: 500,
      toCurrency: "USDT",
      payerName: "ELIZAVETA VLADIMIROVNA V.",
      callbackPayload: { payer_name: "ELIZAVETA VLADIMIROVNA V." },
      exchange: {
        id: "exchange-id",
        fromAmount: 50000,
        fromCurrency: "RUB",
        toAmount: 500,
        toCurrency: "USDT",
      },
    } as never);

    expect(renderTemplate).toHaveBeenCalledWith(
      "PAYMENT_MANUAL_REVIEW_REQUIRED",
      expect.objectContaining({
        amount: "50000 RUB",
        toAmount: "500",
        toCurrency: "USDT",
      }),
    );
  });

  it("renders the received-payment card after manual confirmation", async () => {
    const renderTemplate = jest.fn().mockResolvedValue("Payment received");
    const service = new NotificationService(
      {
        user: {
          findUnique: jest.fn().mockResolvedValue({
            firstName: "Artur",
            lastName: "Iamilov",
          }),
        },
      } as never,
      {} as never,
      { renderTemplate } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    await service.renderPaymentManualReviewOutcomeMessage(
      {
        id: "payment-id",
        userId: "user-id",
        provider: "doverkapay",
        externalId: "cba12dab-29d9-4932-8258-66515c0a370b",
        fromAmount: 100,
        fromCurrency: "RUB",
        toAmount: 20,
        toCurrency: "USDT",
        payerName: "ELIZAVETA VLADIMIROVNA V.",
        callbackPayload: { payer_phone: "+7******7560" },
        exchange: null,
      } as never,
      "confirmed",
    );

    expect(renderTemplate).toHaveBeenCalledWith(
      "PAYMENT_MANUAL_REVIEW_CONFIRMED_IN_CHAT",
      expect.objectContaining({
        provider: "DoverkaPay",
        paymentId: "cba12dab-29d9-4932-8258-66515c0a370b",
        amount: "100 RUB",
        toAmount: "20",
        toCurrency: "USDT",
        expectedPayerName: "Artur Iamilov",
        payerName: "ELIZAVETA VLADIMIROVNA V.",
        payerPhone: "+7******7560",
      }),
    );
  });

  it("delivers a QR bank-review card to its group and QR creator", async () => {
    const prisma = {
      user: {
        findUnique: jest.fn().mockResolvedValue({
          firstName: "Verified",
          lastName: "Client",
        }),
      },
      payment: { update: jest.fn().mockResolvedValue(undefined) },
    };
    const service = new NotificationService(
      prisma as never,
      {} as never,
      {
        renderTemplate: jest.fn().mockResolvedValue("Review message"),
      } as never,
      {
        callbackButton: jest.fn((text, callbackData) =>
          Promise.resolve({ text, callback_data: callbackData }),
        ),
      } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const route = {
      chatId: "-100123",
      creatorTelegramId: "creator-telegram-id",
      bot: { telegram: {} },
    };
    const sendToGroup = jest.fn().mockResolvedValue({ message_id: 71 });
    const sendToCreator = jest.fn().mockResolvedValue({ message_id: 72 });
    (service as any).getBotExchangeRoute = jest.fn().mockResolvedValue(route);
    (service as any).sendBotExchangeTopic = sendToGroup;
    (service as any).sendBotExchangeCreator = sendToCreator;

    await service.paymentManualReviewRequired({
      id: "payment-id",
      exchangeId: "exchange-id",
      userId: "user-id",
      provider: "doverkapay",
      externalId: "provider-order-id",
      fromAmount: 1500,
      fromCurrency: "RUB",
      toAmount: 20,
      toCurrency: "USDT",
      payerName: null,
      callbackPayload: { payer_name: null },
      exchange: {
        id: "exchange-id",
        telegramBotId: "bot-id",
        notificationChatId: "-100123",
        qrBotCreatorTelegramId: "creator-telegram-id",
      },
    } as never);

    expect(sendToGroup).toHaveBeenCalledWith(route, "Review message", []);
    expect(sendToCreator).toHaveBeenCalledWith(route, "Review message", []);
    expect(prisma.payment.update).toHaveBeenCalledWith({
      where: { id: "payment-id" },
      data: {
        manualReviewMessages: [
          { chatId: "-100123", messageId: 71 },
          {
            chatId: "creator-telegram-id",
            messageId: 72,
            isCreatorDirect: true,
          },
        ],
      },
    });
  });

  it("adds review buttons to the QR creator's card after payer data arrives", async () => {
    const directMessage = {
      chatId: "creator-telegram-id",
      messageId: 72,
      isCreatorDirect: true,
    };
    const editMessageText = jest.fn().mockResolvedValue(undefined);
    const service = new NotificationService(
      {
        user: {
          findUnique: jest.fn().mockResolvedValue({
            firstName: "Verified",
            lastName: "Client",
          }),
        },
        payment: {
          findUnique: jest.fn().mockResolvedValue({
            manualReviewMessages: [directMessage],
          }),
        },
      } as never,
      {} as never,
      {
        renderTemplate: jest.fn().mockResolvedValue("Review message"),
      } as never,
      {
        callbackButton: jest.fn((text, callbackData) =>
          Promise.resolve({ text, callback_data: callbackData }),
        ),
      } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const route = {
      chatId: "-100123",
      creatorTelegramId: "creator-telegram-id",
      bot: { telegram: { editMessageText } },
    };
    (service as any).getBotExchangeRoute = jest.fn().mockResolvedValue(route);

    await service.updatePaymentManualReviewMessages(
      {
        id: "payment-id",
        userId: "user-id",
        provider: "doverkapay",
        externalId: "provider-order-id",
        fromAmount: 1500,
        fromCurrency: "RUB",
        toAmount: 20,
        toCurrency: "USDT",
        payerName: "Ivan Petrov",
        callbackPayload: { payer_name: "Ivan Petrov" },
        manualReviewMessages: [directMessage],
        exchange: {
          id: "exchange-id",
          telegramBotId: "bot-id",
          notificationChatId: "-100123",
          qrBotCreatorTelegramId: "creator-telegram-id",
        },
      } as never,
      "review",
    );

    expect(editMessageText).toHaveBeenCalledWith(
      "creator-telegram-id",
      72,
      undefined,
      "Review message",
      expect.objectContaining({
        reply_markup: expect.objectContaining({
          inline_keyboard: expect.arrayContaining([
            [
              expect.objectContaining({
                callback_data: "payrev:confirm:payment-id",
              }),
            ],
            [
              expect.objectContaining({
                callback_data: "payrev:admin:payment-id",
              }),
            ],
          ]),
        }),
      }),
    );
  });

  it("keeps and updates the manual-review message in the mini-app support topic", async () => {
    const prisma = {
      user: {
        findUnique: jest.fn().mockResolvedValue({
          firstName: "Expected",
          lastName: "Payer",
        }),
      },
      payment: {
        findUnique: jest.fn().mockResolvedValue(null),
        update: jest.fn().mockResolvedValue(undefined),
      },
    };
    const telegram = { editMessage: jest.fn().mockResolvedValue(undefined) };
    const supportChat = {
      sendAdminTopicNotice: jest.fn().mockResolvedValue({
        sentMessage: { message_id: 77 },
        topic: { adminChatId: "-100123", messageThreadId: 41 },
      }),
    };
    const service = new NotificationService(
      prisma as never,
      telegram as never,
      {
        renderTemplate: jest.fn().mockResolvedValue("Review message"),
      } as never,
      {
        callbackButton: jest.fn((text, callbackData) =>
          Promise.resolve({ text, callback_data: callbackData }),
        ),
      } as never,
      {} as never,
      supportChat as never,
      {} as never,
      {} as never,
    );
    const pendingPayment = {
      id: "payment-id",
      userId: "user-id",
      provider: "doverkapay",
      externalId: "order-id",
      fromAmount: 1500,
      fromCurrency: "RUB",
      callbackPayload: { payer_name: null },
      payerName: null,
      exchange: null,
    };

    await service.paymentManualReviewRequired(pendingPayment as never);

    expect(prisma.payment.update).toHaveBeenCalledWith({
      where: { id: "payment-id" },
      data: {
        manualReviewMessages: [
          { chatId: "-100123", messageId: 77, threadId: 41 },
        ],
      },
    });

    await service.updatePaymentManualReviewMessages(
      {
        ...pendingPayment,
        payerName: "Иван Петров",
        callbackPayload: { payer_name: "Иван Петров" },
        manualReviewMessages: [
          { chatId: "-100123", messageId: 77, threadId: 41 },
        ],
      } as never,
      "review",
    );

    expect(telegram.editMessage).toHaveBeenCalledWith(
      "-100123",
      77,
      "Review message",
      expect.any(Array),
    );
  });

  it("replaces an uneditable QR group review message only once", async () => {
    const previousMessage = {
      chatId: "-5125953053",
      messageId: 7777,
    };
    const replacementMessage = {
      chatId: "-5125953053",
      messageId: 8888,
    };
    const prisma = {
      user: {
        findUnique: jest.fn().mockResolvedValue({
          firstName: "Expected",
          lastName: "Payer",
        }),
      },
      payment: {
        findUnique: jest
          .fn()
          .mockResolvedValueOnce({ manualReviewMessages: [previousMessage] })
          .mockResolvedValueOnce({
            manualReviewMessages: [replacementMessage],
          }),
        update: jest.fn().mockResolvedValue(undefined),
      },
    };
    const service = new NotificationService(
      prisma as never,
      {} as never,
      {
        renderTemplate: jest.fn().mockResolvedValue("Review message"),
      } as never,
      {
        callbackButton: jest.fn((text, callbackData) =>
          Promise.resolve({ text, callback_data: callbackData }),
        ),
      } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const editMessageText = jest
      .fn()
      .mockRejectedValueOnce(
        new Error("400: Bad Request: message can't be edited"),
      )
      .mockResolvedValue(undefined);
    const sendReplacement = jest.fn().mockResolvedValue({ message_id: 8888 });
    const payment = {
      id: "payment-id",
      userId: "user-id",
      provider: "doverkapay",
      externalId: "order-id",
      fromAmount: 1500,
      fromCurrency: "RUB",
      callbackPayload: { payer_name: "Ashat Sabirovich I." },
      payerName: "Ashat Sabirovich I.",
      manualReviewMessages: [previousMessage],
      exchange: {
        id: "exchange-id",
        telegramBotId: "bot-id",
        notificationChatId: "-5125953053",
      },
    };
    const route = {
      chatId: "-5125953053",
      bot: { telegram: { editMessageText } },
    };
    (service as any).getBotExchangeRoute = jest.fn().mockResolvedValue(route);
    (service as any).sendBotExchangeTopic = sendReplacement;

    await Promise.all([
      service.updatePaymentManualReviewMessages(payment as never, "review"),
      service.updatePaymentManualReviewMessages(payment as never, "review"),
    ]);

    expect(sendReplacement).toHaveBeenCalledTimes(1);
    expect(prisma.payment.update).toHaveBeenCalledWith({
      where: { id: "payment-id" },
      data: { manualReviewMessages: [replacementMessage] },
    });

    await service.updatePaymentManualReviewMessages(payment as never, "review");

    expect(sendReplacement).toHaveBeenCalledTimes(1);
    expect(editMessageText).toHaveBeenCalledTimes(2);
  });
});
