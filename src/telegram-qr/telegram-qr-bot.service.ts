/* eslint-disable no-console */
import { BadRequestException, HttpException, Injectable } from "@nestjs/common";
import {
  ADMIN_ROLES,
  CurrencyRate,
  QR_BOT_STAFF_ROLE,
  STATUS_EXCHANGE,
  START_VERIFY,
  TELEGRAM_BOT_FUNCTIONALITY,
  TelegramBot,
} from "@prisma/client";
import { Context, Markup } from "telegraf";
import { Input } from "telegraf";

import { AuthService } from "src/auth/auth.service";
import { ExchangeService } from "src/exchange/exchange.service";
import { ExternalPaymentsService } from "src/external-payments/external-payments.service";
import {
  RubPaymentProvider,
  RubPaymentProviderService,
} from "src/exchange/rub-payment-provider.service";
import { PrismaService } from "src/prisma/prisma.service";
import { UserService } from "src/user/user.service";
import { DiditVerificationService } from "src/user/didit-verification.service";
import { TelegramPostBotService } from "src/telegram-post/telegram-post-bot.service";
import { NotificationService } from "src/notification/notification.service";
import { QrImageService } from "src/shared/services/qr-image.service";
import { TelegramMessageService } from "src/shared/services/telegram-message.service";
import { TelegramButtonService } from "src/shared/services/telegram-button.service";
import {
  TelegramRateControlService,
  TelegramRateControlState,
  TelegramRateControlStateStore,
} from "src/telegram-rate-control/telegram-rate-control.service";
import { TelegramQrStaffService } from "./telegram-qr-staff.service";
import { TelegramBotWizardState } from "./types/telegram-bot-registry.types";
import {
  buildManualRate,
  formatAmount,
  formatDisplayRateText,
  formatQrRateButtonTitle,
  formatQrStaffButtonName,
  formatQrStaffLine,
  getDistanceToRange,
  getExchangeRate,
  isAmountInRange,
  normalizeCurrencyCode,
  parsePercent,
  roundCalculatedAmountForQrStaff as roundQrStaffToAmount,
  roundCalculatedFromAmount as roundQrStaffFromAmount,
  shortId,
} from "./utils/qr-bot.helpers";

const USD_THB_CALCULATOR_RATE_ID = "__calculator_usd_online_thb";

@Injectable()
export class TelegramQrBotService {
  private readonly states = new Map<string, TelegramBotWizardState>();
  private readonly rateStates = new Map<string, TelegramRateControlState>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly auth: AuthService,
    private readonly users: UserService,
    private readonly diditVerification: DiditVerificationService,
    private readonly exchange: ExchangeService,
    private readonly qrStaff: TelegramQrStaffService,
    private readonly postBot: TelegramPostBotService,
    private readonly rateControl: TelegramRateControlService,
    private readonly qrImages: QrImageService,
    private readonly notification: NotificationService,
    private readonly rubPaymentProvider: RubPaymentProviderService,
    private readonly telegramMessage: TelegramMessageService,
    private readonly telegramButton: TelegramButtonService,
    private readonly externalPayments: ExternalPaymentsService,
  ) {}

  postRuntime() {
    return {
      states: this.states,
      stateKey: (config: TelegramBot, telegramId: number) =>
        this.stateKey(config, telegramId),
      ensureCanPost: (config: TelegramBot, ctx: Context) =>
        this.ensureCanPost(config, ctx),
      answerCallbackQuerySafe: (
        ctx: Context,
        text?: string,
        extra?: Parameters<Context["answerCbQuery"]>[1],
      ) => this.answerCallbackQuerySafe(ctx, text, extra),
      createMainKeyboard: (config: TelegramBot, ctx?: Context) =>
        this.createMainKeyboard(config, ctx),
    };
  }

  async createMainKeyboard(config: TelegramBot, ctx?: Context) {
    if (config.functionality !== TELEGRAM_BOT_FUNCTIONALITY.EXCHANGE_QR) {
      return undefined;
    }

    const access = ctx ? await this.getQrAccess(config, ctx) : null;
    if (!access) return undefined;

    const buttons: string[] = [];
    if (access.canCreateQr) {
      const language = ctx?.from
        ? await this.getTelegramLanguage(ctx.from.id.toString())
        : undefined;
      buttons.push(
        "Создать QR",
        "Отменить QR",
        await this.telegramButton.getText("QR_USDT_CREATE", language),
        await this.telegramButton.getText("QR_USDT_CANCEL", language),
      );
    }
    if (access.canSendVerification) {
      buttons.push("Верификация");
    }
    if (access.canCreateQr) {
      if (access.canCreateManager) {
        buttons.push("Создать менеджера", "Сотрудники QR");
      } else if (access.canCreateSeller) {
        buttons.push("Создать продавца", "Сотрудники QR");
      } else {
        buttons.push("Сотрудники QR");
      }
      buttons.push("Продажи QR");
    }

    const canEditRates =
      access.level === "ADMIN" &&
      (access.isSuperAdmin || !access.staff) &&
      Boolean(
        ctx?.from &&
          (await this.rateControl.canEditByTelegramId(ctx.from.id.toString())),
      );
    if (canEditRates) {
      buttons.push("Обновить курсы", "Изменить курс");
    }

    if (this.postBot.isPostingBot(config) && access.canPost) {
      buttons.push("Отправить посты");
    }

    return Markup.keyboard(this.chunkKeyboardButtons(buttons, 3)).resize();
  }

  private chunkKeyboardButtons(buttons: string[], size: number) {
    const rows: string[][] = [];

    for (let index = 0; index < buttons.length; index += size) {
      rows.push(buttons.slice(index, index + size));
    }

    return rows;
  }

  async sendCreateExchangeMenu(config: TelegramBot, ctx: Context) {
    const keyboard = await this.createMainKeyboard(config, ctx);
    if (keyboard) {
      await ctx.reply("Выберите действие:", keyboard);
    }
  }

  stateKey(config: TelegramBot, telegramId: number) {
    return `${config.id}:${telegramId}`;
  }

  private resetUserFlows(config: TelegramBot, ctx: Context) {
    if (!ctx.from) return;
    const key = this.stateKey(config, ctx.from.id);

    this.states.delete(key);
    this.rateStates.delete(key);
  }

  async answerCallbackQuerySafe(
    ctx: Context,
    text?: string,
    extra?: Parameters<Context["answerCbQuery"]>[1],
  ) {
    if (!ctx.callbackQuery) return;

    try {
      await ctx.answerCbQuery(text, extra);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);

      if (
        message.includes("query is too old") ||
        message.includes("query ID is invalid") ||
        message.includes("response timeout expired")
      ) {
        return;
      }

      console.error("[telegram] answer callback query failed", error);
    }
  }

  private rateStateStore(config: TelegramBot, ctx: Context) {
    const key = this.stateKey(config, ctx.from!.id);

    return {
      get: () => this.rateStates.get(key) || {},
      set: (state: TelegramRateControlState) => {
        const hasState = Object.values(state).some(
          (value) => value !== undefined,
        );

        if (hasState) {
          this.rateStates.set(key, state);
        } else {
          this.rateStates.delete(key);
        }
      },
    } satisfies TelegramRateControlStateStore;
  }

  private async getTelegramLanguage(telegramId: string) {
    const user = await this.prisma.user.findUnique({
      where: { telegramId },
      select: { telegramLanguage: true },
    });

    return user?.telegramLanguage || "ru";
  }

  async showQrRateMenu(
    config: TelegramBot,
    ctx: Context,
    forceNewMessage = false,
  ) {
    if (!ctx.from) return;
    if (!(await this.canEditQrRates(config, ctx))) {
      await ctx.reply("Недостаточно прав для изменения курсов.");
      return;
    }
    if (forceNewMessage) {
      this.resetUserFlows(config, ctx);
    }
    await this.rateControl.showRootMenu(
      ctx,
      await this.getTelegramLanguage(ctx.from.id.toString()),
      this.rateStateStore(config, ctx),
      {
        rootBackCallbackData: null,
        syncBackCallbackData: "admin_rates:menu",
        forceNewMessage,
      },
    );
  }

  async syncQrRates(
    config: TelegramBot,
    ctx: Context,
    forceNewMessage = false,
  ) {
    if (!ctx.from) return;
    if (!(await this.canEditQrRates(config, ctx))) {
      await ctx.reply("Недостаточно прав для изменения курсов.");
      return;
    }
    if (forceNewMessage) {
      this.resetUserFlows(config, ctx);
    }
    await this.rateControl.syncRates(
      ctx,
      await this.getTelegramLanguage(ctx.from.id.toString()),
      this.rateStateStore(config, ctx),
      {
        rootBackCallbackData: null,
        syncBackCallbackData: "admin_rates:menu",
        forceNewMessage,
      },
    );
  }

  async handleRateAction(config: TelegramBot, ctx: Context) {
    if (!ctx.from) return;
    if (!(await this.canEditQrRates(config, ctx))) {
      await this.answerCallbackQuerySafe(ctx, "Недостаточно прав");
      return;
    }
    const data =
      (ctx.callbackQuery as { data?: string } | undefined)?.data || "";
    const language = await this.getTelegramLanguage(ctx.from.id.toString());
    const store = this.rateStateStore(config, ctx);

    if (data === "admin_rates:menu") {
      await this.showQrRateMenu(config, ctx);
      return;
    }

    if (data === "admin_rates:sync") {
      await this.syncQrRates(config, ctx);
      return;
    }

    if (data === "admin_rates:formulas") {
      await this.rateControl.showFormulaMenu(ctx, language, store);
      return;
    }

    if (data === "admin_rates:providers") {
      await this.rateControl.showQrProviderMenu(ctx, language, store);
      return;
    }

    if (
      /^admin_rates:qr-provider:(admin|staff):(CBR|RAPIRA|ARBIPAY|TWO_CAN|MULTIFLOW|DOVERKAPAY)$/.test(
        data,
      )
    ) {
      const [, , scope, provider] = data.split(":");
      await this.rateControl.updateQrPaymentProvider(
        ctx,
        scope as "admin" | "staff",
        provider as RubPaymentProvider,
        language,
        store,
      );
      return;
    }

    if (data.startsWith("admin_rates:pairs:")) {
      await this.rateControl.showPairsMenu(
        ctx,
        Number(data.replace("admin_rates:pairs:", "")) || 1,
        store,
      );
      return;
    }

    if (data.startsWith("admin_rates:pair:")) {
      await this.rateControl.selectPair(
        ctx,
        decodeURIComponent(data.replace("admin_rates:pair:", "")),
        store,
      );
      return;
    }

    if (data.startsWith("admin_rates:edit:")) {
      await this.rateControl.editPercent(
        ctx,
        data.replace("admin_rates:edit:", "") as any,
        store,
      );
      return;
    }

    if (data.startsWith("admin_rates:pair-source:")) {
      await this.rateControl.updatePairSource(
        ctx,
        data.replace("admin_rates:pair-source:", "") as any,
        language,
        store,
      );
      return;
    }

    if (data.startsWith("admin_rates:source:")) {
      await this.rateControl.updateSource(
        ctx,
        data.replace("admin_rates:source:", "") as any,
        language,
        store,
      );
    }
  }

  async getQrAccess(config: TelegramBot, ctx: Context) {
    if (!ctx.from) return null;
    const telegramId = String(ctx.from.id);
    const role = await this.auth.getAdminRoleByTelegramId(telegramId);
    const admin = role
      ? await this.prisma.admin.findUnique({
          where: { telegramId },
          select: { id: true, role: true, hasSuperAdminAccess: true },
        })
      : null;
    const isSuperAdmin =
      role === ADMIN_ROLES.SUPER_ADMIN ||
      Boolean(admin?.hasSuperAdminAccess && admin.role === ADMIN_ROLES.ADMIN);
    const isConfiguredAdmin =
      Boolean(admin) &&
      (role === ADMIN_ROLES.ADMIN || role === ADMIN_ROLES.OPERATOR) &&
      config.allowedAdminIds.includes(admin!.id);
    const staff = await this.prisma.qrBotStaff.findUnique({
      where: {
        botId_telegramId: {
          botId: config.id,
          telegramId,
        },
      },
    });
    const canSendVerification =
      isSuperAdmin || isConfiguredAdmin || Boolean(staff?.hasAccess);
    const staffEffectivePercent = staff?.hasAccess
      ? await this.qrStaff.getEffectivePercent(staff.id)
      : 0;

    if (isSuperAdmin || isConfiguredAdmin) {
      return {
        level: "ADMIN" as const,
        adminId: admin?.id,
        isSuperAdmin,
        staff,
        // A configured QR-bot staff record takes precedence for posting:
        // managers and sellers must not receive the post-management button,
        // even when their Telegram account also has a global admin role.
        canPost: isSuperAdmin || (role === ADMIN_ROLES.ADMIN && !staff),
        canCreateManager: isSuperAdmin || role === ADMIN_ROLES.ADMIN,
        canCreateSeller: Boolean(
          staff?.hasAccess && staff.role === QR_BOT_STAFF_ROLE.MANAGER,
        ),
        canCreateQr: true,
        canSendVerification,
        minPercent: staffEffectivePercent,
      };
    }

    if (staff?.hasAccess) {
      return {
        level: staff.role,
        adminId: undefined,
        staff,
        canPost: false,
        canCreateManager: false,
        canCreateSeller: staff.role === QR_BOT_STAFF_ROLE.MANAGER,
        canCreateQr: true,
        canSendVerification,
        minPercent: staffEffectivePercent,
      };
    }

    return null;
  }

  async handleProviderPaymentReviewAction(config: TelegramBot, ctx: Context) {
    if (!ctx.from) return;
    const data = (ctx.callbackQuery as { data?: string } | undefined)?.data;
    const match = data?.match(
      /^payrev:(confirm|admin|admin-confirm|admin-cancel|bank|admin-bank):(.+)$/,
    );
    if (!match) return;
    const [, action, paymentId] = match;
    const access = await this.getQrAccess(config, ctx);
    if (!access?.canCreateQr) {
      await this.answerCallbackQuerySafe(ctx, "Недостаточно прав");
      return;
    }

    const payment = await this.prisma.payment.findUnique({
      where: { id: paymentId },
      include: { exchange: true },
    });
    if (
      !payment ||
      !(
        [
          STATUS_EXCHANGE.PAYMENT_RECEIVED_NO_PAYER_DATA,
          STATUS_EXCHANGE.PAYMENT_RECEIVED_WITH_PAYER_DATA,
        ] as STATUS_EXCHANGE[]
      ).includes(payment.statusPayment)
    ) {
      await this.answerCallbackQuerySafe(
        ctx,
        "Платёж уже обработан или не ожидает проверки",
      );
      return;
    }

    const isAdmin = access.level === "ADMIN";
    const isCreator =
      Boolean(access.staff) &&
      payment.exchange?.qrBotStaffId === access.staff?.id;
    if (!isAdmin && !isCreator) {
      await this.answerCallbackQuerySafe(ctx, "Недостаточно прав");
      return;
    }

    if (action === "bank" || action === "admin-bank") {
      if (action === "admin-bank" && !isAdmin) {
        await this.answerCallbackQuerySafe(ctx, "Недостаточно прав");
        return;
      }
      const updatedPayment =
        await this.exchange.refreshManualProviderPaymentDetails(payment.id);
      const hasBankIdentity = this.exchange.hasManualProviderPayerIdentity(
        updatedPayment.provider,
        updatedPayment.callbackPayload,
      );
      const [text, keyboard, updatedMessage] = await Promise.all([
        this.notification.renderPaymentManualReviewMessage(updatedPayment),
        this.notification.paymentManualReviewKeyboard(
          updatedPayment,
          action === "admin-bank" ? "admin" : "creator",
        ),
        this.telegramMessage.renderTemplate(
          hasBankIdentity
            ? "PAYMENT_MANUAL_REVIEW_BANK_DATA_UPDATED"
            : "PAYMENT_MANUAL_REVIEW_BANK_DATA_NOT_READY",
        ),
      ]);
      await ctx
        .editMessageText(text, {
          parse_mode: "HTML",
          reply_markup: Markup.inlineKeyboard(keyboard).reply_markup,
        })
        .catch(() => undefined);
      await this.answerCallbackQuerySafe(ctx, updatedMessage);
      return;
    }

    if (
      action === "admin" &&
      !this.exchange.hasManualProviderPayerIdentity(
        payment.provider,
        payment.callbackPayload,
      )
    ) {
      await this.answerCallbackQuerySafe(
        ctx,
        await this.telegramMessage.renderTemplate(
          "PAYMENT_MANUAL_REVIEW_BANK_DATA_NOT_READY",
        ),
      );
      return;
    }

    if (action === "confirm" || action === "admin-confirm") {
      if (action === "admin-confirm" && !isAdmin) {
        await this.answerCallbackQuerySafe(
          ctx,
          "Подтверждение доступно только администратору",
        );
        return;
      }
      const confirmedPayment = await this.exchange.confirmManualProviderPayment(
        payment.id,
      );
      if (action === "admin-confirm") {
        await ctx
          .editMessageText(
            await this.notification.renderPaymentManualReviewOutcomeMessage(
              { ...confirmedPayment, exchange: payment.exchange },
              "confirmed",
            ),
            { parse_mode: "HTML", reply_markup: { inline_keyboard: [] } },
          )
          .catch(() => undefined);
      } else {
        await ctx
          .editMessageReplyMarkup({ inline_keyboard: [] })
          .catch(() => undefined);
      }
      await this.answerCallbackQuerySafe(
        ctx,
        await this.telegramMessage.renderTemplate(
          "PAYMENT_MANUAL_REVIEW_CONFIRMED",
        ),
      );
      return;
    }

    if (action === "admin-cancel") {
      if (!isAdmin || payment.provider !== "doverkapay") {
        await this.answerCallbackQuerySafe(
          ctx,
          "Отмена этого платежа недоступна",
        );
        return;
      }
      await this.exchange.requestDoverkaPayRefund(payment.id);
      await ctx
        .editMessageText(
          await this.notification.renderPaymentManualReviewOutcomeMessage(
            payment,
            "refund-requested",
          ),
          { parse_mode: "HTML", reply_markup: { inline_keyboard: [] } },
        )
        .catch(() => undefined);
      await this.answerCallbackQuerySafe(
        ctx,
        await this.telegramMessage.renderTemplate(
          "PAYMENT_MANUAL_REVIEW_REFUND_REQUESTED",
        ),
      );
      return;
    }

    const text =
      await this.notification.renderPaymentManualReviewMessage(payment);
    const keyboard = await this.notification.paymentManualReviewKeyboard(
      payment,
      "admin",
    );
    const adminTelegramIds = await this.getQrReviewAdminTelegramIds(config);
    if (!adminTelegramIds.length) {
      await ctx.reply(
        await this.telegramMessage.renderTemplate(
          "PAYMENT_MANUAL_REVIEW_ADMIN_UNAVAILABLE",
        ),
      );
      return;
    }
    const deliveries = await Promise.allSettled(
      adminTelegramIds.map((telegramId) =>
        ctx.telegram.sendMessage(telegramId, text, {
          parse_mode: "HTML",
          reply_markup: Markup.inlineKeyboard(keyboard).reply_markup,
        }),
      ),
    );
    if (!deliveries.some((result) => result.status === "fulfilled")) {
      console.error("[payment-manual-review] QR admin delivery failed", {
        paymentId: payment.id,
        adminTelegramIds,
      });
      await ctx.reply(
        await this.telegramMessage.renderTemplate(
          "PAYMENT_MANUAL_REVIEW_ADMIN_UNAVAILABLE",
        ),
      );
      return;
    }
    await ctx
      .editMessageReplyMarkup({ inline_keyboard: [] })
      .catch(() => undefined);
    await this.answerCallbackQuerySafe(
      ctx,
      await this.telegramMessage.renderTemplate(
        "PAYMENT_MANUAL_REVIEW_SENT_TO_ADMIN",
      ),
    );
  }

  async handleExternalPaymentReviewAction(config: TelegramBot, ctx: Context) {
    const data = (ctx.callbackQuery as { data?: string } | undefined)?.data;
    const match = data?.match(/^ext(?:kyc|review):(approve|cancel):(.+)$/);
    if (!match || !ctx.from) return;
    const [, action, invoiceId] = match;
    const access = await this.getQrAccess(config, ctx);
    if (!access || access.level !== "ADMIN") {
      await this.answerCallbackQuerySafe(
        ctx,
        await this.telegramMessage.renderTemplate("ADMIN_ACCESS_MESSAGE"),
      );
      return;
    }

    try {
      await this.externalPayments.resolveExternalPaymentReview(
        invoiceId,
        action as "approve" | "cancel",
      );
      await this.answerCallbackQuerySafe(
        ctx,
        await this.telegramMessage.renderTemplate(
          action === "approve"
            ? "PAYMENT_MANUAL_REVIEW_CONFIRMED"
            : "PAYMENT_MANUAL_REVIEW_REFUND_REQUESTED",
        ),
      );
    } catch {
      await this.answerCallbackQuerySafe(
        ctx,
        await this.telegramMessage.renderTemplate("ERROR_MESSAGE"),
      );
    }
  }

  private async getQrReviewAdminTelegramIds(config: TelegramBot) {
    const admins = await this.prisma.admin.findMany({
      where: {
        telegramId: { not: null },
        OR: [
          { id: { in: config.allowedAdminIds } },
          { role: ADMIN_ROLES.SUPER_ADMIN },
          { hasSuperAdminAccess: true },
        ],
      },
      select: { telegramId: true },
    });
    return [
      ...new Set(
        admins
          .map((admin) => admin.telegramId)
          .filter((telegramId): telegramId is string => Boolean(telegramId)),
      ),
    ];
  }

  private async canEditQrRates(config: TelegramBot, ctx: Context) {
    if (
      !ctx.from ||
      config.functionality !== TELEGRAM_BOT_FUNCTIONALITY.EXCHANGE_QR
    ) {
      return false;
    }
    const access = await this.getQrAccess(config, ctx);
    if (!access || access.level !== "ADMIN" || access.staff) return false;
    return Boolean(
      access.isSuperAdmin ||
        (await this.rateControl.canEditByTelegramId(String(ctx.from.id))),
    );
  }

  async allowed(config: TelegramBot, ctx: Context) {
    const access = await this.getQrAccess(config, ctx);
    if (!access?.canCreateQr) await ctx.reply("Недостаточно прав");
    return Boolean(access?.canCreateQr);
  }

  async ensureCanPost(config: TelegramBot, ctx: Context) {
    if (!ctx.from) return false;
    const access = await this.getQrAccess(config, ctx);
    if (!access?.canPost) {
      await ctx.reply("Недостаточно прав для отправки постов.");
      return false;
    }
    return true;
  }

  async beginVerification(config: TelegramBot, ctx: Context) {
    if (!ctx.from) return;
    this.resetUserFlows(config, ctx);
    const access = await this.getQrAccess(config, ctx);

    if (!access?.canSendVerification) {
      await ctx.reply("Недостаточно прав для отправки верификации.");
      return;
    }

    try {
      const result = await this.diditVerification.createQrVerificationSession();
      const keyboard = await this.createMainKeyboard(config, ctx);
      await ctx.reply(
        [
          "Ссылка на прохождение Didit KYC создана.",
          `ID пользователя в БД: <code>${result.data.userId}</code>`,
          "",
          result.data.url,
          "",
          "После успешной верификации этот внутренний ID можно использовать для создания QR.",
        ].join("\n"),
        { parse_mode: "HTML", ...(keyboard || {}) },
      );
    } catch (error) {
      await ctx.reply(
        [
          "Не удалось создать ссылку на верификацию.",
          this.getSafeErrorMessage(error),
        ].join("\n"),
        await this.createMainKeyboard(config, ctx),
      );
    }
  }

  private async handleVerificationTelegramId(
    config: TelegramBot,
    ctx: Context,
    key: string,
    value: string,
  ) {
    const telegramId = value.replace(/^@/, "").trim();

    if (!/^\d+$/.test(telegramId)) {
      await ctx.reply("Telegram ID должен состоять только из цифр.");
      return;
    }

    try {
      const { data } =
        await this.diditVerification.createTelegramVerificationSession(
          telegramId,
        );

      this.states.delete(key);
      if (data.alreadyVerified) {
        await ctx.reply(
          [
            "Пользователь уже прошёл Didit KYC.",
            `Telegram ID: ${telegramId}`,
            data.userId ? `ID в БД: ${data.userId}` : undefined,
          ]
            .filter(Boolean)
            .join("\n"),
          await this.createMainKeyboard(config, ctx),
        );
        return;
      }

      await ctx.reply(
        [
          "Ссылка на прохождение Didit KYC создана.",
          `Telegram ID: ${telegramId}`,
          data.userId ? `ID в БД: ${data.userId}` : undefined,
          "",
          data.url,
          "",
          "Скопируйте ссылку и отправьте её пользователю. После успешного прохождения Didit KYC пользователь будет отмечен в БД как верифицированный.",
        ]
          .filter((line) => line !== undefined)
          .join("\n"),
        await this.createMainKeyboard(config, ctx),
      );
    } catch (error) {
      this.states.delete(key);
      await ctx.reply(
        [
          "Не удалось создать ссылку на верификацию.",
          this.getSafeErrorMessage(error),
        ].join("\n"),
        await this.createMainKeyboard(config, ctx),
      );
      return;
    }
  }

  async begin(config: TelegramBot, ctx: Context) {
    if (!ctx.from) return;
    this.resetUserFlows(config, ctx);
    const access = await this.getQrAccess(config, ctx);
    if (!access?.canCreateQr) {
      await ctx.reply("Недостаточно прав");
      return;
    }
    if (access.level !== "ADMIN" && access.staff) {
      this.states.set(this.stateKey(config, ctx.from.id), {
        step: "qrUserId",
        creatorStaffId: access.staff.id,
        creatorMinPercent: access.minPercent,
      });
      await ctx.reply(
        "Введите полный внутренний ID пользователя из базы. QR будет создан от его имени.\n/cancel — отмена",
      );
      return;
    }
    const user = await this.users.findOrCreateUser(
      String(ctx.from.id),
      ctx.from.username,
    );
    const state: TelegramBotWizardState = {
      step: "pair",
      createMode: "qr",
      userId: user.id,
      userTelegramId: String(ctx.from.id),
      useCurrentUser: true,
      creatorMinPercent: access.minPercent,
    };
    this.states.set(this.stateKey(config, ctx.from.id), state);
    await this.requestTwoCanPhoneOrShowPairs(config, ctx, state);
  }

  async beginUsdt(config: TelegramBot, ctx: Context) {
    if (!ctx.from) return;
    this.resetUserFlows(config, ctx);
    const access = await this.getQrAccess(config, ctx);
    if (!access?.canCreateQr) {
      await ctx.reply("Недостаточно прав");
      return;
    }

    const user = await this.users.findOrCreateUser(
      String(ctx.from.id),
      ctx.from.username,
    );
    const state: TelegramBotWizardState = {
      step: "pair",
      createMode: "usdt",
      userId: user.id,
      userTelegramId: String(ctx.from.id),
      useCurrentUser: true,
      creatorStaffId: access.level === "ADMIN" ? undefined : access.staff?.id,
      creatorMinPercent: access.minPercent,
    };
    this.states.set(this.stateKey(config, ctx.from.id), state);
    await this.showPairs(ctx, state, "usdt");
  }

  private async handleQrUserId(
    config: TelegramBot,
    ctx: Context,
    key: string,
    state: TelegramBotWizardState,
    value: string,
  ) {
    const userId = value.trim();
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      await ctx.reply("Пользователь с таким внутренним ID не найден.");
      return;
    }
    if (user.startVerify !== START_VERIFY.SUCCESS) {
      const result = await this.diditVerification.createSession(user);
      this.states.delete(key);
      await ctx.reply(
        [
          "Пользователь ещё не прошёл KYC.",
          `ID пользователя в БД: ${user.id}`,
          "Ссылка для прохождения Didit:",
          result.data.url,
          "После успешной верификации повторно создайте QR с этим ID.",
        ].join("\n"),
        await this.createMainKeyboard(config, ctx),
      );
      return;
    }
    state.userId = user.id;
    state.userTelegramId = user.telegramId || undefined;
    state.useCurrentUser = false;
    this.states.set(key, state);
    await this.requestTwoCanPhoneOrShowPairs(config, ctx, state);
  }

  private async requestTwoCanPhoneOrShowPairs(
    config: TelegramBot,
    ctx: Context,
    state: TelegramBotWizardState,
  ) {
    const provider = await this.rubPaymentProvider.resolveQrPaymentProvider(
      state.creatorStaffId ? "staff" : "admin",
    );

    if (provider !== "TWO_CAN") {
      await this.showPairs(ctx, state, "qr");
      return;
    }

    state.step = "twoCanPhone";
    await ctx.reply(
      "Введите номер телефона плательщика в международном формате, например +79991234567. Номер должен совпадать с номером, с которого будет произведена оплата по QR.\n/cancel — отмена",
    );
  }

  private normalizeTwoCanPhone(value: string) {
    const normalized = value.trim().replace(/[\s()-]/g, "");
    return normalized.startsWith("8")
      ? `+7${normalized.slice(1)}`
      : normalized.startsWith("7")
        ? `+${normalized}`
        : normalized;
  }

  private async handleTwoCanPhone(
    ctx: Context,
    state: TelegramBotWizardState,
    value: string,
  ) {
    const phone = this.normalizeTwoCanPhone(value);

    if (!/^\+\d{10,15}$/.test(phone)) {
      await ctx.reply(
        "Введите номер телефона в международном формате, например +79991234567.",
      );
      return;
    }

    state.payerPhone = phone;
    await this.showPairs(ctx, state, "qr");
  }

  async showPairs(
    ctx: Context,
    state: TelegramBotWizardState,
    mode: "qr" | "usdt" = state.createMode || "qr",
  ) {
    const [allRates, methods, calculatorRate] = await Promise.all([
      this.prisma.currencyRate.findMany({
        where: { showInQrBot: true },
        orderBy: [
          { order: "asc" },
          { fromCurrency: "asc" },
          { toCurrency: "asc" },
          { minAmount: "asc" },
        ],
      }),
      this.prisma.exchangeMethod.findMany({ where: { isActive: true } }),
      this.prisma.currencyRate.findFirst({
        where: {
          fromCurrency: "USD ONLINE",
          toCurrency: "THB",
          receiveMethodId: null,
        },
        orderBy: { minAmount: "asc" },
      }),
    ]);
    const methodTitleById = new Map(
      methods.map((method) => [method.id, method.title]),
    );
    const rates = this.groupQrBotRates(
      allRates.filter((rate) => {
        const from = normalizeCurrencyCode(rate.fromCurrency);
        const to = normalizeCurrencyCode(rate.toCurrency);
        if (mode === "qr") return from === "RUB" || to === "RUB";
        return this.isUsdtCurrency(from) && from !== to;
      }),
    );
    if (!rates.length && !calculatorRate) {
      await ctx.reply(
        mode === "usdt"
          ? await this.telegramMessage.renderTemplate("QR_USDT_NO_PAIRS")
          : "Нет валютных пар RUB, включенных для QR-бота.",
      );
      return;
    }
    state.step = "pair";
    const reverseButtonTitle =
      mode === "usdt"
        ? await this.telegramButton.getText("QR_USDT_REVERSE")
        : "Обратный обмен";
    const buttons = rates.map((rate) => {
      const methodTitle = rate.receiveMethodId
        ? methodTitleById.get(rate.receiveMethodId) || rate.receiveMethodId
        : "";
      const rangeTitle = formatQrRateButtonTitle(rate, methodTitle);

      return [
        Markup.button.callback(rangeTitle, `create:pair:${rate.id}`),
        Markup.button.callback(
          reverseButtonTitle,
          `create:pair:${rate.id}:reverse`,
        ),
      ];
    });
    if (mode === "qr" && calculatorRate) {
      buttons.push([
        Markup.button.callback(
          "Калькулятор USD ONLINE → THB",
          `create:pair:${USD_THB_CALCULATOR_RATE_ID}`,
        ),
      ]);
    }

    await ctx.reply(
      mode === "usdt"
        ? await this.telegramMessage.renderTemplate("QR_USDT_SELECT_PAIR")
        : "Выберите валютную пару для создания QR:",
      Markup.inlineKeyboard(buttons),
    );
  }

  async choosePair(config: TelegramBot, ctx: Context) {
    await this.answerCallbackQuerySafe(ctx);
    if (!ctx.from || !(await this.allowed(config, ctx))) return;
    const state = this.states.get(this.stateKey(config, ctx.from.id));
    const data = (ctx.callbackQuery as { data?: string }).data || "";
    const pairPayload = data.replace("create:pair:", "");
    const reverse = pairPayload.endsWith(":reverse");
    const rateId = reverse ? pairPayload.replace(/:reverse$/, "") : pairPayload;
    const calculatorOnly = rateId === USD_THB_CALCULATOR_RATE_ID;
    const rate = calculatorOnly
      ? await this.prisma.currencyRate.findFirst({
          where: {
            fromCurrency: "USD ONLINE",
            toCurrency: "THB",
            receiveMethodId: null,
          },
          orderBy: { minAmount: "asc" },
        })
      : await this.prisma.currencyRate.findUnique({
          where: { id: rateId },
        });

    if (!state || !rate || (!calculatorOnly && !rate.showInQrBot)) return;
    const mode = state.createMode || "qr";
    const fromCurrency = normalizeCurrencyCode(rate.fromCurrency);
    const toCurrency = normalizeCurrencyCode(rate.toCurrency);
    const pairAllowed = calculatorOnly
      ? true
      : mode === "qr"
        ? fromCurrency === "RUB" || toCurrency === "RUB"
        : this.isUsdtCurrency(fromCurrency) && fromCurrency !== toCurrency;
    if (!pairAllowed) return;
    Object.assign(state, {
      step: "from",
      createMode: mode,
      rateId: rate.id,
      receiveMethodId: rate.receiveMethodId,
      fromCurrency: rate.fromCurrency,
      toCurrency: rate.toCurrency,
      amountMode: reverse ? "to" : "from",
      calculatorOnly,
    });

    await ctx.reply(
      mode === "usdt"
        ? await this.telegramMessage.renderTemplate(
            reverse ? "QR_USDT_ENTER_TO_AMOUNT" : "QR_USDT_ENTER_FROM_AMOUNT",
            { currency: reverse ? rate.toCurrency : rate.fromCurrency },
          )
        : reverse
          ? `Введите сумму, которую хотите получить в ${rate.toCurrency}:`
          : `Введите сумму в ${rate.fromCurrency}:`,
    );
  }

  private async handleMainReplyButton(
    config: TelegramBot,
    ctx: Context,
    value: string,
  ) {
    if (value === "Обновить курсы") {
      await this.syncQrRates(config, ctx, true);
      return true;
    }

    if (value === "Изменить курс") {
      await this.showQrRateMenu(config, ctx, true);
      return true;
    }

    if (
      value === "Создать QR" &&
      config.functionality === TELEGRAM_BOT_FUNCTIONALITY.EXCHANGE_QR
    ) {
      await this.begin(config, ctx);
      return true;
    }

    const language = ctx.from
      ? await this.getTelegramLanguage(ctx.from.id.toString())
      : undefined;
    if (
      value ===
        (await this.telegramButton.getText("QR_USDT_CREATE", language)) &&
      config.functionality === TELEGRAM_BOT_FUNCTIONALITY.EXCHANGE_QR
    ) {
      await this.beginUsdt(config, ctx);
      return true;
    }

    if (
      value === "Отменить QR" &&
      config.functionality === TELEGRAM_BOT_FUNCTIONALITY.EXCHANGE_QR
    ) {
      await this.cancel(config, ctx);
      return true;
    }

    if (
      value ===
        (await this.telegramButton.getText("QR_USDT_CANCEL", language)) &&
      config.functionality === TELEGRAM_BOT_FUNCTIONALITY.EXCHANGE_QR
    ) {
      await this.cancel(config, ctx);
      return true;
    }

    if (
      value === "Верификация" &&
      config.functionality === TELEGRAM_BOT_FUNCTIONALITY.EXCHANGE_QR
    ) {
      await this.beginVerification(config, ctx);
      return true;
    }

    if (
      value === "Создать менеджера" &&
      config.functionality === TELEGRAM_BOT_FUNCTIONALITY.EXCHANGE_QR
    ) {
      await this.beginCreateManager(config, ctx);
      return true;
    }

    if (
      value === "Создать продавца" &&
      config.functionality === TELEGRAM_BOT_FUNCTIONALITY.EXCHANGE_QR
    ) {
      await this.beginCreateSeller(config, ctx);
      return true;
    }

    if (
      value === "Сотрудники QR" &&
      config.functionality === TELEGRAM_BOT_FUNCTIONALITY.EXCHANGE_QR
    ) {
      this.resetUserFlows(config, ctx);
      await this.showQrStaff(config, ctx);
      return true;
    }

    if (
      value === "Продажи QR" &&
      config.functionality === TELEGRAM_BOT_FUNCTIONALITY.EXCHANGE_QR
    ) {
      this.resetUserFlows(config, ctx);
      await this.sendQrSalesReport(config, ctx);
      return true;
    }

    if (value === "Отправить посты" && this.postBot.isPostingBot(config)) {
      this.resetUserFlows(config, ctx);
      await this.postBot.showPostMenu(config, ctx, this.postRuntime());
      return true;
    }

    return false;
  }

  async onText(config: TelegramBot, ctx: Context) {
    if (!ctx.from) return;
    const access = await this.getQrAccess(config, ctx);
    if (!access) {
      await ctx.reply("Недостаточно прав");
      return;
    }
    const key = this.stateKey(config, ctx.from.id);
    const state = this.states.get(key);
    const value = (ctx.message as { text: string }).text.trim();
    if (value.startsWith("/")) return;

    if (await this.handleMainReplyButton(config, ctx, value)) {
      return;
    }

    if (
      (await this.canEditQrRates(config, ctx)) &&
      (await this.rateControl.handleTextInput(
        ctx,
        { text: value },
        await this.getTelegramLanguage(ctx.from.id.toString()),
        this.rateStateStore(config, ctx),
      ))
    ) {
      return;
    }

    if (state?.step === "post_custom_message") {
      await this.postBot.onPostContent(config, ctx, this.postRuntime());
      return;
    }

    if (state?.step === "post_custom_button") return;

    if (state?.step === "managerTelegramId") {
      await this.handleManagerTelegramId(config, ctx, key, state, value);
      return;
    }

    if (state?.step === "managerPercent") {
      await this.handleManagerPercent(config, ctx, key, state, value);
      return;
    }

    if (state?.step === "managerNotificationChatId") {
      await this.handleManagerNotificationChatId(
        config,
        ctx,
        key,
        state,
        value,
      );
      return;
    }

    if (state?.step === "staffUpdateChannel") {
      await this.handleUpdateQrStaffChannel(config, ctx, key, state, value);
      return;
    }

    if (state?.step === "sellerTelegramId") {
      await this.handleSellerTelegramId(config, ctx, key, state, value);
      return;
    }

    if (state?.step === "sellerPercent") {
      await this.handleSellerPercent(config, ctx, key, state, value);
      return;
    }

    if (state?.step === "staffUpdatePercent") {
      await this.handleUpdateQrStaffPercent(config, ctx, key, state, value);
      return;
    }

    if (state?.step === "verificationTelegramId") {
      await this.handleVerificationTelegramId(config, ctx, key, value);
      return;
    }

    if (state?.step === "qrUserId") {
      await this.handleQrUserId(config, ctx, key, state, value);
      return;
    }

    if (state?.step === "twoCanPhone") {
      await this.handleTwoCanPhone(ctx, state, value);
      return;
    }

    if (
      !state ||
      state.step === "pair" ||
      state.step === "confirm" ||
      state.step === "creating"
    )
      return;

    const amount = Number(value.replace(",", "."));
    if (!Number.isFinite(amount) || amount <= 0) {
      await ctx.reply(
        state.createMode === "usdt"
          ? await this.telegramMessage.renderTemplate("QR_USDT_INVALID_AMOUNT")
          : "Введите положительное число.",
      );
      return;
    }
    if (state.step === "from") {
      if (state.amountMode === "to") {
        await this.calculateReverseAndConfirm(ctx, state, amount);
      } else {
        await this.calculateAndConfirm(ctx, state, amount);
      }
      return;
    }

    if (state.step === "editTo") {
      await this.updateManualToAmount(ctx, state, amount);
      return;
    }

    if (state.step === "editFrom") {
      await this.updateManualFromAmount(ctx, state, amount);
    }
  }

  async calculateAndConfirm(
    ctx: Context,
    state: TelegramBotWizardState,
    fromAmount: number,
  ) {
    try {
      const calculation = await this.exchange.calculate({
        fromCurrency: state.fromCurrency!,
        toCurrency: state.toCurrency!,
        amount: fromAmount,
        amountCurrency: state.fromCurrency!,
        calculationFromCurrency: state.fromCurrency!,
        calculationToCurrency: state.toCurrency!,
        receiveMethodId: state.receiveMethodId || undefined,
      });
      const staffToAmount = this.applyQrStaffRate(
        calculation.fromAmount,
        calculation.toAmount,
        state,
      );
      const calculatedToAmount = this.roundCalculatedAmountForQrStaff(
        staffToAmount,
        staffToAmount,
        calculation.rounded,
        calculation.roundingStep,
        state,
      );
      state.fromAmount = calculation.fromAmount;
      state.toAmount = calculatedToAmount;
      state.systemRate = calculation.toAmount / calculation.fromAmount;
      state.rate = buildManualRate(state.fromAmount, calculatedToAmount);
      state.rateId = calculation.rateId;
      state.step = "confirm";
      await this.enforceQrStaffMinimumRate(state);
      await ctx.reply(
        await this.renderCalculationText(
          state,
          calculation.fromCurrency,
          calculation.toCurrency,
        ),
        {
          parse_mode: "HTML",
          ...(await this.createConfirmKeyboard(state)),
        },
      );
    } catch (error) {
      await ctx.reply(
        state.createMode === "usdt"
          ? await this.telegramMessage.renderTemplate(
              "QR_USDT_CALCULATION_ERROR",
              { error: this.getSafeErrorMessage(error) },
            )
          : `Не удалось рассчитать обмен: ${this.getSafeErrorMessage(error)}`,
      );
    }
  }

  async calculateReverseAndConfirm(
    ctx: Context,
    state: TelegramBotWizardState,
    toAmount: number,
  ) {
    try {
      const ranges = await this.prisma.currencyRate.findMany({
        where: {
          fromCurrency: state.fromCurrency!,
          toCurrency: state.toCurrency!,
          ...(state.calculatorOnly ? {} : { showInQrBot: true }),
          receiveMethodId: state.receiveMethodId || null,
        },
        orderBy: { minAmount: "asc" },
      });
      const range = this.findQrRangeByToAmount(ranges, toAmount, state);

      if (!range) {
        throw new BadRequestException(
          "Для указанной суммы не задан диапазон курса",
        );
      }

      const exchangeRate = this.applyQrStaffRateValue(
        getExchangeRate(range),
        state,
      );

      if (!Number.isFinite(exchangeRate) || exchangeRate <= 0) {
        throw new BadRequestException(
          "Для выбранного диапазона задан некорректный курс",
        );
      }

      const fromAmount = this.roundCalculatedFromAmount(
        toAmount / exchangeRate,
        range.rounded,
        range.roundingStep,
        exchangeRate,
        toAmount,
      );

      if (range.exchangeMinAmount > 0 && fromAmount < range.exchangeMinAmount) {
        throw new BadRequestException(
          `Minimum exchange amount is ${range.exchangeMinAmount} ${range.fromCurrency}`,
        );
      }

      state.fromAmount = fromAmount;
      state.toAmount = toAmount;
      state.systemRate = getExchangeRate(range);
      state.rate = buildManualRate(fromAmount, toAmount);
      state.rateId = range.id;
      state.step = "confirm";
      state.amountMode = "to";
      await this.enforceQrStaffMinimumRate(state);

      await ctx.reply(
        await this.renderCalculationText(
          state,
          range.fromCurrency,
          range.toCurrency,
        ),
        {
          parse_mode: "HTML",
          ...(await this.createConfirmKeyboard(state)),
        },
      );
    } catch (error) {
      await ctx.reply(
        state.createMode === "usdt"
          ? await this.telegramMessage.renderTemplate(
              "QR_USDT_CALCULATION_ERROR",
              { error: this.getSafeErrorMessage(error) },
            )
          : `Не удалось рассчитать обмен: ${this.getSafeErrorMessage(error)}`,
      );
    }
  }

  async confirmCreate(config: TelegramBot, ctx: Context) {
    await this.answerCallbackQuerySafe(ctx);
    if (!ctx.from || !(await this.allowed(config, ctx))) return;
    const state = this.states.get(this.stateKey(config, ctx.from.id));
    if (!state || state.step !== "confirm") return;
    if (state.calculatorOnly) {
      await ctx.reply(
        "Для этого направления доступен только калькулятор, QR не создаётся.",
      );
      return;
    }
    if (state.createMode === "usdt") {
      await this.createUsdtExchange(config, ctx, state);
      return;
    }
    await this.createQr(config, ctx, state);
  }

  async editFromAmount(config: TelegramBot, ctx: Context) {
    await this.answerCallbackQuerySafe(ctx);
    if (!ctx.from || !(await this.allowed(config, ctx))) return;
    const state = this.states.get(this.stateKey(config, ctx.from.id));
    if (!state || state.step !== "confirm") return;
    state.step = "editFrom";
    await ctx.reply(
      state.createMode === "usdt"
        ? await this.telegramMessage.renderTemplate(
            "QR_USDT_EDIT_FROM_AMOUNT",
            {
              currency: state.fromCurrency,
            },
          )
        : `Введите новую сумму отдачи в ${state.fromCurrency}:`,
    );
  }

  async editToAmount(config: TelegramBot, ctx: Context) {
    await this.answerCallbackQuerySafe(ctx);
    if (!ctx.from || !(await this.allowed(config, ctx))) return;
    const state = this.states.get(this.stateKey(config, ctx.from.id));
    if (!state || state.step !== "confirm") return;
    state.step = "editTo";
    await ctx.reply(
      state.createMode === "usdt"
        ? await this.telegramMessage.renderTemplate("QR_USDT_EDIT_TO_AMOUNT", {
            currency: state.toCurrency,
          })
        : `Введите новую сумму получения в ${state.toCurrency}:`,
    );
  }

  async updateManualFromAmount(
    ctx: Context,
    state: TelegramBotWizardState,
    fromAmount: number,
  ) {
    if (!state.toAmount || !state.fromCurrency || !state.toCurrency) {
      await ctx.reply(
        state.createMode === "usdt"
          ? await this.telegramMessage.renderTemplate(
              "QR_USDT_CALCULATION_REQUIRED",
            )
          : "Сначала рассчитайте обмен.",
      );
      return;
    }

    state.fromAmount = fromAmount;
    state.rate = buildManualRate(fromAmount, state.toAmount);
    state.step = "confirm";

    await this.enforceQrStaffMinimumRate(state);

    await this.replyManualCalculation(ctx, state);
  }

  async updateManualToAmount(
    ctx: Context,
    state: TelegramBotWizardState,
    toAmount: number,
  ) {
    if (!state.fromAmount || !state.fromCurrency || !state.toCurrency) {
      await ctx.reply(
        state.createMode === "usdt"
          ? await this.telegramMessage.renderTemplate(
              "QR_USDT_CALCULATION_REQUIRED",
            )
          : "Сначала рассчитайте обмен.",
      );
      return;
    }

    state.toAmount = toAmount;
    state.rate = buildManualRate(state.fromAmount, toAmount);
    state.step = "confirm";

    await this.enforceQrStaffMinimumRate(state);

    await this.replyManualCalculation(ctx, state);
  }

  async replyManualCalculation(ctx: Context, state: TelegramBotWizardState) {
    const roleNotice = state.rateAdjustedByRole
      ? [
          state.createMode === "usdt"
            ? await this.telegramMessage.renderTemplate(
                "QR_USDT_ROLE_RATE_LIMIT",
              )
            : "Сумма изменена автоматически: вы не можете уменьшить сумму так, чтобы курс стал выгоднее разрешённого для вашей роли.",
          "",
        ]
      : [];
    state.rateAdjustedByRole = false;
    await ctx.reply(
      await this.renderCalculationText(
        state,
        state.fromCurrency!,
        state.toCurrency!,
        roleNotice.join("\n"),
      ),
      {
        parse_mode: "HTML",
        ...(await this.createConfirmKeyboard(state)),
      },
    );
  }

  private async renderCalculationText(
    state: TelegramBotWizardState,
    fromCurrency: string,
    toCurrency: string,
    roleNotice = "",
  ) {
    if (state.createMode === "usdt") {
      return this.telegramMessage.renderTemplate("QR_USDT_CALCULATION", {
        fromAmount: formatAmount(state.fromAmount!),
        fromCurrency,
        rate: formatDisplayRateText(
          state.fromAmount!,
          state.toAmount!,
          fromCurrency,
          toCurrency,
        ),
        toAmount: formatAmount(state.toAmount!),
        toCurrency,
        roleNotice: roleNotice ? `\n${roleNotice}` : "",
      });
    }

    return [
      roleNotice,
      "<b>Расчёт обмена</b>",
      `Отдаёте: <b>${formatAmount(state.fromAmount!)} ${fromCurrency}</b>`,
      `Курс: <b>${formatDisplayRateText(state.fromAmount!, state.toAmount!, fromCurrency, toCurrency)}</b>`,
      `Получаете: <b>${formatAmount(state.toAmount!)} ${toCurrency}</b>`,
    ]
      .filter(Boolean)
      .join("\n");
  }

  async createConfirmKeyboard(state?: TelegramBotWizardState) {
    const isUsdt = state?.createMode === "usdt";
    const [confirm, editFrom, editTo] = isUsdt
      ? await Promise.all([
          this.telegramButton.getText("QR_USDT_CONFIRM"),
          this.telegramButton.getText("QR_USDT_EDIT_FROM"),
          this.telegramButton.getText("QR_USDT_EDIT_TO"),
        ])
      : ["Создать QR", "Изменить сумму отдачи", "Изменить сумму получения"];

    return Markup.inlineKeyboard([
      ...(state?.calculatorOnly
        ? []
        : [[Markup.button.callback(confirm, "create:confirm")]]),
      [
        Markup.button.callback(editFrom, "create:edit-from"),
        Markup.button.callback(editTo, "create:edit-to"),
      ],
    ]);
  }

  private async createUsdtExchange(
    config: TelegramBot,
    ctx: Context,
    state: TelegramBotWizardState,
  ) {
    if (
      !ctx.from ||
      !state.userId ||
      !state.fromAmount ||
      !state.toAmount ||
      !state.rate
    ) {
      return;
    }
    const key = this.stateKey(config, ctx.from.id);
    state.step = "creating";
    let notificationRoute: { chatId: string; threadId?: number } | undefined;

    try {
      const creatorStaff = state.creatorStaffId
        ? await this.prisma.qrBotStaff.findUnique({
            where: { id: state.creatorStaffId },
            select: {
              notificationChatId: true,
              parent: { select: { notificationChatId: true } },
            },
          })
        : null;
      const staffChatId =
        creatorStaff?.notificationChatId?.trim() ||
        creatorStaff?.parent?.notificationChatId?.trim();
      const wallets = await this.prisma.qrExchangeWallet.findMany({
        where: { isActive: true },
        orderBy: [{ order: "asc" }, { createdAt: "asc" }],
      });
      if (!wallets.length) {
        throw new BadRequestException(
          await this.telegramMessage.renderTemplate("QR_USDT_WALLETS_MISSING"),
        );
      }
      const result = await this.exchange.create(
        state.userId,
        {
          fromCurrency: state.fromCurrency!,
          toCurrency: state.toCurrency!,
          fromAmount: state.fromAmount,
          toAmount: state.toAmount,
          rate: state.rate,
          rateId: state.rateId,
          phone: state.payerPhone,
        },
        {
          suppressNotifications: true,
          telegramBotId: config.id,
          qrBotStaffId: state.creatorStaffId,
          qrBotCreatorTelegramId: String(ctx.from.id),
          qrPaymentProviderScope: state.creatorStaffId ? "staff" : "admin",
          notificationChatId: staffChatId || config.adminChatId || undefined,
          qrSystemRate: state.systemRate,
          qrSoldRate: state.toAmount / state.fromAmount,
        },
      );

      const exchangeText = await this.buildUsdtExchangeText(
        result.data,
        wallets,
      );
      notificationRoute = await this.createExchangeTopic(
        config,
        ctx,
        result.data.id,
        state,
        state.toAmount,
        staffChatId,
        {
          text: exchangeText,
          keyboard: Markup.inlineKeyboard([
            [
              Markup.button.callback(
                await this.telegramButton.getText("QR_USDT_CLOSE"),
                `usdt-exchange:complete:${result.data.id}`,
              ),
            ],
            [
              Markup.button.callback(
                await this.telegramButton.getText("QR_USDT_CANCEL_DEAL"),
                `usdt-exchange:cancel:${result.data.id}`,
              ),
            ],
          ]),
        },
      );
      await ctx.reply(exchangeText, { parse_mode: "HTML" });
      this.states.delete(key);
      await this.sendCreateExchangeMenu(config, ctx);
    } catch (error) {
      state.step = "confirm";
      if (notificationRoute) {
        await ctx.telegram
          .sendMessage(
            notificationRoute.chatId,
            await this.telegramMessage.renderTemplate("QR_USDT_CREATE_ERROR", {
              error: this.getSafeErrorMessage(error),
            }),
            notificationRoute.threadId
              ? { message_thread_id: notificationRoute.threadId }
              : undefined,
          )
          .catch(() => undefined);
      }
      await ctx.reply(
        await this.telegramMessage.renderTemplate("QR_USDT_CREATE_ERROR", {
          error: this.getSafeErrorMessage(error),
        }),
      );
      await this.sendCreateExchangeMenu(config, ctx);
    }
  }

  private async buildUsdtExchangeText(
    exchange: {
      id: string;
      fromAmount: number;
      fromCurrency: string;
      toAmount: number;
      toCurrency: string;
    },
    wallets: Array<{ exchange: string; wallet: string }>,
  ) {
    return this.telegramMessage.renderTemplate("QR_USDT_EXCHANGE_CREATED", {
      exchangeId: shortId(exchange.id),
      fromAmount: formatAmount(exchange.fromAmount),
      fromCurrency: exchange.fromCurrency,
      toAmount: formatAmount(exchange.toAmount),
      toCurrency: exchange.toCurrency,
      wallets: wallets
        .map(
          (item) => `<b>${item.exchange} UID</b> <code>${item.wallet}</code>`,
        )
        .join("\n"),
    });
  }

  async createQr(
    config: TelegramBot,
    ctx: Context,
    state: TelegramBotWizardState,
  ) {
    if (!ctx.from || !state.fromAmount || !state.toAmount || !state.rate)
      return;
    if (state.calculatorOnly) {
      await ctx.reply(
        "Для этого направления доступен только калькулятор, QR не создаётся.",
      );
      return;
    }
    const key = this.stateKey(config, ctx.from.id);
    state.step = "creating";

    let notificationRoute: { chatId: string; threadId?: number } | undefined;
    try {
      const creatorStaff = state.creatorStaffId
        ? await this.prisma.qrBotStaff.findUnique({
            where: { id: state.creatorStaffId },
            select: {
              notificationChatId: true,
              parent: { select: { notificationChatId: true } },
            },
          })
        : null;
      const managerNotificationChatId =
        creatorStaff?.notificationChatId?.trim() ||
        creatorStaff?.parent?.notificationChatId?.trim();
      const currentRange = await this.findQrRangeForState(state);
      const systemRate = currentRange
        ? getExchangeRate(currentRange)
        : state.systemRate;
      const soldRate = state.toAmount / state.fromAmount;
      const deliveryOptions: Parameters<ExchangeService["create"]>[2] = {
        suppressNotifications: true,
        telegramBotId: config.id,
        qrBotStaffId: state.creatorStaffId,
        qrBotCreatorTelegramId: String(ctx.from.id),
        qrPaymentProviderScope: state.creatorStaffId ? "staff" : "admin",
        qrSystemRate:
          Number.isFinite(systemRate) && Number(systemRate) > 0
            ? systemRate
            : undefined,
        qrSoldRate:
          Number.isFinite(soldRate) && soldRate > 0 ? soldRate : undefined,
        notificationChatId:
          managerNotificationChatId || config.adminChatId || undefined,
        // Provider identity must come from the dedicated User account
        // configured on the QR bot, never from an Admin record.
        multiflowKycUserId: state.creatorStaffId
          ? state.userId
          : config.multiflowKycUserId || undefined,
      };
      const result = await this.exchange.create(
        state.userId!,
        {
          fromCurrency: state.fromCurrency!,
          toCurrency: state.toCurrency!,
          fromAmount: state.fromAmount!,
          toAmount: state.toAmount,
          rate: state.rate,
          rateId: state.rateId,
        },
        deliveryOptions,
      );
      notificationRoute = await this.createExchangeTopic(
        config,
        ctx,
        result.data.id,
        state,
        state.toAmount,
        managerNotificationChatId,
      );
      await this.exchange.sendRubQr(result.data.id, deliveryOptions);
      const saved = await this.prisma.exchange.findUnique({
        where: { id: result.data.id },
        include: { payment: true },
      });
      if (!saved?.payment?.qrUrl)
        throw new BadRequestException("Провайдер не вернул QR");
      const qrFile = await this.qrImages.resolveImageBuffer(
        saved.payment.qrUrl,
      );
      console.log("[qr] resolved", {
        url: saved.payment.qrUrl,
        size: qrFile.length,
        header: qrFile.slice(0, 8).toString("hex"),
      });

      // ✅ Оборачиваем Buffer в InputFile
      const qrInput = Input.fromBuffer(qrFile, "qr.png");

      const qrCaption = this.buildQrCaption(saved);
      if (
        !state.creatorStaffId ||
        String(ctx.chat?.id || "") !== notificationRoute.chatId
      ) {
        await ctx.replyWithPhoto(qrInput, { caption: qrCaption });
      }
      await ctx.telegram.sendPhoto(notificationRoute.chatId, qrInput, {
        ...(notificationRoute.threadId
          ? { message_thread_id: notificationRoute.threadId }
          : {}),
        caption: qrCaption,
      });
      if (
        state.userTelegramId &&
        String(ctx.chat?.id) !== state.userTelegramId
      ) {
        await ctx.telegram
          .sendPhoto(state.userTelegramId, qrInput, {
            caption: qrCaption,
          })
          .catch((notificationError) =>
            console.error(
              `[telegram:${config.botUsername}] admin notification failed`,
              notificationError,
            ),
          );
      }
      this.states.delete(key);
      await this.sendCreateExchangeMenu(config, ctx);
    } catch (error) {
      state.step = "confirm";
      if (notificationRoute) {
        await ctx.telegram
          .sendMessage(
            notificationRoute.chatId,
            `❌ Ошибка создания QR: ${this.getSafeErrorMessage(error)}`,
            {
              ...(notificationRoute.threadId
                ? { message_thread_id: notificationRoute.threadId }
                : {}),
            },
          )
          .catch(() => undefined);
      }
      await ctx.reply(
        `Не удалось создать QR: ${this.getSafeErrorMessage(error)}`,
      );
      await this.sendCreateExchangeMenu(config, ctx);
    }
  }

  buildQrCaption(exchange: {
    id: string;
    fromAmount: number;
    fromCurrency: string;
    toAmount: number;
    toCurrency: string;
    payment?: { paymentUrl?: string | null; qrUrl?: string | null } | null;
  }) {
    return [
      `QR обмена #${shortId(exchange.id)}`,
      `${formatAmount(exchange.fromAmount)} ${exchange.fromCurrency} → ${exchange.toAmount} ${exchange.toCurrency}`,
      exchange.payment?.paymentUrl
        ? `Ссылка на оплату: ${exchange.payment.paymentUrl}`
        : undefined,
    ]
      .filter(Boolean)
      .join("\n");
  }

  shortId(id?: string | null) {
    return id ? id.slice(0, 8) : "";
  }

  async cancel(config: TelegramBot, ctx: Context) {
    if (!ctx.from) return;
    const state = this.states.get(this.stateKey(config, ctx.from.id));
    this.resetUserFlows(config, ctx);
    await ctx.reply(
      state?.createMode === "usdt"
        ? await this.telegramMessage.renderTemplate("QR_USDT_CREATION_CANCELED")
        : "Создание обмена отменено.",
    );
    await this.sendCreateExchangeMenu(config, ctx);
  }

  async handleUsdtExchangeAction(config: TelegramBot, ctx: Context) {
    await this.answerCallbackQuerySafe(ctx);
    if (!ctx.from) return;
    const access = await this.getQrAccess(config, ctx);
    if (!access || access.level !== "ADMIN") {
      await this.answerCallbackQuerySafe(ctx, "Недостаточно прав");
      return;
    }
    const data = (ctx.callbackQuery as { data?: string }).data || "";
    const match = data.match(/^usdt-exchange:(complete|cancel):(.+)$/);
    if (!match) return;
    const [, action, exchangeId] = match;
    const exchange = await this.prisma.exchange.findUnique({
      where: { id: exchangeId },
      include: { payment: true },
    });
    if (
      !exchange ||
      exchange.telegramBotId !== config.id ||
      ![exchange.fromCurrency, exchange.toCurrency].some((currency) =>
        this.isUsdtCurrency(normalizeCurrencyCode(currency)),
      )
    ) {
      await this.answerCallbackQuerySafe(
        ctx,
        await this.telegramMessage.renderTemplate("QR_USDT_NOT_FOUND"),
      );
      return;
    }
    if (
      exchange.statusExchange === STATUS_EXCHANGE.OK ||
      exchange.statusExchange === STATUS_EXCHANGE.CANCELED
    ) {
      await this.answerCallbackQuerySafe(
        ctx,
        await this.telegramMessage.renderTemplate("QR_USDT_ALREADY_COMPLETED"),
      );
      return;
    }

    if (action === "cancel") {
      await this.exchange.cancelExchange(exchange.id);
    } else {
      const [updatedExchange, updatedPayment] = await this.prisma.$transaction([
        this.prisma.exchange.update({
          where: { id: exchange.id },
          data: { statusExchange: STATUS_EXCHANGE.OK },
        }),
        ...(exchange.payment
          ? [
              this.prisma.payment.update({
                where: { id: exchange.payment.id },
                data: { statusPayment: STATUS_EXCHANGE.OK },
              }),
            ]
          : []),
      ]);
      if (exchange.payment && updatedPayment) {
        await this.notification.updatePaymentByStatus(
          { ...updatedPayment, exchange: updatedExchange },
          STATUS_EXCHANGE.OK,
          { userIds: [exchange.userId] },
        );
      }
      await this.exchange.processReferralPaymentForCompletedExchange(
        updatedExchange.id,
      );
    }
    await ctx
      .editMessageReplyMarkup({ inline_keyboard: [] })
      .catch(() => undefined);
    const status =
      action === "cancel" ? STATUS_EXCHANGE.CANCELED : STATUS_EXCHANGE.OK;
    const callbackMessage = (ctx.callbackQuery as { message?: any })?.message;
    const chatId = exchange.notificationChatId || callbackMessage?.chat?.id;
    const threadId =
      exchange.notificationThreadId || callbackMessage?.message_thread_id;
    if (chatId) {
      await ctx.telegram.sendMessage(
        chatId,
        await this.telegramMessage.renderTemplate("QR_USDT_OPERATION_RESULT", {
          exchangeId: shortId(exchange.id),
          action: action === "cancel" ? "отмена" : "закрытие",
          status,
        }),
        {
          parse_mode: "HTML",
          ...(threadId ? { message_thread_id: threadId } : {}),
        },
      );
    }
    await this.answerCallbackQuerySafe(
      ctx,
      await this.telegramMessage.renderTemplate(
        action === "cancel" ? "QR_USDT_CANCELED" : "QR_USDT_COMPLETED",
      ),
    );
  }

  async beginCreateManager(config: TelegramBot, ctx: Context) {
    if (!ctx.from) return;
    this.resetUserFlows(config, ctx);
    const access = await this.getQrAccess(config, ctx);
    if (!access?.canCreateManager) {
      await ctx.reply(
        "Создавать менеджеров может только админ или супер-админ.",
      );
      return;
    }
    this.states.set(this.stateKey(config, ctx.from.id), {
      step: "managerTelegramId",
    });
    await ctx.reply(
      "Введите Telegram ID менеджера. Пользователь должен сначала нажать /start в этом боте.\n/cancel — отмена",
    );
  }

  async beginCreateSeller(config: TelegramBot, ctx: Context) {
    if (!ctx.from) return;
    this.resetUserFlows(config, ctx);
    const access = await this.getQrAccess(config, ctx);
    if (!access?.canCreateSeller || !access.staff) {
      await ctx.reply("Создавать продавцов может только менеджер с доступом.");
      return;
    }
    this.states.set(this.stateKey(config, ctx.from.id), {
      step: "sellerTelegramId",
      creatorStaffId: access.staff.id,
    });
    await ctx.reply(
      "Введите Telegram ID продавца. Пользователь должен сначала нажать /start в этом боте.\n/cancel — отмена",
    );
  }

  async handleManagerTelegramId(
    config: TelegramBot,
    ctx: Context,
    _key: string,
    state: TelegramBotWizardState,
    value: string,
  ) {
    const telegramId = value.replace(/^@/, "").trim();
    if (!/^\d+$/.test(telegramId)) {
      await ctx.reply("Telegram ID должен состоять только из цифр.");
      return;
    }
    const user = await this.prisma.user.findUnique({ where: { telegramId } });
    if (!user) {
      await ctx.reply(
        "Пользователь не найден. Он должен сначала нажать /start в этом боте.",
      );
      return;
    }
    state.newStaffTelegramId = telegramId;
    state.newStaffUsername = user.username || undefined;
    state.step = "managerPercent";
    await ctx.reply(
      "Введите процент надбавки к курсу админки для минимального курса менеджера. Например: 2",
    );
  }

  async handleManagerPercent(
    config: TelegramBot,
    ctx: Context,
    key: string,
    state: TelegramBotWizardState,
    value: string,
  ) {
    const percent = parsePercent(value);
    if (percent === null) {
      await ctx.reply("Введите число от 0 до 100.");
      return;
    }
    state.newStaffMinPercent = percent;
    state.step = "managerNotificationChatId";
    await ctx.reply(
      "Введите Chat ID личного канала менеджера для QR и статусов или отправьте - чтобы пропустить.\nНапример: -1001234567890",
    );
  }

  async handleManagerNotificationChatId(
    config: TelegramBot,
    ctx: Context,
    key: string,
    state: TelegramBotWizardState,
    value: string,
  ) {
    const normalized = value.trim();
    if (normalized !== "-" && normalized.toLowerCase() !== "пропустить") {
      if (!/^(?:-100\d{5,}|-\d+|@?[A-Za-z][\w\d_]{4,})$/.test(normalized)) {
        await ctx.reply(
          "Укажите корректный Chat ID канала или отправьте - чтобы пропустить.",
        );
        return;
      }
      state.newStaffNotificationChatId = normalized;
    } else {
      state.newStaffNotificationChatId = undefined;
    }

    const access = await this.getQrAccess(config, ctx);
    const staff = await this.upsertQrStaff({
      botId: config.id,
      role: QR_BOT_STAFF_ROLE.MANAGER,
      telegramId: state.newStaffTelegramId!,
      username: state.newStaffUsername,
      minRatePercent: state.newStaffMinPercent!,
      notificationChatId: state.newStaffNotificationChatId,
      createdByAdminId: access?.adminId,
    });
    await this.qrStaff.notifyChanged(
      staff,
      "Вам назначена роль менеджера в QR-боте.",
    );
    this.states.delete(key);
    await ctx.reply(
      `Менеджер добавлен: ${formatQrStaffLine(staff)}\nМинимальный курс: курс админки + ${formatAmount(state.newStaffMinPercent!)}%`,
    );
    await this.sendCreateExchangeMenu(config, ctx);
  }

  async handleSellerTelegramId(
    config: TelegramBot,
    ctx: Context,
    _key: string,
    state: TelegramBotWizardState,
    value: string,
  ) {
    const telegramId = value.replace(/^@/, "").trim();
    if (!/^\d+$/.test(telegramId)) {
      await ctx.reply("Telegram ID должен состоять только из цифр.");
      return;
    }
    const user = await this.prisma.user.findUnique({ where: { telegramId } });
    if (!user) {
      await ctx.reply(
        "Пользователь не найден. Он должен сначала нажать /start в этом боте.",
      );
      return;
    }
    state.newStaffTelegramId = telegramId;
    state.newStaffUsername = user.username || undefined;
    state.step = "sellerPercent";
    await ctx.reply(
      "Введите процент надбавки к курсу менеджера для минимального курса продавца. Например: 1",
    );
  }

  async handleSellerPercent(
    config: TelegramBot,
    ctx: Context,
    key: string,
    state: TelegramBotWizardState,
    value: string,
  ) {
    const percent = parsePercent(value);
    if (percent === null || !state.creatorStaffId) {
      await ctx.reply("Введите число от 0 до 100.");
      return;
    }
    const staff = await this.upsertQrStaff({
      botId: config.id,
      role: QR_BOT_STAFF_ROLE.SELLER,
      telegramId: state.newStaffTelegramId!,
      username: state.newStaffUsername,
      minRatePercent: percent,
      parentStaffId: state.creatorStaffId,
    });
    await this.qrStaff.notifyChanged(
      staff,
      "Вам назначена роль продавца в QR-боте.",
    );
    this.states.delete(key);
    await ctx.reply(
      `Продавец добавлен: ${formatQrStaffLine(staff)}\nМинимальный курс: курс менеджера + ${formatAmount(percent)}%`,
    );
    await this.sendCreateExchangeMenu(config, ctx);
  }

  async showQrStaff(config: TelegramBot, ctx: Context) {
    if (!ctx.from) return;
    this.resetUserFlows(config, ctx);
    const access = await this.getQrAccess(config, ctx);
    if (!access) {
      await ctx.reply("Недостаточно прав");
      return;
    }
    const where =
      access.level === "ADMIN"
        ? await this.qrStaff.buildVisibilityWhere(config.id, access)
        : { botId: config.id, parentStaffId: access.staff?.id };
    const staff = await this.prisma.qrBotStaff.findMany({
      where,
      orderBy: [{ role: "asc" }, { createdAt: "desc" }],
    });
    if (!staff.length) {
      await ctx.reply("Сотрудников пока нет.");
      return;
    }
    await ctx.reply(
      staff.map((item) => formatQrStaffLine(item)).join("\n"),
      Markup.inlineKeyboard(
        staff.map((item) => [
          Markup.button.callback(
            `${item.hasAccess ? "Отключить" : "Включить"} ${formatQrStaffButtonName(item)}`,
            item.hasAccess && item.role === QR_BOT_STAFF_ROLE.MANAGER
              ? `staff:disable-manager:${item.id}`
              : `staff:toggle:${item.id}`,
          ),
          Markup.button.callback(
            `Изменить % ${formatQrStaffButtonName(item)}`,
            `staff:percent:${item.id}`,
          ),
          ...(item.role === QR_BOT_STAFF_ROLE.MANAGER
            ? [
                Markup.button.callback(
                  "Изменить канал",
                  `staff:channel:${item.id}`,
                ),
              ]
            : []),
        ]),
      ),
    );
  }

  async toggleQrStaffAccess(config: TelegramBot, ctx: Context) {
    await this.answerCallbackQuerySafe(ctx);
    if (!ctx.from) return;
    const data = (ctx.callbackQuery as { data?: string }).data || "";
    const staffId = data.replace("staff:toggle:", "");
    const staff = await this.getManageableQrStaff(config, ctx, staffId);
    if (!staff) return;
    const updated = await this.prisma.qrBotStaff.update({
      where: { id: staff.id },
      data: { hasAccess: !staff.hasAccess },
    });
    await this.qrStaff.notifyChanged(
      updated,
      updated.hasAccess
        ? "Доступ к QR-боту включён."
        : "Доступ к QR-боту временно отключён.",
    );
    await ctx.reply(
      `${updated.hasAccess ? "Доступ включён" : "Доступ отключён"}: ${formatQrStaffLine(updated)}`,
    );
    await this.showQrStaff(config, ctx);
  }

  async beginUpdateQrStaffPercent(config: TelegramBot, ctx: Context) {
    await this.answerCallbackQuerySafe(ctx);
    if (!ctx.from) return;
    const data = (ctx.callbackQuery as { data?: string }).data || "";
    const staffId = data.replace("staff:percent:", "");
    const staff = await this.getManageableQrStaff(config, ctx, staffId);
    if (!staff) return;
    this.states.set(this.stateKey(config, ctx.from.id), {
      step: "staffUpdatePercent",
      updateStaffPercentId: staff.id,
    });
    await ctx.reply(
      [
        `Сотрудник: ${formatQrStaffButtonName(staff)}`,
        `Текущий процент: +${formatAmount(staff.minRatePercent)}%`,
        "Введите новый процент надбавки к курсу.",
      ].join("\n"),
    );
  }

  async beginUpdateQrStaffChannel(config: TelegramBot, ctx: Context) {
    await this.answerCallbackQuerySafe(ctx);
    if (!ctx.from) return;
    const access = await this.getQrAccess(config, ctx);
    if (!access?.canCreateManager) {
      await ctx.reply("Изменять канал менеджера может только администратор.");
      return;
    }
    const data = (ctx.callbackQuery as { data?: string }).data || "";
    const staffId = data.replace("staff:channel:", "");
    const staff = await this.prisma.qrBotStaff.findUnique({
      where: { id: staffId },
    });
    if (
      !staff ||
      staff.botId !== config.id ||
      staff.role !== QR_BOT_STAFF_ROLE.MANAGER
    ) {
      await ctx.reply("Менеджер не найден.");
      return;
    }
    this.states.set(this.stateKey(config, ctx.from.id), {
      step: "staffUpdateChannel",
      updateStaffChannelId: staff.id,
    });
    await ctx.reply(
      `Текущий канал: ${staff.notificationChatId || "не задан"}\nВведите новый Chat ID или отправьте - чтобы удалить канал.`,
    );
  }

  async handleUpdateQrStaffChannel(
    config: TelegramBot,
    ctx: Context,
    key: string,
    state: TelegramBotWizardState,
    value: string,
  ) {
    const access = await this.getQrAccess(config, ctx);
    if (!access?.canCreateManager || !state.updateStaffChannelId) {
      this.states.delete(key);
      await ctx.reply("Изменять канал менеджера может только администратор.");
      return;
    }
    const normalized = value.trim();
    if (
      normalized !== "-" &&
      !/^(?:-100\d{5,}|-\d+|@?[A-Za-z][\w\d_]{4,})$/.test(normalized)
    ) {
      await ctx.reply(
        "Укажите корректный Chat ID или отправьте - чтобы удалить канал.",
      );
      return;
    }
    const updated = await this.prisma.qrBotStaff.update({
      where: { id: state.updateStaffChannelId },
      data: { notificationChatId: normalized === "-" ? null : normalized },
    });
    this.states.delete(key);
    await ctx.reply(
      `Канал менеджера ${updated.notificationChatId ? "изменён" : "удалён"}.`,
    );
    await this.showQrStaff(config, ctx);
  }

  async handleUpdateQrStaffPercent(
    config: TelegramBot,
    ctx: Context,
    key: string,
    state: TelegramBotWizardState,
    value: string,
  ) {
    const percent = parsePercent(value);
    if (percent === null || !state.updateStaffPercentId) {
      await ctx.reply("Введите число от 0 до 100.");
      return;
    }
    const staff = await this.getManageableQrStaff(
      config,
      ctx,
      state.updateStaffPercentId,
    );
    if (!staff) {
      this.states.delete(key);
      return;
    }
    const updated = await this.prisma.qrBotStaff.update({
      where: { id: staff.id },
      data: { minRatePercent: percent },
    });
    await this.qrStaff.notifyChanged(updated, "Ваш процент в QR-боте изменён.");
    this.states.delete(key);
    await ctx.reply(`Процент изменён: ${formatQrStaffLine(updated)}`);
    await this.showQrStaff(config, ctx);
  }

  async askDisableManagerStrategy(config: TelegramBot, ctx: Context) {
    await this.answerCallbackQuerySafe(ctx);
    if (!ctx.from) return;
    const data = (ctx.callbackQuery as { data?: string }).data || "";
    const managerId = data.replace("staff:disable-manager:", "");
    const manager = await this.getManageableQrStaff(config, ctx, managerId);
    if (!manager) return;

    if (manager.role !== QR_BOT_STAFF_ROLE.MANAGER) {
      await this.toggleQrStaffAccess(config, ctx);
      return;
    }

    const sellersCount = await this.prisma.qrBotStaff.count({
      where: { botId: config.id, parentStaffId: manager.id },
    });

    if (!sellersCount) {
      await this.disableManagerAndKeepSellersById(config, ctx, manager.id);
      return;
    }

    await ctx.reply(
      [
        `У менеджера ${formatQrStaffButtonName(manager)} есть продавцы: ${sellersCount}.`,
        "Что сделать с продавцами после отключения менеджера?",
      ].join("\n"),
      Markup.inlineKeyboard([
        [
          Markup.button.callback(
            "Отключить продавцов",
            `staff:disable-manager-sellers:${manager.id}`,
          ),
        ],
        [
          Markup.button.callback(
            "Передать другому менеджеру",
            `staff:disable-manager-transfer:${manager.id}`,
          ),
        ],
        [
          Markup.button.callback(
            "Оставить как есть",
            `staff:disable-manager-keep:${manager.id}`,
          ),
        ],
      ]),
    );
  }

  async disableManagerAndKeepSellers(config: TelegramBot, ctx: Context) {
    await this.answerCallbackQuerySafe(ctx);
    if (!ctx.from) return;
    const data = (ctx.callbackQuery as { data?: string }).data || "";
    const managerId = data.replace("staff:disable-manager-keep:", "");
    await this.disableManagerAndKeepSellersById(config, ctx, managerId);
  }

  async disableManagerAndKeepSellersById(
    config: TelegramBot,
    ctx: Context,
    managerId: string,
  ) {
    const manager = await this.getManageableQrStaff(config, ctx, managerId);
    if (!manager) return;
    const updated = await this.prisma.qrBotStaff.update({
      where: { id: manager.id },
      data: { hasAccess: false },
    });
    await this.qrStaff.notifyChanged(
      updated,
      "Доступ к QR-боту временно отключён.",
    );
    await ctx.reply(`Менеджер отключён: ${formatQrStaffLine(updated)}`);
    await this.showQrStaff(config, ctx);
  }

  async disableManagerAndSellers(config: TelegramBot, ctx: Context) {
    await this.answerCallbackQuerySafe(ctx);
    if (!ctx.from) return;
    const data = (ctx.callbackQuery as { data?: string }).data || "";
    const managerId = data.replace("staff:disable-manager-sellers:", "");
    const manager = await this.getManageableQrStaff(config, ctx, managerId);
    if (!manager) return;

    const sellers = await this.prisma.qrBotStaff.findMany({
      where: { botId: config.id, parentStaffId: manager.id, hasAccess: true },
    });
    const [updatedManager] = await this.prisma.$transaction([
      this.prisma.qrBotStaff.update({
        where: { id: manager.id },
        data: { hasAccess: false },
      }),
      this.prisma.qrBotStaff.updateMany({
        where: { botId: config.id, parentStaffId: manager.id },
        data: { hasAccess: false },
      }),
    ]);
    await this.qrStaff.notifyChanged(
      updatedManager,
      "Доступ к QR-боту временно отключён.",
    );
    await Promise.all(
      sellers.map((seller) =>
        this.qrStaff.notifyChanged(
          { ...seller, hasAccess: false },
          "Доступ к QR-боту временно отключён вместе с менеджером.",
        ),
      ),
    );
    await ctx.reply(
      `Менеджер и продавцы отключены. Продавцов: ${sellers.length}.`,
    );
    await this.showQrStaff(config, ctx);
  }

  async askTransferManager(config: TelegramBot, ctx: Context) {
    await this.answerCallbackQuerySafe(ctx);
    if (!ctx.from) return;
    const data = (ctx.callbackQuery as { data?: string }).data || "";
    const managerId = data.replace("staff:disable-manager-transfer:", "");
    const manager = await this.getManageableQrStaff(config, ctx, managerId);
    if (!manager) return;
    const managers = await this.prisma.qrBotStaff.findMany({
      where: {
        botId: config.id,
        role: QR_BOT_STAFF_ROLE.MANAGER,
        hasAccess: true,
        id: { not: manager.id },
      },
      orderBy: [{ createdAt: "desc" }],
    });

    if (!managers.length) {
      await ctx.reply(
        "Нет другого активного менеджера для передачи продавцов.",
      );
      await this.showQrStaff(config, ctx);
      return;
    }

    await ctx.reply(
      "Выберите менеджера, которому передать продавцов:",
      Markup.inlineKeyboard(
        managers.map((target) => [
          Markup.button.callback(
            formatQrStaffButtonName(target),
            `staff:disable-manager-transfer-to:${manager.id}:${target.id}`,
          ),
        ]),
      ),
    );
  }

  async disableManagerAndTransferSellers(config: TelegramBot, ctx: Context) {
    await this.answerCallbackQuerySafe(ctx);
    if (!ctx.from) return;
    const data = (ctx.callbackQuery as { data?: string }).data || "";
    const match = data.match(
      /^staff:disable-manager-transfer-to:([^:]+):([^:]+)$/,
    );
    if (!match) return;
    const [, managerId, targetManagerId] = match;
    const manager = await this.getManageableQrStaff(config, ctx, managerId);
    if (!manager) return;
    const targetManager = await this.prisma.qrBotStaff.findFirst({
      where: {
        id: targetManagerId,
        botId: config.id,
        role: QR_BOT_STAFF_ROLE.MANAGER,
      },
    });
    if (!targetManager) {
      await ctx.reply("Менеджер для передачи не найден.");
      return;
    }
    const sellers = await this.prisma.qrBotStaff.findMany({
      where: { botId: config.id, parentStaffId: manager.id },
    });
    const [updatedManager] = await this.prisma.$transaction([
      this.prisma.qrBotStaff.update({
        where: { id: manager.id },
        data: { hasAccess: false },
      }),
      this.prisma.qrBotStaff.updateMany({
        where: { botId: config.id, parentStaffId: manager.id },
        data: { parentStaffId: targetManager.id },
      }),
    ]);
    await this.qrStaff.notifyChanged(
      updatedManager,
      "Доступ к QR-боту временно отключён.",
    );
    await Promise.all(
      sellers.map((seller) =>
        this.qrStaff.notifyChanged(
          seller,
          `Вы переданы менеджеру ${formatQrStaffButtonName(targetManager)}.`,
        ),
      ),
    );
    await ctx.reply(
      `Менеджер отключён, продавцы переданы: ${formatQrStaffButtonName(targetManager)}.`,
    );
    await this.showQrStaff(config, ctx);
  }

  async sendQrSalesReport(config: TelegramBot, ctx: Context) {
    if (!ctx.from) return;
    this.resetUserFlows(config, ctx);
    const access = await this.getQrAccess(config, ctx);
    if (!access) {
      await ctx.reply("Недостаточно прав");
      return;
    }
    const staffIds = await this.getVisibleQrStaffIds(config.id, access);
    const staffWhere =
      access.level === "ADMIN"
        ? {}
        : { qrBotStaffId: { in: staffIds.length ? staffIds : ["__none__"] } };
    const report = await this.qrStaff.buildSalesReport(config.id, staffWhere);
    await ctx.reply(
      [
        "<b>Продажи QR</b>",
        `Всего обменов: ${report.exchangesCount}`,
        `Оплаченных: ${report.paidCount}`,
        `Оплачено RUB: ${formatAmount(report.totalRub)}`,
        `Сконвертировано: ${formatAmount(report.totalTo)}`,
      ].join("\n"),
      { parse_mode: "HTML" },
    );
    await ctx.replyWithDocument({
      source: report.buffer,
      filename: `qr-sales-${new Date().toISOString().slice(0, 10)}.xlsx`,
    });
  }
  getSafeErrorMessage(error: unknown) {
    if (error instanceof HttpException) {
      const response = error.getResponse();

      if (response && typeof response === "object") {
        const details = response as {
          message?: unknown;
          error?: unknown;
          code?: unknown;
        };
        const message =
          typeof details.message === "string"
            ? details.message.trim()
            : Array.isArray(details.message)
              ? details.message
                  .filter((item) => typeof item === "string")
                  .join("; ")
              : "";
        const providerMessage =
          typeof details.error === "string" ? details.error.trim() : "";
        const code =
          typeof details.code === "string" && details.code.trim()
            ? ` (${details.code.trim()})`
            : "";

        if (message) return `${message}${code}`;
        if (providerMessage) return `${providerMessage}${code}`;
      }
    }

    return error instanceof Error ? error.message : "неизвестная ошибка";
  }

  async createExchangeTopic(
    config: TelegramBot,
    ctx: Context,
    exchangeId: string,
    state: TelegramBotWizardState,
    toAmount: number,
    managerNotificationChatId?: string,
    options?: {
      text?: string;
      keyboard?: ReturnType<typeof Markup.inlineKeyboard>;
    },
  ) {
    const exchangeUser = await this.prisma.user.findUnique({
      where: { id: state.userId },
      select: { firstName: true, lastName: true },
    });
    const exchangeUserName = [exchangeUser?.firstName, exchangeUser?.lastName]
      .filter((value): value is string => Boolean(value?.trim()))
      .join(" ");
    const exchangeUserInfo = [
      `ID пользователя в БД: <code>${state.userId}</code>`,
      ...(exchangeUserName
        ? [`ФИО: ${this.escapeTelegramHtml(exchangeUserName)}`]
        : []),
      `Telegram ID: <code>${state.userTelegramId}</code>`,
    ];
    if (managerNotificationChatId) {
      const chatId = this.normalizeGroupChatId(managerNotificationChatId);
      await this.prisma.exchange.update({
        where: { id: exchangeId },
        data: {
          notificationChatId: String(chatId),
          notificationThreadId: null,
        },
      });
      const payoutMethod = await this.getReceiveMethodTitle(
        state.receiveMethodId,
      );
      await ctx.telegram.sendMessage(
        chatId,
        options?.text ||
          [
            `<b>Создан обмен #${shortId(exchangeId)}</b>`,
            ...exchangeUserInfo,
            `${state.fromAmount} ${state.fromCurrency} → ${toAmount} ${state.toCurrency}`,
            `Метод выплаты: ${payoutMethod || "не указан"}`,
          ].join("\n"),
        {
          parse_mode: "HTML",
          reply_markup: Markup.removeKeyboard().reply_markup,
        },
      );
      return { chatId };
    }
    if (!config.adminChatId) {
      throw new BadRequestException(
        "Для QR-бота не указан TELEGRAM_ADMIN_CHAT_ID",
      );
    }
    const chatId = this.normalizeGroupChatId(config.adminChatId);
    const topic = await ctx.telegram.createForumTopic(
      chatId,
      `Обмен #${shortId(exchangeId)}`.slice(0, 128),
    );
    const threadId = topic.message_thread_id;
    await this.prisma.exchange.update({
      where: { id: exchangeId },
      data: {
        notificationChatId: String(chatId),
        notificationThreadId: threadId,
      },
    });
    const payoutMethod = await this.getReceiveMethodTitle(
      state.receiveMethodId,
    );
    await ctx.telegram.sendMessage(
      chatId,
      options?.text ||
        [
          `<b>Создан обмен #${shortId(exchangeId)}</b>`,
          ...exchangeUserInfo,
          `${state.fromAmount} ${state.fromCurrency} → ${toAmount} ${state.toCurrency}`,
          `Метод выплаты: ${payoutMethod || "не указан"}`,
        ].join("\n"),
      {
        message_thread_id: threadId,
        parse_mode: "HTML",
        ...(options?.keyboard || {}),
      },
    );
    return { chatId, threadId };
  }

  private async getReceiveMethodTitle(methodId?: string | null) {
    if (!methodId) {
      return null;
    }

    const method = await this.prisma.exchangeMethod.findUnique({
      where: { id: methodId },
      select: { title: true },
    });

    return method?.title || methodId;
  }

  private escapeTelegramHtml(value: string) {
    return value
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  }

  normalizeGroupChatId(chatId: string) {
    const normalized = chatId
      .trim()
      .replace(/^['"]+|['"]+$/g, "")
      .replace(/\s/g, "");
    return /^\d{10,}$/.test(normalized) ? `-100${normalized}` : normalized;
  }

  assertRequiredChannel(config: {
    functionality: TELEGRAM_BOT_FUNCTIONALITY;
    adminChatId?: string | null;
  }) {
    if (
      config.functionality === TELEGRAM_BOT_FUNCTIONALITY.EXCHANGE_QR &&
      !config.adminChatId?.trim()
    ) {
      throw new BadRequestException(
        "TELEGRAM_ADMIN_CHAT_ID обязателен для бота создания QR",
      );
    }
  }

  async upsertQrStaff(data: {
    botId: string;
    role: QR_BOT_STAFF_ROLE;
    telegramId: string;
    username?: string | null;
    name?: string | null;
    minRatePercent: number;
    createdByAdminId?: string | null;
    parentStaffId?: string | null;
    notificationChatId?: string | null;
  }) {
    return this.prisma.qrBotStaff.upsert({
      where: {
        botId_telegramId: {
          botId: data.botId,
          telegramId: data.telegramId,
        },
      },
      create: {
        botId: data.botId,
        role: data.role,
        telegramId: data.telegramId,
        username: data.username,
        name: data.name,
        minRatePercent: data.minRatePercent,
        createdByAdminId: data.createdByAdminId,
        parentStaffId: data.parentStaffId,
        notificationChatId: data.notificationChatId,
        hasAccess: true,
      },
      update: {
        role: data.role,
        username: data.username,
        name: data.name,
        minRatePercent: data.minRatePercent,
        createdByAdminId: data.createdByAdminId,
        parentStaffId: data.parentStaffId,
        notificationChatId: data.notificationChatId,
        hasAccess: true,
      },
    });
  }

  async enforceQrStaffMinimumRate(state: TelegramBotWizardState) {
    const percent = Number(state.creatorMinPercent || 0);
    if (!percent || !state.fromAmount || !state.toAmount) {
      return;
    }
    const range = await this.findQrRangeForState(state);
    if (!range) return;
    const baseRate = getExchangeRate(range);
    const currentRate = state.toAmount / state.fromAmount;
    const staffMaxRate = this.applyQrStaffRateValue(baseRate, state);

    if (currentRate > staffMaxRate + Number.EPSILON) {
      const previousToAmount = state.toAmount;
      state.toAmount = this.roundCalculatedAmountForQrStaff(
        state.fromAmount * staffMaxRate,
        state.fromAmount * staffMaxRate,
        range.rounded,
        range.roundingStep,
        state,
      );
      state.rate = buildManualRate(state.fromAmount, state.toAmount);
      state.rateAdjustedByRole = true;
    }

    state.rateId = range.id;
  }

  async getManageableQrStaff(
    config: TelegramBot,
    ctx: Context,
    staffId: string,
  ) {
    const access = await this.getQrAccess(config, ctx);
    if (!access) return null;
    const staff = await this.prisma.qrBotStaff.findUnique({
      where: { id: staffId },
      include: { parent: true },
    });
    if (!staff || staff.botId !== config.id) return null;

    const canManage =
      access.level === "ADMIN"
        ? access.isSuperAdmin ||
          !access.adminId ||
          staff.createdByAdminId === access.adminId ||
          staff.parent?.createdByAdminId === access.adminId
        : access.staff?.role === QR_BOT_STAFF_ROLE.MANAGER &&
          staff.parentStaffId === access.staff.id;

    if (!canManage) {
      await ctx.reply("Недостаточно прав");
      return null;
    }

    return staff;
  }

  async getVisibleQrStaffIds(
    botId: string,
    access: Awaited<ReturnType<TelegramQrBotService["getQrAccess"]>>,
  ) {
    if (!access) return [];
    if (access.level === "ADMIN") {
      if (!access.adminId) return [];
      const managers = await this.prisma.qrBotStaff.findMany({
        where: { botId, createdByAdminId: access.adminId },
        select: { id: true },
      });
      const managerIds = managers.map((manager) => manager.id);
      const sellers = managerIds.length
        ? await this.prisma.qrBotStaff.findMany({
            where: { botId, parentStaffId: { in: managerIds } },
            select: { id: true },
          })
        : [];
      return [...managerIds, ...sellers.map((seller) => seller.id)];
    }
    if (!access.staff) return [];
    if (access.staff.role === QR_BOT_STAFF_ROLE.MANAGER) {
      const sellers = await this.prisma.qrBotStaff.findMany({
        where: { botId, parentStaffId: access.staff.id },
        select: { id: true },
      });
      return [access.staff.id, ...sellers.map((seller) => seller.id)];
    }
    return [access.staff.id];
  }

  groupQrBotRates(rates: CurrencyRate[]) {
    const grouped = new Map<string, CurrencyRate>();

    for (const rate of rates) {
      const key = [
        normalizeCurrencyCode(rate.fromCurrency),
        normalizeCurrencyCode(rate.toCurrency),
        rate.receiveMethodId || "",
      ].join(":");
      const current = grouped.get(key);

      if (!current || rate.minAmount < current.minAmount) {
        grouped.set(key, rate);
      }
    }

    return [...grouped.values()];
  }

  private isUsdtCurrency(currency: string) {
    return currency === "USDT" || currency === "USDONLINE";
  }

  applyQrStaffRate(
    fromAmount: number,
    toAmount: number,
    state: TelegramBotWizardState,
  ) {
    const baseRate = toAmount / fromAmount;
    return fromAmount * this.applyQrStaffRateValue(baseRate, state);
  }

  applyQrStaffRateValue(baseRate: number, state: TelegramBotWizardState) {
    const percent = Number(state.creatorMinPercent || 0);
    return baseRate / (1 + percent / 100);
  }

  roundCalculatedAmountForQrStaff(
    value: number,
    maximumValue: number,
    rounded: boolean,
    roundingStep: number,
    state: TelegramBotWizardState,
  ) {
    const { result } = roundQrStaffToAmount(
      value,
      maximumValue,
      rounded,
      roundingStep,
      state,
    );

    return result;
  }

  roundCalculatedFromAmount(
    value: number,
    rounded: boolean,
    roundingStep: number,
    staffMaxRate: number,
    toAmount: number,
  ) {
    const { result } = roundQrStaffFromAmount(
      value,
      rounded,
      roundingStep,
      staffMaxRate,
      toAmount,
    );

    return result;
  }

  async findQrRangeForState(state: TelegramBotWizardState) {
    if (!state.fromCurrency || !state.toCurrency || !state.fromAmount) {
      return null;
    }
    const ranges = await this.prisma.currencyRate.findMany({
      where: {
        fromCurrency: state.fromCurrency,
        toCurrency: state.toCurrency,
        ...(state.calculatorOnly ? {} : { showInQrBot: true }),
        receiveMethodId: state.receiveMethodId || null,
      },
      orderBy: { minAmount: "asc" },
    });

    return (
      ranges.find((range) => isAmountInRange(state.fromAmount!, range)) ||
      ranges[0] ||
      null
    );
  }

  findQrRangeByToAmount(
    ranges: CurrencyRate[],
    toAmount: number,
    state: TelegramBotWizardState,
  ) {
    const rangeDistances = ranges
      .map((range) => {
        const exchangeRate = this.applyQrStaffRateValue(
          getExchangeRate(range),
          state,
        );

        if (!Number.isFinite(exchangeRate) || exchangeRate <= 0) {
          return undefined;
        }

        const fromAmount = toAmount / exchangeRate;

        return {
          range,
          distance: getDistanceToRange(fromAmount, range),
        };
      })
      .filter(
        (item): item is { range: CurrencyRate; distance: number } => !!item,
      );
    const matchedRange = rangeDistances.find((item) => item.distance === 0);

    if (matchedRange) {
      return matchedRange.range;
    }

    return rangeDistances.sort((first, second) => {
      if (first.distance !== second.distance) {
        return first.distance - second.distance;
      }

      return first.range.minAmount - second.range.minAmount;
    })[0]?.range;
  }

  findRangeByToAmount(ranges: CurrencyRate[], toAmount: number) {
    const rangeDistances = ranges
      .map((range) => {
        const exchangeRate = getExchangeRate(range);

        if (!Number.isFinite(exchangeRate) || exchangeRate <= 0) {
          return undefined;
        }

        const fromAmount = toAmount / exchangeRate;

        return {
          range,
          distance: getDistanceToRange(fromAmount, range),
        };
      })
      .filter(
        (item): item is { range: CurrencyRate; distance: number } => !!item,
      );
    const matchedRange = rangeDistances.find((item) => item.distance === 0);

    if (matchedRange) {
      return matchedRange.range;
    }

    return rangeDistances.sort((first, second) => {
      if (first.distance !== second.distance) {
        return first.distance - second.distance;
      }

      return first.range.minAmount - second.range.minAmount;
    })[0]?.range;
  }
}
