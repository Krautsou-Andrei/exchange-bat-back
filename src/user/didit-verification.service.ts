import {
  BadRequestException,
  HttpException,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import { START_VERIFY, STATUS_VERIFY, User } from "@prisma/client";
import axios from "axios";
import { createHmac, timingSafeEqual } from "crypto";

import { NotificationService } from "src/notification/notification.service";
import { PrismaService } from "src/prisma/prisma.service";
import { SecretCryptoService } from "src/shared/services/secret-crypto.service";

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

type DiditWorkflow = {
  workflow_id?: string;
  uuid?: string;
  workflow_type?: string;
  workflow_label?: string;
  status?: string;
  is_default?: boolean;
  is_archived?: boolean;
  features?: string;
};

type DiditWorkflowListResponse = {
  results?: DiditWorkflow[];
};

@Injectable()
export class DiditVerificationService {
  private readonly baseUrl =
    process.env.DIDIT_API_URL || "https://verification.didit.me/v3";
  private workflowIdCache?: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly notification: NotificationService,
    private readonly secretCrypto: SecretCryptoService,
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
          workflow_id: await this.getWorkflowId(),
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
            "x-api-key": await this.getApiKey(),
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
          diditPayload: this.toJson(this.sanitizePayload(session)),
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

  async handleCallback(
    payload: Record<string, unknown>,
    headers?: Record<string, string | string[] | undefined>,
  ) {
    await this.verifyWebhookSignature(payload, headers);

    if (this.isTestWebhook(payload, headers)) {
      return { success: true, test: true };
    }

    const userId = this.firstString(payload, [
      "vendor_data",
      "userId",
      "user_id",
    ]);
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

    const decisionPayload = sessionId
      ? await this.retrieveDecision(sessionId)
      : payload;
    const status = this.mapStatus(this.getStatus(decisionPayload));

    await this.updateUserStatus(user, status, decisionPayload);

    return { success: true };
  }

  async handleRedirect(payload: Record<string, unknown>) {
    const sessionId = this.firstString(payload, [
      "verificationSessionId",
      "session_id",
      "sessionId",
      "id",
    ]);

    if (!sessionId) {
      return { success: false };
    }

    const user = await this.prisma.user.findFirst({
      where: { diditSessionId: sessionId },
    });

    if (!user) {
      return { success: false };
    }

    const decisionPayload = await this.retrieveDecision(sessionId);
    const status = this.mapStatus(this.getStatus(decisionPayload));

    await this.updateUserStatus(user, status, decisionPayload);

    return { success: true };
  }

  async syncUser(user: User) {
    if (!user.diditSessionId) {
      return { data: user };
    }

    try {
      const decision = await this.retrieveDecision(user.diditSessionId);
      const status = this.mapStatus(this.getStatus(decision));

      const updatedUser = await this.updateUserStatus(user, status, decision);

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
        ...this.extractUserProfile(payload),
        diditStatus:
          this.firstString(payload, [
            "status",
            "decision",
            "verification_status",
          ]) || null,
        diditPayload: this.toJson(this.sanitizePayload(payload)),
        error:
          status.startVerify === START_VERIFY.FAILED
            ? this.firstString(payload, [
                "decline_reason",
                "error",
                "message",
              ]) || "Verification failed"
            : null,
      },
    });
  }

  private extractUserProfile(payload: Record<string, unknown>) {
    const firstName = this.firstNestedString(payload, [
      "first_name",
      "firstName",
      "given_name",
      "givenName",
      "forename",
      "name_first",
    ]);
    const lastName = this.firstNestedString(payload, [
      "last_name",
      "lastName",
      "family_name",
      "familyName",
      "surname",
      "name_last",
    ]);
    const fullName = this.firstNestedString(payload, [
      "full_name",
      "fullName",
      "document_full_name",
    ]);
    const phone = this.firstNestedString(payload, [
      "phone",
      "phone_number",
      "phoneNumber",
      "mobile",
      "mobile_phone",
    ]);
    const splitFullName = this.splitFullName(fullName);

    return {
      ...(firstName || splitFullName.firstName
        ? { firstName: firstName || splitFullName.firstName }
        : {}),
      ...(lastName || splitFullName.lastName
        ? { lastName: lastName || splitFullName.lastName }
        : {}),
      ...(phone ? { phone: this.normalizePhone(phone) } : {}),
    };
  }

  private firstNestedString(
    value: unknown,
    keys: string[],
  ): string | undefined {
    if (!value || typeof value !== "object") {
      return undefined;
    }

    const source = value as Record<string, unknown>;
    for (const key of keys) {
      const directValue = source[key];

      if (typeof directValue === "string" && directValue.trim()) {
        return directValue.trim();
      }

      if (typeof directValue === "number") {
        return String(directValue);
      }
    }

    for (const nestedValue of Object.values(source)) {
      const result = this.firstNestedString(nestedValue, keys);

      if (result) {
        return result;
      }
    }

    return undefined;
  }

  private splitFullName(fullName?: string) {
    if (!fullName) {
      return {};
    }

    const parts = fullName.trim().split(/\s+/).filter(Boolean);

    return {
      firstName: parts[0],
      lastName: parts.slice(1).join(" ") || undefined,
    };
  }

  private normalizePhone(phone: string) {
    return phone.trim().replace(/[^\d+]/g, "");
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
      startVerify:
        normalizedStatus === "NOT_STARTED"
          ? START_VERIFY.START
          : START_VERIFY.PROCESSING,
      verify: STATUS_VERIFY.NOT,
    };
  }

  private async getDiditConfig() {
    return this.prisma.diditConfig.findUnique({
      where: { id: "default" },
    });
  }

  private async getApiKey() {
    const config = await this.getDiditConfig();
    const apiKey =
      this.secretCrypto.decrypt(config?.apiKey) ||
      process.env.DIDIT_API_KEY ||
      process.env.DIDIT_API_KEY_SECRET ||
      process.env.API_KEY_SECRET;

    if (!apiKey) {
      throw new BadRequestException("DIDIT_API_KEY is not configured");
    }

    return apiKey;
  }

  private async getWorkflowId() {
    const config = await this.getDiditConfig();
    const workflowId =
      config?.workflowId ||
      process.env.DIDIT_WORKFLOW_ID ||
      process.env.DIDIT_KYC_WORKFLOW_ID;

    if (!workflowId) {
      const discoveredWorkflowId = await this.discoverKycWorkflowId();

      if (discoveredWorkflowId) {
        return discoveredWorkflowId;
      }

      throw new BadRequestException(
        "DIDIT_WORKFLOW_ID is not configured and no published KYC workflow was found",
      );
    }

    return workflowId;
  }

  private async discoverKycWorkflowId() {
    if (this.workflowIdCache) {
      return this.workflowIdCache;
    }

    const response = await axios.get<DiditWorkflowListResponse>(
      `${this.baseUrl.replace(/\/$/, "")}/workflows/`,
      {
        headers: {
          Accept: "application/json",
          "x-api-key": await this.getApiKey(),
        },
        timeout: Number(process.env.DIDIT_TIMEOUT_MS || 15000),
      },
    );
    const workflows = response.data.results || [];
    const publishedKycWorkflows = workflows.filter(
      (workflow) =>
        workflow.status === "published" &&
        !workflow.is_archived &&
        (workflow.workflow_id || workflow.uuid) &&
        (workflow.workflow_type === "kyc" || this.hasKycFeatures(workflow)),
    );
    const preferredWorkflow =
      publishedKycWorkflows.find(
        (workflow) => workflow.is_default && this.hasKycFeatures(workflow),
      ) ||
      publishedKycWorkflows.find((workflow) => this.hasKycFeatures(workflow)) ||
      publishedKycWorkflows.find((workflow) => workflow.is_default) ||
      publishedKycWorkflows[0];

    this.workflowIdCache =
      preferredWorkflow?.workflow_id ||
      preferredWorkflow?.uuid ||
      (await this.createKycWorkflow());

    return this.workflowIdCache;
  }

  private async createKycWorkflow() {
    if (process.env.DIDIT_AUTO_CREATE_KYC_WORKFLOW === "false") {
      return undefined;
    }

    const response = await axios.post<DiditWorkflow>(
      `${this.baseUrl.replace(/\/$/, "")}/workflows/`,
      {
        workflow_label: process.env.DIDIT_WORKFLOW_LABEL || "EX88 KYC",
        is_default: true,
        is_desktop_allowed: true,
        features: [
          { feature: "OCR" },
          {
            feature: "LIVENESS",
            config: { face_liveness_method: "PASSIVE" },
          },
          { feature: "FACE_MATCH" },
        ],
      },
      {
        headers: {
          "Content-Type": "application/json",
          "x-api-key": await this.getApiKey(),
        },
        timeout: Number(process.env.DIDIT_TIMEOUT_MS || 15000),
      },
    );

    return response.data.workflow_id || response.data.uuid;
  }

  private hasKycFeatures(workflow: DiditWorkflow) {
    const features = (workflow.features || "").toUpperCase();

    return ["OCR", "LIVENESS", "FACE_MATCH"].every((feature) =>
      features.includes(feature),
    );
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

  private async retrieveDecision(sessionId: string) {
    const response = await axios.get<Record<string, unknown>>(
      `${this.baseUrl.replace(/\/$/, "")}/session/${sessionId}/decision/`,
      {
        headers: {
          "x-api-key": await this.getApiKey(),
        },
        timeout: Number(process.env.DIDIT_TIMEOUT_MS || 15000),
      },
    );

    return response.data;
  }

  private getStatus(payload: Record<string, unknown>) {
    return this.firstString(payload, [
      "status",
      "decision",
      "verification_status",
      "session_status",
    ]);
  }

  private sanitizePayload(value: unknown): unknown {
    if (Array.isArray(value)) {
      return value.map((item) => this.sanitizePayload(item));
    }

    if (!value || typeof value !== "object") {
      return value;
    }

    return Object.entries(value as Record<string, unknown>).reduce(
      (sanitized, [key, nestedValue]) => {
        if (this.isSensitiveMediaKey(key)) {
          return sanitized;
        }

        sanitized[key] = this.sanitizePayload(nestedValue);

        return sanitized;
      },
      {} as Record<string, unknown>,
    );
  }

  private isSensitiveMediaKey(key: string) {
    const normalizedKey = key.toLowerCase();

    return [
      "image",
      "images",
      "photo",
      "photos",
      "selfie",
      "portrait",
      "document_front",
      "document_back",
      "document_image",
      "front_image",
      "back_image",
      "video",
      "media",
      "base64",
    ].some((sensitiveKey) => normalizedKey.includes(sensitiveKey));
  }

  private async verifyWebhookSignature(
    payload: Record<string, unknown>,
    headers?: Record<string, string | string[] | undefined>,
  ) {
    const config = await this.getDiditConfig();
    const secret =
      this.secretCrypto.decrypt(config?.webhookSecret) ||
      process.env.DIDIT_WEBHOOK_SECRET;

    if (!secret || !headers) {
      return;
    }

    const timestamp = this.firstHeader(headers, "x-timestamp");
    const signatureV2 = this.firstHeader(headers, "x-signature-v2");
    const signatureSimple = this.firstHeader(headers, "x-signature-simple");

    if (!timestamp && !signatureV2 && !signatureSimple) {
      return;
    }

    if (!timestamp) {
      throw new UnauthorizedException("Missing Didit webhook timestamp");
    }

    if (Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) {
      throw new UnauthorizedException("Expired Didit webhook timestamp");
    }

    const isValid =
      (signatureV2 && this.verifySignatureV2(payload, signatureV2, secret)) ||
      (signatureSimple &&
        this.verifySignatureSimple(payload, signatureSimple, secret));

    if (!isValid) {
      throw new UnauthorizedException("Invalid Didit webhook signature");
    }
  }

  private isTestWebhook(
    payload: Record<string, unknown>,
    headers?: Record<string, string | string[] | undefined>,
  ) {
    const metadata = payload.metadata;

    return (
      this.firstHeader(headers || {}, "x-didit-test-webhook") === "true" ||
      this.firstString(payload, ["vendor_data"]) === "test-vendor-data-123" ||
      (metadata &&
        typeof metadata === "object" &&
        (metadata as Record<string, unknown>).test_webhook === true)
    );
  }

  private verifySignatureV2(
    payload: Record<string, unknown>,
    signature: string,
    secret: string,
  ) {
    const canonical = JSON.stringify(
      this.sortObjectKeys(this.shortenFloats(payload)),
    );
    const expected = createHmac("sha256", secret)
      .update(canonical)
      .digest("hex");

    return this.safeCompare(signature, expected);
  }

  private verifySignatureSimple(
    payload: Record<string, unknown>,
    signature: string,
    secret: string,
  ) {
    const canonical = [
      this.firstString(payload, ["timestamp"]) || "",
      this.firstString(payload, ["session_id"]) || "",
      this.firstString(payload, ["status"]) || "",
      this.firstString(payload, ["webhook_type"]) || "",
    ].join(":");
    const expected = createHmac("sha256", secret)
      .update(canonical)
      .digest("hex");

    return this.safeCompare(signature, expected);
  }

  private firstHeader(
    headers: Record<string, string | string[] | undefined>,
    key: string,
  ) {
    const value = headers[key] ?? headers[key.toLowerCase()];

    return Array.isArray(value) ? value[0] : value;
  }

  private safeCompare(first: string, second: string) {
    const firstBuffer = Buffer.from(first);
    const secondBuffer = Buffer.from(second);

    return (
      firstBuffer.length === secondBuffer.length &&
      timingSafeEqual(firstBuffer, secondBuffer)
    );
  }

  private shortenFloats(value: unknown): unknown {
    if (Array.isArray(value)) {
      return value.map((item) => this.shortenFloats(item));
    }

    if (value && typeof value === "object") {
      return Object.entries(value as Record<string, unknown>).reduce(
        (result, [key, nestedValue]) => {
          result[key] = this.shortenFloats(nestedValue);

          return result;
        },
        {} as Record<string, unknown>,
      );
    }

    if (typeof value === "number" && Number.isInteger(value)) {
      return Math.trunc(value);
    }

    return value;
  }

  private sortObjectKeys(value: unknown): unknown {
    if (Array.isArray(value)) {
      return value.map((item) => this.sortObjectKeys(item));
    }

    if (value && typeof value === "object") {
      return Object.keys(value as Record<string, unknown>)
        .sort()
        .reduce(
          (result, key) => {
            result[key] = this.sortObjectKeys(
              (value as Record<string, unknown>)[key],
            );

            return result;
          },
          {} as Record<string, unknown>,
        );
    }

    return value;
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
