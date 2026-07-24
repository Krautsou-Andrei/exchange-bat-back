import { Injectable } from "@nestjs/common";
import { TelegramBot, TELEGRAM_BOT_FUNCTIONALITY } from "@prisma/client";
import { Context, Markup } from "telegraf";
import { randomUUID } from "crypto";
import { ThaiNameGenerator } from "src/shared/lib/thai-name-generator";
import { TelegramButtonService } from "src/shared/services/telegram-button.service";
import { TelegramMessageService } from "src/shared/services/telegram-message.service";

@Injectable()
export class TelegramThaiNamesService {
  private readonly generator = new ThaiNameGenerator();
  private readonly files = new Map<
    string,
    { buffer: Buffer; filename: string; expiresAt: number }
  >();

  constructor(
    private readonly telegramButtonService: TelegramButtonService,
    private readonly telegramMessageService: TelegramMessageService,
  ) {}

  async keyboard(config: TelegramBot) {
    return config.functionality === TELEGRAM_BOT_FUNCTIONALITY.THAI_NAMES
      ? Markup.inlineKeyboard(await this.telegramButtonService.thaiNamesGenerate())
      : undefined;
  }

  async begin(config: TelegramBot, ctx: Context, setState: () => void) {
    setState();
    await ctx.reply(
      await this.telegramMessageService.renderTemplate(
        "THAI_NAMES_ENTER_COUNT",
      ),
    );
  }

  async generate(config: TelegramBot, ctx: Context, value: string) {
    const count = Number(value.replace(",", "."));
    if (!Number.isInteger(count) || count < 1 || count > 1000) {
      await ctx.reply(
        await this.telegramMessageService.renderTemplate(
          "THAI_NAMES_INVALID_COUNT",
        ),
      );
      return false;
    }
    const rows = this.generator.generate(count);
    const buffer = this.generator.toExcelBuffer(rows);
    const token = randomUUID();
    this.files.set(token, {
      buffer,
      filename: `thai-names-${new Date().toISOString().slice(0, 10)}-${count}.xls`,
      expiresAt: Date.now() + 15 * 60 * 1000,
    });

    await ctx.reply(
      await this.telegramMessageService.renderTemplate("THAI_NAMES_READY", {
        count,
      }),
      Markup.inlineKeyboard(
        await this.telegramButtonService.thaiNamesDownload(token),
      ),
    );
    return true;
  }

  async download(ctx: Context) {
    const data = (ctx.callbackQuery as { data?: string }).data || "";
    const token = data.replace("thai_names:download:", "");
    const file = this.files.get(token);
    if (!file || file.expiresAt < Date.now()) {
      this.files.delete(token);
      await ctx.answerCbQuery(
        await this.telegramMessageService.renderTemplate(
          "THAI_NAMES_FILE_EXPIRED",
        ),
        { show_alert: true },
      );
      return;
    }
    await ctx.answerCbQuery();
    await ctx.replyWithDocument({
      source: file.buffer,
      filename: file.filename,
    });
  }
}
