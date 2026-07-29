/* eslint-disable no-useless-escape */
/* eslint-disable @typescript-eslint/no-unused-vars */
/* eslint-disable no-console */
import { Injectable, OnModuleInit } from "@nestjs/common";
import {
  Action,
  Command,
  Ctx,
  InjectBot,
  On,
  Start,
  Update,
} from "nestjs-telegraf";
import { AuthService } from "src/auth/auth.service";
import { ENV_KEYS } from "src/shared/constants/currencies";
import { BUTTONS_TELEGRAM } from "src/shared/lib/buttons-telegram";
import { TelegramButtonService } from "src/shared/services/telegram-button.service";
import { TelegramMessageService } from "src/shared/services/telegram-message.service";
import { PrismaService } from "src/prisma/prisma.service";
import { UserService } from "src/user/user.service";
import { Context, Telegraf } from "telegraf";
import { TelegramService } from "./telegram.service";
import { SupportChatService } from "src/support-chat/support-chat.service";
import { ADMIN_ROLES, STATUS_EXCHANGE } from "@prisma/client";
import { ExchangeService } from "src/exchange/exchange.service";
import {
  RateCalculationSettings,
  RateAutoUpdateService,
  RatePercentSetting,
  RubUsdtRateSource,
} from "src/rates/rate-auto-update.service";
import { RatesService } from "src/rates/rates.service";
import {
  DEFAULT_ABOUT_LABEL,
  DEFAULT_ABOUT_URL,
  DEFAULT_SUPPORT_CONTACT_USERNAME,
  DEFAULT_TELEGRAM_CHANNEL_URL,
} from "src/shared/constants/project-config";

type StartContext = Context & {
  payload?: string;
};

type ContactContext = Context & {
  message?: {
    contact?: {
      phone_number?: string;
      user_id?: number;
    };
  };
};

type RateEditContext = Context & {
  session?: {
    rateEditKey?: RatePercentSetting;
    ratePairId?: string;
    rateMenuMessageId?: number;
  };
};

type TelegramInlineKeyboard = Array<
  Array<{
    text: string;
    callback_data?: string;
    url?: string;
    web_app?: { url: string };
  }>
>;

const RATE_PERCENT_LABELS: Record<RatePercentSetting, string> = {
  cbrCostMarkupPercent: "ЦБ: себестоимость",
  rapiraCostMarkupPercent: "Rapira: себестоимость",
  cbrMarginPercent: "ЦБ: маржа",
  rapiraMarginPercent: "Rapira: маржа",
  binanceCostMarkupPercent: "Binance TH: себестоимость",
  binanceMarginPercent: "Binance TH: маржа",
  vexoMarginPercent: "Vexo VND: маржа",
  reverseDiscountPercent: "Минус обратных курсов",
  rubThbMethodDelta: "RUB→THB: корректировка банкомат",
  usdThbMethodDelta: "USD→THB: корректировка банкомат",
};

@Update()
@Injectable()
export class TelegramUpdate implements OnModuleInit {
  private readonly actionLocks = new Map<string, number>();
  private readonly actionLockTtlMs = 60_000;

  constructor(
    @InjectBot() private readonly bot: Telegraf<Context>,
    private readonly authService: AuthService,
    private readonly userService: UserService,
    private readonly telegramMessageService: TelegramMessageService,
    private readonly telegramButtonService: TelegramButtonService,
    private readonly telegramService: TelegramService,
    private readonly supportChatService: SupportChatService,
    private readonly exchangeService: ExchangeService,
    private readonly ratesService: RatesService,
    private readonly rateAutoUpdateService: RateAutoUpdateService,
    private readonly prisma: PrismaService,
  ) {}

  async onModuleInit() {
    this.bot.botInfo = this.getLocalBotInfo() as any;
    await Promise.all([
      this.telegramMessageService.ensureDefaultMessages(),
      this.telegramButtonService.ensureDefaultButtons(),
    ]);
    await this.configureBotProfile();
    this.launchBot();
  }

  private getLocalBotInfo() {
    const botTokenId = process.env.BOT_TOKEN?.split(":")[0];
    const id = Number(process.env[ENV_KEYS.TELEGRAM_BOT_ID] || botTokenId || 0);

    return {
      id,
      is_bot: true as const,
      first_name:
        process.env[ENV_KEYS.TELEGRAM_BOT_FIRST_NAME] || "Exchange bot",
      username: process.env[ENV_KEYS.TELEGRAM_BOT_USERNAME] || "exchange_bot",
      can_join_groups: true,
      can_read_all_group_messages: false,
      supports_inline_queries: false,
    };
  }

  private launchBot() {
    if (process.env.TELEGRAM_BOT_LAUNCH_DISABLED === "true") {
      return;
    }

    void this.bot
      .launch({ dropPendingUpdates: true })
      .catch((error) => console.error("Failed to launch Telegram bot", error));
  }

  private limitTelegramDescription(text: string) {
    const maxLength = 512;

    return text.length > maxLength
      ? `${text.slice(0, maxLength - 3)}...`
      : text;
  }

  private async configureBotProfile() {
    try {
      await this.bot.telegram.setMyDescription(
        this.limitTelegramDescription(
          await this.telegramMessageService.welcomeMessage(),
        ),
      );
      await this.bot.telegram.setMyShortDescription(
        (await this.telegramMessageService.botShortDescription()).slice(0, 120),
      );
    } catch (error) {
      console.error("Failed to update Telegram bot description", error);
    }
  }

  private async sendMainMenu(
    ctx: Context,
    telegramId: number,
    appUrl?: string,
    language?: string,
  ) {
    const telegramIdString = telegramId.toString();
    const adminRole =
      await this.authService.getAdminRoleByTelegramId(telegramIdString);
    const includeAdminButton = Boolean(adminRole);
    const includeStatistics =
      adminRole === ADMIN_ROLES.ADMIN || adminRole === ADMIN_ROLES.SUPER_ADMIN;
    const includeRateEdit = includeStatistics;

    if (includeStatistics) {
      await ctx.telegram.setMyCommands(
        [
          { command: "start", description: "Начало" },
          { command: "stats", description: "Статистика" },
          { command: "stats_day", description: "Статистика за сутки" },
          { command: "stats_period", description: "Статистика за период" },
        ],
        { scope: { type: "chat", chat_id: telegramId } },
      );
    }

    await ctx.telegram.sendMessage(
      telegramId,
      await this.telegramMessageService.startMessage(language),
      {
        parse_mode: "HTML",
        reply_markup: {
          inline_keyboard: await this.telegramButtonService.mainMenu(
            appUrl,
            includeAdminButton,
            language,
            includeStatistics,
            includeRateEdit,
          ),
        },
        disable_web_page_preview: true,
      } as any,
    );
  }

  private async answerCallbackQuerySafe(ctx: Context, text?: string) {
    if (!ctx.callbackQuery) return;

    try {
      await ctx.answerCbQuery(text);
    } catch {
      // Callback queries can expire or be unavailable for non-callback updates.
    }
  }

  private acquireActionLock(key: string) {
    const now = Date.now();

    for (const [lockKey, expiresAt] of this.actionLocks.entries()) {
      if (expiresAt <= now) {
        this.actionLocks.delete(lockKey);
      }
    }

    const current = this.actionLocks.get(key);
    if (current && current > now) {
      return false;
    }

    this.actionLocks.set(key, now + this.actionLockTtlMs);
    return true;
  }

  private getCallbackActionLockKey(ctx: Context, fallback: string) {
    const callbackQuery = ctx.callbackQuery as any;
    const message = callbackQuery?.message;
    const chatId = message?.chat?.id || ctx.chat?.id || "unknown-chat";
    const messageId = message?.message_id || "unknown-message";
    const data = callbackQuery?.data || fallback;

    return `callback:${chatId}:${messageId}:${data}`;
  }

  private async getTelegramLanguage(telegramId: string) {
    const user = await this.prisma.user.findUnique({
      where: { telegramId },
      select: { telegramLanguage: true },
    });

    return user?.telegramLanguage || "ru";
  }

  @Start()
  async startCommand(@Ctx() ctx: StartContext) {
    if (!ctx.from) return;

    if (ctx.payload?.startsWith("admin_")) {
      if (
        !(await this.authService.canAccessAdminByTelegramId(
          ctx.from.id.toString(),
        ))
      ) {
        await ctx.telegram.sendMessage(ctx.from.id, "Недостаточно прав");
        return;
      }

      const route = this.getAdminRouteFromPayload(ctx.payload);
      const language = await this.getTelegramLanguage(ctx.from.id.toString());
      const includeRateEdit = await this.canEditRateSettingsByTelegramId(
        ctx.from.id.toString(),
      );

      await ctx.telegram.sendMessage(
        ctx.from.id,
        await this.telegramMessageService.adminPanelTitle(language),
        {
          reply_markup: {
            inline_keyboard: await this.telegramButtonService.goToAdmin(
              language,
              route,
              includeRateEdit,
            ),
          },
        },
      );
      return;
    }

    if (ctx.payload?.startsWith("login_")) {
      const authToken = ctx.payload.replace("login_", "");

      try {
        await this.authService.attachTelegramUserToAuthSession(
          authToken,
          ctx.from.id.toString(),
          ctx.from.username,
        );
        const language = await this.getTelegramLanguage(ctx.from.id.toString());

        await ctx.telegram.sendMessage(
          ctx.from.id,
          await this.telegramMessageService.authMobileRequestContact(language),
          {
            reply_markup:
              await this.telegramButtonService.contactRequestKeyboard(language),
          },
        );
      } catch (error) {
        await ctx.telegram.sendMessage(
          ctx.from.id,
          await this.telegramMessageService.authMobileSessionExpired(),
          {
            reply_markup: BUTTONS_TELEGRAM.BUTTON_REMOVE_KEYBOARD(),
          },
        );
      }

      return;
    }

    try {
      const user = await this.userService.findOrCreateUser(
        ctx.from.id.toString(),
        ctx.from.username,
        ctx.payload,
      );
      const appUrl = this.getAppUrl(ctx.payload);

      await this.sendMainMenu(ctx, ctx.from.id, appUrl, user.telegramLanguage);
      return;
    } catch (error) {
      console.error(
        `Ошибка при поиске или создании пользователя ${ctx?.from?.id?.toString()}`,
      );
    }

    const appUrl = this.getAppUrl(ctx.payload);

    try {
      await this.sendMainMenu(ctx, ctx.from.id, appUrl);
    } catch (error) {
      console.error(
        "Ошибка при отправке стартового сообщения (src/telegram/telegram.update.ts)",
        error,
      );
    }
  }

  private getAdminRouteFromPayload(payload?: string) {
    if (payload === "admin_exchange") {
      return "exchange" as const;
    }

    if (payload === "admin_transactions") {
      return "transactions" as const;
    }

    return "rates" as const;
  }

  @Action("menu_referral")
  async onMenuPlaceholder(@Ctx() ctx: Context) {
    const language = ctx.from
      ? await this.getTelegramLanguage(ctx.from.id.toString())
      : undefined;
    await this.answerCallbackQuerySafe(
      ctx,
      await this.telegramMessageService.menuActionComingSoon(language),
    );
  }

  @Action("menu_requests")
  async onMenuRequests(@Ctx() ctx: Context) {
    if (!ctx.from) return;

    const user = await this.userService.findOrCreateUser(
      ctx.from.id.toString(),
      ctx.from.username,
    );
    const text = await this.supportChatService.getOperatorAutoReply(
      user.telegramLanguage,
    );

    await this.answerCallbackQuerySafe(ctx);
    await this.supportChatService.sendAdminQuickReply(user.id, text);
  }

  @Action("menu_about")
  async onMenuAbout(@Ctx() ctx: Context) {
    if (!ctx.from) return;

    const user = await this.userService.findOrCreateUser(
      ctx.from.id.toString(),
      ctx.from.username,
    );

    await this.answerCallbackQuerySafe(ctx);
    await this.supportChatService.sendAdminQuickReply(
      user.id,
      await this.buildAboutText(user.telegramLanguage),
    );
  }

  @Action("menu_exchange_rate")
  async onMenuExchangeRate(@Ctx() ctx: Context) {
    if (!ctx.from) return;

    const user = await this.userService.findOrCreateUser(
      ctx.from.id.toString(),
      ctx.from.username,
    );

    await this.answerCallbackQuerySafe(ctx);
    const text = await this.buildExchangeRatesText(user.telegramLanguage);
    const topicText = await this.buildExchangeRatesTopicText(
      user.id,
      text,
      ctx.from,
    );
    const userKeyboard = await this.telegramButtonService.exchangeRatesActions(
      this.getAppUrl(),
      user.telegramLanguage,
    );

    await this.supportChatService.sendAdminQuickReply(
      user.id,
      text,
      undefined,
      {
        topicText,
        userKeyboard,
      },
    );
  }

  private async buildExchangeRatesText(language?: string) {
    const rates = await this.ratesService.getRates();
    const usdtThb = this.getRatePair(rates, "USD ONLINE", "THB");
    const rubThb = this.getRatePair(rates, "RUB", "THB");
    const rubThbTargetAmounts = [2000];
    const usdtThbTargetAmounts = [4000];
    const rubThbTargetAmountsMethod = [3000];
    const usdtThbTargetAmountsMethod = [5000];
    const updatedAt = this.formatRatesUpdatedAt([rubThb, usdtThb]);

    return this.telegramMessageService.renderTemplate(
      "EXCHANGE_RATES_MESSAGE",
      {
        updatedAt,
        rubThbRate: rubThb ? this.formatRatePerOneToCurrency(rubThb) : "",
        rubThbAmount: rubThb
          ? this.buildTargetCurrencyExamples(rubThb, rubThbTargetAmounts)
          : "",
        rubThbMethodRates: rubThb
          ? this.buildReceiveMethodTargetAmountRows(
              rubThb,
              rubThbTargetAmountsMethod,
              "toCurrency",
              language,
            )
          : "",
        usdtThbRate: usdtThb ? this.formatRatePerOneFromCurrency(usdtThb) : "",
        usdtThbAmount: usdtThb
          ? this.buildTargetCurrencyExamples(usdtThb, usdtThbTargetAmounts)
          : "",
        usdtThbMethodRates: usdtThb
          ? this.buildReceiveMethodTargetAmountRows(
              usdtThb,
              usdtThbTargetAmountsMethod,
              "fromCurrency",
              language,
            )
          : "",
      },
      language,
    );
  }

  private async buildExchangeRatesTopicText(
    userId: string,
    ratesText: string,
    telegramUser?: unknown,
  ) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });

    if (!user) {
      return ratesText;
    }

    const userInfoValues: Array<[string, unknown]> = [
      ["Telegram ID", user.telegramId],
      ["Username", user.username ? `@${user.username}` : ""],
      ["First name", user.firstName],
      ["Last name", user.lastName],
      ["Language", user.telegramLanguage],
      ["Phone", user.phone],
    ];
    const userInfoRows = userInfoValues
      .map(([label, value]) => this.formatAdminUserInfoRow(label, value))
      .filter(Boolean);

    return [
      ratesText,
      "",
      "<b>Запрос курса от пользователя</b>",
      ...userInfoRows,
    ].join("\n");
  }

  private getRatePair(rates: any[], fromCurrency: string, toCurrency: string) {
    return rates.find(
      (item) =>
        this.normalizeCurrencyCode(item.fromCurrency) ===
          this.normalizeCurrencyCode(fromCurrency) &&
        this.normalizeCurrencyCode(item.toCurrency) ===
          this.normalizeCurrencyCode(toCurrency),
    );
  }

  private buildReceiveMethodTargetAmountRows(
    rate: any,
    targetAmounts: number[],
    displayMode: "toCurrency" | "fromCurrency",
    language?: string,
  ) {
    const ranges = Array.isArray(rate.ranges) ? rate.ranges : [];
    const receiveMethods = Array.isArray(rate.receiveMethods)
      ? rate.receiveMethods
      : [];
    const methodIds = Array.from(
      new Set<string>(
        ranges
          .map((range: any) => range.receiveMethodId)
          .filter(
            (id: unknown): id is string => typeof id === "string" && !!id,
          ),
      ),
    );

    if (!methodIds.length) {
      return "";
    }

    return methodIds
      .map((methodId) => {
        const methodRanges = ranges.filter(
          (range: any) => range.receiveMethodId === methodId,
        );
        const methodRate = { ...rate, ranges: methodRanges };
        const examples = this.buildTargetCurrencyExamples(
          methodRate,
          targetAmounts,
        );
        const methodTitle = this.getReceiveMethodTitle(
          receiveMethods.find((method: any) => method.id === methodId),
          methodId,
          language,
        );
        const range = this.selectRangeByTargetAmount(methodRate);
        const rateText =
          displayMode === "toCurrency"
            ? this.formatRatePerOneToCurrencyByRange(range)
            : this.formatRatePerOneFromCurrencyByRange(range);

        if (!rateText || !examples) {
          return "";
        }

        return [
          `<b>${this.escapeTelegramHtml(methodTitle)}:</b> ${rateText}`,
          examples,
        ].join("\n");
      })
      .filter(Boolean)
      .map((row) => "\n" + row)
      .join("");
  }

  private buildTargetCurrencyExamples(rate: any, targetAmounts: number[]) {
    return targetAmounts
      .map((targetAmount) => {
        const range = this.selectRangeByTargetAmount(rate, targetAmount);
        const fromAmount = this.calculateFromAmountByRange(targetAmount, range);

        if (fromAmount <= 0) {
          return "";
        }

        return `${this.formatRoundAmount(targetAmount)} ${rate.toCurrency} = ${this.formatCurrencyAmount(fromAmount, rate.fromCurrency)} ${rate.fromCurrency}`;
      })
      .filter(Boolean)
      .join("\n");
  }

  private getReceiveMethodTitle(
    method: any | undefined,
    fallback: string,
    language?: string,
  ) {
    const normalizedLanguage =
      this.telegramMessageService.normalizeLanguage(language);

    if (!method) {
      return fallback;
    }

    if (normalizedLanguage === "en") {
      return method.titleEn || method.title || fallback;
    }

    if (normalizedLanguage === "th") {
      return method.titleTh || method.title || fallback;
    }

    if (normalizedLanguage === "zh") {
      return method.titleZh || method.title || fallback;
    }

    return method.title || fallback;
  }

  private calculateToAmount(fromAmount: number, rate: any) {
    const range = this.selectRangeByFromAmount(rate, fromAmount);

    return this.calculateToAmountByRange(fromAmount, range);
  }

  private calculateToAmountByRange(fromAmount: number, range: any) {
    const fromRate = Number(range.rateFromAmount || range.fromRate || 1);
    const toRate = Number(range.rateToAmount || range.toRate || 1);

    if (
      !Number.isFinite(fromRate) ||
      !Number.isFinite(toRate) ||
      fromRate <= 0
    ) {
      return 0;
    }

    return (fromAmount * toRate) / fromRate;
  }

  private calculateFromAmountByRange(toAmount: number, range: any) {
    const fromRate = Number(range.rateFromAmount || range.fromRate || 1);
    const toRate = Number(range.rateToAmount || range.toRate || 1);

    if (!Number.isFinite(fromRate) || !Number.isFinite(toRate) || toRate <= 0) {
      return 0;
    }

    return (toAmount * fromRate) / toRate;
  }

  private formatRatePerOneToCurrency(rate: any) {
    const range = this.selectRangeByFromAmount(rate);

    return this.formatRatePerOneToCurrencyByRange(range);
  }

  private formatRatePerOneToCurrencyByRange(range: any) {
    const fromRate = Number(range.rateFromAmount || range.fromRate || 1);
    const toRate = Number(range.rateToAmount || range.toRate || 1);

    if (!Number.isFinite(fromRate) || !Number.isFinite(toRate) || toRate <= 0) {
      return "";
    }

    return this.formatRateNumber(fromRate / toRate);
  }

  private formatRatePerOneFromCurrency(rate: any) {
    const range = this.selectRangeByFromAmount(rate);

    return this.formatRatePerOneFromCurrencyByRange(range);
  }

  private formatRatePerOneFromCurrencyByRange(range: any) {
    const fromRate = Number(range.rateFromAmount || range.fromRate || 1);
    const toRate = Number(range.rateToAmount || range.toRate || 1);

    if (
      !Number.isFinite(fromRate) ||
      !Number.isFinite(toRate) ||
      fromRate <= 0
    ) {
      return "";
    }

    return this.formatRateNumber(toRate / fromRate);
  }

  private selectRangeByFromAmount(rate: any, amount?: number) {
    const ranges = Array.isArray(rate.ranges) ? rate.ranges : [];
    const globalRanges = ranges.filter((range: any) => !range.receiveMethodId);
    const availableRanges = globalRanges.length ? globalRanges : ranges;

    if (amount !== undefined) {
      const matched = availableRanges.find((range: any) => {
        const minAmount =
          range.minAmount === null || range.minAmount === undefined
            ? undefined
            : Number(range.minAmount);
        const maxAmount =
          range.maxAmount === null || range.maxAmount === undefined
            ? undefined
            : Number(range.maxAmount);

        return (
          (minAmount === undefined || amount >= minAmount) &&
          (maxAmount === undefined || amount <= maxAmount)
        );
      });

      if (matched) {
        return matched;
      }
    }

    return availableRanges[0] || rate;
  }

  private selectRangeByTargetAmount(rate: any, targetAmount?: number) {
    const baseRange = this.selectRangeByFromAmount(rate);

    if (targetAmount === undefined) {
      return baseRange;
    }

    const fromAmount = this.calculateFromAmountByRange(targetAmount, baseRange);

    return this.selectRangeByFromAmount(rate, fromAmount);
  }

  private formatRatesUpdatedAt(rates: Array<any | undefined>) {
    const updatedAt = rates
      .map((rate) => (rate?.updatedAt ? new Date(rate.updatedAt) : undefined))
      .filter((date): date is Date => Boolean(date))
      .sort((first, second) => second.getTime() - first.getTime())[0];
    const date = updatedAt || new Date();

    return new Intl.DateTimeFormat("ru-RU", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      timeZone: "Asia/Bangkok",
    })
      .format(date)
      .split(".")
      .reverse()
      .join("-");
  }

  private formatRoundAmount(value: number) {
    return new Intl.NumberFormat("ru-RU", {
      maximumFractionDigits: 0,
      useGrouping: false,
    }).format(value);
  }

  private formatCurrencyAmount(value: number, currency?: string) {
    const normalizedCurrency = this.normalizeCurrency(currency);
    const isIntegerCurrency =
      normalizedCurrency === "RUB" ||
      normalizedCurrency === "THB" ||
      normalizedCurrency === "VND";

    return new Intl.NumberFormat("ru-RU", {
      maximumFractionDigits: isIntegerCurrency ? 0 : 2,
      useGrouping: false,
    }).format(value);
  }

  private formatRateNumber(value: number) {
    return new Intl.NumberFormat("ru-RU", {
      maximumFractionDigits: 2,
      useGrouping: false,
    }).format(value);
  }

  private formatAdminUserInfoRow(label: string, value: unknown) {
    const formattedValue = this.formatAdminUserInfoValue(value);

    if (!formattedValue) {
      return "";
    }

    return `<b>${this.escapeTelegramHtml(label)}:</b> ${this.escapeTelegramHtml(formattedValue)}`;
  }

  private formatAdminUserInfoValue(value: unknown) {
    if (value === null || value === undefined || value === "") {
      return "";
    }

    if (value instanceof Date) {
      return value.toISOString();
    }

    if (Array.isArray(value)) {
      return value.length ? value.join(", ") : "";
    }

    if (typeof value === "object") {
      const json = JSON.stringify(value);

      return json.length > 1500 ? json.slice(0, 1500) + "..." : json;
    }

    return String(value);
  }

  private escapeTelegramHtml(value: string) {
    return value
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  }

  private normalizeCurrency(value?: string) {
    return (value || "").trim().toUpperCase();
  }

  private normalizeCurrencyCode(value?: string) {
    return this.normalizeCurrency(value).split(/\s+/)[0] || "";
  }

  private async buildAboutText(language?: string) {
    const config = await this.prisma.diditConfig.findUnique({
      where: { id: "default" },
      select: {
        telegramChannelUrl: true,
        supportContactUsername: true,
        aboutUrl: true,
        aboutLabel: true,
        exchangeWorkStartTime: true,
        exchangeWorkEndTime: true,
        exchangeWorkTimeZone: true,
      },
    });
    const channelUrl =
      config?.telegramChannelUrl || DEFAULT_TELEGRAM_CHANNEL_URL;
    const aboutUrl = config?.aboutUrl || channelUrl || DEFAULT_ABOUT_URL;
    const supportContact = this.formatTelegramHandle(
      config?.supportContactUsername || DEFAULT_SUPPORT_CONTACT_USERNAME,
      DEFAULT_SUPPORT_CONTACT_USERNAME,
    );

    return this.telegramMessageService.renderTemplate(
      "ABOUT_MESSAGE",
      {
        greeting:
          this.telegramMessageService.normalizeLanguage(language) === "th"
            ? "สวัสดีครับ🙏"
            : this.telegramMessageService.normalizeLanguage(language) === "en"
              ? "Sawasdee krub🙏"
              : "Саватди кап🙏",
        workStart: config?.exchangeWorkStartTime || "10:00",
        workEnd: config?.exchangeWorkEndTime || "23:30",
        workTimeZone: config?.exchangeWorkTimeZone || "UTC+7",
        aboutUrl,
        aboutLabel: config?.aboutLabel || DEFAULT_ABOUT_LABEL,
        supportContact,
      },
      language,
    );
  }

  private formatTelegramHandle(value: string, fallback: string) {
    const candidate = (value || "").trim();
    const withoutUrl = candidate.replace(/^https?:\/\/t\.me\//i, "");
    const withoutAt = withoutUrl.replace(/^@/, "");

    if (!withoutAt) return fallback;
    if (withoutAt.toLowerCase() === "ex88ru") return "@ex88Ru";

    return "@" + withoutAt;
  }

  @Action("menu_language")
  async onMenuLanguage(@Ctx() ctx: Context) {
    if (!ctx.from) {
      return;
    }

    const currentLanguage = await this.getTelegramLanguage(
      ctx.from.id.toString(),
    );

    await this.answerCallbackQuerySafe(ctx);
    await ctx.reply(
      await this.telegramMessageService.renderTemplate(
        "LANGUAGE_SELECT",
        {},
        currentLanguage,
      ),
      {
        reply_markup: {
          inline_keyboard:
            await this.telegramButtonService.languageMenu(currentLanguage),
        },
      },
    );
  }

  @Action(/^menu_language:(ru|en|th)$/)
  async onSelectLanguage(@Ctx() ctx: Context) {
    if (!ctx.from) {
      return;
    }

    const data = (ctx.callbackQuery as { data?: string })?.data || "";
    const nextLanguage = data.replace("menu_language:", "");

    await this.prisma.user.updateMany({
      where: { telegramId: ctx.from.id.toString() },
      data: { telegramLanguage: nextLanguage },
    });

    await this.answerCallbackQuerySafe(
      ctx,
      await this.telegramMessageService.languageChanged(nextLanguage),
    );

    await this.sendMainMenu(ctx, ctx.from.id, this.getAppUrl(), nextLanguage);
  }

  private getAppUrl(refCode?: string) {
    const appUrl = (
      process.env.APP_URL ||
      process.env.FRONTEND_URL ||
      process.env.APP_FRONTEND_URL ||
      ""
    ).replace(/\/$/, "");

    if (!appUrl) {
      throw new Error(
        "APP_URL/FRONTEND_URL/APP_FRONTEND_URL is not configured",
      );
    }

    return refCode
      ? `${appUrl}?refCode=${encodeURIComponent(refCode)}`
      : appUrl;
  }

  @Action(
    /^support_quick_reply:(HELLO|WAIT_RECEIPT|THANKS|QR|KYC|CANCEL|FAREWELL_1|FAREWELL_2|FAREWELL_3)(?::(.+))?$/,
  )
  async onSupportQuickReply(@Ctx() ctx: Context) {
    const callbackQuery = ctx.callbackQuery as any;
    const message = callbackQuery?.message;
    const callbackData = callbackQuery?.data || "";
    const actionLockKey = this.getCallbackActionLockKey(
      ctx,
      callbackData || "support_quick_reply",
    );

    if (!this.acquireActionLock(actionLockKey)) {
      await this.answerCallbackQuerySafe(ctx, "Уже выполняется");
      return;
    }

    const [, action, userIdFromCallback] =
      callbackData.match(
        /^support_quick_reply:(HELLO|WAIT_RECEIPT|THANKS|QR|KYC|CANCEL|FAREWELL_1|FAREWELL_2|FAREWELL_3)(?::(.+))?$/,
      ) || [];
    const quickReplyAction = action as
      | "QR"
      | "KYC"
      | "HELLO"
      | "WAIT_RECEIPT"
      | "THANKS"
      | "CANCEL"
      | "FAREWELL_1"
      | "FAREWELL_2"
      | "FAREWELL_3"
      | undefined;
    const adminChatId = process.env.TELEGRAM_ADMIN_CHAT_ID
      ? this.telegramService.normalizeTelegramGroupChatId(
          process.env.TELEGRAM_ADMIN_CHAT_ID,
        )
      : undefined;
    const chatId = message?.chat?.id?.toString();
    const messageThreadId = message?.message_thread_id;

    if (
      !ctx.from ||
      !(await this.authService.canAccessAdminByTelegramId(
        ctx.from.id.toString(),
      ))
    ) {
      await this.answerCallbackQuerySafe(ctx, "Недостаточно прав");
      return;
    }

    if (!adminChatId || !quickReplyAction) {
      await this.answerCallbackQuerySafe(ctx, "Админский чат не настроен");
      return;
    }

    if (!(chatId === adminChatId && messageThreadId) && !userIdFromCallback) {
      await this.answerCallbackQuerySafe(
        ctx,
        "Откройте топик пользователя в админском чате",
      );
      return;
    }

    const topic = await this.prisma.userSupportTopic.findFirst({
      where:
        chatId === adminChatId && messageThreadId
          ? { adminChatId, messageThreadId }
          : { adminChatId, userId: userIdFromCallback },
      include: {
        user: {
          select: {
            telegramLanguage: true,
          },
        },
      },
      orderBy: { createdAt: "desc" },
    });

    if (!topic) {
      await this.answerCallbackQuerySafe(ctx, "Топик пользователя не найден");
      return;
    }

    const text = await this.telegramMessageService.supportQuickReply(
      quickReplyAction,
      topic.user.telegramLanguage,
    );

    if (quickReplyAction === "CANCEL") {
      await this.exchangeService.cancelLatestExchangeForUser(topic.userId);
      await this.removeActionButtons(ctx);
      await this.answerCallbackQuerySafe(ctx, "Обмен отменён");
      return;
    }

    if (quickReplyAction === "QR") {
      try {
        const exchangeId =
          await this.exchangeService.findLatestRubQrExchangeIdForUser(
            topic.userId,
          );
        await this.exchangeService.sendRubQr(exchangeId);
        await this.sendQrAdminNotice(topic.userId, true);
      } catch (error) {
        await this.sendQrAdminNotice(topic.userId, false, error);
        await this.answerCallbackQuerySafe(ctx, "Не удалось отправить QR");
        return;
      }
    } else {
      const sentThreadMessage = await this.telegramService.sendMessageToThread(
        topic.adminChatId,
        topic.messageThreadId,
        text,
      );

      await this.telegramService.sendMessageUser(
        topic.telegramId,
        text,
        quickReplyAction === "KYC"
          ? await this.telegramButtonService.verificationKeyboard(
              topic.user.telegramLanguage,
              this.getMiniAppDeepLink("verification", "/verification"),
            )
          : undefined,
      );
      await this.supportChatService.saveAdminTopicMessage({
        adminChatId: topic.adminChatId,
        messageThreadId: topic.messageThreadId,
        telegramMessageId: sentThreadMessage.message_id,
        text,
      });
    }

    if (quickReplyAction === "WAIT_RECEIPT") {
      await this.markLatestExchangeWaitReceipt(topic.userId);
    }
    if (quickReplyAction === "THANKS") {
      await this.markLatestExchangeOk(topic.userId);
      await this.removeQrButton(ctx);
    }
    await this.answerCallbackQuerySafe(ctx, "Отправлено");
  }

  private async sendQrAdminNotice(
    userId: string,
    success: boolean,
    sourceError?: unknown,
  ) {
    const error =
      sourceError instanceof Error
        ? sourceError.message
        : String(sourceError || "");
    const text = await this.telegramMessageService.renderTemplate(
      success ? "QR_ADMIN_SENT_NOTICE" : "QR_ADMIN_FAILED_NOTICE",
      { error },
    );

    await this.supportChatService
      .sendAdminTopicNotice(userId, text)
      .catch((noticeError) => {
        console.error("Failed to send QR status to admin topic", {
          userId,
          message:
            noticeError instanceof Error
              ? noticeError.message
              : String(noticeError),
        });
      });
  }

  private async removeActionButtons(ctx: Context) {
    await ctx
      .editMessageReplyMarkup({ inline_keyboard: [] })
      .catch(() => undefined);
  }

  private async removeQrButton(ctx: Context) {
    const message = ctx.callbackQuery?.message;

    if (!message || !("reply_markup" in message) || !message.reply_markup) {
      return;
    }

    const newKeyboard = message.reply_markup.inline_keyboard
      .map((row) =>
        row.filter((btn) => {
          if ("callback_data" in btn && btn.callback_data) {
            return !btn.callback_data.startsWith("support_quick_reply:QR");
          }

          return true;
        }),
      )
      .filter((row) => row.length > 0);

    await ctx
      .editMessageReplyMarkup({ inline_keyboard: newKeyboard })
      .catch(() => undefined);
  }

  private async markLatestExchangeWaitReceipt(userId: string) {
    const exchange = await this.prisma.exchange.findFirst({
      where: {
        userId,
        statusExchange: {
          notIn: [
            STATUS_EXCHANGE.OK,
            STATUS_EXCHANGE.CANCELED,
            STATUS_EXCHANGE.HOLD,
          ],
        },
      },
      include: { payment: true },
      orderBy: { createdAt: "desc" },
    });

    if (!exchange) {
      return;
    }

    await this.prisma.exchange.update({
      where: { id: exchange.id },
      data: { statusExchange: STATUS_EXCHANGE.HOLD },
    });

    if (exchange.payment) {
      await this.prisma.payment.update({
        where: { id: exchange.payment.id },
        data: { statusPayment: STATUS_EXCHANGE.HOLD },
      });
    }
  }

  private async markLatestExchangeOk(userId: string) {
    const exchange = await this.prisma.exchange.findFirst({
      where: {
        userId,
        statusExchange: {
          notIn: [STATUS_EXCHANGE.OK, STATUS_EXCHANGE.CANCELED],
        },
      },
      include: { payment: true },
      orderBy: { createdAt: "desc" },
    });

    if (!exchange) {
      return;
    }

    await this.prisma.exchange.update({
      where: { id: exchange.id },
      data: { statusExchange: STATUS_EXCHANGE.OK },
    });

    if (exchange.payment) {
      await this.prisma.payment.update({
        where: { id: exchange.payment.id },
        data: { statusPayment: STATUS_EXCHANGE.OK },
      });
    }
  }

  private getMiniAppDeepLink(payload: string, fallbackRoute: string) {
    const botUsername =
      process.env.BOT_USERNAME || process.env.TELEGRAM_BOT_USERNAME;
    const appShortName = process.env.TELEGRAM_WEBAPP_SHORT_NAME;

    if (botUsername && appShortName) {
      return `https://t.me/${botUsername}/${appShortName}?startapp=${encodeURIComponent(payload)}`;
    }

    return `${this.getAppUrl()}${fallbackRoute}`;
  }

  @Command("stats")
  async statisticsCommand(@Ctx() ctx: Context) {
    if (!(await this.canViewStatistics(ctx))) return;

    const language = await this.getTelegramLanguage(ctx.from!.id.toString());
    await ctx.telegram.sendMessage(
      ctx.from!.id,
      await this.telegramMessageService.renderTemplate(
        "ADMIN_STATS_TITLE",
        {},
        language,
      ),
      {
        reply_markup: {
          inline_keyboard:
            await this.telegramButtonService.adminStatisticsMenu(language),
        },
      },
    );
  }

  @Command("stats_day")
  async statisticsDayCommand(@Ctx() ctx: Context) {
    if (!(await this.canViewStatistics(ctx))) return;
    await this.sendStatisticsReport(ctx, 1, "за сутки");
  }

  @Action("admin_stats_day")
  async statisticsDay(@Ctx() ctx: Context) {
    if (!(await this.canViewStatistics(ctx))) return;
    await this.answerCallbackQuerySafe(ctx);
    await this.sendStatisticsReport(ctx, 1, "за сутки");
  }

  @Command("stats_period")
  async statisticsPeriodCommand(@Ctx() ctx: Context) {
    if (!(await this.canViewStatistics(ctx))) return;
    await this.sendStatisticsPeriodMenu(ctx);
  }

  @Action("admin_stats_period")
  async statisticsPeriod(@Ctx() ctx: Context) {
    if (!(await this.canViewStatistics(ctx))) return;
    await this.answerCallbackQuerySafe(ctx);
    await this.sendStatisticsPeriodMenu(ctx);
  }

  private async sendStatisticsPeriodMenu(ctx: Context) {
    const language = await this.getTelegramLanguage(ctx.from!.id.toString());
    await ctx.telegram.sendMessage(
      ctx.from!.id,
      await this.telegramMessageService.renderTemplate(
        "ADMIN_STATS_TITLE",
        {},
        language,
      ),
      {
        reply_markup: {
          inline_keyboard:
            await this.telegramButtonService.adminStatisticsPeriods(language),
        },
      },
    );
  }

  @Action(new RegExp("^admin_stats_range_(week|month|quarter|year)\$", "i"))
  async statisticsRange(@Ctx() ctx: Context) {
    if (!(await this.canViewStatistics(ctx))) return;
    const data =
      (ctx.callbackQuery as { data?: string } | undefined)?.data || "";
    const range = data.replace("admin_stats_range_", "");
    const ranges: Record<string, { days: number; label: string }> = {
      week: { days: 7, label: "за неделю" },
      month: { days: 30, label: "за месяц" },
      quarter: { days: 90, label: "за квартал" },
      year: { days: 365, label: "за год" },
    };
    const selected = ranges[range];

    if (!selected) return;
    await this.answerCallbackQuerySafe(ctx);
    await this.sendStatisticsReport(ctx, selected.days, selected.label);
  }

  private async canViewStatistics(ctx: Context) {
    if (!ctx.from) return false;
    const role = await this.authService.getAdminRoleByTelegramId(
      ctx.from.id.toString(),
    );
    const allowed =
      role === ADMIN_ROLES.ADMIN || role === ADMIN_ROLES.SUPER_ADMIN;

    if (!allowed) {
      await this.answerCallbackQuerySafe(ctx, "Недостаточно прав");
    }

    return allowed;
  }

  private async sendStatisticsReport(
    ctx: Context,
    days: number,
    periodLabel: string,
  ) {
    const dateFrom = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    const [exchanges, transactions] = await Promise.all([
      this.prisma.exchange.findMany({
        where: { createdAt: { gte: dateFrom } },
        select: {
          statusExchange: true,
          fromAmount: true,
          fromCurrency: true,
          toAmount: true,
          toCurrency: true,
        },
      }),
      this.prisma.transaction.findMany({
        where: { createdAt: { gte: dateFrom } },
        select: {
          status: true,
          amount: true,
          commission: true,
          currency_from: true,
        },
      }),
    ]);
    const exchangeRows = exchanges.map((item) => ({
      status: item.statusExchange,
      sums: [
        [item.fromCurrency, item.fromAmount],
        [item.toCurrency, item.toAmount],
      ] as Array<[string, number]>,
    }));
    const transactionRows = transactions.map((item) => ({
      status: item.status,
      sums: [[item.currency_from, item.amount]] as Array<[string, number]>,
    }));
    const variables = {
      periodLabel,
      exchangeTotal: this.formatStatisticsGroup(exchangeRows),
      exchangeSuccess: this.formatStatisticsGroup(
        this.filterStatisticsGroup(exchangeRows, "success"),
      ),
      exchangeFailed: this.formatStatisticsGroup(
        this.filterStatisticsGroup(exchangeRows, "failed"),
      ),
      exchangeCanceled: this.formatStatisticsGroup(
        this.filterStatisticsGroup(exchangeRows, "canceled"),
      ),
      exchangePending: this.formatStatisticsGroup(
        this.filterStatisticsGroup(exchangeRows, "pending"),
      ),
      transactionTotal: this.formatStatisticsGroup(transactionRows),
      transactionSuccess: this.formatStatisticsGroup(
        this.filterStatisticsGroup(transactionRows, "success"),
      ),
      transactionFailed: this.formatStatisticsGroup(
        this.filterStatisticsGroup(transactionRows, "failed"),
      ),
      transactionCanceled: this.formatStatisticsGroup(
        this.filterStatisticsGroup(transactionRows, "canceled"),
      ),
      transactionPending: this.formatStatisticsGroup(
        this.filterStatisticsGroup(transactionRows, "pending"),
      ),
    };
    const language = await this.getTelegramLanguage(ctx.from!.id.toString());
    const message = await this.telegramMessageService.renderTemplate(
      "ADMIN_STATS_REPORT",
      variables,
      language,
    );

    await ctx.telegram.sendMessage(ctx.from!.id, message, {
      parse_mode: "HTML",
    });
  }

  private filterStatisticsGroup(
    rows: Array<{ status: string; sums: Array<[string, number]> }>,
    group: "success" | "failed" | "canceled" | "pending",
  ) {
    const statuses: Record<typeof group, STATUS_EXCHANGE[]> = {
      success: [STATUS_EXCHANGE.OK],
      failed: [
        STATUS_EXCHANGE.ERROR_ANTIFRAUD,
        STATUS_EXCHANGE.ERROR_BANK,
        STATUS_EXCHANGE.ERROR_INIT,
        STATUS_EXCHANGE.TIMEOUT,
        STATUS_EXCHANGE.REFUNDED,
      ],
      canceled: [STATUS_EXCHANGE.CANCELED],
      pending: [
        STATUS_EXCHANGE.IN_PROGRESS,
        STATUS_EXCHANGE.WAIT_BANK,
        STATUS_EXCHANGE.HOLD,
        STATUS_EXCHANGE.REFUND_REQUESTED,
      ],
    };

    return rows.filter((row) =>
      statuses[group].includes(row.status as STATUS_EXCHANGE),
    );
  }

  private formatStatisticsGroup(
    rows: Array<{ status: string; sums: Array<[string, number]> }>,
  ) {
    const sums = this.formatStatisticsSums(rows.flatMap((row) => row.sums));
    return `${rows.length}; ${sums}`;
  }

  private formatStatisticsSums(rows: Array<[string, number]>) {
    if (rows.length === 0) return "нет";
    const sums = new Map<string, number>();
    rows.forEach(([currency, amount]) =>
      sums.set(currency, (sums.get(currency) || 0) + amount),
    );

    return [...sums.entries()]
      .map(
        ([currency, amount]) =>
          new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 }).format(
            amount,
          ) +
          " " +
          currency,
      )
      .join(", ");
  }

  @Command("admin")
  async adminCommand(@Ctx() ctx: Context) {
    if (
      !ctx.from ||
      !(await this.authService.canAccessAdminByTelegramId(
        ctx.from.id.toString(),
      ))
    ) {
      return;
    }

    const language = await this.getTelegramLanguage(ctx.from.id.toString());
    const includeRateEdit = await this.canEditRateSettingsByTelegramId(
      ctx.from.id.toString(),
    );

    await ctx.telegram.sendMessage(
      ctx.from.id,
      await this.telegramMessageService.adminPanelTitle(language),
      {
        reply_markup: {
          inline_keyboard: await this.telegramButtonService.goToAdmin(
            language,
            "exchange",
            includeRateEdit,
          ),
        },
      },
    );
  }

  @Action("admin_rates:menu")
  async adminRatesMenu(@Ctx() ctx: Context) {
    if (!(await this.canEditRateSettings(ctx))) return;
    await this.answerCallbackQuerySafe(ctx);
    await this.sendRateRootMenu(ctx);
  }

  @Action("admin_rates:admin")
  async adminRatesAdminMenu(@Ctx() ctx: Context) {
    if (!(await this.canEditRateSettings(ctx))) return;
    await this.answerCallbackQuerySafe(ctx);
    await this.sendAdminPanelMenu(ctx);
  }

  @Action("admin_rates:sync")
  async adminRatesSync(@Ctx() ctx: Context) {
    if (!(await this.canEditRateSettings(ctx))) return;
    await this.answerCallbackQuerySafe(ctx, "Обновляю курсы...");

    try {
      const result = await this.rateAutoUpdateService.updateAllExchangeRates();
      await this.sendOrEditRateMessage(
        ctx,
        this.buildRateUpdateReport(result),
        {
          parse_mode: "HTML",
          inlineKeyboard: this.withBackButton(
            await this.telegramButtonService.adminRateRootMenu(
              await this.getTelegramLanguage(ctx.from!.id.toString()),
            ),
            "admin_rates:admin",
          ),
        },
      );
    } catch (error) {
      await this.sendOrEditRateMessage(
        ctx,
        `Не удалось обновить курсы: ${
          error instanceof Error ? error.message : String(error)
        }`,
        {
          inlineKeyboard: this.withBackButton([], "admin_rates:admin"),
        },
      );
    }
  }

  @Action("admin_rates:formulas")
  async adminRatesFormulas(@Ctx() ctx: Context) {
    if (!(await this.canEditRateSettings(ctx))) return;
    await this.answerCallbackQuerySafe(ctx);
    await this.sendRateSettingsMenu(ctx);
  }

  @Action(new RegExp("^admin_rates:pairs:(\\d+)$"))
  async adminRatesPairs(@Ctx() ctx: Context) {
    if (!(await this.canEditRateSettings(ctx))) return;
    const data =
      (ctx.callbackQuery as { data?: string } | undefined)?.data || "";
    const page = Number(data.replace("admin_rates:pairs:", "")) || 1;

    await this.answerCallbackQuerySafe(ctx);
    await this.sendRatePairsMenu(ctx, page);
  }

  @Action(new RegExp("^admin_rates:pair:(.+)$"))
  async adminRatesSelectPair(@Ctx() ctx: RateEditContext) {
    if (!(await this.canEditRateSettings(ctx))) return;
    const data =
      (ctx.callbackQuery as { data?: string } | undefined)?.data || "";
    const encodedPairId = data.replace("admin_rates:pair:", "");
    const pairId = decodeURIComponent(encodedPairId);
    const pair = await this.ratesService.getTelegramRatePair(pairId);

    ctx.session = ctx.session || {};
    ctx.session.ratePairId = pair.id;
    await this.answerCallbackQuerySafe(ctx);
    await this.sendOrEditRateMessage(
      ctx,
      [
        `<b>${pair.fromCurrency} → ${pair.toCurrency}</b>`,
        `Текущий курс: <code>${this.formatRateNumber(
          pair.fromAmount,
        )} ${pair.fromCurrency} = ${this.formatRateNumber(
          pair.toAmount,
        )} ${pair.toCurrency}</code>`,
        "",
        "<b>Диапазоны и методы</b>",
        ...this.formatTelegramPairRanges(pair.ranges),
        "",
        "Введите новый курс для диапазонов с методом.",
        "Можно одним числом: <code>35.2</code>",
        "Или форматом: <code>1=35.2</code>",
      ].join("\n"),
      {
        parse_mode: "HTML",
        inlineKeyboard: [
          [{ text: "← Назад", callback_data: "admin_rates:pairs:1" }],
        ],
      },
    );
  }

  @Action(
    new RegExp(
      "^admin_rates:edit:(cbrCostMarkupPercent|rapiraCostMarkupPercent|cbrMarginPercent|rapiraMarginPercent|binanceCostMarkupPercent|binanceMarginPercent|vexoMarginPercent|reverseDiscountPercent|rubThbMethodDelta|usdThbMethodDelta)$",
    ),
  )
  async adminRatesEdit(@Ctx() ctx: RateEditContext) {
    if (!(await this.canEditRateSettings(ctx))) return;
    const data =
      (ctx.callbackQuery as { data?: string } | undefined)?.data || "";
    const key = data.replace("admin_rates:edit:", "") as RatePercentSetting;
    const settings = await this.rateAutoUpdateService.getRatePercentSettings();
    const currentValue = settings[key];

    ctx.session = ctx.session || {};
    ctx.session.rateEditKey = key;
    await this.answerCallbackQuerySafe(ctx);
    await this.sendOrEditRateMessage(
      ctx,
      [
        `Текущее значение «${RATE_PERCENT_LABELS[key]}»: <code>${this.formatRateNumber(
          currentValue,
        )}${this.getRateSettingSuffix(key)}</code>`,
        "",
        "Введите новое значение.",
        "Например: <code>2</code>, <code>0.25</code> или <code>-0.3</code>",
      ].join("\n"),
      {
        parse_mode: "HTML",
        inlineKeyboard: [
          [{ text: "← Назад", callback_data: "admin_rates:formulas" }],
        ],
      },
    );
  }

  @Action(new RegExp("^admin_rates:source:(CBR|RAPIRA)$"))
  async adminRatesSource(@Ctx() ctx: Context) {
    if (!(await this.canEditRateSettings(ctx))) return;
    const data =
      (ctx.callbackQuery as { data?: string } | undefined)?.data || "";
    const source = data.replace("admin_rates:source:", "") as RubUsdtRateSource;

    await this.answerCallbackQuerySafe(ctx);

    try {
      const result =
        await this.rateAutoUpdateService.updateRubUsdtRateSource(source);
      await this.sendOrEditRateMessage(
        ctx,
        this.buildRateUpdateReport(result),
        {
          parse_mode: "HTML",
          inlineKeyboard: this.withBackButton(
            await this.telegramButtonService.adminRateSettingsMenu(
              await this.getTelegramLanguage(ctx.from!.id.toString()),
            ),
            "admin_rates:formulas",
          ),
        },
      );
    } catch (error) {
      await this.sendOrEditRateMessage(
        ctx,
        `Не удалось переключить источник курса: ${
          error instanceof Error ? error.message : String(error)
        }`,
        {
          inlineKeyboard: this.withBackButton(
            await this.telegramButtonService.adminRateSettingsMenu(
              await this.getTelegramLanguage(ctx.from!.id.toString()),
            ),
            "admin_rates:formulas",
          ),
        },
      );
    }
  }

  private async handleRatePercentInput(
    ctx: RateEditContext,
    message: { text?: string },
  ) {
    const key = ctx.session?.rateEditKey;
    const text = message.text?.trim();

    if (!ctx.from || !key || !text || ctx.chat?.type !== "private") {
      return false;
    }

    if (!(await this.canEditRateSettings(ctx))) {
      delete ctx.session!.rateEditKey;
      return true;
    }

    const value = Number(text.replace(",", "."));
    if (!Number.isFinite(value) || value < -100) {
      await this.sendOrEditRateMessage(
        ctx,
        [
          "Введите корректное число.",
          "",
          `Текущее значение «${RATE_PERCENT_LABELS[key]}»: <code>${this.formatRateNumber(
            await this.getCurrentRateSettingValue(key),
          )}${this.getRateSettingSuffix(key)}</code>`,
          "",
          "Например: <code>2</code>, <code>0.25</code> или <code>-0.3</code>",
        ].join("\n"),
        {
          parse_mode: "HTML",
          inlineKeyboard: [
            [{ text: "← Назад", callback_data: "admin_rates:formulas" }],
          ],
        },
      );
      return true;
    }

    delete ctx.session!.rateEditKey;

    try {
      const result = await this.rateAutoUpdateService.updateRatePercentSetting(
        key,
        value,
      );
      await this.sendOrEditRateMessage(
        ctx,
        this.buildRateUpdateReport(result),
        {
          parse_mode: "HTML",
          inlineKeyboard: this.withBackButton(
            await this.telegramButtonService.adminRateSettingsMenu(
              await this.getTelegramLanguage(ctx.from.id.toString()),
            ),
            "admin_rates:formulas",
          ),
        },
      );
    } catch (error) {
      await this.sendOrEditRateMessage(
        ctx,
        `Не удалось изменить значение: ${
          error instanceof Error ? error.message : String(error)
        }`,
        {
          inlineKeyboard: this.withBackButton(
            await this.telegramButtonService.adminRateSettingsMenu(
              await this.getTelegramLanguage(ctx.from.id.toString()),
            ),
            "admin_rates:formulas",
          ),
        },
      );
    }

    return true;
  }

  private async handleRatePairInput(
    ctx: RateEditContext,
    message: { text?: string },
  ) {
    const pairId = ctx.session?.ratePairId;
    const text = message.text?.trim();

    if (!ctx.from || !pairId || !text || ctx.chat?.type !== "private") {
      return false;
    }

    if (!(await this.canEditRateSettings(ctx))) {
      delete ctx.session!.ratePairId;
      return true;
    }

    try {
      const pair = await this.ratesService.getTelegramRatePair(pairId);
      const { fromAmount, toAmount } = this.parseRatePairInput(text, pair);
      const settings =
        await this.rateAutoUpdateService.getRatePercentSettings();
      const methodDelta = this.getRatePairMethodDelta(pair, settings);

      delete ctx.session!.ratePairId;
      await this.ratesService.updateTelegramRatePair(
        pairId,
        fromAmount,
        toAmount,
        methodDelta,
      );
      const summary = await this.rateAutoUpdateService.getCurrentRatesSummary();
      await this.sendOrEditRateMessage(
        ctx,
        [
          "<b>Курс пары обновлён</b>",
          `<b>${pair.fromCurrency} → ${pair.toCurrency}</b>: <code>${this.formatRateNumber(
            fromAmount,
          )} ${pair.fromCurrency} = ${this.formatRateNumber(
            toAmount,
          )} ${pair.toCurrency}</code>`,
          "",
          ...this.formatTelegramPairs(summary.pairs),
        ].join("\n"),
        {
          parse_mode: "HTML",
          inlineKeyboard: this.withBackButton(
            await this.telegramButtonService.adminRateRootMenu(
              await this.getTelegramLanguage(ctx.from.id.toString()),
            ),
          ),
        },
      );
    } catch (error) {
      await this.sendOrEditRateMessage(
        ctx,
        error instanceof Error
          ? error.message
          : "Не удалось обновить курс пары",
        {
          inlineKeyboard: [
            [{ text: "← Назад", callback_data: "admin_rates:pairs:1" }],
          ],
        },
      );
    }

    return true;
  }

  private parseRatePairInput(
    text: string,
    pair: { fromAmount: number; toAmount: number },
  ) {
    const normalized = text.replace(",", ".").replace(/\s+/g, "");

    if (normalized.includes("=")) {
      const [left, right] = normalized.split("=");
      const fromAmount = Number(left);
      const toAmount = Number(right);

      if (
        this.isPositiveNumber(fromAmount) &&
        this.isPositiveNumber(toAmount)
      ) {
        return { fromAmount, toAmount };
      }
    }

    const value = Number(normalized);
    if (!this.isPositiveNumber(value)) {
      throw new Error("Введите положительное число или формат 1=35.2");
    }

    return Number(pair.toAmount) === 1
      ? { fromAmount: value, toAmount: 1 }
      : { fromAmount: 1, toAmount: value };
  }

  private isPositiveNumber(value: number) {
    return Number.isFinite(value) && value > 0;
  }

  private getRatePairMethodDelta(
    pair: { fromCurrency: string; toCurrency: string },
    settings: Record<RatePercentSetting, number>,
  ) {
    const fromCurrency = pair.fromCurrency.toUpperCase();
    const toCurrency = pair.toCurrency.toUpperCase();

    if (fromCurrency === "RUB" && toCurrency === "THB") {
      return {
        methodDelta: settings.rubThbMethodDelta,
        methodDeltaSide: "from" as const,
      };
    }

    if (fromCurrency === "USD ONLINE" && toCurrency === "THB") {
      return {
        methodDelta: settings.usdThbMethodDelta,
        methodDeltaSide: "to" as const,
      };
    }

    return {
      methodDelta: 0,
      methodDeltaSide: "to" as const,
    };
  }

  private async getCurrentRateSettingValue(key: RatePercentSetting) {
    const settings = await this.rateAutoUpdateService.getRatePercentSettings();

    return settings[key];
  }

  private async sendAdminPanelMenu(ctx: Context) {
    if (!ctx.from) return;
    const telegramId = ctx.from.id.toString();
    const language = await this.getTelegramLanguage(telegramId);
    const adminRole =
      await this.authService.getAdminRoleByTelegramId(telegramId);
    const includeAdminButton = Boolean(adminRole);
    const includeStatistics =
      adminRole === ADMIN_ROLES.ADMIN || adminRole === ADMIN_ROLES.SUPER_ADMIN;
    const includeRateEdit = includeStatistics;

    await this.sendOrEditRateMessage(
      ctx,
      await this.telegramMessageService.startMessage(language),
      {
        parse_mode: "HTML",
        inlineKeyboard: await this.telegramButtonService.mainMenu(
          undefined,
          includeAdminButton,
          language,
          includeStatistics,
          includeRateEdit,
        ),
      },
    );
  }

  private async sendRateRootMenu(ctx: Context) {
    if (!ctx.from) return;
    const language = await this.getTelegramLanguage(ctx.from.id.toString());
    const summary = await this.rateAutoUpdateService.getCurrentRatesSummary();

    await this.sendOrEditRateMessage(
      ctx,
      this.buildStoredRatesReport(summary),
      {
        parse_mode: "HTML",
        inlineKeyboard: this.withBackButton(
          await this.telegramButtonService.adminRateRootMenu(language),
          "admin_rates:admin",
        ),
      },
    );
  }

  private async sendOrEditRateMessage(
    ctx: Context,
    text: string,
    options: {
      parse_mode?: "HTML";
      inlineKeyboard?: TelegramInlineKeyboard;
    } = {},
  ) {
    if (!ctx.from) return;

    const session = (ctx as RateEditContext).session || {};
    (ctx as RateEditContext).session = session;
    const callbackMessage = (ctx.callbackQuery as any)?.message;
    const chatId = ctx.from.id;
    const messageId =
      callbackMessage?.chat?.id === chatId
        ? callbackMessage.message_id
        : session.rateMenuMessageId;
    const extra = {
      ...(options.parse_mode ? { parse_mode: options.parse_mode } : {}),
      ...(options.inlineKeyboard
        ? { reply_markup: { inline_keyboard: options.inlineKeyboard } }
        : {}),
    };

    if (messageId) {
      try {
        await ctx.telegram.editMessageText(
          chatId,
          messageId,
          undefined,
          text,
          extra as any,
        );
        session.rateMenuMessageId = messageId;
        return;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);

        if (!message.includes("message is not modified")) {
          console.warn("[telegram] rate menu edit failed", message);
        } else {
          session.rateMenuMessageId = messageId;
          return;
        }
      }
    }

    const sent = await ctx.telegram.sendMessage(chatId, text, extra as any);
    session.rateMenuMessageId = sent.message_id;
  }

  private async sendRatePairsMenu(ctx: Context, page: number) {
    if (!ctx.from) return;
    const pairs = await this.ratesService.getTelegramRatePairs(page, 8);
    const keyboard: Array<Array<{ text: string; callback_data: string }>> =
      pairs.data.map((pair) => [
        {
          text: `${pair.fromCurrency} → ${pair.toCurrency}`,
          callback_data: `admin_rates:pair:${encodeURIComponent(pair.id)}`,
        },
      ]);
    const pagination: Array<{ text: string; callback_data: string }> = [];

    if (pairs.page > 1) {
      pagination.push({
        text: "←",
        callback_data: `admin_rates:pairs:${pairs.page - 1}`,
      });
    }

    if (pairs.page < pairs.totalPages) {
      pagination.push({
        text: "→",
        callback_data: `admin_rates:pairs:${pairs.page + 1}`,
      });
    }

    if (pagination.length) {
      keyboard.push(pagination);
    }

    keyboard.push([{ text: "← Назад", callback_data: "admin_rates:menu" }]);

    await this.sendOrEditRateMessage(
      ctx,
      [
        "<b>Выберите пару для ручной установки курса</b>",
        `Страница ${pairs.page}/${pairs.totalPages}. Всего пар: ${pairs.total}`,
        "",
        ...this.formatTelegramPairs(pairs.data),
      ].join("\n"),
      {
        parse_mode: "HTML",
        inlineKeyboard: keyboard,
      },
    );
  }

  private async sendRateSettingsMenu(ctx: Context) {
    if (!ctx.from) return;
    const language = await this.getTelegramLanguage(ctx.from.id.toString());
    const summary = await this.rateAutoUpdateService.getCurrentRatesSummary();

    await this.sendOrEditRateMessage(
      ctx,
      this.buildStoredRatesReport(summary),
      {
        parse_mode: "HTML",
        inlineKeyboard: this.withBackButton(
          await this.telegramButtonService.adminRateSettingsMenu(language),
        ),
      },
    );
  }

  private withBackButton<T extends { text: string; callback_data?: string }>(
    keyboard: T[][],
    callbackData = "admin_rates:menu",
  ) {
    return [
      ...keyboard,
      [{ text: "← Назад", callback_data: callbackData } as T],
    ];
  }

  private formatTelegramPairRanges(
    ranges: Array<{ title: string; rate: string }>,
  ) {
    if (!ranges.length) {
      return ["— диапазоны не заданы"];
    }

    return ranges.map(
      (range) =>
        `— ${this.escapeTelegramHtml(range.title)}: <code>${this.escapeTelegramHtml(range.rate)}</code>`,
    );
  }

  private formatTelegramPairs(
    pairs: Array<{
      fromCurrency: string;
      toCurrency: string;
      ranges: Array<{ title: string; rate: string }>;
    }>,
  ) {
    if (!pairs.length) {
      return ["Курсы не заданы"];
    }

    return pairs.flatMap((pair, index) => [
      ...(index > 0 ? [""] : []),
      `<b>${pair.fromCurrency} → ${pair.toCurrency}</b>`,
      ...this.formatTelegramPairRanges(pair.ranges),
    ]);
  }

  private buildStoredRatesReport(
    summary: Awaited<
      ReturnType<RateAutoUpdateService["getCurrentRatesSummary"]>
    >,
  ) {
    return [
      "<b>Настройки курса</b>",
      ...this.formatRateSettings(summary.settings),
      "",
      "<b>Текущие курсы для пользователя</b>",
      ...this.formatTelegramPairs(summary.pairs),
      "",
      "Выберите действие.",
    ].join("\n");
  }

  private buildRateUpdateReport(
    result: Awaited<
      ReturnType<RateAutoUpdateService["updateAllExchangeRates"]>
    >,
  ) {
    return [
      "<b>Курсы обновлены</b>",
      "",
      "<b>Настройки курса</b>",
      ...this.formatRateSettings(result.settings),
      "",
      "<b>Курсы себестоимости</b>",
      `Источник RUB/USDT: <code>${this.formatRubUsdtRateSource(
        result.settings.rubUsdtRateSource,
      )}</code>`,
      `ЦБ себестоимость: <code>${this.formatRateNumber(
        result.costRates.cbrCost,
      )}</code>`,
      `Rapira себестоимость: <code>${this.formatRateNumber(
        result.costRates.rapiraCost,
      )}</code>`,
      `Выбранная RUB/USDT себестоимость: <code>${this.formatRateNumber(
        result.costRates.rubUsdtCost,
      )}</code>`,
      `Binance себестоимость: <code>${this.formatRateNumber(
        result.costRates.binanceCost,
      )}</code>`,
      `Vexo VND себестоимость: <code>${this.formatRateNumber(
        result.costRates.vexoCost,
      )}</code>`,
      `RUB→THB банкомат: <code>${this.formatRateNumber(
        result.settings.rubThbMethodDelta,
      )}</code>`,
      `USD→THB банкомат: <code>${this.formatRateNumber(
        result.settings.usdThbMethodDelta,
      )}</code>`,
      "",
      "<b>Курсы для пользователя</b>",
      ...this.formatTelegramPairs(result.pairs),
      "",
      "Можно изменить следующие настройки или курс пары.",
    ].join("\n");
  }

  private formatRateSettings(settings: RateCalculationSettings) {
    return [
      `Источник RUB/USDT: <code>${this.formatRubUsdtRateSource(
        settings.rubUsdtRateSource,
      )}</code>`,
      ...(Object.keys(RATE_PERCENT_LABELS) as RatePercentSetting[]).map(
        (key) =>
          `${RATE_PERCENT_LABELS[key]}: <code>${this.formatRateNumber(
            settings[key],
          )}${this.getRateSettingSuffix(key)}</code>`,
      ),
    ];
  }

  private formatRubUsdtRateSource(source: RubUsdtRateSource) {
    return source === "RAPIRA" ? "Rapira" : "ЦБ";
  }

  private getRateSettingSuffix(key: RatePercentSetting) {
    return key === "rubThbMethodDelta" || key === "usdThbMethodDelta"
      ? ""
      : "%";
  }

  private async canEditRateSettings(ctx: Context) {
    if (!ctx.from) return false;
    const allowed = await this.canEditRateSettingsByTelegramId(
      ctx.from.id.toString(),
    );

    if (!allowed) {
      await this.answerCallbackQuerySafe(ctx, "Недостаточно прав");
    }

    return allowed;
  }

  private async canEditRateSettingsByTelegramId(telegramId: string) {
    const role = await this.authService.getAdminRoleByTelegramId(telegramId);

    return role === ADMIN_ROLES.ADMIN || role === ADMIN_ROLES.SUPER_ADMIN;
  }

  @Command("chatid")
  async chatIdCommand(@Ctx() ctx: Context) {
    const message = ctx.message as any;
    const envChatId = process.env.TELEGRAM_ADMIN_CHAT_ID
      ? this.telegramService.normalizeTelegramGroupChatId(
          process.env.TELEGRAM_ADMIN_CHAT_ID,
        )
      : "not set";

    await ctx.telegram.sendMessage(
      ctx.chat!.id,
      [
        `chat_id: <code>${ctx.chat!.id}</code>`,
        `chat_type: <code>${ctx.chat!.type}</code>`,
        `message_thread_id: <code>${message?.message_thread_id || "-"}</code>`,
        `TELEGRAM_ADMIN_CHAT_ID: <code>${envChatId}</code>`,
      ].join("\n"),
      {
        parse_mode: "HTML",
        message_thread_id: message?.message_thread_id,
      } as any,
    );
  }

  @On("contact")
  async onContact(@Ctx() ctx: ContactContext) {
    if (!ctx.from || !ctx.message?.contact?.phone_number) {
      return;
    }

    const contact = ctx.message.contact;
    const phoneNumber = contact.phone_number;

    if (!phoneNumber) {
      return;
    }

    if (contact.user_id && contact.user_id !== ctx.from.id) {
      const language = await this.getTelegramLanguage(ctx.from.id.toString());
      await ctx.telegram.sendMessage(
        ctx.from.id,
        await this.telegramMessageService.authMobilePhoneMismatch(language),
        {
          reply_markup: BUTTONS_TELEGRAM.BUTTON_REMOVE_KEYBOARD(),
        },
      );
      return;
    }

    try {
      const language = await this.getTelegramLanguage(ctx.from.id.toString());
      await this.authService.completeTelegramAuth(
        ctx.from.id.toString(),
        phoneNumber,
        ctx.from.username,
      );
      const includeAdminButton =
        await this.authService.canAccessAdminByTelegramId(
          ctx.from.id.toString(),
        );

      await ctx.telegram.sendMessage(
        ctx.from.id,
        await this.telegramMessageService.authMobileSuccess(language),
        {
          reply_markup: BUTTONS_TELEGRAM.BUTTON_REMOVE_KEYBOARD(),
        },
      );

      await ctx.telegram.sendMessage(
        ctx.from.id,
        await this.telegramMessageService.authMobileReturnToApp(language),
        {
          reply_markup: {
            inline_keyboard:
              await this.telegramButtonService.authReturnKeyboard(
                includeAdminButton,
                language,
              ),
          },
        } as any,
      );
    } catch {
      await ctx.telegram.sendMessage(
        ctx.from.id,
        await this.telegramMessageService.authMobileFailed(),
        {
          reply_markup: BUTTONS_TELEGRAM.BUTTON_REMOVE_KEYBOARD(),
        },
      );
    }
  }

  @On("message")
  async onMessage(@Ctx() ctx: RateEditContext) {
    const message = ctx.message as any;

    if (!ctx.chat || !ctx.from || !message?.message_id || ctx.from.is_bot) {
      return;
    }

    if (message.contact || message.text?.startsWith("/")) {
      return;
    }

    if (await this.handleRatePairInput(ctx, message)) {
      return;
    }

    if (await this.handleRatePercentInput(ctx, message)) {
      return;
    }

    if (
      message.forum_topic_created ||
      message.forum_topic_edited ||
      message.forum_topic_closed ||
      message.forum_topic_reopened
    ) {
      return;
    }

    await this.routeAdminTopicMessage(ctx, message);
    await this.routeUserPrivateMessage(ctx, message);
  }

  private async routeAdminTopicMessage(ctx: Context, message: any) {
    const adminChatId = process.env.TELEGRAM_ADMIN_CHAT_ID
      ? this.telegramService.normalizeTelegramGroupChatId(
          process.env.TELEGRAM_ADMIN_CHAT_ID,
        )
      : undefined;
    const chatId = ctx.chat?.id.toString();
    const messageThreadId = message.message_thread_id;

    if (!adminChatId || chatId !== adminChatId || !messageThreadId) {
      return;
    }

    const topic = await this.prisma.userSupportTopic.findFirst({
      where: {
        adminChatId,
        messageThreadId,
      },
    });

    if (!topic) {
      return;
    }

    await this.telegramService.copyMessage(
      topic.telegramId,
      ctx.chat!.id,
      message.message_id,
    );
    await this.supportChatService.saveAdminTopicMessage({
      adminChatId,
      messageThreadId,
      telegramMessageId: message.message_id,
      text: getMessageText(message),
    });
  }

  private async routeUserPrivateMessage(ctx: Context, message: any) {
    if (ctx.chat?.type !== "private" || !ctx.from) {
      return;
    }

    const user = await this.userService.findOrCreateUser(
      ctx.from.id.toString(),
      ctx.from.username,
    );

    await this.supportChatService.forwardUserTelegramMessage(user.id, {
      sourceChatId: ctx.chat.id,
      messageId: message.message_id,
      text: getMessageText(message),
    });
  }
}

const getMessageText = (message: any) => {
  if (typeof message.text === "string") {
    return message.text;
  }

  if (typeof message.caption === "string") {
    return message.caption;
  }

  return "";
};
