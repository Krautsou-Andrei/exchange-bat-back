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
      TELEGRAM_BUTTON_CATALOG.map((value) =>
        this.prisma.telegramButton.updateMany({
          where: {
            key: value.key,
            OR: [
              { textEn: null },
              { textTh: null },
              { textZh: null },
              { label: null },
            ],
          },
          data: {
            textEn: value.textEn || value.text,
            textTh: value.textTh || value.text,
            textZh: value.textZh || value.text,
            label: value.label,
            url: value.url,
          },
        }),
      ),
    );

    await this.prisma.telegramButton.updateMany({
      where: { key: "SUPPORT_REPLY_KYC" },
      data: {
        label: "Быстрый ответ: ссылка KYC",
        text: "Отправить ссылку на KYC",
        textEn: "Send KYC link",
        textTh: "ส่งลิงก์ KYC",
        textZh: "发送 KYC 链接",
        url: "",
      },
    });
  }

  async getButtonsList(page = 1, limit = 10, params?: { key?: string }) {
    await this.ensureDefaultButtons();

    const safeLimit = Math.max(limit, 1);
    const skip = Math.max(page - 1, 0) * safeLimit;
    const where = params?.key
      ? { key: { contains: params.key, mode: "insensitive" as const } }
      : {};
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
  ) {
    const resolvedAppUrl = appUrl || this.getAppUrl();
    const keyboard: Array<
      Array<InlineWebAppButton | CallbackButton | UrlButton>
    > = [
      [
        {
          text: await this.telegramMessageService.menuButton(
            "LANGUAGE",
            language,
          ),
          callback_data: "menu_language",
        },
        {
          text: await this.telegramMessageService.menuButton(
            "EXCHANGE_RATE",
            language,
          ),
          callback_data: "menu_exchange_rate",
        },
      ],
      [
        {
          text: await this.telegramMessageService.menuButton(
            "REQUESTS",
            language,
          ),
          callback_data: "menu_requests",
        },
      ],
      [
        {
          text: await this.getAboutLabel(language),
          url: await this.getAboutUrl(),
        },
      ],
      [
        await this.getInlineWebAppButton(
          "OPEN_MINI_APP",
          resolvedAppUrl,
          language,
        ),
      ],
    ];

    if (includeAdminButton) {
      keyboard.push([
        await this.getInlineWebAppButton("OPEN_ADMIN", undefined, language),
      ]);
    }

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

  async goToAdmin(language?: string, route: AdminRoute = "exchange") {
    return [
      [
        await this.getInlineWebAppButton(
          "OPEN_ADMIN",
          this.getAdminPanelRouteUrl(route),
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
  ): Promise<CallbackButton[][]> {
    const callbackSuffix = userId ? `:${userId}` : "";

    return [
      [
        await this.getCallbackButton(
          "SUPPORT_REPLY_HELLO",
          `support_quick_reply:HELLO${callbackSuffix}`,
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
    ];
  }

  async adminExchangeActions(
    language?: string,
    userId?: string,
    route: AdminRoute = "exchange",
  ) {
    return [
      ...(await this.supportQuickReplies(language, userId)),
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
      ...(await this.supportQuickReplies(language, userId)),
      [
        await this.getInlineWebAppButton(
          "OPEN_ADMIN",
          this.getAdminPanelRouteUrl(route),
          language,
        ),
      ],
    ];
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
      url: urlOverride || button?.url || fallback.url,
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
        url: urlOverride || button?.url || fallback.url,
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
    return this.getConfiguredUrl("telegramChannelUrl", DEFAULT_TELEGRAM_CHANNEL_URL);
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
    const configured =
      ((config as Record<string, string | null> | null)?.[field] ||
        (field === "telegramChannelUrl"
          ? process.env.TELEGRAM_CHANNEL_URL || process.env.CHANNEL_LINK
          : process.env.ABOUT_URL || process.env.ABOUT_LINK_URL) ||
        fallback)
        .trim();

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
