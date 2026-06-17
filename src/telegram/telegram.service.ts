import { Injectable } from "@nestjs/common";
import axios from "axios";
import { InjectBot } from "nestjs-telegraf";
import { Markup, Telegraf } from "telegraf";

import { PrismaService } from "../prisma/prisma.service";
import type { InlineKeyboardButton, ParseMode } from "telegraf/types";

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

    return this.bot.telegram.sendMessage(userId, message, options);
  }

  async sendPhotoUser(
    userId: string,
    photoUrl: string,
    caption?: string,
    keyboard?: InlineKeyboardButton[][],
    cookie?: string,
  ) {
    const options: {
      caption?: string;
      reply_markup?: any;
      parse_mode?: ParseMode;
    } = {
      caption,
      parse_mode: "HTML",
    };

    if (keyboard) {
      options.reply_markup = Markup.inlineKeyboard(keyboard).reply_markup;
    }

    return this.bot.telegram.sendPhoto(
      this.normalizeTelegramChatId(userId),
      await this.getPhotoInput(photoUrl, cookie),
      options,
    );
  }

  async sendPhotoBufferUser(
    userId: string,
    file: { buffer: Buffer; filename: string },
    caption?: string,
    keyboard?: InlineKeyboardButton[][],
  ) {
    const options: {
      caption?: string;
      reply_markup?: any;
      parse_mode?: ParseMode;
    } = {
      caption,
      parse_mode: "HTML",
    };

    if (keyboard) {
      options.reply_markup = Markup.inlineKeyboard(keyboard).reply_markup;
    }

    return this.bot.telegram.sendPhoto(
      this.normalizeTelegramChatId(userId),
      { source: file.buffer, filename: file.filename },
      options,
    );
  }

  async createForumTopic(chatId: string, name: string) {
    return this.bot.telegram.createForumTopic(
      this.normalizeTelegramGroupChatId(chatId),
      name,
    );
  }

  async sendMessageToThread(
    chatId: string,
    messageThreadId: number,
    message: string,
    keyboard?: InlineKeyboardButton[][],
  ) {
    const options: {
      message_thread_id: number;
      parse_mode: ParseMode;
      disable_web_page_preview: boolean;
      reply_markup?: any;
    } = {
      message_thread_id: messageThreadId,
      parse_mode: "HTML",
      disable_web_page_preview: true,
    };

    if (keyboard) {
      options.reply_markup = Markup.inlineKeyboard(keyboard).reply_markup;
    }

    return this.bot.telegram.sendMessage(
      this.normalizeTelegramGroupChatId(chatId),
      message,
      options as any,
    );
  }

  async sendPhotoToThread(
    chatId: string,
    messageThreadId: number,
    photoUrl: string,
    caption?: string,
    cookie?: string,
  ) {
    return this.bot.telegram.sendPhoto(
      this.normalizeTelegramGroupChatId(chatId),
      await this.getPhotoInput(photoUrl, cookie),
      {
        message_thread_id: messageThreadId,
        caption,
        parse_mode: "HTML",
      } as any,
    );
  }

  async sendPhotoBufferToThread(
    chatId: string,
    messageThreadId: number,
    file: { buffer: Buffer; filename: string },
    caption?: string,
  ) {
    return this.bot.telegram.sendPhoto(
      this.normalizeTelegramGroupChatId(chatId),
      { source: file.buffer, filename: file.filename },
      {
        message_thread_id: messageThreadId,
        caption,
        parse_mode: "HTML",
      } as any,
    );
  }

  async getFileBuffer(fileId: string) {
    const link = await this.bot.telegram.getFileLink(fileId);
    const response = await axios.get<ArrayBuffer>(link.href, {
      responseType: "arraybuffer",
      timeout: 15000,
      headers: { Accept: "image/*,*/*" },
    });

    return {
      buffer: Buffer.from(response.data),
      contentType:
        typeof response.headers["content-type"] === "string"
          ? response.headers["content-type"]
          : "image/jpeg",
      filename: this.getFilename(link.href) || "support-image.jpg",
    };
  }

  async copyMessage(
    targetChatId: string,
    sourceChatId: string | number,
    messageId: number,
    messageThreadId?: number,
  ) {
    const options = messageThreadId
      ? { message_thread_id: messageThreadId }
      : {};
    const target = messageThreadId
      ? this.normalizeTelegramGroupChatId(targetChatId)
      : this.normalizeTelegramChatId(targetChatId);

    return this.bot.telegram.copyMessage(
      target,
      sourceChatId,
      messageId,
      options as any,
    );
  }

  normalizeTelegramChatId(chatId: string) {
    return chatId
      .trim()
      .replace(/^['"]+|['"]+$/g, "")
      .replace(/\s/g, "");
  }

  normalizeTelegramGroupChatId(chatId: string) {
    const normalized = chatId
      .trim()
      .replace(/^['"]+|['"]+$/g, "")
      .replace(/\s/g, "");

    if (/^\d{10,}$/.test(normalized)) {
      return `-100${normalized}`;
    }

    return normalized;
  }

  private async getPhotoInput(photoUrl: string, cookie?: string) {
    if (!cookie) {
      return photoUrl;
    }

    const response = await axios.get<ArrayBuffer>(photoUrl, {
      responseType: "arraybuffer",
      timeout: 15000,
      headers: {
        Cookie: cookie,
        Accept: "image/*,*/*",
      },
    });

    return {
      source: Buffer.from(response.data),
      filename: this.getFilename(photoUrl),
    };
  }

  private getFilename(url: string) {
    try {
      return new URL(url).pathname.split("/").pop() || "qr.jpg";
    } catch {
      return "qr.jpg";
    }
  }
}
