import { Injectable } from "@nestjs/common";
import { PrismaService } from "src/prisma/prisma.service";
import { DEFAULT_TELEGRAM_BUTTONS } from "src/shared/constants/telegram-buttons";
import {
  DEFAULT_ABOUT_LABEL,
  DEFAULT_ABOUT_URL,
  DEFAULT_TELEGRAM_CHANNEL_URL,
} from "src/shared/constants/project-config";
import {
  TELEGRAM_BUTTON_CATALOG,
  TextLanguage,
} from "src/shared/texts/telegram-catalog";
import { TelegramMessageService } from "./telegram-message.service";

type TelegramButtonKey = keyof typeof DEFAULT_TELEGRAM_BUTTONS;
type InlineWebAppButton = {
  text: string;
  web_app: {
    url: string;
  };
};
type CallbackButton = {
  text: string;
  callback_data: string;
};
type UrlButton = {
  text: string;
  url: string;
};
type AdminRoute = "rates" | "exchange" | "transactions";

@Injectable()
export class TelegramButtonService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly telegramMessageService: TelegramMessageService,
  ) {}

  async ensureDefaultButtons() {
    await this.prisma.telegramButton.createMany({
      data: TELEGRAM_BUTTON_CATALOG.map((value) => ({
        key: value.key,
        text: value.text,
        textEn: value.textEn || value.text,
        textTh: value.textTh || value.text,
        textZh: value.textZh || value.text,
        url: value.url,
        label: value.label,
      })),
      skipDuplicates: true,
    });

    await Promise.all(
      TELEGRAM_BUTTON_CATALOG.flatMap((value) => [
        this.prisma.telegramButton.updateMany({
          where: { key: value.key, text: "" },
          data: { text: value.text },
        }),
        this.prisma.telegramButton.updateMany({
          where: { key: value.key, OR: [{ textEn: null }, { textEn: "" }] },
          data: { textEn: value.textEn || value.text },
        }),
        this.prisma.telegramButton.updateMany({
          where: { key: value.key, OR: [{ textTh: null }, { textTh: "" }] },
          data: { textTh: value.textTh || value.text },
        }),
        this.prisma.telegramButton.updateMany({
          where: { key: value.key, OR: [{ textZh: null }, { textZh: "" }] },
          data: { textZh: value.textZh || value.text },
        }),
        this.prisma.telegramButton.updateMany({
          where: { key: value.key, OR: [{ label: null }, { label: "" }] },
          data: { label: value.label },
        }),
        ...(value.url
          ? [
              this.prisma.telegramButton.updateMany({
                where: { key: value.key, url: "" },
                data: { url: value.url },
              }),
            ]
          : []),
      ]),
    );

    await Promise.all([
      this.prisma.telegramButton.updateMany({
        where: {
          key: "EXTERNAL_PAYMENT_KYC_REVIEW_APPROVE",
          label: "Внешний платёж: подтвердить после проверки KYC",
        },
        data: {
          label: "Внешний платёж: подтвердить после решения партнёра",
        },
      }),
      this.prisma.telegramButton.updateMany({
        where: {
          key: "EXTERNAL_PAYMENT_KYC_REVIEW_CANCEL",
          label: "Внешний платёж: отменить после проверки KYC",
        },
        data: {
          label: "Внешний платёж: отменить после решения партнёра",
        },
      }),
    ]);

    await this.seedLanguageButtonsOnce();
  }

  private async seedLanguageButtonsOnce() {
    const versionKey = "__LANGUAGE_BUTTONS_VERSION_20260712_1__";
    const version = await this.prisma.telegramMessage.findUnique({
      where: { key: versionKey },
      select: { key: true },
    });

    if (version) {
      return;
    }

    const languageButtonKeys = [
      "MENU_LANGUAGE",
      "LANGUAGE_RU",
      "LANGUAGE_EN",
      "LANGUAGE_TH",
    ];
    const buttonsToSeed = TELEGRAM_BUTTON_CATALOG.filter((value) =>
      languageButtonKeys.includes(value.key),
    );

    await this.prisma.$transaction([
      ...buttonsToSeed.map((value) =>
        this.prisma.telegramButton.update({
          where: { key: value.key },
          data: {
            label: value.label,
            text: value.text,
            textEn: value.textEn || value.text,
            textTh: value.textTh || value.text,
            textZh: value.textZh || value.text,
            url: value.url,
          },
        }),
      ),
      this.prisma.telegramMessage.create({
        data: {
          key: versionKey,
          label: "Language buttons version",
          text: "2026-07-12.1",
        },
      }),
    ]);
  }

  async getButtonsList(
    page = 1,
    limit = 10,
    params?: { key?: string; search?: string },
  ) {
    await this.ensureDefaultButtons();

    const safeLimit = Math.max(limit, 1);
    const skip = Math.max(page - 1, 0) * safeLimit;
    const search = params?.search?.trim();
    const filters = [
      ...(params?.key
        ? [{ key: { contains: params.key, mode: "insensitive" as const } }]
        : []),
      ...(search
        ? [
            {
              OR: [
                { key: { contains: search, mode: "insensitive" as const } },
                { label: { contains: search, mode: "insensitive" as const } },
                { text: { contains: search, mode: "insensitive" as const } },
                { textEn: { contains: search, mode: "insensitive" as const } },
                { textTh: { contains: search, mode: "insensitive" as const } },
                { textZh: { contains: search, mode: "insensitive" as const } },
              ],
            },
          ]
        : []),
    ];
    const where = filters.length ? { AND: filters } : {};
    const [data, total] = await Promise.all([
      this.prisma.telegramButton.findMany({
        where,
        skip,
        take: safeLimit,
        orderBy: { key: "asc" },
      }),
      this.prisma.telegramButton.count({ where }),
    ]);

    return { data, total };
  }

  async getButtonByKey(key: string) {
    await this.ensureDefaultButtons();

    return this.prisma.telegramButton.findUniqueOrThrow({ where: { key } });
  }

  async getText(key: TelegramButtonKey, language?: string) {
    const fallback = DEFAULT_TELEGRAM_BUTTONS[key];
    const button = await this.prisma.telegramButton
      .findUnique({ where: { key } })
      .catch(() => null);

    return this.pickLocalizedText(
      button || fallback,
      this.normalizeLanguage(language),
    );
  }

  async callbackButton(
    key: TelegramButtonKey,
    callbackData: string,
    language?: string,
  ) {
    return this.getCallbackButton(key, callbackData, language);
  }

  async createButton(dto: {
    key: string;
    text: string;
    textEn?: string;
    textTh?: string;
    textZh?: string;
    url: string;
    label?: string;
  }) {
    return this.prisma.telegramButton.create({ data: dto });
  }

  async updateButton(
    key: string,
    dto: {
      text: string;
      textEn?: string;
      textTh?: string;
      textZh?: string;
      url: string;
      label?: string;
    },
  ) {
    return this.prisma.telegramButton.update({
      where: { key },
      data: dto,
    });
  }

  async deleteButton(key: string) {
    await this.prisma.telegramButton.delete({ where: { key } });

    return { id: key, key };
  }

  async mainMenu(
    appUrl?: string,
    includeAdminButton = false,
    language?: string,
    includeStatistics = false,
    includeRateEdit = false,
  ) {
    const resolvedAppUrl = appUrl || this.getAppUrl();
    const keyboard: Array<
      Array<InlineWebAppButton | CallbackButton | UrlButton>
    > = [
      [
        {
          ...(await this.getCallbackButton(
            "MENU_LANGUAGE",
            "menu_language",
            language,
          )),
        },
        {
          ...(await this.getCallbackButton(
            "MENU_EXCHANGE_RATE",
            "menu_exchange_rate",
            language,
          )),
        },
      ],
      [
        {
          ...(await this.getCallbackButton(
            "MENU_REQUESTS",
            "menu_requests",
            language,
          )),
        },
      ],
      [await this.getCallbackButton("MENU_ABOUT", "menu_about", language)],
      [
        await this.getInlineWebAppButton(
          "OPEN_MINI_APP",
          resolvedAppUrl,
          language,
        ),
      ],
    ];

    if (includeStatistics) {
      keyboard.push([
        await this.getCallbackButton(
          "ADMIN_STATS_DAY",
          "admin_stats_day",
          language,
        ),
        await this.getCallbackButton(
          "ADMIN_STATS_PERIOD",
          "admin_stats_period",
          language,
        ),
      ]);
    }

    if (includeAdminButton) {
      keyboard.push([
        await this.getInlineWebAppButton("OPEN_ADMIN", undefined, language),
      ]);
    }

    if (includeRateEdit) {
      keyboard.push([
        await this.getCallbackButton(
          "ADMIN_SYNC_RATES",
          "admin_rates:sync",
          language,
        ),
      ]);
      keyboard.push([
        await this.getCallbackButton(
          "ADMIN_CHANGE_RATE",
          "admin_rates:menu",
          language,
        ),
      ]);
    }

    return keyboard;
  }

  async adminStatisticsMenu(language?: string) {
    return [
      [
        await this.getCallbackButton(
          "ADMIN_STATS_DAY",
          "admin_stats_day",
          language,
        ),
      ],
      [
        await this.getCallbackButton(
          "ADMIN_STATS_PERIOD",
          "admin_stats_period",
          language,
        ),
      ],
    ];
  }

  async adminStatisticsPeriods(language?: string) {
    return [
      [
        await this.getCallbackButton(
          "ADMIN_STATS_WEEK",
          "admin_stats_range_week",
          language,
        ),
        await this.getCallbackButton(
          "ADMIN_STATS_MONTH",
          "admin_stats_range_month",
          language,
        ),
      ],
      [
        await this.getCallbackButton(
          "ADMIN_STATS_QUARTER",
          "admin_stats_range_quarter",
          language,
        ),
        await this.getCallbackButton(
          "ADMIN_STATS_YEAR",
          "admin_stats_range_year",
          language,
        ),
      ],
    ];
  }

  async languageMenu(language?: string) {
    return [
      [
        await this.getCallbackButton(
          "LANGUAGE_RU",
          "menu_language:ru",
          language,
        ),
        await this.getCallbackButton(
          "LANGUAGE_EN",
          "menu_language:en",
          language,
        ),
        await this.getCallbackButton(
          "LANGUAGE_TH",
          "menu_language:th",
          language,
        ),
      ],
    ];
  }

  async exchangeBalancesCheck(language?: string) {
    return [
      [
        await this.getCallbackButton(
          "EXCHANGE_BALANCES_CHECK",
          "balances:check",
          language,
        ),
      ],
    ];
  }

  async exchangeRatesActions(appUrl?: string, language?: string) {
    return [
      [
        await this.getCallbackButton(
          "MENU_REQUESTS",
          "menu_requests",
          language,
        ),
      ],
      [await this.getInlineWebAppButton("OPEN_MINI_APP", appUrl, language)],
    ];
  }

  async startExchangeOperator(payload: string, language?: string) {
    return [
      [
        await this.getCallbackButton(
          "START_EXCHANGE_OPERATOR",
          `start_exchange:operator:${payload}`,
          language,
        ),
      ],
    ];
  }

  async thaiNamesGenerate(language?: string) {
    return [
      [
        await this.getCallbackButton(
          "THAI_NAMES_GENERATE",
          "thai_names:begin",
          language,
        ),
      ],
    ];
  }

  async thaiNamesDownload(token: string, language?: string) {
    return [
      [
        await this.getCallbackButton(
          "THAI_NAMES_DOWNLOAD",
          `thai_names:download:${token}`,
          language,
        ),
      ],
    ];
  }

  async contactRequestKeyboard(language?: string) {
    const button = await this.getCallbackButton(
      "AUTH_SHARE_CONTACT",
      "share_contact",
      language,
    );

    return {
      keyboard: [[{ text: button.text, request_contact: true }]],
      resize_keyboard: true,
      one_time_keyboard: true,
    };
  }

  async verificationKeyboard(language?: string, urlOverride?: string) {
    const keyboard = [
      [
        await this.getInlineWebAppButton(
          "SUPPORT_KYC_LINK",
          urlOverride,
          language,
        ),
      ],
    ];

    return keyboard;
  }

  async authReturnKeyboard(includeAdminButton = false, language?: string) {
    const keyboard: InlineWebAppButton[][] = [
      [await this.getInlineWebAppButton("OPEN_APP", undefined, language)],
    ];

    if (includeAdminButton) {
      keyboard.push([
        await this.getInlineWebAppButton("OPEN_ADMIN", undefined, language),
      ]);
    }

    return keyboard;
  }

  async goToAdmin(
    language?: string,
    route: AdminRoute = "exchange",
    includeRateEdit = false,
  ) {
    const keyboard: Array<
      Array<InlineWebAppButton | CallbackButton | UrlButton>
    > = [
      [
        await this.getInlineWebAppButton(
          "OPEN_ADMIN",
          this.getAdminPanelRouteUrl(route),
          language,
        ),
      ],
    ];

    if (includeRateEdit) {
      keyboard.push([
        await this.getCallbackButton(
          "ADMIN_SYNC_RATES",
          "admin_rates:sync",
          language,
        ),
      ]);
      keyboard.push([
        await this.getCallbackButton(
          "ADMIN_CHANGE_RATE",
          "admin_rates:menu",
          language,
        ),
      ]);
    }

    return keyboard;
  }

  async adminRateRootMenu(language?: string) {
    return [
      [
        await this.getCallbackButton(
          "ADMIN_RATE_FORMULA_SETTINGS",
          "admin_rates:formulas",
          language,
        ),
      ],
      [
        await this.getCallbackButton(
          "ADMIN_RATE_QR_PROVIDER_SETTINGS",
          "admin_rates:providers",
          language,
        ),
      ],
      [
        await this.getCallbackButton(
          "ADMIN_RATE_SET_PAIR",
          "admin_rates:pairs:1",
          language,
        ),
      ],
    ];
  }

  async adminQrProviderMenu(providers: { admin: string; staff: string }) {
    const label = (
      scope: "admin" | "staff",
      provider: string,
      title: string,
    ) => (providers[scope] === provider ? `✅ ${title}` : title);
    const button = (
      scope: "admin" | "staff",
      provider: string,
      title: string,
    ) => ({
      text: label(scope, provider, title),
      callback_data: `admin_rates:qr-provider:${scope}:${provider}`,
    });

    return [
      [
        button("admin", "CBR", "Админ: SBP"),
        button("staff", "CBR", "Сотрудники: SBP"),
      ],
      [
        button("admin", "RAPIRA", "Админ: Rapira"),
        button("staff", "RAPIRA", "Сотрудники: Rapira"),
      ],
      [
        button("admin", "ARBIPAY", "Админ: ARBIPAY"),
        button("staff", "ARBIPAY", "Сотрудники: ARBIPAY"),
      ],
      [
        button("admin", "TWO_CAN", "Админ: 2can"),
        button("staff", "TWO_CAN", "Сотрудники: 2can"),
      ],
      [
        button("admin", "MULTIFLOW", "Админ: MultiFlow"),
        button("staff", "MULTIFLOW", "Сотрудники: MultiFlow"),
      ],
      [
        button("admin", "DOVERKAPAY", "Админ: DoverkaPay"),
        button("staff", "DOVERKAPAY", "Сотрудники: DoverkaPay"),
      ],
    ];
  }

  async adminRateSettingsMenu(language?: string) {
    return [
      [
        { text: "Формулы: ЦБ", callback_data: "admin_rates:source:CBR" },
        {
          text: "Формулы: Rapira",
          callback_data: "admin_rates:source:RAPIRA",
        },
        {
          text: "Формулы: ABCEX",
          callback_data: "admin_rates:source:ABCEX",
        },
      ],
      [
        {
          text: "Пара RUB/USD: ЦБ",
          callback_data: "admin_rates:pair-source:CBR",
        },
        {
          text: "Пара RUB/USD: Rapira",
          callback_data: "admin_rates:pair-source:RAPIRA",
        },
        {
          text: "Пара RUB/USD: ABCEX",
          callback_data: "admin_rates:pair-source:ABCEX",
        },
      ],
      [
        await this.getCallbackButton(
          "ADMIN_RATE_CBR_COST",
          "admin_rates:edit:cbrCostMarkupPercent",
          language,
        ),
      ],
      [
        await this.getCallbackButton(
          "ADMIN_RATE_RAPIRA_COST",
          "admin_rates:edit:rapiraCostMarkupPercent",
          language,
        ),
      ],
      [
        await this.getCallbackButton(
          "ADMIN_RATE_ABCEX_COST",
          "admin_rates:edit:abcexCostMarkupPercent",
          language,
        ),
      ],
      [
        await this.getCallbackButton(
          "ADMIN_RATE_CBR_MARGIN",
          "admin_rates:edit:cbrMarginPercent",
          language,
        ),
      ],
      [
        await this.getCallbackButton(
          "ADMIN_RATE_RAPIRA_MARGIN",
          "admin_rates:edit:rapiraMarginPercent",
          language,
        ),
      ],
      [
        await this.getCallbackButton(
          "ADMIN_RATE_ABCEX_MARGIN",
          "admin_rates:edit:abcexMarginPercent",
          language,
        ),
      ],
      [
        {
          text: "Пара RUB/USD: ЦБ себестоимость",
          callback_data: "admin_rates:edit:cbrPairCostMarkupPercent",
        },
      ],
      [
        {
          text: "Пара RUB/USD: Rapira себестоимость",
          callback_data: "admin_rates:edit:rapiraPairCostMarkupPercent",
        },
      ],
      [
        {
          text: "Пара RUB/USD: ABCEX себестоимость",
          callback_data: "admin_rates:edit:abcexPairCostMarkupPercent",
        },
      ],
      [
        {
          text: "Пара RUB/USD: ЦБ маржа",
          callback_data: "admin_rates:edit:cbrPairMarginPercent",
        },
      ],
      [
        {
          text: "Пара RUB/USD: Rapira маржа",
          callback_data: "admin_rates:edit:rapiraPairMarginPercent",
        },
      ],
      [
        {
          text: "Пара RUB/USD: ABCEX маржа",
          callback_data: "admin_rates:edit:abcexPairMarginPercent",
        },
      ],
      [
        await this.getCallbackButton(
          "ADMIN_RATE_BINANCE_COST",
          "admin_rates:edit:binanceCostMarkupPercent",
          language,
        ),
      ],
      [
        await this.getCallbackButton(
          "ADMIN_RATE_BINANCE_MARGIN",
          "admin_rates:edit:binanceMarginPercent",
          language,
        ),
      ],
      [
        await this.getCallbackButton(
          "ADMIN_RATE_VEXO_MARGIN",
          "admin_rates:edit:vexoMarginPercent",
          language,
        ),
      ],
      [
        await this.getCallbackButton(
          "ADMIN_RATE_REVERSE_DISCOUNT",
          "admin_rates:edit:reverseDiscountPercent",
          language,
        ),
      ],
      [
        await this.getCallbackButton(
          "ADMIN_RATE_RUB_THB_METHOD_DELTA",
          "admin_rates:edit:rubThbMethodDelta",
          language,
        ),
      ],
      [
        await this.getCallbackButton(
          "ADMIN_RATE_USD_THB_METHOD_DELTA",
          "admin_rates:edit:usdThbMethodDelta",
          language,
        ),
      ],
    ];
  }

  async goToApp(language?: string) {
    return [
      [
        await this.getInlineWebAppButton(
          "OPEN_APP",
          this.getAppUrl(),
          language,
        ),
      ],
    ];
  }

  async goToAppHistory(language?: string) {
    return [
      [
        await this.getInlineWebAppButton(
          "OPEN_APP_HISTORY",
          `${this.getAppUrl()}/history`,
          language,
        ),
      ],
    ];
  }

  async goToAppProfile(language?: string) {
    return [
      [
        await this.getInlineWebAppButton(
          "OPEN_APP_PROFILE",
          `${this.getAppUrl()}/profile`,
          language,
        ),
      ],
    ];
  }

  async goToAppReferral(language?: string) {
    return [
      [
        await this.getInlineWebAppButton(
          "OPEN_APP_REFERRAL",
          `${this.getAppUrl()}/referral`,
          language,
        ),
      ],
    ];
  }

  async supportQuickReplies(
    language?: string,
    userId?: string,
    route: AdminRoute = "exchange",
  ): Promise<CallbackButton[][]> {
    const callbackSuffix = userId ? `:${userId}` : "";

    const keyboard = [
      [
        await this.getCallbackButton(
          "SUPPORT_REPLY_HELLO",
          `support_quick_reply:HELLO${callbackSuffix}`,
          language,
        ),
      ],
      [
        await this.getCallbackButton(
          "SUPPORT_REPLY_CUSTOM_1",
          `support_quick_reply:CUSTOM_1${callbackSuffix}`,
          language,
        ),
      ],
      [
        await this.getCallbackButton(
          "SUPPORT_REPLY_CUSTOM_2",
          `support_quick_reply:CUSTOM_2${callbackSuffix}`,
          language,
        ),
      ],
      [
        await this.getCallbackButton(
          "SUPPORT_REPLY_QR",
          `support_quick_reply:QR${callbackSuffix}`,
          language,
        ),
      ],
      [
        await this.getCallbackButton(
          "SUPPORT_REPLY_KYC",
          `support_quick_reply:KYC${callbackSuffix}`,
          language,
        ),
      ],
      [
        await this.getCallbackButton(
          "SUPPORT_REPLY_WAIT_RECEIPT",
          `support_quick_reply:WAIT_RECEIPT${callbackSuffix}`,
          language,
        ),
      ],
      [
        await this.getCallbackButton(
          "SUPPORT_REPLY_THANKS",
          `support_quick_reply:THANKS${callbackSuffix}`,
          language,
        ),
      ],
      [
        await this.getFarewellCallbackButton(
          "FAREWELL_3",
          "SUPPORT_REPLY_FAREWELL_3",
          "support_quick_reply:FAREWELL_3" + callbackSuffix,
          language,
        ),
      ],
      [
        await this.getCallbackButton(
          "SUPPORT_REPLY_COMPLETE_SILENTLY",
          "support_quick_reply:COMPLETE_SILENTLY" + callbackSuffix,
          language,
        ),
      ],
      [
        await this.getCallbackButton(
          "SUPPORT_REPLY_CANCEL",
          "support_quick_reply:CANCEL" + callbackSuffix,
          language,
        ),
      ],
    ];

    return route === "transactions"
      ? keyboard.filter((row) =>
          row.every(
            (button) =>
              !button.callback_data.startsWith("support_quick_reply:QR") &&
              !button.callback_data.startsWith("support_quick_reply:CANCEL") &&
              !button.callback_data.startsWith(
                "support_quick_reply:COMPLETE_SILENTLY",
              ),
          ),
        )
      : keyboard;
  }

  async adminExchangeActions(
    language?: string,
    userId?: string,
    route: AdminRoute = "exchange",
  ) {
    return [
      ...(await this.supportQuickReplies(language, userId, route)),
      [
        await this.getUrlButton(
          "OPEN_ADMIN",
          this.getAdminBotDeepLink(route),
          language,
        ),
      ],
    ];
  }

  async adminExchangeBotActions(
    language?: string,
    userId?: string,
    route: AdminRoute = "exchange",
  ) {
    return [
      ...(await this.supportQuickReplies(language, userId, route)),
      [
        await this.getInlineWebAppButton(
          "OPEN_ADMIN",
          this.getAdminPanelRouteUrl(route),
          language,
        ),
      ],
    ];
  }

  private async getFarewellCallbackButton(
    messageKey: "FAREWELL_1" | "FAREWELL_2" | "FAREWELL_3",
    buttonKey: TelegramButtonKey,
    callbackData: string,
    language?: string,
  ): Promise<CallbackButton> {
    const fallback = DEFAULT_TELEGRAM_BUTTONS[buttonKey];
    const fallbackText = this.pickLocalizedText(
      fallback,
      this.normalizeLanguage(language),
    );

    return {
      text: (
        await this.telegramMessageService.getTemplateLabel(
          "SUPPORT_QUICK_REPLY_" + messageKey,
          fallbackText,
        )
      ).slice(0, 64),
      callback_data: callbackData,
    };
  }

  private async getCallbackButton(
    key: TelegramButtonKey,
    callbackData: string,
    language?: string,
  ): Promise<CallbackButton> {
    const fallback = DEFAULT_TELEGRAM_BUTTONS[key];
    const button = await this.prisma.telegramButton
      .findUnique({ where: { key } })
      .catch(() => null);
    const normalizedLanguage = this.normalizeLanguage(language);

    return {
      text: this.pickLocalizedText(button || fallback, normalizedLanguage),
      callback_data: callbackData,
    };
  }

  private async getUrlButton(
    key: TelegramButtonKey,
    urlOverride?: string,
    language?: string,
  ): Promise<UrlButton> {
    const fallback = DEFAULT_TELEGRAM_BUTTONS[key];
    const button = await this.prisma.telegramButton
      .findUnique({ where: { key } })
      .catch(() => null);
    const normalizedLanguage = this.normalizeLanguage(language);

    return {
      text: this.pickLocalizedText(button || fallback, normalizedLanguage),
      url: button?.url || urlOverride || fallback.url,
    };
  }

  private async getInlineWebAppButton(
    key: TelegramButtonKey,
    urlOverride?: string,
    language?: string,
  ): Promise<InlineWebAppButton> {
    const fallback = DEFAULT_TELEGRAM_BUTTONS[key];
    const button = await this.prisma.telegramButton
      .findUnique({ where: { key } })
      .catch(() => null);

    const normalizedLanguage = this.normalizeLanguage(language);

    return {
      text: this.pickLocalizedText(button || fallback, normalizedLanguage),
      web_app: {
        url: button?.url || urlOverride || fallback.url,
      },
    };
  }

  private getAdminPanelUrl() {
    return this.getRequiredUrl(
      ["APP_URL_ADMIN_PANEL", "ADMIN_APP_URL", "ADMIN_FRONTEND_URL"],
      "admin panel",
    );
  }

  private getAppUrl() {
    return this.getRequiredUrl(
      ["APP_URL", "FRONTEND_URL", "APP_FRONTEND_URL"],
      "front app",
    );
  }

  private getRequiredUrl(keys: string[], label: string) {
    const value = keys.map((key) => process.env[key]).find(Boolean);

    if (!value) {
      throw new Error(`${keys.join("/")} is not configured for ${label}`);
    }

    return value.replace(/\/$/, "");
  }

  private async getTelegramChannelUrl() {
    return this.getConfiguredUrl(
      "telegramChannelUrl",
      DEFAULT_TELEGRAM_CHANNEL_URL,
    );
  }

  private async getAboutUrl() {
    return this.getConfiguredUrl("aboutUrl", DEFAULT_ABOUT_URL);
  }

  private async getAboutLabel(_language?: string) {
    const config = await this.prisma.diditConfig
      .findUnique({
        where: { id: "default" },
        select: { aboutLabel: true },
      })
      .catch(() => null);

    return (config?.aboutLabel || DEFAULT_ABOUT_LABEL).trim();
  }

  private async getConfiguredUrl(
    field: "telegramChannelUrl" | "aboutUrl",
    fallback: string,
  ) {
    const config = await this.prisma.diditConfig
      .findUnique({
        where: { id: "default" },
        select: { [field]: true },
      })
      .catch(() => null);
    const configured = (
      (config as Record<string, string | null> | null)?.[field] ||
      (field === "telegramChannelUrl"
        ? process.env.TELEGRAM_CHANNEL_URL || process.env.CHANNEL_LINK
        : process.env.ABOUT_URL || process.env.ABOUT_LINK_URL) ||
      fallback
    ).trim();

    return configured.startsWith("@")
      ? "https://t.me/" + configured.slice(1)
      : configured;
  }

  private getAdminPanelRouteUrl(route: AdminRoute) {
    return `${this.getAdminPanelUrl()}/${route}`;
  }

  private getAdminBotDeepLink(route: AdminRoute) {
    const botUsername =
      process.env.BOT_USERNAME || process.env.TELEGRAM_BOT_USERNAME;
    const appShortName =
      process.env.TELEGRAM_ADMIN_WEBAPP_SHORT_NAME ||
      process.env.TELEGRAM_WEBAPP_SHORT_NAME;
    const payload = `admin_${route}`;

    if (!botUsername) {
      return this.getAdminPanelRouteUrl(route);
    }

    if (appShortName) {
      return `https://t.me/${botUsername}/${appShortName}?startapp=${payload}`;
    }

    return `https://t.me/${botUsername}?start=${payload}`;
  }

  private normalizeLanguage(language?: string): TextLanguage {
    const normalizedLanguage = language?.split("-")[0]?.toLowerCase();

    return normalizedLanguage === "en" ||
      normalizedLanguage === "th" ||
      normalizedLanguage === "zh"
      ? normalizedLanguage
      : "ru";
  }

  private pickLocalizedText(
    source: {
      text?: string | null;
      textEn?: string | null;
      textTh?: string | null;
      textZh?: string | null;
    },
    language: TextLanguage,
  ) {
    if (language === "en" && source.textEn) {
      return source.textEn;
    }

    if (language === "th" && source.textTh) {
      return source.textTh;
    }

    if (language === "zh" && source.textZh) {
      return source.textZh;
    }

    return source.text || source.textEn || "";
  }
}
