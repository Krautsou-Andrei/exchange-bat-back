import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from "@nestjs/common";
import {
  OFFLINE_CASHIER_STATUS,
  OFFLINE_CASH_OPERATION_STATUS,
  OFFLINE_MOVEMENT_STATUS,
  OFFLINE_MOVEMENT_TYPE,
  OFFLINE_KYC_STATUS,
  OFFLINE_SHIFT_STATUS,
  Prisma,
  START_VERIFY,
  STATUS_VERIFY,
  TELEGRAM_BOT_FUNCTIONALITY,
} from "@prisma/client";
import { createHash, createHmac, randomUUID, timingSafeEqual } from "crypto";
import * as XLSX from "xlsx";
import axios from "axios";
import { PrismaService } from "src/prisma/prisma.service";
import { RatesService } from "src/rates/rates.service";
import { Telegraf } from "telegraf";
import { SecretCryptoService } from "src/shared/services/secret-crypto.service";
import {
  CreateOfflineCashDeskDto,
  CreateOfflineCashierDto,
  CreateOfflineMovementDto,
  UpdateOfflineCashDeskDto,
  UpdateOfflineBotSettingsDto,
} from "./dto/offline-cash.dto";
import { OfflineCashStorageService } from "./offline-cash-storage.service";

type Balance = Record<string, number>;
export type OfflineQuote = {
  rateId: string;
  fromCurrency: string;
  toCurrency: string;
  fromAmount: number;
  toAmount: number;
  enteredCurrency: string;
  rate: number;
  costRate: number | null;
  rateSnapshot: Prisma.InputJsonValue;
  roundingRuleSnapshot: Prisma.InputJsonValue;
};

@Injectable()
export class OfflineCashService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly secretCrypto: SecretCryptoService,
    private readonly rates: RatesService,
    private readonly storage: OfflineCashStorageService,
  ) {}

  async listSettings() {
    const bots = await this.prisma.telegramBot.findMany({
      where: { functionality: TELEGRAM_BOT_FUNCTIONALITY.OFFLINE_CASH },
      include: { offlineSettings: true },
      orderBy: { title: "asc" },
    });
    const data = bots.map((bot) =>
      this.safeSettings(bot.id, bot.title, bot.offlineSettings),
    );
    return { data, total: data.length };
  }

  async getSettings(botId: string) {
    const bot = await this.requireOfflineBot(botId);
    const settings = await this.prisma.offlineBotSettings.findUnique({
      where: { botId },
    });
    return this.safeSettings(bot.id, bot.title, settings);
  }

  async getAdminChatId(botId: string) {
    return (
      await this.prisma.offlineBotSettings.findUnique({
        where: { botId },
        select: { adminChatId: true },
      })
    )?.adminChatId;
  }

  async updateSettings(
    botId: string,
    dto: UpdateOfflineBotSettingsDto,
    actorId?: string,
  ) {
    const bot = await this.requireOfflineBot(botId);
    if (dto.documentChatId?.trim()) {
      await this.assertDocumentChannelAccess(bot, dto.documentChatId.trim());
    }
    const settings = await this.prisma.offlineBotSettings.upsert({
      where: { botId },
      create: {
        botId,
        adminChatId: dto.adminChatId?.trim() || null,
        documentChatId: dto.documentChatId?.trim() || null,
        diditWorkflowId: dto.diditWorkflowId?.trim() || null,
        diditApplicationId: dto.diditApplicationId?.trim() || null,
        diditKycValidityDays: this.normalizeNonNegativeInteger(
          dto.diditKycValidityDays,
        ),
        driveCredentials: this.secretCrypto.encrypt(
          dto.driveCredentials?.trim(),
        ),
        driveSharedDriveId: dto.driveSharedDriveId?.trim() || null,
        driveFolderId: dto.driveFolderId?.trim() || null,
        driveExportEnabled: dto.driveExportEnabled ?? false,
        taxPercent: this.normalizeNonNegativeNumber(dto.taxPercent),
        reportCurrency: dto.reportCurrency?.trim().toUpperCase() || null,
      },
      update: {
        ...(dto.documentChatId === undefined
          ? {}
          : { documentChatId: dto.documentChatId?.trim() || null }),
        ...(dto.adminChatId === undefined
          ? {}
          : { adminChatId: dto.adminChatId?.trim() || null }),
        ...(dto.diditWorkflowId === undefined
          ? {}
          : { diditWorkflowId: dto.diditWorkflowId?.trim() || null }),
        ...(dto.diditApplicationId === undefined
          ? {}
          : { diditApplicationId: dto.diditApplicationId?.trim() || null }),
        ...(dto.diditKycValidityDays === undefined
          ? {}
          : {
              diditKycValidityDays: this.normalizeNonNegativeInteger(
                dto.diditKycValidityDays,
              ),
            }),
        ...(dto.driveCredentials?.trim()
          ? {
              driveCredentials: this.secretCrypto.encrypt(
                dto.driveCredentials.trim(),
              ),
            }
          : {}),
        ...(dto.driveSharedDriveId === undefined
          ? {}
          : { driveSharedDriveId: dto.driveSharedDriveId?.trim() || null }),
        ...(dto.driveFolderId === undefined
          ? {}
          : { driveFolderId: dto.driveFolderId?.trim() || null }),
        ...(dto.driveExportEnabled === undefined
          ? {}
          : { driveExportEnabled: dto.driveExportEnabled }),
        ...(dto.taxPercent === undefined
          ? {}
          : { taxPercent: this.normalizeNonNegativeNumber(dto.taxPercent) }),
        ...(dto.reportCurrency === undefined
          ? {}
          : {
              reportCurrency: dto.reportCurrency?.trim().toUpperCase() || null,
            }),
      },
    });
    await this.audit(
      bot.id,
      actorId,
      "OFFLINE_SETTINGS_UPDATED",
      "settings",
      settings.id,
    );
    return this.safeSettings(bot.id, bot.title, settings);
  }

  async listCashiers(botId?: string) {
    const data = await this.prisma.offlineCashier.findMany({
      where: botId ? { botId } : undefined,
      include: {
        desks: { select: { id: true, title: true, isActive: true } },
      },
      orderBy: [{ status: "asc" }, { displayName: "asc" }],
    });

    return { data, total: data.length };
  }

  async listAssignableCashierCandidates(botId: string, page = 1) {
    const limit = 10;
    const activeCashiers = await this.prisma.offlineCashier.findMany({
      where: { botId, status: OFFLINE_CASHIER_STATUS.ACTIVE },
      select: { telegramId: true },
    });
    const assignedTelegramIds = activeCashiers.map(
      (cashier) => cashier.telegramId,
    );
    const where = {
      telegramId:
        assignedTelegramIds.length > 0
          ? { notIn: assignedTelegramIds }
          : { not: null },
    };
    const [data, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        select: { id: true, telegramId: true, username: true, firstName: true },
        orderBy: { updatedAt: "desc" },
        skip: Math.max(page - 1, 0) * limit,
        take: limit,
      }),
      this.prisma.user.count({ where }),
    ]);
    return { data, total, page, limit };
  }

  async getCashierForTelegram(botId: string, telegramId: string) {
    return this.prisma.offlineCashier.findFirst({
      where: {
        botId,
        telegramId,
        status: OFFLINE_CASHIER_STATUS.ACTIVE,
      },
      include: {
        desks: {
          where: { isActive: true },
          select: { id: true, title: true, isStopped: true },
          take: 1,
        },
      },
    });
  }

  async getActiveShift(deskId: string, cashierId: string) {
    return this.prisma.offlineShift.findFirst({
      where: { deskId, cashierId, activeDeskKey: deskId },
      orderBy: { openedAt: "desc" },
    });
  }

  async getDiscrepantShift(id: string) {
    return this.prisma.offlineShift.findFirst({
      where: { id, status: OFFLINE_SHIFT_STATUS.DISCREPANCY_PENDING },
      include: { desk: true, cashier: true },
    });
  }

  async resumeDiscrepantShift(id: string, actorId?: string) {
    const shift = await this.prisma.offlineShift.findUnique({
      where: { id },
      include: { desk: true, cashier: true },
    });
    if (!shift) throw new NotFoundException("Смена не найдена");
    if (shift.status === OFFLINE_SHIFT_STATUS.OPEN) return shift;
    if (shift.status !== OFFLINE_SHIFT_STATUS.DISCREPANCY_PENDING) {
      throw new BadRequestException("Повторное закрытие смены недоступно");
    }

    const updated = await this.prisma.offlineShift.update({
      where: { id },
      data: { status: OFFLINE_SHIFT_STATUS.OPEN },
      include: { desk: true, cashier: true },
    });
    await this.audit(
      updated.desk.botId,
      actorId,
      "SHIFT_DISCREPANCY_RETRY_ENABLED",
      "shift",
      updated.id,
    );
    return updated;
  }

  async resumeDiscrepantShiftForDesk(deskId: string, actorId?: string) {
    const shift = await this.prisma.offlineShift.findFirst({
      where: { deskId, status: OFFLINE_SHIFT_STATUS.DISCREPANCY_PENDING },
      orderBy: { openedAt: "desc" },
    });
    return shift ? this.resumeDiscrepantShift(shift.id, actorId) : null;
  }

  async getOfflineDirections() {
    const rates = await this.rates.getRates();
    return rates
      .filter((rate) => rate.offlineCashEnabled && !rate.offlineCashSuspended)
      .map((rate) => ({
        id: rate.id,
        fromCurrency: rate.fromCurrency,
        toCurrency: rate.toCurrency,
      }));
  }

  async calculateQuote(
    rateId: string,
    amountValue: string,
    enteredCurrency?: string,
  ): Promise<OfflineQuote> {
    const amount = this.parsePositiveAmount(amountValue);
    const direction = await this.rates.getRateById(rateId);
    if (!direction.offlineCashEnabled || direction.offlineCashSuspended) {
      throw new BadRequestException("Направление офлайн-кассы недоступно");
    }
    const fromCurrency = this.normalizeCurrency(direction.fromCurrency);
    const toCurrency = this.normalizeCurrency(direction.toCurrency);
    const normalizedEnteredCurrency = this.normalizeCurrency(
      enteredCurrency || fromCurrency,
    );
    if (
      normalizedEnteredCurrency !== fromCurrency &&
      normalizedEnteredCurrency !== toCurrency
    ) {
      throw new BadRequestException(
        "Сумма должна быть указана в валюте направления",
      );
    }
    const selected = (
      await this.rates.getRates({
        fromCurrency: direction.fromCurrency,
        toCurrency: direction.toCurrency,
        amount: String(amount),
      })
    )[0];
    if (!selected) throw new BadRequestException("Курс валют не найден");
    const rate =
      Number(selected.rateToAmount) / Number(selected.rateFromAmount);
    if (!Number.isFinite(rate) || rate <= 0) {
      throw new BadRequestException("Для направления задан некорректный курс");
    }

    const fromAmount =
      normalizedEnteredCurrency === fromCurrency
        ? amount
        : this.roundUp(amount / rate, selected.offlineRoundingFromStep);
    const toAmount =
      normalizedEnteredCurrency === fromCurrency
        ? this.roundUp(amount * rate, selected.offlineRoundingToStep)
        : amount;

    return {
      rateId,
      fromCurrency,
      toCurrency,
      fromAmount,
      toAmount,
      enteredCurrency: normalizedEnteredCurrency,
      rate,
      costRate: selected.offlineCostRate,
      rateSnapshot: {
        rateId,
        rateFromAmount: selected.rateFromAmount,
        rateToAmount: selected.rateToAmount,
        selectedRangeId: selected.selectedRange?.id || null,
      },
      roundingRuleSnapshot: {
        fromStep: selected.offlineRoundingFromStep,
        toStep: selected.offlineRoundingToStep,
        inputCurrency: normalizedEnteredCurrency,
        inputRule:
          normalizedEnteredCurrency === fromCurrency
            ? "CEIL_OUTPUT"
            : "CEIL_INPUT",
      },
    };
  }

  async createExchangeDraft(input: {
    deskId: string;
    cashierId: string;
    quote: OfflineQuote;
  }) {
    const [desk, activeShift] = await Promise.all([
      this.prisma.offlineCashDesk.findUnique({ where: { id: input.deskId } }),
      this.getActiveShift(input.deskId, input.cashierId),
    ]);
    if (!desk || desk.isStopped || !desk.isActive) {
      throw new BadRequestException("Касса недоступна для обмена");
    }
    if (!activeShift) throw new BadRequestException("Сначала откройте смену");
    if (await this.hasPendingMovement(input.deskId)) {
      throw new ConflictException(
        "Сначала подтвердите ожидающее движение кассы",
      );
    }
    const activeExchange = await this.prisma.offlineExchange.findFirst({
      where: {
        cashierId: input.cashierId,
        status: {
          in: [
            "DRAFT",
            "AWAITING_ADMIN_APPROVAL",
            "KYC_PENDING",
            "APPROVED",
            "KYC_APPROVED",
          ],
        },
      },
      select: { id: true },
    });
    if (activeExchange) {
      throw new ConflictException(
        "Сначала завершите или отмените текущий обмен",
      );
    }
    const balances = await this.getDeskBalances(input.deskId);
    if ((balances[input.quote.toCurrency] || 0) < input.quote.toAmount) {
      throw new BadRequestException("Недостаточно средств в кассе для выдачи");
    }

    const exchange = await this.prisma.offlineExchange.create({
      data: {
        botId: desk.botId,
        deskId: desk.id,
        cashierId: input.cashierId,
        shiftId: activeShift.id,
        fromCurrency: input.quote.fromCurrency,
        toCurrency: input.quote.toCurrency,
        fromAmount: input.quote.fromAmount,
        toAmount: input.quote.toAmount,
        enteredCurrency: input.quote.enteredCurrency,
        rateId: input.quote.rateId,
        rateSnapshot: input.quote.rateSnapshot,
        costSnapshot: {
          costRate: input.quote.costRate,
          sellingRate: input.quote.rate,
        },
        roundingRuleSnapshot: input.quote.roundingRuleSnapshot,
        correlationId: randomUUID(),
      },
    });
    await this.audit(
      desk.botId,
      input.cashierId,
      "EXCHANGE_DRAFT_CREATED",
      "exchange",
      exchange.id,
    );
    return exchange;
  }

  async createExchangeKycSession(id: string) {
    const exchange = await this.prisma.offlineExchange.findUnique({
      where: { id },
    });
    if (!exchange) throw new NotFoundException("Сделка не найдена");
    if (!["DRAFT", "KYC_PENDING", "KYC_FAILED"].includes(exchange.status)) {
      throw new BadRequestException(
        "KYC недоступен для текущего статуса сделки",
      );
    }
    const settings = await this.prisma.offlineBotSettings.findUnique({
      where: { botId: exchange.botId },
    });
    const diditConfig = await this.prisma.diditConfig.findUnique({
      where: { id: "default" },
      select: { apiKey: true },
    });
    const apiKey = this.secretCrypto.decrypt(diditConfig?.apiKey);
    if (!settings?.diditWorkflowId || !apiKey) {
      throw new BadRequestException(
        "Настройте общий Didit API key и workflow ID офлайн-бота",
      );
    }
    const vendorData = `offline:${exchange.id}:${randomUUID()}`;
    const callbackBaseUrl = (
      process.env.APP_URL ||
      process.env.BACKEND_URL ||
      ""
    ).replace(/\/$/, "");
    if (!callbackBaseUrl) {
      throw new BadRequestException(
        "Для Didit укажите APP_URL или BACKEND_URL",
      );
    }
    const response = await axios.post<Record<string, unknown>>(
      `${(process.env.DIDIT_API_URL || "https://verification.didit.me/v3").replace(/\/$/, "")}/session/`,
      {
        workflow_id: settings.diditWorkflowId,
        vendor_data: vendorData,
        callback: `${callbackBaseUrl}/api/offline-cash/didit/webhook`,
        callback_method: "both",
        metadata: { offlineExchangeId: exchange.id },
        language: "ru",
      },
      {
        headers: { "Content-Type": "application/json", "x-api-key": apiKey },
        timeout: Number(process.env.DIDIT_TIMEOUT_MS || 15000),
      },
    );
    const sessionId = this.readString(response.data, [
      "session_id",
      "sessionId",
      "id",
    ]);
    const url = this.readString(response.data, ["url", "session_url"]);
    if (!sessionId || !url)
      throw new BadRequestException("Didit не вернул ссылку на верификацию");
    const updated = await this.prisma.offlineExchange.update({
      where: { id },
      data: {
        status: "KYC_PENDING",
        kycStatus: OFFLINE_KYC_STATUS.PENDING,
        diditSessionId: sessionId,
      },
    });
    await this.audit(
      exchange.botId,
      undefined,
      "EXCHANGE_KYC_STARTED",
      "exchange",
      id,
    );
    return { exchange: updated, url, sessionId };
  }

  async findManualExchangeCustomer(query: string) {
    const normalizedQuery = query.trim();
    if (!normalizedQuery) return null;
    const normalizedName = this.normalizePersonName(normalizedQuery);
    const nameParts = normalizedName.split(" ");
    const users = await this.prisma.user.findMany({
      where: {
        startVerify: START_VERIFY.SUCCESS,
        OR: [
          { passport: { equals: normalizedQuery, mode: "insensitive" } },
          ...(nameParts.length >= 2
            ? [
                {
                  firstName: {
                    equals: nameParts[0],
                    mode: Prisma.QueryMode.insensitive,
                  },
                  lastName: {
                    equals: nameParts.slice(1).join(" "),
                    mode: Prisma.QueryMode.insensitive,
                  },
                },
                {
                  firstName: {
                    equals: nameParts.slice(1).join(" "),
                    mode: Prisma.QueryMode.insensitive,
                  },
                  lastName: {
                    equals: nameParts[0],
                    mode: Prisma.QueryMode.insensitive,
                  },
                },
              ]
            : []),
        ],
      },
      select: {
        id: true,
        firstName: true,
        lastName: true,
        phone: true,
        passport: true,
        diditSessionId: true,
        diditVerifiedAt: true,
      },
      take: 10,
    });
    const matched = users.filter((user) => {
      const fullName = this.normalizePersonName(
        [user.firstName, user.lastName].filter(Boolean).join(" "),
      );
      return user.passport === normalizedQuery || fullName === normalizedName;
    });
    if (matched.length !== 1) return null;
    const user = matched[0];
    return {
      userId: user.id,
      fullName: [user.firstName, user.lastName].filter(Boolean).join(" ") || "—",
      phone: user.phone || "—",
      passport: user.passport || "—",
      diditSessionId: user.diditSessionId,
      diditVerifiedAt: user.diditVerifiedAt,
    };
  }

  async requestManualExchangeApproval(input: {
    exchangeId: string;
    cashierId: string;
    userId: string;
  }) {
    const [exchange, user] = await Promise.all([
      this.prisma.offlineExchange.findUnique({
        where: { id: input.exchangeId },
        include: { desk: true, cashier: true },
      }),
      this.prisma.user.findUnique({
        where: { id: input.userId },
        select: {
          id: true,
          firstName: true,
          lastName: true,
          phone: true,
          passport: true,
          diditSessionId: true,
          diditVerifiedAt: true,
          startVerify: true,
        },
      }),
    ]);
    if (!exchange || exchange.cashierId !== input.cashierId) {
      throw new NotFoundException("Сделка не найдена");
    }
    if (exchange.status !== "DRAFT") {
      throw new ConflictException("Ручное согласование недоступно для этой сделки");
    }
    if (!user || user.startVerify !== START_VERIFY.SUCCESS) {
      throw new BadRequestException("Клиент не прошёл верификацию Didit");
    }
    const documentNumberHash = user.passport
      ? createHash("sha256").update(user.passport).digest("hex")
      : null;
    const customer = await this.prisma.offlineCustomer.create({
      data: {
        botId: exchange.botId,
        internalReference: `manual:${exchange.id}:${user.id}`,
        fullName:
          [user.firstName, user.lastName].filter(Boolean).join(" ") || null,
        phone: user.phone || null,
        documentNumberHash,
        documentNumber: user.passport || null,
        userId: user.id,
        diditSessionId: user.diditSessionId,
        diditVerifiedAt: user.diditVerifiedAt,
        kycStatus: OFFLINE_KYC_STATUS.MANUAL_REVIEW,
      },
    });
    const updated = await this.prisma.offlineExchange.update({
      where: { id: exchange.id },
      data: {
        customerId: customer.id,
        status: "AWAITING_ADMIN_APPROVAL",
        kycStatus: OFFLINE_KYC_STATUS.MANUAL_REVIEW,
      },
      include: { desk: true, cashier: true, customer: true },
    });
    await this.audit(
      exchange.botId,
      input.cashierId,
      "EXCHANGE_MANUAL_APPROVAL_REQUESTED",
      "exchange",
      exchange.id,
    );
    return updated;
  }

  async handleDiditWebhook(
    payload: Record<string, unknown>,
    headers?: Record<string, string | string[] | undefined>,
  ) {
    const vendorData = this.readString(payload, [
      "vendor_data",
      "userId",
      "user_id",
    ]);
    const sessionId = this.readString(payload, [
      "session_id",
      "sessionId",
      "verificationSessionId",
      "id",
    ]);
    const exchange = await this.prisma.offlineExchange.findFirst({
      where: {
        OR: [
          ...(sessionId ? [{ diditSessionId: sessionId }] : []),
          ...(vendorData?.startsWith("offline:")
            ? [{ id: vendorData.split(":")[1] }]
            : []),
        ],
      },
    });
    if (!exchange) return { success: true, ignored: true };
    const settings = await this.prisma.offlineBotSettings.findUnique({
      where: { botId: exchange.botId },
    });
    const diditConfig = await this.prisma.diditConfig.findUnique({
      where: { id: "default" },
      select: { apiKey: true, webhookSecret: true },
    });
    this.verifyOfflineWebhook(
      payload,
      headers,
      this.secretCrypto.decrypt(diditConfig?.webhookSecret) || undefined,
    );
    const apiKey = this.secretCrypto.decrypt(diditConfig?.apiKey);
    if (!apiKey || !exchange.diditSessionId)
      throw new BadRequestException("Didit не настроен для офлайн-сделки");
    const decision = (
      await axios.get<Record<string, unknown>>(
        `${(process.env.DIDIT_API_URL || "https://verification.didit.me/v3").replace(/\/$/, "")}/session/${exchange.diditSessionId}/decision/`,
        {
          headers: { "x-api-key": apiKey },
          timeout: Number(process.env.DIDIT_TIMEOUT_MS || 15000),
        },
      )
    ).data;
    const status = (
      this.readString(decision, [
        "status",
        "decision",
        "verification_status",
      ]) || ""
    ).toUpperCase();
    const approved = status === "APPROVED";
    const failed = [
      "REJECTED",
      "DECLINED",
      "FAILED",
      "ABANDONED",
      "EXPIRED",
      "KYC_EXPIRED",
    ].includes(status);
    if (!approved && !failed) return { success: true, pending: true };
    if (!approved) {
      await this.prisma.offlineExchange.update({
        where: { id: exchange.id },
        data: { status: "KYC_FAILED", kycStatus: OFFLINE_KYC_STATUS.FAILED },
      });
      await this.audit(
        exchange.botId,
        undefined,
        "EXCHANGE_KYC_FAILED",
        "exchange",
        exchange.id,
      );
      return { success: true, approved: false, exchangeId: exchange.id };
    }
    const profile = this.extractOfflineProfile(decision);
    const documentHash = profile.documentNumber
      ? createHash("sha256").update(profile.documentNumber).digest("hex")
      : null;
    const profileName = this.splitPersonName(profile.fullName);
    const user = await this.findOrCreateDiditUser({
      documentNumber: profile.documentNumber || null,
      firstName: profileName.firstName,
      lastName: profileName.lastName,
      phone: profile.phone || null,
      sessionId: exchange.diditSessionId,
      decision,
    });
    const customerData = {
      userId: user.id,
      fullName: profile.fullName,
      phone: profile.phone,
      nationality: profile.nationality,
      documentNumberHash: documentHash,
      documentNumber: profile.documentNumber,
      diditSessionId: exchange.diditSessionId,
      diditDecisionId: this.readString(decision, ["decision_id", "id"]),
      diditVerifiedAt: new Date(),
      kycStatus: OFFLINE_KYC_STATUS.VERIFIED,
    };
    const customer = exchange.customerId
      ? await this.prisma.offlineCustomer.update({
          where: { id: exchange.customerId },
          data: customerData,
        })
      : await this.prisma.offlineCustomer.create({
          data: {
            botId: exchange.botId,
            internalReference: `didit:${exchange.id}`,
            ...customerData,
          },
        });
    await this.prisma.offlineExchange.update({
      where: { id: exchange.id },
      data: {
        status: "KYC_APPROVED",
        kycStatus: OFFLINE_KYC_STATUS.VERIFIED,
        customerId: customer.id,
        diditDecisionId: customer.diditDecisionId,
      },
    });
    await this.audit(
      exchange.botId,
      undefined,
      "EXCHANGE_KYC_APPROVED",
      "exchange",
      exchange.id,
    );
    return { success: true, approved: true, exchangeId: exchange.id };
  }

  async approveExchange(id: string, actorId?: string) {
    const exchange = await this.prisma.offlineExchange.findUnique({
      where: { id },
    });
    if (!exchange) throw new NotFoundException("Сделка не найдена");
    if (exchange.status === "APPROVED") return exchange;
    if (exchange.status !== "AWAITING_ADMIN_APPROVAL") {
      throw new BadRequestException(
        "Сделку нельзя подтвердить в текущем статусе",
      );
    }
    const updated = await this.prisma.offlineExchange.update({
      where: { id },
      data: {
        status: "APPROVED",
        approvedByAdminId: actorId || null,
        approvedAt: new Date(),
      },
    });
    await this.audit(
      exchange.botId,
      actorId,
      "EXCHANGE_APPROVED",
      "exchange",
      id,
    );
    return updated;
  }

  async rejectExchange(id: string, reason: string, actorId?: string) {
    const exchange = await this.prisma.offlineExchange.findUnique({
      where: { id },
    });
    if (!exchange) throw new NotFoundException("Сделка не найдена");
    if (["COMPLETED", "CANCELED", "REJECTED"].includes(exchange.status)) {
      throw new BadRequestException(
        "Сделку нельзя отклонить в текущем статусе",
      );
    }
    const updated = await this.prisma.offlineExchange.update({
      where: { id },
      data: { status: "REJECTED", cancellationReason: reason.trim() || null },
    });
    await this.audit(
      exchange.botId,
      actorId,
      "EXCHANGE_REJECTED",
      "exchange",
      id,
    );
    return updated;
  }

  async cancelExchange(id: string, reason: string, actorId?: string) {
    const exchange = await this.prisma.offlineExchange.findUnique({
      where: { id },
    });
    if (!exchange) throw new NotFoundException("Сделка не найдена");
    if (["COMPLETED", "CANCELED"].includes(exchange.status)) {
      throw new BadRequestException("Сделку нельзя отменить в текущем статусе");
    }
    const updated = await this.prisma.offlineExchange.update({
      where: { id },
      data: {
        status: "CANCELED",
        canceledAt: new Date(),
        cancellationReason: reason.trim() || null,
      },
    });
    await this.audit(
      exchange.botId,
      actorId,
      "EXCHANGE_CANCELED",
      "exchange",
      id,
    );
    return updated;
  }

  async completeExchange(id: string, actorId?: string) {
    const exchange = await this.prisma.offlineExchange.findUnique({
      where: { id },
      include: { desk: true },
    });
    if (!exchange) throw new NotFoundException("Сделка не найдена");
    if (exchange.status === "COMPLETED") return exchange;
    if (!["APPROVED", "KYC_APPROVED"].includes(exchange.status)) {
      throw new BadRequestException("Сделка не прошла проверку клиента");
    }
    const balances = await this.getDeskBalances(exchange.deskId);
    if ((balances[exchange.toCurrency] || 0) < exchange.toAmount) {
      throw new BadRequestException("Недостаточно средств в кассе для выдачи");
    }
    const settings = await this.prisma.offlineBotSettings.findUnique({
      where: { botId: exchange.botId },
      select: { taxPercent: true },
    });
    const costRate = Number((exchange.costSnapshot as any)?.costRate);
    const sellingRate = Number((exchange.costSnapshot as any)?.sellingRate);
    const margin =
      Number.isFinite(costRate) && Number.isFinite(sellingRate)
        ? Math.max(0, sellingRate - costRate) * exchange.fromAmount
        : 0;
    const taxAmount = (margin * (settings?.taxPercent || 0)) / 100;
    const completed = await this.prisma.$transaction(async (tx) => {
      const changed = await tx.offlineExchange.updateMany({
        where: { id, status: { in: ["APPROVED", "KYC_APPROVED"] } },
        data: {
          status: "COMPLETED",
          completedAt: new Date(),
          margin,
          taxAmount,
          netProfit: margin - taxAmount,
        },
      });
      if (!changed.count)
        return tx.offlineExchange.findUniqueOrThrow({ where: { id } });
      await tx.offlineCashMovement.createMany({
        data: [
          {
            deskId: exchange.deskId,
            cashierId: exchange.cashierId,
            shiftId: exchange.shiftId,
            exchangeId: id,
            type: "EXCHANGE",
            status: "POSTED",
            currency: exchange.fromCurrency,
            amount: exchange.fromAmount,
            idempotencyKey: `${exchange.correlationId}:from`,
            correlationId: exchange.correlationId,
            postedAt: new Date(),
            rateSnapshot: exchange.rateSnapshot as Prisma.InputJsonValue,
            costSnapshot: exchange.costSnapshot as Prisma.InputJsonValue,
            roundingRuleSnapshot:
              exchange.roundingRuleSnapshot as Prisma.InputJsonValue,
          },
          {
            deskId: exchange.deskId,
            cashierId: exchange.cashierId,
            shiftId: exchange.shiftId,
            exchangeId: id,
            type: "EXCHANGE",
            status: "POSTED",
            currency: exchange.toCurrency,
            amount: -exchange.toAmount,
            idempotencyKey: `${exchange.correlationId}:to`,
            correlationId: exchange.correlationId,
            postedAt: new Date(),
            rateSnapshot: exchange.rateSnapshot as Prisma.InputJsonValue,
            costSnapshot: exchange.costSnapshot as Prisma.InputJsonValue,
            roundingRuleSnapshot:
              exchange.roundingRuleSnapshot as Prisma.InputJsonValue,
          },
        ],
      });
      return tx.offlineExchange.findUniqueOrThrow({ where: { id } });
    });
    await this.audit(
      exchange.botId,
      actorId,
      "EXCHANGE_COMPLETED",
      "exchange",
      id,
    );
    await this.storage.publishExchangeDocuments(id).catch(() => undefined);
    return completed;
  }

  async getExchangeForCashier(id: string, cashierId: string) {
    const exchange = await this.prisma.offlineExchange.findFirst({
      where: { id, cashierId },
      include: { desk: true, cashier: true, customer: true },
    });
    if (!exchange) throw new NotFoundException("Сделка не найдена");
    return exchange;
  }

  async exportExchanges(params: {
    deskId?: string;
    cashierId?: string;
    status?: string;
    from?: Date;
    to?: Date;
  }) {
    const rows = await this.prisma.offlineExchange.findMany({
      where: {
        ...(params.deskId ? { deskId: params.deskId } : {}),
        ...(params.cashierId ? { cashierId: params.cashierId } : {}),
        ...(params.status ? { status: params.status as any } : {}),
        ...(params.from || params.to
          ? {
              createdAt: {
                ...(params.from ? { gte: params.from } : {}),
                ...(params.to ? { lte: params.to } : {}),
              },
            }
          : {}),
      },
      include: { desk: true, cashier: true, customer: true, documents: true },
      orderBy: { createdAt: "desc" },
    });
    const sheetRows = rows.map((item) => ({
      "ID сделки": item.id,
      Касса: item.desk.title,
      Кассир: item.cashier.displayName,
      Статус: item.status,
      Отдаёт: `${item.fromAmount} ${item.fromCurrency}`,
      Получает: `${item.toAmount} ${item.toCurrency}`,
      "Курс продажи": (item.costSnapshot as any)?.sellingRate ?? "",
      Себестоимость: (item.costSnapshot as any)?.costRate ?? "",
      Маржа: item.margin ?? "",
      Налог: item.taxAmount ?? "",
      "Чистая прибыль": item.netProfit ?? "",
      KYC: item.kycStatus,
      "Документы Drive": item.documents
        .map((doc) => doc.driveFileId)
        .join(", "),
      Создано: item.createdAt.toISOString(),
      Завершено: item.completedAt?.toISOString() ?? "",
    }));
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      book,
      XLSX.utils.json_to_sheet(sheetRows),
      "Offline exchanges",
    );
    return XLSX.write(book, { type: "buffer", bookType: "xlsx" }) as Buffer;
  }

  async createCashier(dto: CreateOfflineCashierDto, actorId?: string) {
    await this.requireOfflineBot(dto.botId);

    const cashier = await this.prisma.offlineCashier.create({
      data: {
        botId: dto.botId,
        telegramId: dto.telegramId.trim(),
        displayName: dto.displayName.trim(),
        username: dto.username?.trim() || null,
      },
    });
    await this.audit(
      dto.botId,
      actorId,
      "CASHIER_CREATED",
      "cashier",
      cashier.id,
    );
    return cashier;
  }

  async provisionCashierDesk(input: {
    botId: string;
    title: string;
    telegramId: string;
    actorId?: string;
  }) {
    await this.requireOfflineBot(input.botId);
    const telegramId = input.telegramId.trim();
    const title = input.title.trim();
    if (!/^\d+$/.test(telegramId) || !title) {
      throw new BadRequestException(
        "Укажите название кассы и корректный Telegram ID",
      );
    }
    const user = await this.prisma.user.findUnique({
      where: { telegramId },
      select: { username: true },
    });
    if (!user) {
      throw new BadRequestException(
        "Пользователь ещё не запускал этого бота. Попросите его нажать /start и повторите ввод Telegram ID",
      );
    }
    const currencies = this.normalizeCurrencies(
      (await this.rates.getRates())
        .filter((rate) => rate.offlineCashEnabled)
        .flatMap((rate) => [rate.fromCurrency, rate.toCurrency]),
    );
    const result = await this.prisma.$transaction(async (tx) => {
      const existingTitle = await tx.offlineCashDesk.findFirst({
        where: {
          botId: input.botId,
          title: { equals: title, mode: "insensitive" },
        },
        select: { id: true },
      });
      if (existingTitle) {
        throw new ConflictException("Касса с таким названием уже существует");
      }
      const cashier = await tx.offlineCashier.upsert({
        where: { botId_telegramId: { botId: input.botId, telegramId } },
        create: {
          botId: input.botId,
          telegramId,
          username: user.username || null,
          displayName: title,
        },
        update: {
          username: user.username || null,
          displayName: title,
          status: OFFLINE_CASHIER_STATUS.ACTIVE,
        },
      });
      const existingDesk = await tx.offlineCashDesk.findFirst({
        where: { assignedCashierId: cashier.id, isActive: true },
        select: { id: true },
      });
      if (existingDesk) {
        throw new ConflictException(
          "За этим кассиром уже закреплена активная касса",
        );
      }
      const desk = await tx.offlineCashDesk.create({
        data: {
          botId: input.botId,
          title,
          assignedCashierId: cashier.id,
          assignedByAdminId: input.actorId || null,
          currencies: {
            create: currencies.map((currency) => ({ currency })),
          },
        },
      });
      return { cashier, desk };
    });
    await this.audit(
      input.botId,
      input.actorId,
      "CASHIER_AND_DESK_CREATED",
      "desk",
      result.desk.id,
    );
    return result;
  }

  async assignCashierToExistingDesk(input: {
    botId: string;
    deskId: string;
    title: string;
    telegramId: string;
    actorId?: string;
  }) {
    await this.requireOfflineBot(input.botId);
    const telegramId = input.telegramId.trim();
    const title = input.title.trim();
    if (!/^\d+$/.test(telegramId) || !title) {
      throw new BadRequestException(
        "Укажите название кассы и корректный Telegram ID",
      );
    }
    const user = await this.prisma.user.findUnique({
      where: { telegramId },
      select: { username: true },
    });
    if (!user) {
      throw new BadRequestException(
        "Пользователь ещё не запускал этого бота. Попросите его нажать /start и повторите ввод Telegram ID",
      );
    }

    const result = await this.prisma.$transaction(async (tx) => {
      const desk = await tx.offlineCashDesk.findUnique({
        where: { id: input.deskId },
        select: {
          id: true,
          botId: true,
          title: true,
          isActive: true,
          isStopped: true,
          assignedCashierId: true,
        },
      });
      if (!desk || desk.botId !== input.botId) {
        throw new NotFoundException("Касса не найдена");
      }
      if (!desk.isActive || desk.isStopped || desk.assignedCashierId) {
        throw new ConflictException("Касса недоступна для назначения кассира");
      }
      const activeShift = await tx.offlineShift.findFirst({
        where: { deskId: desk.id, activeDeskKey: desk.id },
        select: { id: true },
      });
      if (activeShift) {
        throw new ConflictException("Нельзя назначить кассира кассе с открытой сменой");
      }
      const existingTitle = await tx.offlineCashDesk.findFirst({
        where: {
          botId: input.botId,
          id: { not: desk.id },
          title: { equals: title, mode: "insensitive" },
        },
        select: { id: true },
      });
      if (existingTitle) {
        throw new ConflictException("Касса с таким названием уже существует");
      }
      const cashier = await tx.offlineCashier.upsert({
        where: { botId_telegramId: { botId: input.botId, telegramId } },
        create: {
          botId: input.botId,
          telegramId,
          username: user.username || null,
          displayName: title,
        },
        update: {
          username: user.username || null,
          displayName: title,
          status: OFFLINE_CASHIER_STATUS.ACTIVE,
        },
      });
      const assignedDesk = await tx.offlineCashDesk.findFirst({
        where: { assignedCashierId: cashier.id, isActive: true },
        select: { id: true },
      });
      if (assignedDesk) {
        throw new ConflictException(
          "За этим кассиром уже закреплена активная касса",
        );
      }
      const updatedDesk = await tx.offlineCashDesk.update({
        where: { id: desk.id },
        data: {
          title,
          assignedCashierId: cashier.id,
          assignedByAdminId: input.actorId || null,
        },
      });
      return { cashier, desk: updatedDesk };
    });
    await this.audit(
      input.botId,
      input.actorId,
      "CASHIER_ASSIGNED_TO_EXISTING_DESK",
      "desk",
      result.desk.id,
    );
    return result;
  }

  async deactivateCashier(id: string, actorId?: string) {
    const activeShift = await this.prisma.offlineShift.findFirst({
      where: { cashierId: id, activeCashierKey: id },
      select: { id: true },
    });
    if (activeShift) {
      throw new ConflictException(
        "Нельзя удалить кассира с открытой сменой. Сначала закройте смену",
      );
    }
    const cashier = await this.prisma.offlineCashier.update({
      where: { id },
      data: { status: OFFLINE_CASHIER_STATUS.DEACTIVATED },
    });
    await this.prisma.offlineCashDesk.updateMany({
      where: { assignedCashierId: id },
      data: { assignedCashierId: null },
    });
    await this.audit(
      cashier.botId,
      actorId,
      "CASHIER_DEACTIVATED",
      "cashier",
      cashier.id,
    );
    return cashier;
  }

  async listDesks(botId?: string) {
    const desks = await this.prisma.offlineCashDesk.findMany({
      where: botId ? { botId } : undefined,
      include: {
        assignedCashier: true,
        currencies: { orderBy: { currency: "asc" } },
        shifts: {
          where: { activeDeskKey: { not: null } },
          select: { id: true, status: true, openedAt: true },
          take: 1,
        },
      },
      orderBy: { title: "asc" },
    });
    const balances = await this.getBalancesForDeskIds(
      desks.map((desk) => desk.id),
    );

    return {
      data: desks.map((desk) => ({
        ...desk,
        balances: balances.get(desk.id) || {},
        activeShift: desk.shifts[0] || null,
      })),
      total: desks.length,
    };
  }

  async getDesk(id: string) {
    const desk = await this.prisma.offlineCashDesk.findUnique({
      where: { id },
      include: {
        assignedCashier: true,
        currencies: { orderBy: { currency: "asc" } },
        shifts: {
          orderBy: { openedAt: "desc" },
          take: 10,
          include: { cashier: true },
        },
      },
    });
    if (!desk) throw new NotFoundException("Касса не найдена");

    return { ...desk, balances: await this.getDeskBalances(id) };
  }

  async createDesk(dto: CreateOfflineCashDeskDto, actorId?: string) {
    await this.requireOfflineBot(dto.botId);
    await this.assertCashierBelongsToBot(dto.assignedCashierId, dto.botId);
    const currencies = this.normalizeCurrencies(dto.currencies || []);
    const desk = await this.prisma.$transaction(async (tx) => {
      const existingTitle = await tx.offlineCashDesk.findFirst({
        where: {
          botId: dto.botId,
          title: { equals: dto.title.trim(), mode: "insensitive" },
        },
        select: { id: true },
      });
      if (existingTitle) {
        throw new ConflictException("Касса с таким названием уже существует");
      }
      const created = await tx.offlineCashDesk.create({
        data: {
          botId: dto.botId,
          title: dto.title.trim(),
          assignedCashierId: dto.assignedCashierId || null,
          assignedByAdminId: dto.assignedCashierId ? actorId || null : null,
        },
      });
      if (currencies.length) {
        await tx.offlineCashDeskCurrency.createMany({
          data: currencies.map((currency) => ({
            deskId: created.id,
            currency,
          })),
        });
      }
      return created;
    });
    await this.audit(dto.botId, actorId, "DESK_CREATED", "desk", desk.id);
    return this.getDesk(desk.id);
  }

  async updateDesk(
    id: string,
    dto: UpdateOfflineCashDeskDto,
    actorId?: string,
  ) {
    const current = await this.prisma.offlineCashDesk.findUnique({
      where: { id },
    });
    if (!current) throw new NotFoundException("Касса не найдена");
    await this.assertCashierBelongsToBot(dto.assignedCashierId, current.botId);
    if (dto.title !== undefined) {
      const existingTitle = await this.prisma.offlineCashDesk.findFirst({
        where: {
          botId: current.botId,
          id: { not: id },
          title: { equals: dto.title.trim(), mode: "insensitive" },
        },
        select: { id: true },
      });
      if (existingTitle) {
        throw new ConflictException("Касса с таким названием уже существует");
      }
    }
    const desk = await this.prisma.offlineCashDesk.update({
      where: { id },
      data: {
        ...(dto.title === undefined ? {} : { title: dto.title.trim() }),
        ...(dto.assignedCashierId === undefined
          ? {}
          : {
              assignedCashierId: dto.assignedCashierId || null,
              assignedByAdminId: dto.assignedCashierId ? actorId || null : null,
            }),
        ...(dto.isActive === undefined ? {} : { isActive: dto.isActive }),
        ...(dto.isStopped === undefined
          ? {}
          : {
              isStopped: dto.isStopped,
              stoppedReason: dto.isStopped
                ? dto.stoppedReason?.trim() || null
                : null,
              stoppedAt: dto.isStopped ? new Date() : null,
              stoppedByAdminId: dto.isStopped ? actorId || null : null,
            }),
      },
    });
    await this.audit(current.botId, actorId, "DESK_UPDATED", "desk", id);
    return desk;
  }

  async stopDesk(id: string, reason: string, actorId?: string) {
    const normalizedReason = reason.trim();
    if (!normalizedReason) {
      throw new BadRequestException("Укажите причину остановки кассы");
    }
    const current = await this.prisma.offlineCashDesk.findUnique({
      where: { id },
      include: {
        assignedCashier: { select: { telegramId: true } },
      },
    });
    if (!current) throw new NotFoundException("Касса не найдена");
    if (current.isStopped) {
      throw new ConflictException("Касса уже остановлена");
    }
    const desk = await this.prisma.offlineCashDesk.update({
      where: { id },
      data: {
        isStopped: true,
        stoppedReason: normalizedReason,
        stoppedAt: new Date(),
        stoppedByAdminId: actorId || null,
      },
    });
    await this.audit(current.botId, actorId, "DESK_STOPPED", "desk", id);
    return { desk, cashierTelegramId: current.assignedCashier?.telegramId };
  }

  async addDeskCurrency(deskId: string, currency: string, actorId?: string) {
    const desk = await this.prisma.offlineCashDesk.findUnique({
      where: { id: deskId },
    });
    if (!desk) throw new NotFoundException("Касса не найдена");
    const normalizedCurrency = this.normalizeCurrency(currency);
    const item = await this.prisma.offlineCashDeskCurrency.upsert({
      where: { deskId_currency: { deskId, currency: normalizedCurrency } },
      create: { deskId, currency: normalizedCurrency },
      update: { isActive: true, removalRequested: false },
    });
    await this.audit(
      desk.botId,
      actorId,
      "DESK_CURRENCY_ENABLED",
      "deskCurrency",
      item.id,
    );
    return item;
  }

  async getDeskBalances(deskId: string): Promise<Balance> {
    const balances = await this.getBalancesForDeskIds([deskId]);
    return balances.get(deskId) || {};
  }

  async getLastClosedShiftBalances(deskId: string): Promise<Balance | null> {
    const shift = await this.prisma.offlineShift.findFirst({
      where: { deskId, status: OFFLINE_SHIFT_STATUS.CLOSED },
      orderBy: { closedAt: "desc" },
      select: { actualBalances: true, closingBalances: true },
    });
    const balances = shift?.actualBalances || shift?.closingBalances;
    if (!balances || typeof balances !== "object" || Array.isArray(balances)) {
      return null;
    }
    return Object.entries(balances).reduce<Balance>(
      (result, [currency, value]) => {
        if (typeof value === "number" && Number.isFinite(value)) {
          result[currency] = value;
        }
        return result;
      },
      {},
    );
  }

  async getAssignedAdminTelegramId(deskId: string) {
    const desk = await this.prisma.offlineCashDesk.findUnique({
      where: { id: deskId },
      select: { assignedByAdminId: true },
    });
    if (!desk) return null;
    const assignmentAudit = desk.assignedByAdminId
      ? null
      : await this.prisma.offlineAuditLog.findFirst({
          where: {
            entityKind: "desk",
            entityId: deskId,
            event: "CASHIER_AND_DESK_CREATED",
            actorId: { not: null },
          },
          orderBy: { createdAt: "desc" },
          select: { actorId: true },
        });
    const adminId = desk.assignedByAdminId || assignmentAudit?.actorId;
    if (!adminId) return null;
    return (
      await this.prisma.admin.findUnique({
        where: { id: adminId },
        select: { telegramId: true },
      })
    )?.telegramId;
  }

  async openShift(deskId: string, cashierId: string, actorId?: string) {
    const desk = await this.prisma.offlineCashDesk.findUnique({
      where: { id: deskId },
    });
    if (!desk || !desk.isActive || desk.isStopped) {
      throw new BadRequestException("Касса недоступна для открытия смены");
    }
    if (desk.assignedCashierId !== cashierId) {
      throw new BadRequestException("Кассир не назначен на эту кассу");
    }
    const cashier = await this.prisma.offlineCashier.findUnique({
      where: { id: cashierId },
    });
    if (!cashier || cashier.status !== OFFLINE_CASHIER_STATUS.ACTIVE) {
      throw new BadRequestException("Кассир не активен");
    }

    const openingBalances = await this.getDeskBalances(deskId);
    try {
      const shift = await this.prisma.offlineShift.create({
        data: {
          deskId,
          cashierId,
          activeDeskKey: deskId,
          activeCashierKey: cashierId,
          openingBalances: openingBalances as Prisma.InputJsonValue,
        },
      });
      await this.audit(
        desk.botId,
        actorId || cashierId,
        "SHIFT_OPENED",
        "shift",
        shift.id,
      );
      return shift;
    } catch (error) {
      if (this.isUniqueConstraint(error)) {
        throw new ConflictException(
          "У кассы или кассира уже есть открытая смена",
        );
      }
      throw error;
    }
  }

  async openShiftWithApprovedBalances(
    deskId: string,
    cashierId: string,
    actualBalances: Balance,
    actorId?: string,
  ) {
    const [desk, cashier, expectedBalances] = await Promise.all([
      this.prisma.offlineCashDesk.findUnique({ where: { id: deskId } }),
      this.prisma.offlineCashier.findUnique({ where: { id: cashierId } }),
      this.getDeskBalances(deskId),
    ]);
    if (!desk || !desk.isActive || desk.isStopped) {
      throw new BadRequestException("Касса недоступна для открытия смены");
    }
    if (
      desk.assignedCashierId !== cashierId ||
      !cashier ||
      cashier.status !== OFFLINE_CASHIER_STATUS.ACTIVE
    ) {
      throw new BadRequestException("Кассир не назначен на эту кассу");
    }
    const currencies = new Set([
      ...Object.keys(expectedBalances),
      ...Object.keys(actualBalances),
    ]);
    const corrections = [...currencies]
      .map((currency) => ({
        currency,
        amount: Number(
          (
            (actualBalances[currency] ?? 0) - (expectedBalances[currency] ?? 0)
          ).toFixed(8),
        ),
      }))
      .filter((item) => item.amount !== 0);
    try {
      const shift = await this.prisma.$transaction(async (tx) => {
        const openingBalances = { ...expectedBalances };
        for (const correction of corrections) {
          openingBalances[correction.currency] = Number(
            (
              (openingBalances[correction.currency] ?? 0) + correction.amount
            ).toFixed(8),
          );
        }
        const created = await tx.offlineShift.create({
          data: {
            deskId,
            cashierId,
            activeDeskKey: deskId,
            activeCashierKey: cashierId,
            openingBalances: openingBalances as Prisma.InputJsonValue,
          },
        });
        if (corrections.length) {
          await tx.offlineCashMovement.createMany({
            data: corrections.map((correction) => ({
              deskId,
              cashierId,
              shiftId: created.id,
              type: OFFLINE_MOVEMENT_TYPE.ADJUSTMENT,
              status: OFFLINE_MOVEMENT_STATUS.POSTED,
              currency: correction.currency,
              amount: correction.amount,
              reason: "OPENING_BALANCE_CONFIRMED_BY_ADMIN",
              idempotencyKey: randomUUID(),
              correlationId: created.id,
              postedAt: new Date(),
            })),
          });
        }
        return created;
      });
      await this.audit(
        desk.botId,
        actorId || cashierId,
        "SHIFT_OPENED_WITH_APPROVED_BALANCES",
        "shift",
        shift.id,
      );
      return shift;
    } catch (error) {
      if (this.isUniqueConstraint(error)) {
        throw new ConflictException(
          "У кассы или кассира уже есть открытая смена",
        );
      }
      throw error;
    }
  }

  async closeShift(
    deskId: string,
    cashierId: string,
    actualBalances: Balance,
    actorId?: string,
  ) {
    const activeShift = await this.getActiveShift(deskId, cashierId);
    if (!activeShift)
      throw new BadRequestException("Открытая смена не найдена");
    const [expectedBalances, desk] = await Promise.all([
      this.getDeskBalances(deskId),
      this.prisma.offlineCashDesk.findUniqueOrThrow({ where: { id: deskId } }),
    ]);
    const currencies = new Set([
      ...Object.keys(expectedBalances),
      ...Object.keys(actualBalances),
    ]);
    const discrepancies = [...currencies].reduce<Balance>(
      (result, currency) => {
        const expected = expectedBalances[currency] || 0;
        const actual = actualBalances[currency] || 0;
        const difference = Number((actual - expected).toFixed(8));
        if (difference !== 0) result[currency] = difference;
        return result;
      },
      {},
    );

    if (Object.keys(discrepancies).length) {
      await this.prisma.offlineShift.update({
        where: { id: activeShift.id },
        data: {
          status: OFFLINE_SHIFT_STATUS.DISCREPANCY_PENDING,
          actualBalances: actualBalances as Prisma.InputJsonValue,
          discrepancy: discrepancies as Prisma.InputJsonValue,
        },
      });
      await this.audit(
        desk.botId,
        actorId || cashierId,
        "SHIFT_DISCREPANCY_REPORTED",
        "shift",
        activeShift.id,
      );
      throw new ConflictException(
        "Остатки не совпали. Требуется решение администратора",
      );
    }

    const shift = await this.prisma.offlineShift.update({
      where: { id: activeShift.id },
      data: {
        status: OFFLINE_SHIFT_STATUS.CLOSED,
        closingBalances: expectedBalances as Prisma.InputJsonValue,
        actualBalances: actualBalances as Prisma.InputJsonValue,
        closedAt: new Date(),
        activeDeskKey: null,
        activeCashierKey: null,
      },
    });
    await this.audit(
      desk.botId,
      actorId || cashierId,
      "SHIFT_CLOSED",
      "shift",
      shift.id,
    );
    return shift;
  }

  async closeShiftWithApprovedBalances(
    deskId: string,
    cashierId: string,
    actualBalances: Balance,
    actorId?: string,
  ) {
    const activeShift = await this.getActiveShift(deskId, cashierId);
    if (
      !activeShift ||
      activeShift.status !== OFFLINE_SHIFT_STATUS.DISCREPANCY_PENDING
    ) {
      throw new BadRequestException(
        "Подтверждение расхождения для закрытия смены недоступно",
      );
    }
    const expectedBalances = await this.getDeskBalances(deskId);
    const currencies = new Set([
      ...Object.keys(expectedBalances),
      ...Object.keys(actualBalances),
    ]);
    const corrections = [...currencies]
      .map((currency) => ({
        currency,
        amount: Number(
          (
            (actualBalances[currency] || 0) - (expectedBalances[currency] || 0)
          ).toFixed(8),
        ),
      }))
      .filter((correction) => correction.amount !== 0);

    const shift = await this.prisma.$transaction(async (tx) => {
      if (corrections.length) {
        await tx.offlineCashMovement.createMany({
          data: corrections.map((correction) => ({
            deskId,
            cashierId,
            shiftId: activeShift.id,
            type: OFFLINE_MOVEMENT_TYPE.ADJUSTMENT,
            status: OFFLINE_MOVEMENT_STATUS.POSTED,
            currency: correction.currency,
            amount: correction.amount,
            reason: "CLOSING_BALANCE_APPROVED_BY_ADMIN",
            idempotencyKey: randomUUID(),
            correlationId: activeShift.id,
            postedAt: new Date(),
          })),
        });
      }
      return tx.offlineShift.update({
        where: { id: activeShift.id },
        data: {
          status: OFFLINE_SHIFT_STATUS.CLOSED,
          closingBalances: actualBalances as Prisma.InputJsonValue,
          actualBalances: actualBalances as Prisma.InputJsonValue,
          closedAt: new Date(),
          activeDeskKey: null,
          activeCashierKey: null,
        },
      });
    });
    await this.audit(
      (
        await this.prisma.offlineCashDesk.findUniqueOrThrow({
          where: { id: deskId },
          select: { botId: true },
        })
      ).botId,
      actorId || cashierId,
      "SHIFT_CLOSED_WITH_APPROVED_DISCREPANCY",
      "shift",
      shift.id,
    );
    return shift;
  }

  async createMovementOperation(input: {
    deskId: string;
    type: "DEPOSIT" | "WITHDRAWAL";
    actorId?: string;
  }) {
    const desk = await this.prisma.offlineCashDesk.findUnique({
      where: { id: input.deskId },
      include: { assignedCashier: true },
    });
    if (!desk || !desk.isActive || desk.isStopped) {
      throw new BadRequestException("Касса недоступна");
    }
    if (!desk.assignedCashier) {
      throw new BadRequestException("У кассы не назначен кассир");
    }
    const pending = await this.prisma.offlineCashOperation.findFirst({
      where: {
        deskId: desk.id,
        status: {
          in: [
            OFFLINE_CASH_OPERATION_STATUS.DRAFT,
            OFFLINE_CASH_OPERATION_STATUS.CASHIER_PENDING,
            OFFLINE_CASH_OPERATION_STATUS.ADMIN_RECEIPT_PENDING,
          ],
        },
      },
      select: { id: true },
    });
    if (pending) {
      throw new ConflictException(
        "Сначала завершите или отмените ожидающую операцию кассы",
      );
    }
    const operation = await this.prisma.offlineCashOperation.create({
      data: {
        botId: desk.botId,
        deskId: desk.id,
        cashierId: desk.assignedCashier.id,
        createdByAdminId: input.actorId || null,
        type: input.type,
        correlationId: randomUUID(),
      },
      include: { desk: true, cashier: true, movements: true },
    });
    await this.audit(
      desk.botId,
      input.actorId,
      "MOVEMENT_OPERATION_CREATED",
      "movementOperation",
      operation.id,
    );
    return operation;
  }

  async addMovementOperationAmount(
    operationId: string,
    currencyValue: string,
    amountValue: string,
    actorId?: string,
  ) {
    const operation = await this.prisma.offlineCashOperation.findUnique({
      where: { id: operationId },
      include: {
        desk: { include: { currencies: true } },
        movements: true,
      },
    });
    if (
      !operation ||
      operation.status !== OFFLINE_CASH_OPERATION_STATUS.DRAFT
    ) {
      throw new BadRequestException("Операция недоступна для изменения");
    }
    const currency = this.normalizeCurrency(currencyValue);
    if (
      !operation.desk.currencies.some(
        (item) => item.isActive && item.currency === currency,
      )
    ) {
      throw new BadRequestException("Валюта не включена для этой кассы");
    }
    const amount = this.parsePositiveAmount(amountValue);
    const signedAmount =
      operation.type === OFFLINE_MOVEMENT_TYPE.WITHDRAWAL ? -amount : amount;
    const existing = operation.movements.find(
      (movement) => movement.currency === currency,
    );
    if (existing) {
      await this.prisma.offlineCashMovement.update({
        where: { id: existing.id },
        data: { amount: signedAmount },
      });
    } else {
      await this.prisma.offlineCashMovement.create({
        data: {
          operationId: operation.id,
          deskId: operation.deskId,
          cashierId: operation.cashierId,
          type: operation.type,
          currency,
          amount: signedAmount,
          idempotencyKey: randomUUID(),
          correlationId: operation.correlationId,
        },
      });
    }
    await this.audit(
      operation.botId,
      actorId,
      "MOVEMENT_OPERATION_AMOUNT_SET",
      "movementOperation",
      operation.id,
    );
    return this.getMovementOperation(operation.id);
  }

  async getMovementOperation(id: string) {
    const operation = await this.prisma.offlineCashOperation.findUnique({
      where: { id },
      include: {
        desk: true,
        cashier: true,
        movements: { orderBy: { currency: "asc" } },
      },
    });
    if (!operation) throw new NotFoundException("Операция кассы не найдена");
    return operation;
  }

  async setMovementOperationReviewMessage(
    id: string,
    chatId: string,
    messageId: number,
  ) {
    await this.prisma.offlineCashOperation.update({
      where: { id },
      data: { reviewChatId: chatId, reviewMessageId: messageId },
    });
  }

  async confirmMovementOperationByAdmin(id: string, actorId?: string) {
    const operation = await this.getMovementOperation(id);
    if (operation.status === OFFLINE_CASH_OPERATION_STATUS.CASHIER_PENDING) {
      return operation;
    }
    if (
      operation.status !== OFFLINE_CASH_OPERATION_STATUS.DRAFT ||
      operation.movements.length === 0
    ) {
      throw new BadRequestException("Операция недоступна для подтверждения");
    }
    const updated = await this.prisma.$transaction(async (tx) => {
      const transition = await tx.offlineCashOperation.updateMany({
        where: { id, status: OFFLINE_CASH_OPERATION_STATUS.DRAFT },
        data: { status: OFFLINE_CASH_OPERATION_STATUS.CASHIER_PENDING },
      });
      if (!transition.count) return null;
      await tx.offlineCashMovement.updateMany({
        where: { operationId: id, status: OFFLINE_MOVEMENT_STATUS.DRAFT },
        data: { status: OFFLINE_MOVEMENT_STATUS.CASHIER_PENDING },
      });
      return tx.offlineCashOperation.findUniqueOrThrow({
        where: { id },
        include: {
          desk: true,
          cashier: true,
          movements: { orderBy: { currency: "asc" } },
        },
      });
    });
    if (!updated) return this.getMovementOperation(id);
    await this.audit(
      operation.botId,
      actorId,
      "MOVEMENT_OPERATION_SENT_TO_CASHIER",
      "movementOperation",
      id,
    );
    return updated;
  }

  async confirmMovementOperationByCashier(id: string, cashierId: string) {
    const operation = await this.getMovementOperation(id);
    if (operation.cashierId !== cashierId) {
      throw new BadRequestException("Операция недоступна для подтверждения");
    }
    if (
      operation.status === OFFLINE_CASH_OPERATION_STATUS.POSTED ||
      operation.status === OFFLINE_CASH_OPERATION_STATUS.ADMIN_RECEIPT_PENDING
    ) {
      return operation;
    }
    if (operation.status !== OFFLINE_CASH_OPERATION_STATUS.CASHIER_PENDING) {
      throw new BadRequestException("Операция недоступна для подтверждения");
    }
    if (operation.type === OFFLINE_MOVEMENT_TYPE.WITHDRAWAL) {
      const balances = await this.getDeskBalances(operation.deskId);
      for (const movement of operation.movements) {
        if ((balances[movement.currency] || 0) < Math.abs(movement.amount)) {
          throw new BadRequestException(
            `Недостаточно средств в кассе: доступно ${balances[movement.currency] || 0} ${movement.currency}`,
          );
        }
      }
    }
    const status =
      operation.type === OFFLINE_MOVEMENT_TYPE.WITHDRAWAL
        ? OFFLINE_CASH_OPERATION_STATUS.ADMIN_RECEIPT_PENDING
        : OFFLINE_CASH_OPERATION_STATUS.POSTED;
    const movementStatus =
      operation.type === OFFLINE_MOVEMENT_TYPE.WITHDRAWAL
        ? OFFLINE_MOVEMENT_STATUS.ADMIN_RECEIPT_PENDING
        : OFFLINE_MOVEMENT_STATUS.POSTED;
    const updated = await this.prisma.$transaction(async (tx) => {
      const transition = await tx.offlineCashOperation.updateMany({
        where: {
          id,
          cashierId,
          status: OFFLINE_CASH_OPERATION_STATUS.CASHIER_PENDING,
        },
        data: {
          status,
          postedAt:
            status === OFFLINE_CASH_OPERATION_STATUS.POSTED ? new Date() : null,
        },
      });
      if (!transition.count) return null;
      await tx.offlineCashMovement.updateMany({
        where: {
          operationId: id,
          status: OFFLINE_MOVEMENT_STATUS.CASHIER_PENDING,
        },
        data: {
          status: movementStatus,
          postedAt:
            movementStatus === OFFLINE_MOVEMENT_STATUS.POSTED
              ? new Date()
              : null,
        },
      });
      return tx.offlineCashOperation.findUniqueOrThrow({
        where: { id },
        include: {
          desk: true,
          cashier: true,
          movements: { orderBy: { currency: "asc" } },
        },
      });
    });
    if (!updated) return this.getMovementOperation(id);
    await this.audit(
      operation.botId,
      cashierId,
      "MOVEMENT_OPERATION_CONFIRMED_BY_CASHIER",
      "movementOperation",
      id,
    );
    return updated;
  }

  async confirmMovementOperationWithdrawalReceipt(
    id: string,
    actorId?: string,
  ) {
    const operation = await this.getMovementOperation(id);
    if (operation.status === OFFLINE_CASH_OPERATION_STATUS.POSTED)
      return operation;
    if (
      operation.status !== OFFLINE_CASH_OPERATION_STATUS.ADMIN_RECEIPT_PENDING
    ) {
      throw new BadRequestException(
        "Вывод недоступен для подтверждения получения",
      );
    }
    const updated = await this.prisma.$transaction(async (tx) => {
      const transition = await tx.offlineCashOperation.updateMany({
        where: {
          id,
          status: OFFLINE_CASH_OPERATION_STATUS.ADMIN_RECEIPT_PENDING,
        },
        data: {
          status: OFFLINE_CASH_OPERATION_STATUS.POSTED,
          postedAt: new Date(),
        },
      });
      if (!transition.count) return null;
      await tx.offlineCashMovement.updateMany({
        where: {
          operationId: id,
          status: OFFLINE_MOVEMENT_STATUS.ADMIN_RECEIPT_PENDING,
        },
        data: { status: OFFLINE_MOVEMENT_STATUS.POSTED, postedAt: new Date() },
      });
      return tx.offlineCashOperation.findUniqueOrThrow({
        where: { id },
        include: {
          desk: true,
          cashier: true,
          movements: { orderBy: { currency: "asc" } },
        },
      });
    });
    if (!updated) return this.getMovementOperation(id);
    await this.audit(
      operation.botId,
      actorId,
      "MOVEMENT_OPERATION_WITHDRAWAL_RECEIVED_BY_ADMIN",
      "movementOperation",
      id,
    );
    return updated;
  }

  async cancelMovementOperation(id: string, actorId?: string) {
    const operation = await this.getMovementOperation(id);
    if (
      operation.status === OFFLINE_CASH_OPERATION_STATUS.POSTED ||
      operation.status === OFFLINE_CASH_OPERATION_STATUS.ADMIN_RECEIPT_PENDING
    ) {
      throw new BadRequestException("Операцию уже нельзя отменить");
    }
    if (operation.status === OFFLINE_CASH_OPERATION_STATUS.CANCELED)
      return operation;
    await this.prisma.$transaction(async (tx) => {
      await tx.offlineCashOperation.update({
        where: { id },
        data: {
          status: OFFLINE_CASH_OPERATION_STATUS.CANCELED,
          canceledAt: new Date(),
        },
      });
      await tx.offlineCashMovement.updateMany({
        where: {
          operationId: id,
          status: {
            notIn: [
              OFFLINE_MOVEMENT_STATUS.POSTED,
              OFFLINE_MOVEMENT_STATUS.CANCELED,
            ],
          },
        },
        data: { status: OFFLINE_MOVEMENT_STATUS.CANCELED },
      });
    });
    await this.audit(
      operation.botId,
      actorId,
      "MOVEMENT_OPERATION_CANCELED",
      "movementOperation",
      id,
    );
    return this.getMovementOperation(id);
  }

  async createMovement(dto: CreateOfflineMovementDto, actorId?: string) {
    if (
      dto.type !== OFFLINE_MOVEMENT_TYPE.DEPOSIT &&
      dto.type !== OFFLINE_MOVEMENT_TYPE.WITHDRAWAL
    ) {
      throw new BadRequestException(
        "Для ручного движения доступны только пополнение и вывод",
      );
    }
    const desk = await this.prisma.offlineCashDesk.findUnique({
      where: { id: dto.deskId },
    });
    if (!desk) throw new NotFoundException("Касса не найдена");
    const amount = this.parsePositiveAmount(dto.amount);
    const currency = this.normalizeCurrency(dto.currency);
    const signedAmount =
      dto.type === OFFLINE_MOVEMENT_TYPE.WITHDRAWAL ? -amount : amount;
    const movement = await this.prisma.offlineCashMovement.create({
      data: {
        deskId: desk.id,
        type: dto.type,
        currency,
        amount: signedAmount,
        reason: dto.reason?.trim() || null,
        idempotencyKey: randomUUID(),
        correlationId: randomUUID(),
      },
    });
    await this.audit(
      desk.botId,
      actorId,
      "MOVEMENT_DRAFT_CREATED",
      "movement",
      movement.id,
    );
    return movement;
  }

  async confirmMovementByAdmin(id: string, actorId?: string) {
    const movement = await this.prisma.offlineCashMovement.findUnique({
      where: { id },
      include: { desk: { include: { assignedCashier: true } }, cashier: true },
    });
    if (!movement) {
      throw new BadRequestException("Операция недоступна для подтверждения");
    }
    if (movement.status === OFFLINE_MOVEMENT_STATUS.CASHIER_PENDING) {
      return movement;
    }
    if (movement.status !== OFFLINE_MOVEMENT_STATUS.DRAFT) {
      throw new BadRequestException("Операция недоступна для подтверждения");
    }
    if (!movement.desk.assignedCashier) {
      throw new BadRequestException("У кассы не назначен кассир");
    }
    const transition = await this.prisma.offlineCashMovement.updateMany({
      where: { id, status: OFFLINE_MOVEMENT_STATUS.DRAFT },
      data: {
        status: OFFLINE_MOVEMENT_STATUS.CASHIER_PENDING,
        cashierId: movement.desk.assignedCashier.id,
      },
    });
    if (!transition.count) {
      return this.prisma.offlineCashMovement.findUniqueOrThrow({
        where: { id },
        include: { desk: true, cashier: true },
      });
    }
    const updated = await this.prisma.offlineCashMovement.findUniqueOrThrow({
      where: { id },
      include: { desk: true, cashier: true },
    });
    await this.audit(
      movement.desk.botId,
      actorId,
      "MOVEMENT_SENT_TO_CASHIER",
      "movement",
      id,
    );
    return updated;
  }

  async confirmMovementByCashier(id: string, cashierId: string) {
    const movement = await this.prisma.offlineCashMovement.findUnique({
      where: { id },
      include: { desk: true },
    });
    if (!movement || movement.cashierId !== cashierId) {
      throw new BadRequestException("Операция недоступна для подтверждения");
    }
    if (
      movement.status === OFFLINE_MOVEMENT_STATUS.POSTED ||
      movement.status === OFFLINE_MOVEMENT_STATUS.ADMIN_RECEIPT_PENDING
    ) {
      return movement;
    }
    if (movement.status !== OFFLINE_MOVEMENT_STATUS.CASHIER_PENDING) {
      throw new BadRequestException("Операция недоступна для подтверждения");
    }
    const status =
      movement.type === OFFLINE_MOVEMENT_TYPE.DEPOSIT
        ? OFFLINE_MOVEMENT_STATUS.POSTED
        : OFFLINE_MOVEMENT_STATUS.ADMIN_RECEIPT_PENDING;
    if (movement.type === OFFLINE_MOVEMENT_TYPE.WITHDRAWAL) {
      const balances = await this.getDeskBalances(movement.deskId);
      if ((balances[movement.currency] || 0) < Math.abs(movement.amount)) {
        throw new BadRequestException(
          `Недостаточно средств в кассе: доступно ${balances[movement.currency] || 0} ${movement.currency}`,
        );
      }
      const settings = await this.prisma.offlineBotSettings.findUnique({
        where: { botId: movement.desk.botId },
        select: { adminChatId: true },
      });
      if (!settings?.adminChatId) {
        throw new BadRequestException(
          "Для вывода настройте чат администраторов офлайн-кассы",
        );
      }
    }
    const transition = await this.prisma.offlineCashMovement.updateMany({
      where: {
        id,
        cashierId,
        status: OFFLINE_MOVEMENT_STATUS.CASHIER_PENDING,
      },
      data: {
        status,
        postedAt: status === OFFLINE_MOVEMENT_STATUS.POSTED ? new Date() : null,
      },
    });
    if (!transition.count) {
      return this.prisma.offlineCashMovement.findUniqueOrThrow({
        where: { id },
        include: { desk: true, cashier: true },
      });
    }
    const updated = await this.prisma.offlineCashMovement.findUniqueOrThrow({
      where: { id },
      include: { desk: true, cashier: true },
    });
    await this.audit(
      movement.desk.botId,
      cashierId,
      "MOVEMENT_CONFIRMED_BY_CASHIER",
      "movement",
      id,
    );
    return updated;
  }

  async confirmWithdrawalReceipt(id: string, actorId?: string) {
    const movement = await this.prisma.offlineCashMovement.findUnique({
      where: { id },
      include: { desk: true, cashier: true },
    });
    if (!movement) {
      throw new BadRequestException(
        "Вывод недоступен для подтверждения получения",
      );
    }
    if (movement.status === OFFLINE_MOVEMENT_STATUS.POSTED) return movement;
    if (movement.status !== OFFLINE_MOVEMENT_STATUS.ADMIN_RECEIPT_PENDING) {
      throw new BadRequestException(
        "Вывод недоступен для подтверждения получения",
      );
    }
    const transition = await this.prisma.offlineCashMovement.updateMany({
      where: { id, status: OFFLINE_MOVEMENT_STATUS.ADMIN_RECEIPT_PENDING },
      data: { status: OFFLINE_MOVEMENT_STATUS.POSTED, postedAt: new Date() },
    });
    if (!transition.count) {
      return this.prisma.offlineCashMovement.findUniqueOrThrow({
        where: { id },
        include: { desk: true, cashier: true },
      });
    }
    const updated = await this.prisma.offlineCashMovement.findUniqueOrThrow({
      where: { id },
      include: { desk: true, cashier: true },
    });
    await this.audit(
      movement.desk.botId,
      actorId,
      "WITHDRAWAL_RECEIVED_BY_ADMIN",
      "movement",
      id,
    );
    return updated;
  }

  async cancelMovement(id: string, actorId?: string) {
    const movement = await this.prisma.offlineCashMovement.findUnique({
      where: { id },
      include: { desk: true },
    });
    if (!movement || movement.status === OFFLINE_MOVEMENT_STATUS.POSTED) {
      throw new BadRequestException("Операцию уже нельзя отменить");
    }
    if (movement.status === OFFLINE_MOVEMENT_STATUS.CANCELED) return movement;
    const transition = await this.prisma.offlineCashMovement.updateMany({
      where: {
        id,
        status: {
          notIn: [
            OFFLINE_MOVEMENT_STATUS.POSTED,
            OFFLINE_MOVEMENT_STATUS.CANCELED,
          ],
        },
      },
      data: { status: OFFLINE_MOVEMENT_STATUS.CANCELED },
    });
    if (!transition.count) {
      throw new BadRequestException("Операцию уже нельзя отменить");
    }
    const updated = await this.prisma.offlineCashMovement.findUniqueOrThrow({
      where: { id },
    });
    await this.audit(
      movement.desk.botId,
      actorId,
      "MOVEMENT_CANCELED",
      "movement",
      id,
    );
    return updated;
  }

  async hasPendingMovement(deskId: string) {
    const [operation, movement] = await Promise.all([
      this.prisma.offlineCashOperation.findFirst({
        where: {
          deskId,
          status: {
            in: [
              OFFLINE_CASH_OPERATION_STATUS.CASHIER_PENDING,
              OFFLINE_CASH_OPERATION_STATUS.ADMIN_RECEIPT_PENDING,
            ],
          },
        },
        select: { id: true },
      }),
      this.prisma.offlineCashMovement.findFirst({
        where: {
          deskId,
          operationId: null,
          status: {
            in: [
              OFFLINE_MOVEMENT_STATUS.CASHIER_PENDING,
              OFFLINE_MOVEMENT_STATUS.ADMIN_RECEIPT_PENDING,
            ],
          },
        },
        select: { id: true },
      }),
    ]);
    return Boolean(operation || movement);
  }

  async listMovements(params: {
    deskId?: string;
    status?: OFFLINE_MOVEMENT_STATUS;
    page?: number;
    limit?: number;
  }) {
    const page = Math.max(params.page || 1, 1);
    const limit = Math.min(Math.max(params.limit || 25, 1), 100);
    const where = {
      ...(params.deskId ? { deskId: params.deskId } : {}),
      ...(params.status ? { status: params.status } : {}),
    };
    const [data, total] = await Promise.all([
      this.prisma.offlineCashMovement.findMany({
        where,
        include: {
          desk: { select: { title: true } },
          cashier: { select: { displayName: true } },
        },
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.offlineCashMovement.count({ where }),
    ]);
    return { data, total, page, limit };
  }

  async listExchanges(params: {
    deskId?: string;
    cashierId?: string;
    page?: number;
    limit?: number;
  }) {
    const page = Math.max(params.page || 1, 1);
    const limit = Math.min(Math.max(params.limit || 25, 1), 100);
    const where = {
      ...(params.deskId ? { deskId: params.deskId } : {}),
      ...(params.cashierId ? { cashierId: params.cashierId } : {}),
    };
    const [data, total] = await Promise.all([
      this.prisma.offlineExchange.findMany({
        where,
        include: {
          desk: { select: { title: true } },
          cashier: { select: { displayName: true, telegramId: true } },
          customer: { select: { internalReference: true, kycStatus: true } },
        },
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.offlineExchange.count({ where }),
    ]);
    return { data, total, page, limit };
  }

  private async requireOfflineBot(botId: string) {
    const bot = await this.prisma.telegramBot.findUnique({
      where: { id: botId },
    });
    if (!bot || bot.functionality !== TELEGRAM_BOT_FUNCTIONALITY.OFFLINE_CASH) {
      throw new BadRequestException("Выберите активный бот офлайн-кассы");
    }
    return bot;
  }

  private async assertDocumentChannelAccess(
    bot: { botToken: string },
    documentChatId: string,
  ) {
    const token = this.secretCrypto.decrypt(bot.botToken);
    if (!token)
      throw new BadRequestException("У офлайн-бота отсутствует токен");
    const telegram = new Telegraf(token).telegram;
    const normalizedChatId = documentChatId.startsWith("@")
      ? documentChatId
      : /^-?\d+$/.test(documentChatId)
        ? documentChatId
        : documentChatId.replace(/^https?:\/\/t\.me\//, "@");
    try {
      const chat = await telegram.getChat(normalizedChatId);
      if (chat.type !== "channel") {
        throw new BadRequestException(
          "Канал документов должен быть обычным Telegram-каналом, а не группой или форумом",
        );
      }
      const member = await telegram.getChatMember(
        chat.id,
        (await telegram.getMe()).id,
      );
      if (member.status !== "administrator" && member.status !== "creator") {
        throw new BadRequestException(
          "Офлайн-бот должен быть администратором канала документов",
        );
      }
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      throw new BadRequestException(
        `Бот не имеет доступа к каналу документов ${documentChatId}: ${error instanceof Error ? error.message : "ошибка Telegram"}`,
      );
    }
  }

  private safeSettings(
    botId: string,
    botTitle: string,
    settings: {
      id: string;
      documentChatId: string | null;
      adminChatId: string | null;
      diditWorkflowId: string | null;
      diditApplicationId: string | null;
      diditKycValidityDays: number;
      driveSharedDriveId: string | null;
      driveFolderId: string | null;
      driveExportEnabled: boolean;
      taxPercent: number;
      reportCurrency: string | null;
      driveCredentials: string | null;
    } | null,
  ) {
    return {
      id: botId,
      botId,
      botTitle,
      documentChatId: settings?.documentChatId || null,
      adminChatId: settings?.adminChatId || null,
      diditWorkflowId: settings?.diditWorkflowId || null,
      diditApplicationId: settings?.diditApplicationId || null,
      diditKycValidityDays: settings?.diditKycValidityDays || 0,
      driveSharedDriveId: settings?.driveSharedDriveId || null,
      driveFolderId: settings?.driveFolderId || null,
      driveExportEnabled: settings?.driveExportEnabled || false,
      taxPercent: settings?.taxPercent || 0,
      reportCurrency: settings?.reportCurrency || null,
      hasDriveCredentials: Boolean(settings?.driveCredentials),
    };
  }

  private async assertCashierBelongsToBot(
    cashierId: string | null | undefined,
    botId: string,
  ) {
    if (!cashierId) return;
    const cashier = await this.prisma.offlineCashier.findFirst({
      where: { id: cashierId, botId },
    });
    if (!cashier)
      throw new BadRequestException("Кассир не принадлежит выбранному боту");
  }

  private async getBalancesForDeskIds(deskIds: string[]) {
    const values = new Map<string, Balance>();
    if (deskIds.length === 0) return values;
    const rows = await this.prisma.offlineCashMovement.groupBy({
      by: ["deskId", "currency"],
      where: {
        deskId: { in: deskIds },
        status: OFFLINE_MOVEMENT_STATUS.POSTED,
      },
      _sum: { amount: true },
    });
    for (const row of rows) {
      const balance = values.get(row.deskId) || {};
      balance[row.currency] = row._sum.amount || 0;
      values.set(row.deskId, balance);
    }
    return values;
  }

  private async audit(
    botId: string,
    actorId: string | undefined,
    event: string,
    entityKind: string,
    entityId: string,
  ) {
    await this.prisma.offlineAuditLog.create({
      data: {
        botId,
        actorId,
        actorKind: actorId ? "ADMIN" : "SYSTEM",
        event,
        entityKind,
        entityId,
      },
    });
  }

  private normalizeCurrencies(values: string[]) {
    return [...new Set(values.map((value) => this.normalizeCurrency(value)))];
  }

  private verifyOfflineWebhook(
    payload: Record<string, unknown>,
    headers: Record<string, string | string[] | undefined> | undefined,
    secret?: string,
  ) {
    if (!secret) return;
    if (!headers) throw new UnauthorizedException("Missing Didit webhook headers");
    const timestamp = this.readHeader(headers, "x-timestamp");
    const signature = this.readHeader(headers, "x-signature-v2");
    if (!timestamp || !signature) {
      throw new UnauthorizedException("Missing Didit webhook signature");
    }
    const timestampValue = Number(timestamp);
    if (
      !Number.isFinite(timestampValue) ||
      Math.abs(Date.now() / 1000 - timestampValue) > 300
    ) {
      throw new UnauthorizedException("Expired Didit webhook timestamp");
    }
    const expected = createHmac("sha256", secret)
      .update(JSON.stringify(this.sortPayload(this.shortenNumbers(payload))))
      .digest("hex");
    const provided = Buffer.from(signature);
    const expectedBuffer = Buffer.from(expected);
    if (
      provided.length !== expectedBuffer.length ||
      !timingSafeEqual(provided, expectedBuffer)
    ) {
      throw new UnauthorizedException("Некорректная подпись Didit webhook");
    }
  }

  private sortPayload(value: unknown): unknown {
    if (Array.isArray(value))
      return value.map((item) => this.sortPayload(item));
    if (value && typeof value === "object") {
      return Object.keys(value as Record<string, unknown>)
        .sort()
        .reduce(
          (result, key) => ({
            ...result,
            [key]: this.sortPayload((value as Record<string, unknown>)[key]),
          }),
          {},
        );
    }
    return value;
  }

  private shortenNumbers(value: unknown): unknown {
    if (Array.isArray(value)) return value.map((item) => this.shortenNumbers(item));
    if (value && typeof value === "object") {
      return Object.fromEntries(
        Object.entries(value as Record<string, unknown>).map(([key, item]) => [
          key,
          this.shortenNumbers(item),
        ]),
      );
    }
    return typeof value === "number" ? Number(value.toFixed(6)) : value;
  }

  private readHeader(
    headers: Record<string, string | string[] | undefined>,
    target: string,
  ) {
    const entry = Object.entries(headers).find(
      ([key]) => key.toLowerCase() === target,
    )?.[1];
    return Array.isArray(entry) ? entry[0] : entry;
  }

  private readString(source: Record<string, unknown>, keys: string[]) {
    for (const key of keys) {
      const value = source[key];
      if (typeof value === "string" && value.trim()) return value.trim();
      if (typeof value === "number") return String(value);
    }
    return undefined;
  }

  private extractOfflineProfile(payload: Record<string, unknown>) {
    const root = payload as Record<string, any>;
    const identity = Array.isArray(root.id_verifications)
      ? root.id_verifications[0]
      : root.id_verification;
    const source =
      identity && typeof identity === "object"
        ? (identity as Record<string, any>)
        : root;
    const firstName = this.readString(source, [
      "first_name",
      "given_name",
      "name",
    ]);
    const lastName = this.readString(source, ["last_name", "surname"]);
    return {
      fullName:
        this.readString(source, ["full_name", "name_full"]) ||
        [firstName, lastName].filter(Boolean).join(" ") ||
        null,
      nationality: this.readString(source, ["nationality", "country"]),
      phone: this.readString(source, [
        "phone",
        "phone_number",
        "phoneNumber",
      ]),
      documentNumber: this.readString(source, [
        "document_number",
        "documentNumber",
        "number",
      ]),
    };
  }

  private normalizeCurrency(value: string) {
    const normalized = value.trim().toUpperCase().replace("USD ONLINE", "USDT");
    if (!normalized) throw new BadRequestException("Укажите валюту");
    return normalized;
  }

  private normalizePersonName(value: string) {
    return value.trim().replace(/\s+/g, " ").toLocaleLowerCase("ru");
  }

  private splitPersonName(fullName: string | null) {
    const parts = (fullName || "").trim().split(/\s+/).filter(Boolean);
    return {
      firstName: parts[0] || undefined,
      lastName: parts.slice(1).join(" ") || undefined,
    };
  }

  private async findOrCreateDiditUser(input: {
    documentNumber: string | null;
    firstName?: string;
    lastName?: string;
    phone: string | null;
    sessionId: string;
    decision: Record<string, unknown>;
  }) {
    const passport = input.documentNumber?.trim() || null;
    const existing = passport
      ? await this.prisma.user.findFirst({
          where: { passport: { equals: passport, mode: Prisma.QueryMode.insensitive } },
          orderBy: { createdAt: "asc" },
        })
      : null;
    const diditPayload = input.decision as Prisma.InputJsonValue;
    const data = {
      ...(input.firstName ? { firstName: input.firstName } : {}),
      ...(input.lastName ? { lastName: input.lastName } : {}),
      ...(input.phone ? { phone: input.phone } : {}),
      ...(passport ? { passport } : {}),
      diditSessionId: input.sessionId,
      diditStatus: "Approved",
      diditPayload,
      diditVerifiedAt: new Date(),
      startVerify: START_VERIFY.SUCCESS,
      verify: STATUS_VERIFY.FULL,
      error: null,
    };
    if (existing) {
      return this.prisma.user.update({ where: { id: existing.id }, data });
    }
    return this.prisma.user.create({ data });
  }

  private parsePositiveAmount(value: string) {
    const amount = Number(String(value).replace(",", "."));
    if (!Number.isFinite(amount) || amount <= 0)
      throw new BadRequestException("Сумма должна быть положительной");
    return amount;
  }

  private normalizeNonNegativeNumber(value?: number) {
    const number = Number(value ?? 0);
    if (!Number.isFinite(number) || number < 0) {
      throw new BadRequestException("Значение не может быть отрицательным");
    }
    return number;
  }

  private normalizeNonNegativeInteger(value?: number) {
    return Math.floor(this.normalizeNonNegativeNumber(value));
  }

  private roundDown(value: number, step: number) {
    if (!step || step <= 0) return value;
    return Number((Math.floor(value / step) * step).toFixed(8));
  }

  private roundUp(value: number, step: number) {
    if (!step || step <= 0) return value;
    return Number((Math.ceil(value / step) * step).toFixed(8));
  }

  private isUniqueConstraint(error: unknown) {
    return Boolean(
      error &&
        typeof error === "object" &&
        "code" in error &&
        error.code === "P2002",
    );
  }
}
