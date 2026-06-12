import { BadRequestException, HttpException, Injectable } from "@nestjs/common";
import { START_VERIFY, STATUS_VERIFY, User } from "@prisma/client";
import axios from "axios";

import { NotificationService } from "src/notification/notification.service";
import { PrismaService } from "src/prisma/prisma.service";

type DiditSessionResponse = {
  session_id?: string;
  session_token?: string;
  status?: string;
  url?: string;
  vendor_data?: string;
};

type DiditStatus = {
  startVerify: START_VERIFY;
  verify: STATUS_VERIFY;
};

@Injectable()
export class DiditVerificationService {
  private readonly baseUrl =
    process.env.DIDIT_API_URL || "https://verification.didit.me/v3";

  constructor(
    private readonly prisma: PrismaService,
    private readonly notification: NotificationService,
  ) {}

  async createSession(user: User) {
    if (user.startVerify === START_VERIFY.SUCCESS) {
      return {
        data: {
          sessionId: user.diditSessionId,
          url: user.diditSessionUrl,
          status: user.diditStatus,
          alreadyVerified: true,
        },
      };
    }

    try {
      const response = await axios.post<DiditSessionResponse>(
        `${this.baseUrl.replace(/\/$/, "")}/session/`,
        {
          workflow_id: this.getWorkflowId(),
          vendor_data: user.id,
          callback: this.getCallbackUrl(),
          callback_method: "both",
          metadata: {
            userId: user.id,
            telegramId: user.telegramId,
            phone: user.phone,
          },
          language: "ru",
          contact_details: {
            email: user.email || undefined,
            phone: user.phone || undefined,
          },
        },
        {
          headers: {
            "Content-Type": "application/json",
            "x-api-key": this.getApiKey(),
          },
          timeout: Number(process.env.DIDIT_TIMEOUT_MS || 15000),
        },
      );

      const session = response.data;

      if (!session.session_id || !session.url) {
        throw new BadRequestException("Didit did not return verification URL");
      }

      await this.prisma.user.update({
        where: { id: user.id },
        data: {
          startVerify: START_VERIFY.START,
          verify: STATUS_VERIFY.NOT,
          diditSessionId: session.session_id,
          diditSessionUrl: session.url,
          diditStatus: session.status || null,
          diditPayload: this.toJson(session),
          error: null,
        },
      });

      await this.notification.verifyStatus(START_VERIFY.START, user, {
        userIds: [user.id],
      });

      return {
        data: {
          sessionId: session.session_id,
          sessionToken: session.session_token,
          url: session.url,
          status: session.status,
        },
      };
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }

      throw new BadRequestException(
        this.getDiditErrorMessage(error, "Failed to create Didit session"),
      );
    }
  }

  async handleCallback(payload: Record<string, unknown>) {
    const userId = this.firstString(payload, ["vendor_data", "userId", "user_id"]);
    const sessionId = this.firstString(payload, [
      "session_id",
      "sessionId",
      "verificationSessionId",
      "id",
    ]);

    if (!userId && !sessionId) {
      throw new BadRequestException("Didit callback has no session identifier");
    }

    const user = await this.prisma.user.findFirst({
      where: userId ? { id: userId } : { diditSessionId: sessionId },
    });

    if (!user) {
      throw new BadRequestException("Didit verification user was not found");
    }

    const status = this.mapStatus(
      this.firstString(payload, ["status", "decision", "verification_status"]),
    );

    await this.updateUserStatus(user, status, payload);

    return { success: true };
  }

  async syncUser(user: User) {
    if (!user.diditSessionId) {
      return { data: user };
    }

    try {
      const response = await axios.get<Record<string, unknown>>(
        `${this.baseUrl.replace(/\/$/, "")}/session/${user.diditSessionId}/decision/`,
        {
          headers: {
            "x-api-key": this.getApiKey(),
          },
          timeout: Number(process.env.DIDIT_TIMEOUT_MS || 15000),
        },
      );
      const status = this.mapStatus(
        this.firstString(response.data, [
          "status",
          "decision",
          "verification_status",
        ]),
      );

      const updatedUser = await this.updateUserStatus(user, status, response.data);

      return { data: updatedUser };
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }

      throw new BadRequestException(
        this.getDiditErrorMessage(error, "Failed to sync Didit session"),
      );
    }
  }

  private async updateUserStatus(
    user: User,
    status: DiditStatus,
    payload: Record<string, unknown>,
  ) {
    if (
      user.startVerify !== status.startVerify &&
      (status.startVerify === START_VERIFY.SUCCESS ||
        status.startVerify === START_VERIFY.FAILED)
    ) {
      await this.notification.verifyStatus(status.startVerify, user, {
        userIds: [user.id],
      });
    }

    return this.prisma.user.update({
      where: { id: user.id },
      data: {
        startVerify: status.startVerify,
        verify: status.verify,
        diditStatus:
          this.firstString(payload, [
            "status",
            "decision",
            "verification_status",
          ]) || null,
        diditPayload: this.toJson(payload),
        error:
          status.startVerify === START_VERIFY.FAILED
            ? this.firstString(payload, ["decline_reason", "error", "message"]) ||
              "Verification failed"
            : null,
      },
    });
  }

  private mapStatus(status?: string): DiditStatus {
    const normalizedStatus = status?.toUpperCase().replace(/[\s-]/g, "_");

    if (
      normalizedStatus &&
      ["APPROVED", "ACCEPTED", "COMPLETED", "DONE", "SUCCESS"].includes(
        normalizedStatus,
      )
    ) {
      return { startVerify: START_VERIFY.SUCCESS, verify: STATUS_VERIFY.FULL };
    }

    if (
      normalizedStatus &&
      [
        "DECLINED",
        "REJECTED",
        "FAILED",
        "EXPIRED",
        "ABANDONED",
        "KYC_EXPIRED",
      ].includes(normalizedStatus)
    ) {
      return { startVerify: START_VERIFY.FAILED, verify: STATUS_VERIFY.NOT };
    }

    return {
      startVerify: START_VERIFY.PROCESSING,
      verify: STATUS_VERIFY.NOT,
    };
  }

  private getApiKey() {
    const apiKey =
      process.env.DIDIT_API_KEY ||
      process.env.API_KEY_SECRET ||
      process.env.DIDIT_API_KEY_SECRET;

    if (!apiKey) {
      throw new BadRequestException("DIDIT_API_KEY is not configured");
    }

    return apiKey;
  }

  private getWorkflowId() {
    const workflowId =
      process.env.DIDIT_WORKFLOW_ID ||
      process.env.DIDIT_APP_ID ||
      process.env.API_KEY_ID;

    if (!workflowId) {
      throw new BadRequestException("DIDIT_WORKFLOW_ID is not configured");
    }

    return workflowId;
  }

  private getCallbackUrl() {
    const publicApiUrl = (process.env.PUBLIC_API_URL || "").replace(/\/$/, "");

    if (!publicApiUrl) {
      throw new BadRequestException("PUBLIC_API_URL is not configured");
    }

    return `${publicApiUrl}/api/users/verification/didit/callback`;
  }

  private firstString(source: Record<string, unknown>, keys: string[]) {
    for (const key of keys) {
      const value = source[key];

      if (typeof value === "string" && value.trim()) {
        return value;
      }

      if (typeof value === "number") {
        return String(value);
      }
    }

    return undefined;
  }

  private toJson(value: unknown) {
    return JSON.parse(JSON.stringify(value));
  }

  private getDiditErrorMessage(error: unknown, fallback: string) {
    if (axios.isAxiosError(error)) {
      const responseData = error.response?.data;

      if (typeof responseData === "string" && responseData.trim()) {
        return responseData;
      }

      if (
        responseData &&
        typeof responseData === "object" &&
        "message" in responseData &&
        typeof responseData.message === "string"
      ) {
        return responseData.message;
      }

      if (error.response?.status) {
        return `Didit request failed with status ${error.response.status}: ${JSON.stringify(responseData)}`;
      }
    }

    return fallback;
  }
}
