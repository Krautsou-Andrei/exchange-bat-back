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
});
