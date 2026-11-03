jest.mock("uuid", () => ({ v4: () => "test-uuid" }));

import { TelegramQrBotService } from "./telegram-qr-bot.service";

describe("TelegramQrBotService USDT pair selection", () => {
  it("requests the payer phone before showing QR pairs for 2can", async () => {
    const provider = {
      resolveQrPaymentProvider: jest.fn().mockResolvedValue("TWO_CAN"),
    };
    const service = new TelegramQrBotService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      provider as never,
    );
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
    const service = new TelegramQrBotService(
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const reply = jest.fn();

    await service.showPairs(
      { reply } as never,
      { step: "pair", createMode: "usdt" },
      "usdt",
    );

    expect(reply).toHaveBeenCalledWith(
      "Выберите пару USDT для создания обмена:",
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
    const service = new TelegramQrBotService(
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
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
});
