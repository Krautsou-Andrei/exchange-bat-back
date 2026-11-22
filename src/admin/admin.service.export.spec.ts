import * as XLSX from "xlsx";

jest.mock("uuid", () => ({ v4: () => "test-uuid" }));

import { AdminService } from "./admin.service";

describe("AdminService.exportUsers", () => {
  it("sorts the complete user set by calculated USDT balance before paging", async () => {
    const users = [
      { id: "first", payments: [], payouts: [] },
      { id: "second", payments: [], payouts: [] },
    ];
    const service = new AdminService(
      {
        user: {
          findMany: jest.fn().mockResolvedValue(users),
          count: jest.fn().mockResolvedValue(2),
        },
        payment: {
          groupBy: jest.fn().mockResolvedValue([
            {
              userId: "first",
              toCurrency: "USDT online",
              _sum: { toAmount: 3 },
            },
            {
              userId: "second",
              toCurrency: "USDT online",
              _sum: { toAmount: 9 },
            },
          ]),
        },
        payout: { groupBy: jest.fn().mockResolvedValue([]) },
      } as never,
      undefined as never,
      undefined as never,
      undefined as never,
    );

    const result = await service.getAllUsers(1, 1, undefined, {
      field: "balanceUSDT",
      order: "DESC",
    });

    expect(result.total).toBe(2);
    expect(result.data).toEqual([
      expect.objectContaining({ id: "second", balanceUSDT: 9 }),
    ]);
  });

  it("exports exchanges using the selected status filter", async () => {
    const exchange = {
      id: "exchange-1",
      externalId: "external-1",
      userId: "user-1",
      type: "SELL",
      fromCurrency: "RUB",
      fromAmount: 1000,
      toCurrency: "THB",
      toAmount: 400,
      rate: "2.5/1",
      statusExchange: "OK",
      phone: null,
      wallet: null,
      card: null,
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
      updatedAt: new Date("2026-01-02T00:00:00.000Z"),
      user: {
        telegramId: "123",
        username: "test-user",
        firstName: "Ксения",
        lastName: "Игоревна",
      },
      payment: {
        statusPayment: "OK",
        paymentMethod: "SBP",
        payerName: "Иван Иванов",
      },
      payouts: [],
    };
    const findMany = jest.fn().mockResolvedValue([exchange]);
    const service = new AdminService(
      { exchange: { findMany } } as never,
      undefined as never,
      undefined as never,
      undefined as never,
    );

    const workbook = XLSX.read(
      await service.exportExchanges({ statusExchange: "OK" as never }),
      { type: "buffer" },
    );
    const rows = XLSX.utils.sheet_to_json<Record<string, string>>(
      workbook.Sheets.Exchanges,
    );

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ statusExchange: "OK" }),
      }),
    );
    expect(rows).toEqual([
      expect.objectContaining({
        id: "exchange-1",
        statusExchange: "Деньги получены",
        payerName: "Иван Иванов",
        userFullName: "Ксения Игоревна",
      }),
    ]);
  });

  it("marks a paid exchange as completed without changing its payment", async () => {
    const exchange = {
      id: "exchange-1",
      statusExchange: "OK",
      fromCurrency: "RUB",
      payment: { id: "payment-1", statusPayment: "OK" },
    };
    const prisma = {
      exchange: {
        findUnique: jest.fn().mockResolvedValue(exchange),
        update: jest.fn().mockResolvedValue({
          ...exchange,
          statusExchange: "COMPLETED",
        }),
      },
      payment: { update: jest.fn().mockResolvedValue(exchange.payment) },
    };
    const supportChatService = { sendAdminQuickReply: jest.fn() };
    const referralService = { processReferralPayment: jest.fn() };
    const service = new AdminService(
      prisma as never,
      undefined as never,
      referralService as never,
      undefined as never,
      supportChatService as never,
    );

    await expect(
      service.sendExchangeQuickReply("exchange-1", "COMPLETE_SILENTLY"),
    ).resolves.toEqual({ success: true });

    expect(prisma.exchange.update).toHaveBeenCalledWith({
      where: { id: "exchange-1" },
      data: { statusExchange: "COMPLETED" },
    });
    expect(prisma.payment.update).not.toHaveBeenCalled();
    expect(referralService.processReferralPayment).not.toHaveBeenCalled();
    expect(supportChatService.sendAdminQuickReply).not.toHaveBeenCalled();
  });

  it("creates an Excel workbook with the exported users", async () => {
    const user = {
      id: "user-1",
      telegramId: "123",
      telegramLanguage: "ru",
      username: "test-user",
      email: "test@example.test",
      firstName: "Test",
      lastName: "User",
      role: "USER",
      phone: null,
      photo: null,
      address: null,
      passport: null,
      addressPhoto: null,
      selfiePhoto: null,
      passportPhoto: null,
      verifyPhones: [],
      diditSessionId: null,
      diditSessionUrl: null,
      diditStatus: null,
      diditPayload: null,
      diditVerifiedAt: null,
      diditExportedAt: null,
      diditExportError: null,
      diditExportChatId: null,
      altunWallet: null,
      wallet: null,
      error: null,
      isExamplePassport: false,
      isExampleRegister: false,
      isExampleSelfy: false,
      referralCode: "REF",
      inviterCode: null,
      balance: 0,
      refLevel1: 0.4,
      refLevel2: 0.1,
      refTransaction: 20,
      startVerify: "NOT_VERIFY",
      status: "ACTIVE",
      verify: "NOT",
      verifyAddress: "NOT_UPLOADED",
      verifyPassport: "NOT_UPLOADED",
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
      updatedAt: new Date("2026-01-02T00:00:00.000Z"),
    };
    const service = new AdminService(
      { user: { findMany: jest.fn().mockResolvedValue([user]) } } as never,
      undefined as never,
      undefined as never,
      undefined as never,
    );

    const workbook = XLSX.read(await service.exportUsers(), {
      type: "buffer",
    });
    const rows = XLSX.utils.sheet_to_json<Record<string, string>>(
      workbook.Sheets.Users,
    );

    expect(rows).toEqual([
      expect.objectContaining({
        id: "user-1",
        username: "test-user",
      }),
    ]);
  });

  it("allows an export download link to be used only once", async () => {
    const service = new AdminService(
      { user: { findMany: jest.fn().mockResolvedValue([]) } } as never,
      undefined as never,
      undefined as never,
      undefined as never,
    );
    const token = service.createUserExportDownload();

    await expect(
      service.consumeUserExportDownload(token),
    ).resolves.toBeInstanceOf(Buffer);
    await expect(service.consumeUserExportDownload(token)).rejects.toThrow(
      "Ссылка на выгрузку истекла",
    );
  });
});
