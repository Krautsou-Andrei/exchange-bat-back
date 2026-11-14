/* eslint-disable no-console */
import {
  BadRequestException,
  HttpException,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import { START_VERIFY, STATUS_VERIFY, User } from "@prisma/client";
import axios from "axios";
import { createHmac, timingSafeEqual } from "crypto";
import { Telegraf } from "telegraf";

import { NotificationService } from "src/notification/notification.service";
import { PrismaService } from "src/prisma/prisma.service";
import { generateReferralCode } from "src/shared/lib/generate-referral-code";
import { SecretCryptoService } from "src/shared/services/secret-crypto.service";
import { sleep } from "src/shared/lib/sleep";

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

type DiditMediaFile = {
  label: string;
  url: string;
  filename: string;
};

type DiditExportOptions = {
  force?: boolean;
};

type DiditStatusUpdateOptions = {
  skipAutoExport?: boolean;
};

type DiditSessionInput = {
  vendorData: string;
  metadata?: Record<string, unknown>;
  contactDetails?: Record<string, unknown>;
  language?: string;
};

@Injectable()
export class DiditVerificationService {
  private readonly baseUrl =
    process.env.DIDIT_API_URL || "https://verification.didit.me/v3";
  private readonly diditExportInProgressMarker = "__DIDIT_EXPORT_IN_PROGRESS__";
  private readonly telegramVendorPrefix = "telegram:";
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
      if (user.startVerify === START_VERIFY.PROCESSING && user.diditSessionId) {
        const existingSession = await this.retrieveSession(user.diditSessionId);
        const existingStatus = this.mapStatus(this.getStatus(existingSession));
        const updatedUser = await this.updateUserStatus(
          user,
          existingStatus,
          existingSession,
        );
        const sessionUrl =
          this.firstString(existingSession, ["session_url", "url"]) ||
          updatedUser.diditSessionUrl;

        if (updatedUser.startVerify === START_VERIFY.SUCCESS) {
          return {
            data: {
              sessionId: updatedUser.diditSessionId,
              url: updatedUser.diditSessionUrl,
              status: updatedUser.diditStatus,
              alreadyVerified: true,
            },
          };
        }

        if (this.shouldReuseSession(existingSession) && sessionUrl) {
          return {
            data: {
              sessionId: updatedUser.diditSessionId,
              url: sessionUrl,
              status: this.getStatus(existingSession),
              alreadyVerified: false,
            },
          };
        }
      }

      const { session } = await this.refreshUserSession(user);

      await this.notification.verifyStatus(START_VERIFY.START, user, {
        userIds: [user.id],
      });

      return {
        data: {
          sessionId: session.session_id,
          sessionToken: session.session_token,
          url: session.url,
          status: session.status,
          alreadyVerified: false,
          refreshed: true,
        },
      };
    } catch (error) {
      if (this.isDiditNotFoundError(error)) {
        const { session } = await this.refreshUserSession(user);

        await this.notification.verifyStatus(START_VERIFY.START, user, {
          userIds: [user.id],
        });

        return {
          data: {
            sessionId: session.session_id,
            sessionToken: session.session_token,
            url: session.url,
            status: session.status,
            alreadyVerified: false,
            refreshed: true,
          },
        };
      }

      if (error instanceof HttpException) {
        throw error;
      }

      throw new BadRequestException(
        this.getDiditErrorMessage(error, "Failed to create Didit session"),
      );
    }
  }

  /**
   * Reads a Didit decision for a payment without trusting client-supplied KYC
   * data. The caller decides whether a non-approved decision may be reviewed
   * manually; only an approved identity may be attached to a payment.
   */
  async getExternalPaymentIdentity(sessionId: string) {
    const normalizedSessionId = sessionId.trim();
    if (!normalizedSessionId) {
      throw new BadRequestException("Didit session ID is required");
    }

    const payload = await this.retrieveDecision(normalizedSessionId);
    const status = this.mapStatus(this.getStatus(payload));
    const profile = this.extractUserProfile(payload);
    const passport = this.firstNestedString(payload, [
      "document_number",
      "documentNumber",
      "passport_number",
      "passportNumber",
      "personal_number",
    ]);
    const fullName =
      this.firstNestedString(payload, [
        "full_name",
        "fullName",
        "document_full_name",
      ]) || [profile.firstName, profile.lastName].filter(Boolean).join(" ");

    return {
      sessionId: normalizedSessionId,
      status: this.getStatus(payload) || "UNKNOWN",
      approved: status.startVerify === START_VERIFY.SUCCESS,
      decisionId: this.firstString(payload, ["decision_id", "id", "uuid"]),
      passport: passport?.trim() || null,
      fullName: fullName || null,
      firstName: profile.firstName || null,
      lastName: profile.lastName || null,
      phone: profile.phone || null,
      payload: this.toJson(this.sanitizePayload(payload)),
    };
  }

  /** Files and identity data for a provider that accepts merchant-verified KYC. */
  async getVerifiedKycForPayment(userId: string) {
    console.info("[multiflow:didit] KYC requested", { userId });

    try {
      const user = await this.prisma.user.findUnique({ where: { id: userId } });
      if (!user) {
        console.warn("[multiflow:didit] KYC is not verified", {
          userId,
          userFound: false,
        });
        throw new BadRequestException(
          "The assigned MultiFlow user must have completed Didit verification",
        );
      }

      // The hosted session can expire after verification. The decision
      // endpoint remains the source of truth, so do not require a fresh KYC
      // session URL for every payment.
      const payload = await this.retrieveVerifiedKycPayload(user);
      const profile = this.extractKycExportProfile(user, payload);
      const media = this.extractKycMedia(payload);
      const document = media.find((item) =>
        item.filename.includes("document-front"),
      );
      const selfie = media.find((item) => item.filename.includes("selfie"));

      // Do not write KYC data, document URLs or images to logs: those contain
      // personal data. The field summary is sufficient to diagnose mapping.
      console.info("[multiflow:didit] Didit response received", {
        userId,
        diditSessionId: user.diditSessionId,
        status: this.getStatus(payload),
        payloadKeys: Object.keys(payload).sort(),
        idVerificationCount: Array.isArray(payload.id_verifications)
          ? payload.id_verifications.length
          : 0,
        livenessCheckCount: Array.isArray(payload.liveness_checks)
          ? payload.liveness_checks.length
          : 0,
        hasFullName: Boolean(profile.fullName),
        hasPhone: Boolean(profile.phone || user.phone),
        media: media.map((item) => ({
          label: item.label,
          filename: item.filename,
          hasUrl: Boolean(item.url),
        })),
      });

      const currentStatus = this.mapStatus(this.getStatus(payload));
      if (currentStatus.startVerify !== START_VERIFY.SUCCESS) {
        throw new BadRequestException(
          "Didit verification is not approved or has expired; complete verification again",
        );
      }

      if (!document || !selfie) {
        throw new BadRequestException(
          "Didit verification does not contain a document and selfie required by MultiFlow",
        );
      }

      const [documentFile, selfieFile] = await Promise.all([
        this.downloadDiditMedia(document.url, document.filename),
        this.downloadDiditMedia(selfie.url, selfie.filename),
      ]);
      console.info("[multiflow:didit] KYC media downloaded", {
        userId,
        document: {
          filename: documentFile.filename,
          bytes: documentFile.buffer.length,
        },
        selfie: {
          filename: selfieFile.filename,
          bytes: selfieFile.buffer.length,
        },
      });

      return {
        externalId: user.id,
        fullName: profile.fullName || this.getUserDisplayName(user),
        phone: profile.phone || user.phone || undefined,
        document: documentFile,
        selfie: selfieFile,
      };
    } catch (error) {
      console.error("[multiflow:didit] KYC preparation failed", {
        userId,
        ...this.getDiditRequestErrorDetails(error),
      });
      throw error;
    }
  }

  /** Returns the verified identity without downloading document media. */
  async getVerifiedKycIdentity(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) return null;

    try {
      const payload = await this.retrieveVerifiedKycPayload(user);
      const profile = this.extractKycExportProfile(user, payload);
      const status = this.mapStatus(this.getStatus(payload));

      if (status.startVerify !== START_VERIFY.SUCCESS || !profile.fullName) {
        return null;
      }

      return {
        userId: user.id,
        telegramId: user.telegramId,
        fullName: profile.fullName,
      };
    } catch (error) {
      console.warn("[multiflow:didit] identity lookup failed", {
        userId,
        message: error instanceof Error ? error.message : String(error),
      });
      return null;
    }
  }

  async createTelegramVerificationSession(telegramId: string) {
    const normalizedTelegramId = String(telegramId || "").trim();

    if (!/^\d+$/.test(normalizedTelegramId)) {
      throw new BadRequestException(
        "Telegram ID должен состоять только из цифр",
      );
    }

    const existingUser = await this.prisma.user.findUnique({
      where: { telegramId: normalizedTelegramId },
    });

    if (existingUser?.startVerify === START_VERIFY.SUCCESS) {
      return {
        data: {
          sessionId: existingUser.diditSessionId,
          url: existingUser.diditSessionUrl,
          status: existingUser.diditStatus,
          telegramId: normalizedTelegramId,
          alreadyVerified: true,
          userId: existingUser.id,
        },
      };
    }

    const session = await this.createFreshTelegramSession(normalizedTelegramId);

    if (existingUser) {
      const status = this.mapStatus(session.status);

      await this.prisma.user.update({
        where: { id: existingUser.id },
        data: {
          startVerify: status.startVerify,
          verify: status.verify,
          diditSessionId: session.session_id,
          diditSessionUrl: session.url,
          diditStatus: session.status || null,
          diditPayload: this.toJson(this.sanitizePayload(session)),
          diditVerifiedAt: null,
          diditExportedAt: null,
          diditExportError: null,
          diditExportChatId: null,
          error: null,
        },
      });
    }

    return {
      data: {
        sessionId: session.session_id,
        sessionToken: session.session_token,
        url: session.url,
        status: session.status,
        telegramId: normalizedTelegramId,
        alreadyVerified: false,
        userId: existingUser?.id || null,
      },
    };
  }

  async createQrVerificationSession() {
    const referralDefaults = await this.getReferralDefaultRates();
    const user = await this.prisma.user.create({
      data: {
        referralCode: generateReferralCode(),
        refLevel1: referralDefaults.refLevel1,
        refLevel2: referralDefaults.refLevel2,
        refTransaction: referralDefaults.refTransaction,
      },
    });

    try {
      const result = await this.createSession(user);
      return {
        ...result,
        data: { ...result.data, userId: user.id },
      };
    } catch (error) {
      await this.prisma.user
        .delete({ where: { id: user.id } })
        .catch(() => undefined);
      throw error;
    }
  }

  private async createFreshSession(user: User) {
    return this.createDiditSession({
      vendorData: user.id,
      metadata: {
        userId: user.id,
        telegramId: user.telegramId,
        phone: user.phone,
      },
      language: "ru",
      contactDetails: {
        email: user.email || undefined,
        phone: user.phone || undefined,
      },
    });
  }

  private async createFreshTelegramSession(telegramId: string) {
    return this.createDiditSession({
      vendorData: this.getTelegramVendorData(telegramId),
      metadata: {
        telegramId,
        source: "qr_bot",
      },
      language: "ru",
    });
  }

  private async createDiditSession(input: DiditSessionInput) {
    const response = await axios.post<DiditSessionResponse>(
      `${this.baseUrl.replace(/\/$/, "")}/session/`,
      {
        workflow_id: await this.getWorkflowId(),
        vendor_data: input.vendorData,
        callback: this.getCallbackUrl(),
        callback_method: "both",
        metadata: input.metadata,
        language: input.language || "ru",
        ...(input.contactDetails
          ? { contact_details: input.contactDetails }
          : {}),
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

    return session;
  }

  private async refreshUserSession(user: User) {
    const session = await this.createFreshSession(user);
    const updatedUser = await this.prisma.user.update({
      where: { id: user.id },
      data: {
        startVerify: START_VERIFY.START,
        verify: STATUS_VERIFY.NOT,
        diditSessionId: session.session_id,
        diditSessionUrl: session.url,
        diditStatus: session.status || null,
        diditPayload: this.toJson(this.sanitizePayload(session)),
        diditVerifiedAt: null,
        diditExportedAt: null,
        diditExportError: null,
        diditExportChatId: null,
        error: null,
      },
    });

    return { session, user: updatedUser };
  }

  private formatSessionResponse(
    session: DiditSessionResponse,
    refreshed = false,
  ) {
    return {
      sessionId: session.session_id,
      sessionToken: session.session_token,
      url: session.url,
      status: session.status,
      refreshed,
    };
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

    const telegramId = this.getTelegramIdFromVendorData(userId);

    if (telegramId) {
      const decisionPayload = sessionId
        ? await this.retrieveDecision(sessionId)
        : payload;
      const status = this.mapStatus(this.getStatus(decisionPayload));
      const existingTelegramUser = await this.prisma.user.findUnique({
        where: { telegramId },
      });

      if (
        !existingTelegramUser &&
        status.startVerify !== START_VERIFY.SUCCESS
      ) {
        return {
          success: true,
          deferredUserCreation: true,
          verified: false,
        };
      }

      const user = await this.findOrCreateTelegramDiditUser(
        telegramId,
        sessionId,
        decisionPayload,
        payload,
      );
      await this.updateUserStatus(user, status, decisionPayload, payload);

      return {
        success: true,
        createdFromTelegramId: telegramId,
        verified: status.startVerify === START_VERIFY.SUCCESS,
      };
    }

    const user = await this.prisma.user.findFirst({
      where: userId ? { id: userId } : { diditSessionId: sessionId },
    });

    if (!user) {
      if (sessionId) {
        const decisionPayload = await this.retrieveDecision(sessionId);
        const telegramIdFromDecision = this.getTelegramIdFromVendorData(
          this.firstString(decisionPayload, [
            "vendor_data",
            "userId",
            "user_id",
          ]),
        );

        if (telegramIdFromDecision) {
          const status = this.mapStatus(this.getStatus(decisionPayload));
          const existingTelegramUser = await this.prisma.user.findUnique({
            where: { telegramId: telegramIdFromDecision },
          });

          if (
            !existingTelegramUser &&
            status.startVerify !== START_VERIFY.SUCCESS
          ) {
            return {
              success: true,
              deferredUserCreation: true,
              verified: false,
            };
          }

          const createdUser = await this.findOrCreateTelegramDiditUser(
            telegramIdFromDecision,
            sessionId,
            decisionPayload,
            payload,
          );
          await this.updateUserStatus(
            createdUser,
            status,
            decisionPayload,
            payload,
          );

          return {
            success: true,
            createdFromTelegramId: telegramIdFromDecision,
            verified: status.startVerify === START_VERIFY.SUCCESS,
          };
        }
      }

      throw new BadRequestException("Didit verification user was not found");
    }

    const decisionPayload = sessionId
      ? await this.retrieveDecision(sessionId)
      : payload;
    const status = this.mapStatus(this.getStatus(decisionPayload));

    await this.updateUserStatus(user, status, decisionPayload, payload);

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
      const decisionPayload = await this.retrieveDecision(sessionId);
      const telegramId = this.getTelegramIdFromVendorData(
        this.firstString(decisionPayload, ["vendor_data", "userId", "user_id"]),
      );

      if (telegramId) {
        const status = this.mapStatus(this.getStatus(decisionPayload));
        const existingTelegramUser = await this.prisma.user.findUnique({
          where: { telegramId },
        });

        if (
          !existingTelegramUser &&
          status.startVerify !== START_VERIFY.SUCCESS
        ) {
          return {
            success: true,
            deferredUserCreation: true,
            verified: false,
          };
        }

        const createdUser = await this.findOrCreateTelegramDiditUser(
          telegramId,
          sessionId,
          decisionPayload,
          payload,
        );
        await this.updateUserStatus(createdUser, status, decisionPayload);

        return { success: true };
      }

      return { success: false };
    }

    const decisionPayload = await this.retrieveDecision(sessionId);
    const status = this.mapStatus(this.getStatus(decisionPayload));

    await this.updateUserStatus(user, status, decisionPayload);

    return { success: true };
  }

  async syncUser(user: User) {
    if (!user.diditSessionId) {
      const { session, user: refreshedUser } =
        await this.refreshUserSession(user);

      return {
        data: refreshedUser,
        session: this.formatSessionResponse(session, true),
      };
    }

    try {
      const decision = await this.retrieveSession(user.diditSessionId);
      const status = this.mapStatus(this.getStatus(decision));

      const updatedUser = await this.updateUserStatus(user, status, decision);

      if (
        status.startVerify === START_VERIFY.FAILED &&
        !this.shouldReuseSession(decision)
      ) {
        const { session, user: refreshedUser } =
          await this.refreshUserSession(updatedUser);

        return {
          data: refreshedUser,
          session: this.formatSessionResponse(session, true),
        };
      }

      return { data: updatedUser };
    } catch (error) {
      if (this.isDiditNotFoundError(error)) {
        const { session, user: refreshedUser } =
          await this.refreshUserSession(user);

        return {
          data: refreshedUser,
          session: this.formatSessionResponse(session, true),
        };
      }

      if (error instanceof HttpException) {
        throw error;
      }

      throw new BadRequestException(
        this.getDiditErrorMessage(error, "Failed to sync Didit session"),
      );
    }
  }

  async exportNotExportedUsersToTelegram() {
    const config = await this.getDiditConfig();
    const chatId = config?.diditExportTelegramChatId?.trim();

    if (!chatId) {
      throw new BadRequestException(
        "Didit KYC export Telegram chat is not configured",
      );
    }

    const normalizedChatId = this.normalizeTelegramChatId(chatId);
    const users = await this.prisma.user.findMany({
      where: {
        startVerify: START_VERIFY.SUCCESS,
        OR: [
          { diditExportedAt: null },
          { diditExportChatId: null },
          { diditExportChatId: { not: normalizedChatId } },
          { diditExportError: { not: null } },
        ],
      },
      orderBy: { updatedAt: "asc" },
    });
    const result = {
      total: users.length,
      exported: 0,
      failed: 0,
      errors: [] as Array<{ userId: string; error: string }>,
    };

    const delayMs = Math.max(
      Number(process.env.DIDIT_EXPORT_DELAY_MS || 1000),
      0,
    );

    for (const [index, user] of users.entries()) {
      try {
        await this.exportUserKycToTelegram(user);
        result.exported += 1;
      } catch (error) {
        result.failed += 1;
        const message = this.getDiditErrorMessage(
          error,
          "Failed to export Didit KYC to Telegram",
        );
        console.error("[didit] export failed", {
          userId: user.id,
          message,
          error,
        });
        result.errors.push({ userId: user.id, error: message });
        await this.prisma.user.update({
          where: { id: user.id },
          data: { diditExportError: message },
        });
      }

      if (delayMs > 0 && index < users.length - 1) {
        await sleep(delayMs);
      }
    }

    return { data: result };
  }

  async exportUserKycToTelegram(user: User, options: DiditExportOptions = {}) {
    const config = await this.getDiditConfig();
    const chatId = config?.diditExportTelegramChatId?.trim();

    if (!chatId) {
      throw new BadRequestException(
        "Didit KYC export Telegram chat is not configured",
      );
    }

    const normalizedChatId = this.normalizeTelegramChatId(chatId);
    const needsExport =
      !user.diditExportedAt ||
      user.diditExportChatId !== normalizedChatId ||
      Boolean(user.diditExportError);

    if (!options.force && !needsExport) {
      return { skipped: true, reason: "already_exported" };
    }

    if (!options.force) {
      const exportLock = await this.prisma.user.updateMany({
        where: {
          id: user.id,
          AND: [
            {
              OR: [
                { diditExportedAt: null },
                { diditExportChatId: null },
                { diditExportChatId: { not: normalizedChatId } },
                { diditExportError: { not: null } },
              ],
            },
            {
              OR: [
                { diditExportError: null },
                {
                  diditExportError: {
                    not: this.diditExportInProgressMarker,
                  },
                },
              ],
            },
          ],
        },
        data: { diditExportError: this.diditExportInProgressMarker },
      });

      if (exportLock.count === 0) {
        return { skipped: true, reason: "export_in_progress" };
      }
    }

    const payload = await this.retrieveUserSessionForExport(user);
    const status = this.mapStatus(this.getStatus(payload));

    if (status.startVerify !== START_VERIFY.SUCCESS) {
      throw new BadRequestException("User Didit verification is not approved");
    }

    const bot = this.createTelegramBot();
    const profile = this.extractKycExportProfile(user, payload);
    const media = this.extractKycMedia(payload);
    const mediaCaption = this.formatKycExportCaption(profile);
    const downloadedMedia = await Promise.all(
      media.slice(0, 10).map(async (file) => ({
        file,
        downloaded: await this.downloadDiditMedia(file.url, file.filename),
      })),
    );

    if (downloadedMedia.length > 1) {
      await bot.telegram.sendMediaGroup(
        normalizedChatId,
        downloadedMedia.map(({ downloaded }, index) => ({
          type: "photo",
          media: { source: downloaded.buffer, filename: downloaded.filename },
          caption:
            index === 0
              ? this.truncateTelegramCaption(mediaCaption)
              : undefined,
          parse_mode: index === 0 ? "HTML" : undefined,
        })) as any,
      );
    } else if (downloadedMedia.length === 1) {
      const [{ downloaded }] = downloadedMedia;
      await bot.telegram.sendPhoto(
        normalizedChatId,
        { source: downloaded.buffer, filename: downloaded.filename },
        {
          caption: this.truncateTelegramCaption(mediaCaption),
          parse_mode: "HTML",
        } as any,
      );
    } else {
      await bot.telegram.sendMessage(normalizedChatId, mediaCaption, {
        parse_mode: "HTML",
        disable_web_page_preview: true,
      } as any);
    }

    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        diditExportedAt: new Date(),
        diditExportError: null,
        diditExportChatId: normalizedChatId,
      },
    });

    return { skipped: false, exported: true };
  }

  async forceExportUserKycToTelegram(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });

    if (!user) {
      throw new BadRequestException("User was not found");
    }

    if (user.diditSessionId) {
      const payload = await this.retrieveUserSessionForExport(user);
      const status = this.mapStatus(this.getStatus(payload));
      const updatedUser = await this.updateUserStatus(
        user,
        status,
        payload,
        undefined,
        {
          skipAutoExport: true,
        },
      );

      return this.exportUserKycToTelegram(updatedUser, { force: true });
    }

    return this.exportUserKycToTelegram(user, { force: true });
  }

  private async updateUserStatus(
    user: User,
    status: DiditStatus,
    payload: Record<string, unknown>,
    webhookPayload?: Record<string, unknown>,
    options: DiditStatusUpdateOptions = {},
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

    const updatedUser = await this.prisma.user.update({
      where: { id: user.id },
      data: {
        startVerify: status.startVerify,
        verify: status.verify,
        ...this.extractUserProfile(payload),
        diditVerifiedAt:
          status.startVerify === START_VERIFY.SUCCESS
            ? this.extractKycCompletedAt(payload, webhookPayload) ||
              user.diditVerifiedAt ||
              undefined
            : null,
        diditStatus:
          this.firstString(payload, [
            "status",
            "decision",
            "verification_status",
          ]) || null,
        diditSessionUrl:
          this.firstString(payload, ["session_url", "url"]) ||
          user.diditSessionUrl,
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

    if (
      status.startVerify === START_VERIFY.SUCCESS &&
      !options.skipAutoExport
    ) {
      await this.exportUserKycToTelegram(updatedUser).catch(async (error) => {
        await this.prisma.user.update({
          where: { id: updatedUser.id },
          data: {
            diditExportError: this.getDiditErrorMessage(
              error,
              "Failed to export Didit KYC to Telegram",
            ),
          },
        });
      });
    }

    return updatedUser;
  }

  private async findOrCreateTelegramDiditUser(
    telegramId: string,
    sessionId: string | undefined,
    payload: Record<string, unknown>,
    webhookPayload?: Record<string, unknown>,
  ) {
    const existing = await this.prisma.user.findUnique({
      where: { telegramId },
    });
    const sessionUrl =
      this.firstString(payload, ["session_url", "url"]) ||
      (webhookPayload
        ? this.firstString(webhookPayload, ["session_url", "url"])
        : undefined);

    if (existing) {
      return this.prisma.user.update({
        where: { id: existing.id },
        data: {
          diditSessionId: sessionId || existing.diditSessionId,
          diditSessionUrl: sessionUrl || existing.diditSessionUrl,
          diditPayload: this.toJson(this.sanitizePayload(payload)),
        },
      });
    }

    const referralDefaults = await this.getReferralDefaultRates();

    return this.prisma.user.create({
      data: {
        telegramId,
        referralCode: generateReferralCode(),
        refLevel1: referralDefaults.refLevel1,
        refLevel2: referralDefaults.refLevel2,
        refTransaction: referralDefaults.refTransaction,
        diditSessionId: sessionId,
        diditSessionUrl: sessionUrl,
        diditPayload: this.toJson(this.sanitizePayload(payload)),
      },
    });
  }

  private async getReferralDefaultRates() {
    const config = await this.prisma.diditConfig.findUnique({
      where: { id: "default" },
      select: {
        defaultReferralExchangeLevel1Percent: true,
        defaultReferralExchangeLevel2Percent: true,
        defaultReferralTransferPercent: true,
      },
    });

    return {
      refLevel1: config?.defaultReferralExchangeLevel1Percent ?? 0.4,
      refLevel2: config?.defaultReferralExchangeLevel2Percent ?? 0.1,
      refTransaction: config?.defaultReferralTransferPercent ?? 20,
    };
  }

  private getTelegramVendorData(telegramId: string) {
    return `${this.telegramVendorPrefix}${telegramId}`;
  }

  private getTelegramIdFromVendorData(value?: string) {
    const raw = String(value || "").trim();

    if (!raw.startsWith(this.telegramVendorPrefix)) {
      return undefined;
    }

    const telegramId = raw.slice(this.telegramVendorPrefix.length).trim();

    return /^\d+$/.test(telegramId) ? telegramId : undefined;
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

  private shouldReuseSession(payload: Record<string, unknown>) {
    const normalizedStatus = this.normalizeDiditStatus(this.getStatus(payload));

    return [
      "NOT_STARTED",
      "IN_PROGRESS",
      "AWAITING_USER",
      "RESUBMITTED",
      "IN_REVIEW",
    ].includes(normalizedStatus);
  }

  private normalizeDiditStatus(status?: string) {
    return status?.toUpperCase().replace(/[\s-]/g, "_") || "";
  }

  private mapStatus(status?: string): DiditStatus {
    const normalizedStatus = this.normalizeDiditStatus(status);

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

  private createTelegramBot() {
    const token = process.env.BOT_TOKEN;

    if (!token) {
      throw new BadRequestException("BOT_TOKEN is not configured");
    }

    return new Telegraf(token);
  }

  private normalizeTelegramChatId(value: string) {
    let chatId = String(value || "").trim();
    if (!chatId) return "";

    chatId = chatId
      .replace(/^https?:\/\/(www\.)?t\.me\//i, "")
      .replace(/^t\.me\//i, "")
      .split("?")[0]
      .replace(/\s+/g, "");

    if (chatId.startsWith("@") || chatId.startsWith("+")) {
      return chatId;
    }

    if (/^c\/\d+/i.test(chatId)) {
      const id = chatId.split("/")[1];
      return id ? `-100${id}` : "";
    }

    if (/^-100\d+$/.test(chatId)) {
      return chatId;
    }

    if (/^-\d+$/.test(chatId)) {
      return `-100${chatId.replace(/^-/, "")}`;
    }

    if (/^\d+$/.test(chatId)) {
      return `-100${chatId}`;
    }

    if (/^[a-zA-Z][\w\d_]{4,}$/.test(chatId)) {
      return `@${chatId}`;
    }

    return chatId;
  }

  private extractKycExportProfile(
    user: User,
    payload: Record<string, unknown>,
  ) {
    const fullName =
      this.firstNestedString(payload, [
        "full_name",
        "fullName",
        "document_full_name",
      ]) || this.getUserDisplayName(user);
    const phone =
      this.firstNestedString(payload, [
        "phone",
        "phone_number",
        "phoneNumber",
        "mobile",
        "mobile_phone",
      ]) || user.phone;
    const documentNumber = this.firstNestedString(payload, [
      "document_number",
      "documentNumber",
      "passport_number",
      "passportNumber",
      "personal_number",
    ]);
    const dateOfBirth = this.firstNestedString(payload, [
      "date_of_birth",
      "dateOfBirth",
      "birth_date",
    ]);
    const kycCompletedAt =
      user.diditVerifiedAt?.toISOString() ||
      this.extractKycCompletedAt(payload);

    return {
      userId: user.id,
      telegramId: user.telegramId,
      username: user.username,
      accountId: user.accountId,
      email: user.email,
      address: user.address,
      fullName,
      phone,
      documentNumber,
      dateOfBirth,
      kycCompletedAt,
      status: this.getStatus(payload) || user.diditStatus,
      sessionId: user.diditSessionId,
    };
  }

  private formatKycExportCaption(
    profile: ReturnType<typeof this.extractKycExportProfile>,
  ) {
    const escape = (value: unknown) =>
      this.escapeTelegramHtml(String(value ?? "-"));

    return [
      `Пользователь: ${escape(profile.userId)}`,
      profile.telegramId
        ? `Telegram ID: <code>${escape(profile.telegramId)}</code>`
        : undefined,
      `Username: ${profile.username ? `@${escape(profile.username)}` : "-"}`,
      `ФИО: ${escape(profile.fullName)}`,
      `Телефон: ${escape(profile.phone)}`,
      `Документ: ${escape(profile.documentNumber)}`,
      `Дата KYC: ${escape(this.formatKycDate(profile.kycCompletedAt))}`,
    ]
      .filter(Boolean)
      .join("\n");
  }

  private formatKycDate(value?: string | Date | null) {
    if (!value) {
      return "-";
    }

    const numericValue = Number(value);
    const date =
      value instanceof Date
        ? value
        : Number.isFinite(numericValue)
          ? new Date(
              numericValue > 1_000_000_000_000
                ? numericValue
                : numericValue * 1000,
            )
          : new Date(value);

    if (!Number.isFinite(date.getTime())) {
      return String(value);
    }

    return `${date.toISOString().replace("T", " ").slice(0, 16)} UTC`;
  }

  private extractKycCompletedAt(
    decisionPayload: Record<string, unknown>,
    webhookPayload?: Record<string, unknown>,
  ) {
    const webhookDate = webhookPayload
      ? this.extractApprovedWebhookDate(webhookPayload)
      : undefined;

    if (webhookDate) {
      return webhookDate;
    }

    const decisionDate = this.extractDecisionKycDate(decisionPayload);

    return (
      decisionDate || this.extractApprovedCreatedAtFallback(decisionPayload)
    );
  }

  private extractApprovedWebhookDate(payload: Record<string, unknown>) {
    const status = this.normalizeDiditStatus(this.getStatus(payload));
    const webhookType = this.firstString(payload, ["webhook_type", "event"]);

    if (
      status !== "APPROVED" ||
      !["status.updated", "session.status.updated"].includes(
        String(webhookType || "").toLowerCase(),
      )
    ) {
      return undefined;
    }

    return this.parseDiditDate(
      this.firstDirectValue(payload, ["created_at", "createdAt"]),
    );
  }

  private extractDecisionKycDate(payload: Record<string, unknown>) {
    const decision =
      payload.decision && typeof payload.decision === "object"
        ? (payload.decision as Record<string, unknown>)
        : payload;
    const status = this.normalizeDiditStatus(this.getStatus(decision));

    if (status !== "APPROVED") {
      return undefined;
    }

    return this.parseDiditDate(
      this.firstDirectValue(decision, [
        "approved_at",
        "approvedAt",
        "completed_at",
        "completedAt",
        "verified_at",
        "verifiedAt",
        "decision_at",
        "decisionAt",
        "reviewed_at",
        "reviewedAt",
        "updated_at",
        "updatedAt",
      ]),
    );
  }

  private extractApprovedCreatedAtFallback(payload: Record<string, unknown>) {
    const decision =
      payload.decision && typeof payload.decision === "object"
        ? (payload.decision as Record<string, unknown>)
        : payload;
    const status = this.normalizeDiditStatus(this.getStatus(decision));

    if (status !== "APPROVED") {
      return undefined;
    }

    return this.parseDiditDate(
      this.firstDirectValue(decision, ["created_at", "createdAt"]) ||
        this.firstDirectValue(payload, ["created_at", "createdAt"]) ||
        this.firstNestedValue(payload, ["created_at", "createdAt"]),
    );
  }

  private firstNestedValue(value: unknown, keys: string[]): unknown {
    if (!value || typeof value !== "object") {
      return undefined;
    }

    const source = value as Record<string, unknown>;
    const directValue = this.firstDirectValue(source, keys);

    if (directValue !== undefined) {
      return directValue;
    }

    for (const nestedValue of Object.values(source)) {
      const result = this.firstNestedValue(nestedValue, keys);

      if (result !== undefined) {
        return result;
      }
    }

    return undefined;
  }

  private firstDirectValue(
    source: Record<string, unknown>,
    keys: string[],
  ): unknown {
    for (const key of keys) {
      const value = source[key];

      if (value !== undefined && value !== null && value !== "") {
        return value;
      }
    }

    return undefined;
  }

  private parseDiditDate(value: unknown) {
    if (value === undefined || value === null || value === "") {
      return undefined;
    }

    const numericValue = Number(value);
    const date = Number.isFinite(numericValue)
      ? new Date(
          numericValue > 1_000_000_000_000 ? numericValue : numericValue * 1000,
        )
      : new Date(String(value));

    return Number.isFinite(date.getTime()) ? date : undefined;
  }

  private extractKycMedia(payload: Record<string, unknown>): DiditMediaFile[] {
    const files: DiditMediaFile[] = [];
    const used = new Set<string>();
    const firstId = this.firstObjectFromArray(payload["id_verifications"]);
    const firstLiveness = this.firstObjectFromArray(payload["liveness_checks"]);

    const add = (label: string, url: unknown, filename: string) => {
      if (
        typeof url !== "string" ||
        !/^https?:\/\//i.test(url) ||
        used.has(url)
      ) {
        return;
      }
      used.add(url);
      files.push({ label, url, filename });
    };

    add(
      "Паспорт / документ: лицевая сторона",
      firstId?.front_image,
      "didit-document-front.jpg",
    );
    add(
      "Паспорт / документ: обратная сторона",
      firstId?.back_image,
      "didit-document-back.jpg",
    );
    add("Селфи / liveness", firstLiveness?.reference_image, "didit-selfie.jpg");

    return files;
  }

  private firstObjectFromArray(value: unknown) {
    return Array.isArray(value) && value[0] && typeof value[0] === "object"
      ? (value[0] as Record<string, unknown>)
      : undefined;
  }

  private escapeTelegramHtml(value: string) {
    return value
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  private truncateTelegramCaption(text: string) {
    return text.length <= 1024
      ? text
      : `${text.slice(0, 980).trim()}\n\n…обрезано`;
  }

  private async downloadDiditMedia(url: string, filename: string) {
    const response = await axios.get<ArrayBuffer>(url, {
      responseType: "arraybuffer",
      timeout: Number(process.env.DIDIT_MEDIA_TIMEOUT_MS || 20000),
      headers: { Accept: "image/*,*/*" },
    });

    return {
      buffer: Buffer.from(response.data),
      filename,
    };
  }

  private getUserDisplayName(
    user: Pick<User, "firstName" | "lastName" | "username" | "telegramId">,
  ) {
    return (
      [user.firstName, user.lastName].filter(Boolean).join(" ").trim() ||
      user.username ||
      user.telegramId ||
      "user"
    );
  }

  private async getApiKey() {
    const apiKeys = await this.getApiKeyCandidates();

    return apiKeys[0];
  }

  private async getApiKeyCandidates() {
    const config = await this.getDiditConfig();
    const apiKeys = [
      this.secretCrypto.decrypt(config?.apiKey),
      process.env.DIDIT_API_KEY,
      process.env.DIDIT_API_KEY_SECRET,
      process.env.API_KEY_SECRET,
    ].filter((key): key is string => Boolean(key?.trim()));
    const uniqueApiKeys = [...new Set(apiKeys)];

    if (!uniqueApiKeys.length) {
      throw new BadRequestException("DIDIT_API_KEY is not configured");
    }

    return uniqueApiKeys;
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

  private async retrieveDecision(sessionId: string, apiKey?: string) {
    const response = await axios.get<Record<string, unknown>>(
      `${this.baseUrl.replace(/\/$/, "")}/session/${sessionId}/decision/`,
      {
        headers: {
          "x-api-key": apiKey || (await this.getApiKey()),
        },
        timeout: Number(process.env.DIDIT_TIMEOUT_MS || 15000),
      },
    );

    return response.data;
  }

  private async retrieveSession(sessionId: string, apiKey?: string) {
    try {
      const response = await axios.get<Record<string, unknown>>(
        `${this.baseUrl.replace(/\/$/, "")}/session/${sessionId}/`,
        {
          headers: {
            "x-api-key": apiKey || (await this.getApiKey()),
          },
          timeout: Number(process.env.DIDIT_TIMEOUT_MS || 15000),
        },
      );

      return response.data;
    } catch (error) {
      if (!axios.isAxiosError(error) || error.response?.status !== 404) {
        throw error;
      }

      return this.retrieveDecision(sessionId, apiKey);
    }
  }

  private async retrieveUserSession(user: User) {
    if (user.diditSessionId) {
      try {
        return await this.retrieveSession(user.diditSessionId);
      } catch (error) {
        if (!this.isDiditNotFoundError(error)) {
          throw error;
        }
      }
    }

    const sessions = await this.findSessionsByVendorData(user.id);
    const session = this.pickBestUserSession(sessions);
    const sessionId = this.firstString(session, [
      "session_id",
      "sessionId",
      "id",
      "uuid",
    ]);

    if (!sessionId) {
      throw new BadRequestException(
        `Didit session was not found for user ${user.id}`,
      );
    }

    const payload = await this.retrieveSession(sessionId);
    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        diditSessionId: sessionId,
        diditSessionUrl:
          this.firstString(payload, ["session_url", "url"]) ||
          this.firstString(session, ["session_url", "url"]) ||
          user.diditSessionUrl,
        diditStatus: this.getStatus(payload) || user.diditStatus,
        diditPayload: this.toJson(this.sanitizePayload(payload)),
      },
    });

    return payload;
  }

  private async retrieveUserSessionForExport(user: User) {
    try {
      return await this.retrieveUserSession(user);
    } catch (error) {
      if (
        !user.diditSessionId ||
        !this.isDiditApplicationRequiredError(error)
      ) {
        throw error;
      }

      const primaryApiKey = await this.getApiKey();
      const apiKeys = await this.getApiKeyCandidates();

      for (const apiKey of apiKeys) {
        if (apiKey === primaryApiKey) continue;

        try {
          return await this.retrieveSession(user.diditSessionId, apiKey);
        } catch (fallbackError) {
          if (!this.isDiditApplicationRequiredError(fallbackError)) {
            throw fallbackError;
          }
        }
      }

      throw error;
    }
  }

  /**
   * Reads the durable verification decision by session ID. A hosted Didit
   * session may expire while its approved decision remains available.
   */
  private async retrieveVerifiedKycPayload(user: User) {
    const sessionIds = new Set<string>();
    if (user.diditSessionId) sessionIds.add(user.diditSessionId);

    let fallback: Record<string, unknown> | undefined;

    const inspectSession = async (sessionId: string) => {
      const payloads: Record<string, unknown>[] = [];

      try {
        payloads.push(await this.retrieveDecision(sessionId));
      } catch (error) {
        if (!this.isDiditNotFoundError(error)) throw error;
      }

      try {
        payloads.push(await this.retrieveSession(sessionId));
      } catch (error) {
        if (!this.isDiditNotFoundError(error)) throw error;
      }

      for (const payload of payloads) {
        fallback ||= payload;
        if (
          this.mapStatus(this.getStatus(payload)).startVerify ===
            START_VERIFY.SUCCESS &&
          this.extractKycMedia(payload).some((item) =>
            item.filename.includes("document-front"),
          ) &&
          this.extractKycMedia(payload).some((item) =>
            item.filename.includes("selfie"),
          )
        ) {
          return payload;
        }
      }

      return undefined;
    };

    for (const sessionId of sessionIds) {
      const approved = await inspectSession(sessionId);
      if (approved) return approved;
    }

    // If the saved session is stale, look for another completed session for
    // the same user instead of forcing a new verification immediately.
    const sessions = await this.findSessionsByVendorData(user.id);
    for (const session of this.pickSessionsByPriority(sessions)) {
      const sessionId = this.firstString(session, [
        "session_id",
        "sessionId",
        "id",
        "uuid",
      ]);
      if (!sessionId || sessionIds.has(sessionId)) continue;
      sessionIds.add(sessionId);

      const approved = await inspectSession(sessionId);
      if (approved) {
        await this.prisma.user.update({
          where: { id: user.id },
          data: {
            diditSessionId: sessionId,
            diditStatus: this.getStatus(approved) || user.diditStatus,
            diditPayload: this.toJson(this.sanitizePayload(approved)),
          },
        });
        return approved;
      }
    }

    return fallback || (await this.retrieveUserSession(user));
  }

  private async findSessionsByVendorData(vendorData: string) {
    const options = {
      params: {
        vendor_data: vendorData,
        session_kind: "user",
      },
      headers: {
        "x-api-key": await this.getApiKey(),
      },
      timeout: Number(process.env.DIDIT_TIMEOUT_MS || 15000),
    };
    const baseUrl = this.baseUrl.replace(/\/$/, "");
    const response = await axios
      .get<Record<string, unknown>>(`${baseUrl}/sessions/`, options)
      .catch((error) => {
        if (!this.isDiditNotFoundError(error)) {
          throw error;
        }

        return axios.get<Record<string, unknown>>(
          `${baseUrl}/session/`,
          options,
        );
      });

    return this.extractDiditRows(response.data);
  }

  private extractDiditRows(payload: Record<string, unknown>) {
    const candidates = [
      payload.results,
      payload.sessions,
      payload.data,
      payload.items,
      payload,
    ];

    for (const candidate of candidates) {
      if (Array.isArray(candidate)) {
        return candidate.filter(
          (item): item is Record<string, unknown> =>
            Boolean(item) && typeof item === "object",
        );
      }
    }

    return [];
  }

  private pickBestUserSession(sessions: Array<Record<string, unknown>>) {
    return this.pickSessionsByPriority(sessions)[0];
  }

  private pickSessionsByPriority(sessions: Array<Record<string, unknown>>) {
    const score = (session: Record<string, unknown>) => {
      const status = this.mapStatus(this.getStatus(session)).startVerify;
      if (status === START_VERIFY.SUCCESS) return 3;
      if (status === START_VERIFY.PROCESSING || status === START_VERIFY.START) {
        return 2;
      }
      return 1;
    };

    return [...sessions].sort((first, second) => {
      const scoreDiff = score(second) - score(first);
      if (scoreDiff) return scoreDiff;

      return (
        Date.parse(
          this.firstString(second, [
            "updated_at",
            "updatedAt",
            "created_at",
            "createdAt",
          ]) || "",
        ) -
        Date.parse(
          this.firstString(first, [
            "updated_at",
            "updatedAt",
            "created_at",
            "createdAt",
          ]) || "",
        )
      );
    });
  }

  private isDiditNotFoundError(error: unknown) {
    return axios.isAxiosError(error) && error.response?.status === 404;
  }

  private isDiditApplicationRequiredError(error: unknown) {
    if (!axios.isAxiosError(error) || error.response?.status !== 403) {
      return false;
    }

    const payload = error.response.data;

    return (
      Boolean(
        payload &&
          typeof payload === "object" &&
          "code" in payload &&
          (payload as { code?: unknown }).code === "application_required",
      ) ||
      (typeof payload === "string" && payload.includes("application_required"))
    );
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

    if (error instanceof Error && error.message) {
      return error.message;
    }

    return fallback;
  }

  private getDiditRequestErrorDetails(error: unknown) {
    if (axios.isAxiosError(error)) {
      return {
        message: this.getDiditErrorMessage(error, "Didit request failed"),
        code: error.code,
        status: error.response?.status,
        response: this.summarizeDiditResponse(error.response?.data),
      };
    }

    return {
      message: error instanceof Error ? error.message : String(error),
    };
  }

  private summarizeDiditResponse(value: unknown): unknown {
    if (Array.isArray(value)) {
      return { type: "array", length: value.length };
    }

    if (!value || typeof value !== "object") {
      return value;
    }

    return {
      type: "object",
      keys: Object.keys(value as Record<string, unknown>).sort(),
      status: this.getStatus(value as Record<string, unknown>),
    };
  }
}
