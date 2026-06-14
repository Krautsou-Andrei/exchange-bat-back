import { Injectable } from "@nestjs/common";
import { PrismaService } from "src/prisma/prisma.service";
import { DEFAULT_TELEGRAM_BUTTONS } from "src/shared/constants/telegram-buttons";
import { TelegramMessageService } from "./telegram-message.service";

type TelegramButtonKey = keyof typeof DEFAULT_TELEGRAM_BUTTONS;
type InlineWebAppButton = {
  text: string;
  web_app: {
    url: string;
  };
};

@Injectable()
export class TelegramButtonService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly telegramMessageService: TelegramMessageService,
  ) {}

  async ensureDefaultButtons() {
    await this.prisma.telegramButton.createMany({
      data: Object.entries(DEFAULT_TELEGRAM_BUTTONS).map(([key, value]) => ({
        key,
        text: value.text,
        textEn: value.textEn || value.text,
        url: value.url,
        label: value.label,
      })),
      skipDuplicates: true,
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
    url: string;
    label?: string;
  }) {
    return this.prisma.telegramButton.create({ data: dto });
  }

  async updateButton(
    key: string,
    dto: { text: string; textEn?: string; url: string; label?: string },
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
    const keyboard: Array<Array<InlineWebAppButton | Record<string, string>>> =
      [
        [
          {
            text: await this.telegramMessageService.menuButton(
              "EXCHANGE_RATE",
              language,
            ),
            callback_data: "menu_exchange_rate",
          },
          {
            text: await this.telegramMessageService.menuButton(
              "ABOUT",
              language,
            ),
            callback_data: "menu_about",
          },
        ],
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
              "REFERRAL",
              language,
            ),
            callback_data: "menu_referral",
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
        [await this.getInlineWebAppButton("OPEN_MINI_APP", appUrl, language)],
        [
          await this.getInlineWebAppButton(
            "OPEN_APP_TRANSACTIONS",
            undefined,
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

  async goToAdmin(language?: string) {
    return [
      [await this.getInlineWebAppButton("OPEN_ADMIN", undefined, language)],
    ];
  }

  async goToApp(language?: string) {
    return [
      [await this.getInlineWebAppButton("OPEN_APP", undefined, language)],
    ];
  }

  async goToAppHistory(language?: string) {
    return [
      [
        await this.getInlineWebAppButton(
          "OPEN_APP_HISTORY",
          undefined,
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
          undefined,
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
          undefined,
          language,
        ),
      ],
    ];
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

    return {
      text:
        language === "en"
          ? button?.textEn || fallback.textEn || button?.text || fallback.text
          : button?.text || fallback.text,
      web_app: {
        url: urlOverride || button?.url || fallback.url,
      },
    };
  }
}
