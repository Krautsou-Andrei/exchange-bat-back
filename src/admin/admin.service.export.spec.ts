import * as XLSX from "xlsx";

jest.mock("uuid", () => ({ v4: () => "test-uuid" }));

import { AdminService } from "./admin.service";

describe("AdminService.exportUsers", () => {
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
