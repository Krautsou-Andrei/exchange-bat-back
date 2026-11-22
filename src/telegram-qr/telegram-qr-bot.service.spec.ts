jest.mock("uuid", () => ({ v4: () => "test-uuid" }));

import { TelegramQrBotService } from "./telegram-qr-bot.service";

const createService = (overrides: Record<string, unknown> = {}) => {
  const service = Object.create(TelegramQrBotService.prototype) as any;
  Object.assign(service, {
    prisma: {},
    auth: {},
    users: {},
    diditVerification: {},
    exchange: {},
    qrStaff: {},
    postBot: {},
    rateControl: {},
    qrImages: {},
    notification: {},
    rubPaymentProvider: {},
    telegramMessage: { renderTemplate: jest.fn() },
    telegramButton: { getText: jest.fn((key: string) => key) },
    states: new Map(),
    rateStates: new Map(),
    ...overrides,
  });
  return service as TelegramQrBotService;
};

describe("TelegramQrBotService USDT pair selection", () => {
  it("adds the exchange owner's FIO after their database id", async () => {
    const prisma = {
      user: {
        findUnique: jest.fn().mockResolvedValue({
          firstName: "Иван",
          lastName: "Петров",
        }),
      },
      exchange: { update: jest.fn().mockResolvedValue(undefined) },
      exchangeMethod: { findUnique: jest.fn().mockResolvedValue(null) },
    };
    const service = createService({ prisma });
    const sendMessage = jest.fn().mockResolvedValue({ message_id: 1 });

    await service.createExchangeTopic(
      { id: "bot-id" } as never,
      { telegram: { sendMessage } } as never,
      "exchange-id",
      {
        userId: "user-id",
        userTelegramId: "telegram-id",
        fromAmount: 1500,
        fromCurrency: "RUB",
        toCurrency: "THB",
      } as never,
      5700,
      "-100123",
      {
        keyboard: {
          reply_markup: {
            inline_keyboard: [[{ text: "Не отправлять в группу" }]],
          },
        } as never,
      },
    );

    expect(sendMessage).toHaveBeenCalledWith(
      "-100123",
      expect.stringContaining(
        "ID пользователя в БД: <code>user-id</code>\nФИО: Иван Петров",
      ),
      expect.objectContaining({
        parse_mode: "HTML",
        reply_markup: expect.objectContaining({ remove_keyboard: true }),
      }),
    );
  });

  it("requests the payer phone before showing QR pairs for 2can", async () => {
    const provider = {
      resolveQrPaymentProvider: jest.fn().mockResolvedValue("TWO_CAN"),
    };
    const service = createService({ rubPaymentProvider: provider });
    const reply = jest.fn();
    const state = { step: "pair" as const, creatorStaffId: "staff-id" };

    await (service as any).requestTwoCanPhoneOrShowPairs(
      { id: "bot-id" },
      { reply },
      state,
    );

    expect(provider.resolveQrPaymentProvider).toHaveBeenCalledWith("staff");
    expect(state.step).toBe("twoCanPhone");
    expect(reply).toHaveBeenCalledWith(
      expect.stringContaining("Введите номер телефона плательщика"),
    );
  });

  it("shows an enabled USD ONLINE pair in the USDT exchange flow", async () => {
    const rate = {
      id: "rate-usd-online-thb",
      fromCurrency: "USD ONLINE",
      toCurrency: "THB",
      receiveMethodId: null,
      minAmount: 100,
      maxAmount: null,
      fromRate: "1",
      toRate: "32.88",
      order: 1,
    };
    const reverseRate = {
      ...rate,
      id: "rate-thb-usd-online",
      fromCurrency: "THB",
      toCurrency: "USD ONLINE",
    };
    const prisma = {
      currencyRate: {
        findMany: jest.fn().mockResolvedValue([rate, reverseRate]),
        findFirst: jest.fn().mockResolvedValue(null),
      },
      exchangeMethod: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const telegramMessage = {
      renderTemplate: jest.fn().mockResolvedValue("Выберите пару"),
    };
    const service = createService({ prisma, telegramMessage });
    const reply = jest.fn();

    await service.showPairs(
      { reply } as never,
      { step: "pair", createMode: "usdt" },
      "usdt",
    );

    expect(reply).toHaveBeenCalledWith(
      "Выберите пару",
      expect.objectContaining({
        reply_markup: expect.objectContaining({
          inline_keyboard: expect.arrayContaining([
            expect.arrayContaining([
              expect.objectContaining({
                callback_data: "create:pair:rate-usd-online-thb",
              }),
            ]),
          ]),
        }),
      }),
    );
    const keyboard = reply.mock.calls[0][1].reply_markup.inline_keyboard;
    expect(
      keyboard
        .flat()
        .map((button: { callback_data?: string }) => button.callback_data),
    ).not.toContain("create:pair:rate-thb-usd-online");
  });

  it("opens the USD ONLINE to THB calculator from the QR flow", async () => {
    const rate = {
      id: "rate-usd-online-thb",
      fromCurrency: "USD ONLINE",
      toCurrency: "THB",
      receiveMethodId: null,
      minAmount: 100,
      maxAmount: null,
    };
    const prisma = {
      currencyRate: { findFirst: jest.fn().mockResolvedValue(rate) },
    };
    const service = createService({ prisma });
    jest.spyOn(service, "allowed").mockResolvedValue(true);
    const ctx = {
      from: { id: 42 },
      callbackQuery: { data: "create:pair:__calculator_usd_online_thb" },
      answerCbQuery: jest.fn(),
      reply: jest.fn(),
    };
    const state = { step: "pair" as const, createMode: "qr" as const };
    service.postRuntime().states.set("bot-1:42", state);

    await service.choosePair({ id: "bot-1" } as never, ctx as never);

    expect(ctx.reply).toHaveBeenCalledWith("Введите сумму в USD ONLINE:");
    expect(state).toMatchObject({
      step: "from",
      calculatorOnly: true,
      fromCurrency: "USD ONLINE",
      toCurrency: "THB",
    });
  });

  it("renders the editable USDT message around wallets from settings", async () => {
    const telegramMessage = {
      renderTemplate: jest.fn().mockResolvedValue("message from admin"),
    };
    const service = createService({ telegramMessage });

    await expect(
      (service as any).buildUsdtExchangeText(
        {
          id: "cmw0pyyi123",
          fromAmount: 100,
          fromCurrency: "USD ONLINE",
          toAmount: 3287,
          toCurrency: "THB",
        },
        [{ exchange: "Bybit", wallet: "564464789" }],
      ),
    ).resolves.toBe("message from admin");

    expect(telegramMessage.renderTemplate).toHaveBeenCalledWith(
      "QR_USDT_EXCHANGE_CREATED",
      expect.objectContaining({
        wallets: "<b>Bybit UID</b> <code>564464789</code>",
      }),
    );
  });
});
