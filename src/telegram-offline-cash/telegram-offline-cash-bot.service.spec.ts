jest.mock("uuid", () => ({ v4: () => "test-uuid" }));

import { ADMIN_ROLES } from "@prisma/client";
import { TelegramOfflineCashBotService } from "./telegram-offline-cash-bot.service";

const createService = (
  adminRole: ADMIN_ROLES | null = ADMIN_ROLES.SUPER_ADMIN,
) => {
  const offlineCash = {
    getCashierForTelegram: jest.fn().mockResolvedValue(null),
  };
  const telegramMessage = {
    renderTemplate: jest.fn().mockResolvedValue("Админское меню"),
  };
  const telegramButton = {
    getText: jest.fn((key: string) => Promise.resolve(key)),
  };
  const auth = {
    getAdminRoleByTelegramId: jest.fn().mockResolvedValue(adminRole),
  };
  const prisma = { admin: { findUnique: jest.fn() } };

  return {
    service: new TelegramOfflineCashBotService(
      offlineCash as never,
      telegramMessage as never,
      telegramButton as never,
      auth as never,
      prisma as never,
      { decrypt: jest.fn() } as never,
    ),
    telegramMessage,
  };
};

describe("TelegramOfflineCashBotService administrator access", () => {
  it("shows the offline-cash administrator menu to a super admin without a cashier assignment", async () => {
    const { service, telegramMessage } = createService();
    const reply = jest.fn();
    const context = { from: { id: 42 }, reply };

    await service.onStart(
      {
        id: "offline-bot",
        allowedAdminIds: [],
      } as never,
      context as never,
    );

    expect(telegramMessage.renderTemplate).toHaveBeenCalledWith(
      "OFFLINE_CASH_ADMIN_WELCOME",
    );
    expect(reply).toHaveBeenCalledWith(
      "Админское меню",
      expect.objectContaining({
        reply_markup: expect.objectContaining({
          keyboard: expect.arrayContaining([
            expect.arrayContaining(["OFFLINE_CASH_ADMIN_ADD_CASHIER"]),
          ]),
        }),
      }),
    );
  });

  it("shows a copyable Telegram ID to an unassigned visitor", async () => {
    const { service, telegramMessage } = createService(null);
    const reply = jest.fn();

    await service.onStart(
      { id: "offline-bot", allowedAdminIds: [] } as never,
      { from: { id: 987654321 }, reply } as never,
    );

    expect(telegramMessage.renderTemplate).toHaveBeenCalledWith(
      "OFFLINE_CASH_NOT_ASSIGNED",
      { telegramId: 987654321 },
    );
    expect(reply).toHaveBeenCalledWith(
      "Админское меню",
      expect.objectContaining({ parse_mode: "HTML" }),
    );
  });

  it("shows desks with assigned cashiers when an administrator requests removal", async () => {
    const { service } = createService();
    const reply = jest.fn();
    (service as any).offlineCash.listDesks = jest.fn().mockResolvedValue({
      data: [
        {
          id: "desk-id",
          title: "Касса Пхукет",
          assignedCashier: { id: "cashier-id" },
        },
        {
          id: "empty-desk-id",
          title: "Свободная касса",
          assignedCashier: null,
        },
      ],
    });

    await service.handleAdminButton(
      { id: "offline-bot", allowedAdminIds: [] } as never,
      { from: { id: 42 }, message: { text: "OFFLINE_CASH_ADMIN_REMOVE_CASHIER" }, reply } as never,
    );

    const keyboard = reply.mock.calls[0][1].reply_markup.inline_keyboard;
    expect(keyboard).toHaveLength(1);
    expect(keyboard[0][0]).toMatchObject({
      text: "Касса Пхукет",
      callback_data: "oc:cdel:desk-id",
    });
  });

  it("offers an existing empty desk before creating a new cashier desk", async () => {
    const { service, telegramMessage } = createService();
    const reply = jest.fn();
    (service as any).offlineCash.listDesks = jest.fn().mockResolvedValue({
      data: [
        {
          id: "empty-desk-id",
          title: "Свободная касса",
          isActive: true,
          isStopped: false,
          assignedCashier: null,
        },
      ],
    });

    await service.handleAdminButton(
      { id: "offline-bot", allowedAdminIds: [] } as never,
      { from: { id: 42 }, message: { text: "OFFLINE_CASH_ADMIN_ADD_CASHIER" }, reply } as never,
    );

    expect(telegramMessage.renderTemplate).toHaveBeenCalledWith(
      "OFFLINE_CASH_ADMIN_ADD_CASHIER_CHOOSE_DESK",
    );
    const callbackData = reply.mock.calls[0][1].reply_markup.inline_keyboard
      .flat()
      .map((button: { callback_data: string }) => button.callback_data);
    expect(callbackData).toEqual(["oc:dcm:existing", "oc:dcm:new"]);
  });

  it("renders cashier candidates in one column and adds manual Telegram ID input", async () => {
    const { service } = createService();
    const reply = jest.fn();
    (service as any).offlineCash.listAssignableCashierCandidates = jest
      .fn()
      .mockResolvedValue({
        data: [
          { id: "first", telegramId: "1", firstName: "Первый" },
          { id: "second", telegramId: "2", firstName: "Второй" },
        ],
        total: 2,
        page: 1,
        limit: 10,
      });

    await (service as any).showCashierCandidates(
      { id: "offline-bot" },
      { from: { id: 42 }, reply },
      "Касса",
    );

    const keyboard = reply.mock.calls[0][1].reply_markup.inline_keyboard;
    expect(keyboard).toEqual(
      expect.arrayContaining([
        [expect.objectContaining({ callback_data: "oc:dc:first" })],
        [expect.objectContaining({ callback_data: "oc:dc:second" })],
        [expect.objectContaining({ callback_data: "oc:dc:input" })],
      ]),
    );
  });

  it("edits the cashier selection message when switching pages", async () => {
    const { service } = createService();
    const reply = jest.fn();
    const editMessageText = jest.fn();
    (service as any).offlineCash.listAssignableCashierCandidates = jest
      .fn()
      .mockResolvedValue({
        data: [{ id: "second-page-user", telegramId: "2", firstName: "Второй" }],
        total: 11,
        page: 2,
        limit: 10,
      });

    await (service as any).showCashierCandidates(
      { id: "offline-bot" },
      { from: { id: 42 }, reply, editMessageText },
      "Касса",
      undefined,
      2,
      true,
    );

    expect(editMessageText).toHaveBeenCalledWith(
      "Админское меню",
      expect.objectContaining({ reply_markup: expect.any(Object) }),
    );
    expect(reply).not.toHaveBeenCalled();
  });
});

describe("TelegramOfflineCashBotService movement callbacks", () => {
  it("keeps movement-currency callback data within Telegram's 64-byte limit", async () => {
    const { service } = createService();
    (service as any).offlineCash.createMovementOperation = jest
      .fn()
      .mockResolvedValue({ id: "cmz7xw71y00019ph2y19aujib" });
    (service as any).offlineCash.getMovementOperation = jest
      .fn()
      .mockResolvedValue({
        id: "cmz7xw71y00019ph2y19aujib",
        deskId: "cmz7xw71y00019ph2y19aujib",
        type: "WITHDRAWAL",
      });
    (service as any).offlineCash.getDesk = jest.fn().mockResolvedValue({
      currencies: [{ currency: "USD ONLINE", isActive: true }],
    });
    (service as any).prisma.admin.findUnique.mockResolvedValue({ id: "admin" });
    const reply = jest.fn();

    await service.chooseMovementDesk(
      { id: "offline-bot" } as never,
      { from: { id: 42 }, reply } as never,
      "WITHDRAWAL",
      "cmz7xw71y00019ph2y19aujib",
    );

    const callbackData = reply.mock.calls[0][1].reply_markup
      .inline_keyboard[0][0].callback_data as string;
    expect(callbackData).toBe("oc:mc:W:cmz7xw71y00019ph2y19aujib:USD ONLINE");
    expect(Buffer.byteLength(callbackData, "utf8")).toBeLessThanOrEqual(64);
  });
});

describe("TelegramOfflineCashBotService closing a shift", () => {
  it("updates one prompt while the cashier enters each closing balance", async () => {
    const { service, telegramMessage } = createService();
    const reply = jest.fn().mockResolvedValue({ message_id: 77 });
    const editMessageText = jest.fn().mockResolvedValue(undefined);
    const context = {
      from: { id: 42 },
      chat: { id: 42 },
      reply,
      telegram: { editMessageText },
    };
    const pending = {
      deskId: "desk-id",
      cashierId: "cashier-id",
      currencies: ["RUB", "THB"],
      balances: {} as Record<string, number>,
    };
    (service as any).pendingCloseShifts.set("offline-bot:42", pending);
    telegramMessage.renderTemplate.mockImplementation(
      async (_key: string, variables: Record<string, unknown>) =>
        `Внесено ${variables.completed} из ${variables.total}. ${variables.currency}`,
    );

    await (service as any).requestNextCloseBalance(
      { id: "offline-bot" },
      context,
    );

    expect(reply).toHaveBeenCalledTimes(1);
    expect(reply).toHaveBeenCalledWith("Внесено 0 из 2. RUB", {
      parse_mode: "HTML",
    });

    pending.balances.RUB = 100;
    await (service as any).requestNextCloseBalance(
      { id: "offline-bot" },
      context,
    );

    expect(reply).toHaveBeenCalledTimes(1);
    expect(editMessageText).toHaveBeenCalledWith(
      "42",
      77,
      undefined,
      "Внесено 1 из 2. THB",
      { parse_mode: "HTML" },
    );
  });

  it("formats the expected, actual and difference for every currency", () => {
    const { service } = createService();

    expect(
      (service as any).formatBalanceDifference(
        { RUB: 500, THB: 1000 },
        { RUB: 268, THB: 1000 },
      ),
    ).toBe(
      "RUB: расчётно — <b>500</b>, фактически — <b>268</b>, разница — <b>-232</b>\nTHB: расчётно — <b>1000</b>, фактически — <b>1000</b>, разница — <b>0</b>",
    );
  });

  it("does not include cash balances in the retry-close notification", async () => {
    const { service, telegramMessage } = createService();
    const sendMessage = jest.fn().mockResolvedValue(undefined);
    const getDeskBalances = jest.fn();
    (service as any).offlineCash.getDeskBalances = getDeskBalances;

    await (service as any).notifyCashierCloseRetryAvailable(
      { id: "offline-bot" },
      { telegram: { sendMessage } },
      { deskId: "desk-id", cashier: { telegramId: "42" } },
    );

    expect(getDeskBalances).not.toHaveBeenCalled();
    expect(telegramMessage.renderTemplate).toHaveBeenCalledWith(
      "OFFLINE_CASH_CLOSE_RETRY_AVAILABLE",
    );
  });

  it("offers reconciliation editing instead of a deposit or withdrawal on a close discrepancy", async () => {
    const { service } = createService();
    const sendMessage = jest.fn().mockResolvedValue(undefined);
    Object.assign((service as any).offlineCash, {
      getDiscrepantShift: jest.fn().mockResolvedValue({
        id: "shift-id",
        deskId: "desk-id",
        desk: { title: "Касса Пхукет" },
        actualBalances: { RUB: 268 },
      }),
      getDeskBalances: jest.fn().mockResolvedValue({ RUB: 500 }),
      getAssignedAdminTelegramId: jest.fn().mockResolvedValue("100"),
      getAdminChatId: jest.fn(),
    });

    await (service as any).notifyAdminAboutCloseDiscrepancy(
      { id: "offline-bot" },
      { telegram: { sendMessage } },
      "shift-id",
    );

    const keyboard = sendMessage.mock.calls[0][2].reply_markup.inline_keyboard;
    const callbackData = keyboard
      .flat()
      .map((button: { callback_data: string }) => button.callback_data);
    expect(callbackData).toEqual([
      "oc:cd:edit:shift-id",
      "oc:cd:retry:shift-id",
    ]);
  });
});
