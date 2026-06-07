import { Injectable } from "@nestjs/common";
import { InjectBot } from "nestjs-telegraf";
import { Markup, Telegraf } from "telegraf";
import { ParseMode } from "telegraf/typings/core/types/typegram";

import { PrismaService } from "../prisma/prisma.service";
import type { InlineKeyboardButton } from "telegraf/types";

@Injectable()
export class TelegramService {
  constructor(
    @InjectBot() private readonly bot: Telegraf,
    private readonly prisma: PrismaService,
  ) {}

  async sendMessageUser(
    userId: string,
    message: string,
    keyboard?: InlineKeyboardButton[][],
  ) {
    const options: {
      reply_markup?: any;
      parse_mode?: ParseMode;
      disable_web_page_preview?: boolean;
    } = {
      parse_mode: "HTML",
      disable_web_page_preview: true,
    };

    if (keyboard) {
      options.reply_markup = Markup.inlineKeyboard(keyboard).reply_markup;
    }

    await this.bot.telegram.sendMessage(userId, message, options);
  }
}
