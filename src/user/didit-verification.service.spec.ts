import axios from "axios";

jest.mock("uuid", () => ({ v4: () => "test-uuid" }));

import { DiditVerificationService } from "./didit-verification.service";

type DiditVerificationServicePrivate = {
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
};

describe("DiditVerificationService export session lookup", () => {
  const previousApiKey = process.env.DIDIT_API_KEY;

  afterEach(() => {
    if (previousApiKey === undefined) {
      delete process.env.DIDIT_API_KEY;
      return;
    }

    process.env.DIDIT_API_KEY = previousApiKey;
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
});
