import axios from "axios";

jest.mock("uuid", () => ({ v4: () => "test-uuid" }));

import { DiditVerificationService } from "./didit-verification.service";

type DiditVerificationServicePrivate = {
  createDiditSession(input: {
    vendorData: string;
    metadata?: Record<string, unknown>;
    contactDetails?: Record<string, unknown>;
    language?: string;
  }): Promise<Record<string, unknown>>;
  retrieveUserSession(user: {
    diditSessionId?: string | null;
  }): Promise<Record<string, unknown>>;
  retrieveSession(
    sessionId: string,
    apiKey?: string,
  ): Promise<Record<string, unknown>>;
  retrieveUserSessionForExport(user: {
    diditSessionId?: string | null;
  }): Promise<Record<string, unknown>>;
  updateUserStatus(
    user: Record<string, unknown>,
    status: { startVerify: string; verify: string },
    payload: Record<string, unknown>,
    webhookPayload?: Record<string, unknown>,
    options?: { skipAutoExport?: boolean },
  ): Promise<unknown>;
};

describe("DiditVerificationService export session lookup", () => {
  const previousApiKey = process.env.DIDIT_API_KEY;
  const previousExportDelay = process.env.DIDIT_EXPORT_DELAY_MS;

  afterEach(() => {
    jest.restoreAllMocks();

    if (previousApiKey === undefined) {
      delete process.env.DIDIT_API_KEY;
      return;
    }

    process.env.DIDIT_API_KEY = previousApiKey;

    if (previousExportDelay === undefined) {
      delete process.env.DIDIT_EXPORT_DELAY_MS;
    } else {
      process.env.DIDIT_EXPORT_DELAY_MS = previousExportDelay;
    }
  });

  it("creates a hosted session without a browser return callback", async () => {
    process.env.DIDIT_API_KEY = "environment-api-key";
    const post = jest.spyOn(axios, "post").mockResolvedValue({
      data: {
        session_id: "session-id",
        url: "https://verification.didit.me/session-id",
      },
    } as never);
    const service = new DiditVerificationService(
      {
        diditConfig: {
          findUnique: jest
            .fn()
            .mockResolvedValue({ workflowId: "workflow-id" }),
        },
      } as never,
      {} as never,
      { decrypt: jest.fn() } as never,
    );
    const privateService =
      service as unknown as DiditVerificationServicePrivate;

    await expect(
      privateService.createDiditSession({ vendorData: "user-id" }),
    ).resolves.toMatchObject({ session_id: "session-id" });

    const requestBody = post.mock.calls[0][1] as Record<string, unknown>;
    expect(requestBody).toMatchObject({
      workflow_id: "workflow-id",
      vendor_data: "user-id",
      language: "ru",
    });
    expect(requestBody).not.toHaveProperty("callback");
    expect(requestBody).not.toHaveProperty("callback_method");
  });

  it("retries application-restricted sessions with the environment API key", async () => {
    process.env.DIDIT_API_KEY = "environment-api-key";
    const service = new DiditVerificationService(
      {
        diditConfig: {
          findUnique: jest.fn().mockResolvedValue({
            apiKey: "encrypted-admin-api-key",
          }),
        },
      } as never,
      {} as never,
      {
        decrypt: jest.fn((value: string) =>
          value === "encrypted-admin-api-key" ? "admin-api-key" : undefined,
        ),
      } as never,
    );
    const error = new axios.AxiosError("application access is required");
    error.response = {
      status: 403,
      data: { code: "application_required" },
    } as never;
    const privateService =
      service as unknown as DiditVerificationServicePrivate;
    const retrieveUserSession = jest
      .spyOn(privateService, "retrieveUserSession")
      .mockRejectedValue(error);
    const retrieveSession = jest
      .spyOn(privateService, "retrieveSession")
      .mockResolvedValue({ status: "Approved" });

    await expect(
      privateService.retrieveUserSessionForExport({
        diditSessionId: "session-id",
      }),
    ).resolves.toEqual({ status: "Approved" });

    expect(retrieveUserSession).toHaveBeenCalledTimes(1);
    expect(retrieveSession).toHaveBeenCalledWith(
      "session-id",
      "environment-api-key",
    );
  });

  it("saves the verified person's first and last name from a Didit decision", async () => {
    const update = jest.fn().mockResolvedValue({ id: "user-id" });
    const service = new DiditVerificationService(
      { user: { update } } as never,
      { verifyStatus: jest.fn() } as never,
      {} as never,
    );
    const privateService =
      service as unknown as DiditVerificationServicePrivate;

    await privateService.updateUserStatus(
      {
        id: "user-id",
        startVerify: "PROCESSING",
        diditSessionUrl: null,
        diditVerifiedAt: null,
      },
      { startVerify: "SUCCESS", verify: "FULL" },
      {
        status: "Approved",
        id_verifications: [
          {
            document: {
              first_name: "Ксения",
              last_name: "Игоревна",
            },
          },
        ],
      },
      undefined,
      { skipAutoExport: true },
    );

    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "user-id" },
        data: expect.objectContaining({
          startVerify: "SUCCESS",
          firstName: "Ксения",
          lastName: "Игоревна",
        }),
      }),
    );
  });

  it("syncs every successful KYC without a delivery record for the current channel", async () => {
    process.env.DIDIT_EXPORT_DELAY_MS = "0";
    const findMany = jest.fn().mockResolvedValue([{ id: "user-1" }]);
    const service = new DiditVerificationService(
      {
        diditConfig: {
          findUnique: jest.fn().mockResolvedValue({
            diditExportTelegramChatId: "-1001234567890",
          }),
        },
        user: { findMany },
      } as never,
      {} as never,
      {} as never,
    );
    const exportUser = jest
      .spyOn(service, "exportUserKycToTelegram")
      .mockResolvedValue({ skipped: false, exported: true });

    await expect(service.exportNotExportedUsersToTelegram()).resolves.toEqual({
      data: { total: 1, exported: 1, failed: 0, errors: [] },
    });

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          startVerify: "SUCCESS",
          OR: expect.any(Array),
        }),
      }),
    );
    expect(findMany.mock.calls[0][0]).not.toHaveProperty("take");
    expect(exportUser).toHaveBeenCalledWith({ id: "user-1" });
  });
});
