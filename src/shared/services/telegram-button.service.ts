import { Injectable } from "@nestjs/common";
import { PrismaService } from "src/prisma/prisma.service";
import { DEFAULT_TELEGRAM_BUTTONS } from "src/shared/constants/telegram-buttons";

type TelegramButtonKey = keyof typeof DEFAULT_TELEGRAM_BUTTONS;
type InlineWebAppButton = {
  text: string;
  web_app: {
    url: string;
  };
};

@Injectable()
export class TelegramButtonService {
  constructor(private readonly prisma: PrismaService) {}

  async ensureDefaultButtons() {
    await this.prisma.telegramButton.createMany({
      data: Object.entries(DEFAULT_TELEGRAM_BUTTONS).map(([key, value]) => ({
        key,
        text: value.text,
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
    url: string;
    label?: string;
  }) {
    return this.prisma.telegramButton.create({ data: dto });
  }

  async updateButton(
    key: string,
    dto: { text: string; url: string; label?: string },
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

  async mainMenu(appUrl?: string, includeAdminButton = false) {
    const keyboard: Array<Array<InlineWebAppButton | Record<string, string>>> =
      [
        [
          {
            text: "Курс валют",
            callback_data: "menu_exchange_rate",
          },
          {
            text: "О нас",
            callback_data: "menu_about",
          },
        ],
        [await this.getInlineWebAppButton("OPEN_MINI_APP", appUrl)],
        [await this.getInlineWebAppButton("OPEN_APP_TRANSACTIONS")],
        [
          {
            text: "Рус / EN",
            callback_data: "menu_language",
          },
          {
            text: "Рефка",
            callback_data: "menu_referral",
          },
        ],
        [
          {
            text: "Мои заявки",
            callback_data: "menu_requests",
          },
        ],
      ];

    if (includeAdminButton) {
      keyboard.push([await this.getInlineWebAppButton("OPEN_ADMIN")]);
    }

    return keyboard;
  }

  async authReturnKeyboard(includeAdminButton = false) {
    const keyboard: InlineWebAppButton[][] = [
      [await this.getInlineWebAppButton("OPEN_APP")],
    ];

    if (includeAdminButton) {
      keyboard.push([await this.getInlineWebAppButton("OPEN_ADMIN")]);
    }

    return keyboard;
  }

  async goToAdmin() {
    return [[await this.getInlineWebAppButton("OPEN_ADMIN")]];
  }

  async goToApp() {
    return [[await this.getInlineWebAppButton("OPEN_APP")]];
  }

  async goToAppHistory() {
    return [[await this.getInlineWebAppButton("OPEN_APP_HISTORY")]];
  }

  async goToAppProfile() {
    return [[await this.getInlineWebAppButton("OPEN_APP_PROFILE")]];
  }

  async goToAppReferral() {
    return [[await this.getInlineWebAppButton("OPEN_APP_REFERRAL")]];
  }

  private async getInlineWebAppButton(
    key: TelegramButtonKey,
    urlOverride?: string,
  ): Promise<InlineWebAppButton> {
    const fallback = DEFAULT_TELEGRAM_BUTTONS[key];
    const button = await this.prisma.telegramButton
      .findUnique({ where: { key } })
      .catch(() => null);

    return {
      text: button?.text || fallback.text,
      web_app: {
        url: urlOverride || button?.url || fallback.url,
      },
    };
  }
}
