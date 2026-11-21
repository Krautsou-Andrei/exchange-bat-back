/* eslint-disable no-console */
import { Injectable } from "@nestjs/common";
import axios from "axios";
import { InjectBot } from "nestjs-telegraf";
import { Markup, Telegraf } from "telegraf";

import { PrismaService } from "../prisma/prisma.service";
import type { InlineKeyboardButton, ParseMode } from "telegraf/types";
import {
  getFilename,
  getPhotoInput,
  getTelegramErrorSummary,
  getTelegramRetryAfterMs,
  isRetryableTelegramError,
  normalizeTelegramChatId,
  normalizeTelegramGroupChatId,
  sleep,
} from "./utils/telegram-service.utils";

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

    return this.withTelegramRetry(() =>
      this.bot.telegram.sendMessage(userId, message, options),
    );
  }

  async sendMessageToChannel(chatId: string, message: string) {
    return this.withTelegramRetry(() =>
      this.bot.telegram.sendMessage(
        this.normalizeTelegramGroupChatId(chatId),
        message,
        { parse_mode: "HTML" },
      ),
    );
  }

  async editChannelMessage(chatId: string, messageId: number, message: string) {
    return this.withTelegramRetry(() =>
      this.bot.telegram.editMessageText(
        this.normalizeTelegramGroupChatId(chatId),
        messageId,
        undefined,
        message,
        { parse_mode: "HTML" },
      ),
    );
  }

  async editMessage(
    chatId: string,
    messageId: number,
    message: string,
    keyboard?: InlineKeyboardButton[][],
  ) {
    return this.withTelegramRetry(() =>
      this.bot.telegram.editMessageText(
        this.normalizeTelegramGroupChatId(chatId),
        messageId,
        undefined,
        message,
        {
          parse_mode: "HTML",
          ...(keyboard
            ? { reply_markup: Markup.inlineKeyboard(keyboard).reply_markup }
            : { reply_markup: { inline_keyboard: [] } }),
        },
      ),
    );
  }

  async sendDocumentUser(
    userId: string,
    file: { buffer: Buffer; filename: string },
    caption?: string,
  ) {
    return this.withTelegramRetry(() =>
      this.bot.telegram.sendDocument(
        this.normalizeTelegramChatId(userId),
        { source: file.buffer, filename: file.filename },
        { caption, parse_mode: "HTML" },
      ),
    );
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

    const photoInput = await this.getPhotoInput(photoUrl, cookie);

    return this.bot.telegram.sendPhoto(
      this.normalizeTelegramChatId(userId),
      photoInput,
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

    return this.withTelegramRetry(() =>
      this.bot.telegram.sendPhoto(
        this.normalizeTelegramChatId(userId),
        { source: file.buffer, filename: file.filename },
        options,
      ),
    );
  }

  async createForumTopic(chatId: string, name: string) {
    return this.withTelegramRetry(() =>
      this.bot.telegram.createForumTopic(
        this.normalizeTelegramGroupChatId(chatId),
        name,
      ),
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

    return this.withTelegramRetry(() =>
      this.bot.telegram.sendMessage(
        this.normalizeTelegramGroupChatId(chatId),
        message,
        options as any,
      ),
    );
  }

  async sendPhotoToThread(
    chatId: string,
    messageThreadId: number,
    photoUrl: string,
    caption?: string,
    cookie?: string,
  ) {
    const photoInput = await this.getPhotoInput(photoUrl, cookie);

    return this.withTelegramRetry(() =>
      this.bot.telegram.sendPhoto(
        this.normalizeTelegramGroupChatId(chatId),
        photoInput,
        {
          message_thread_id: messageThreadId,
          caption,
          parse_mode: "HTML",
        } as any,
      ),
    );
  }

  async sendPhotoBufferToThread(
    chatId: string,
    messageThreadId: number,
    file: { buffer: Buffer; filename: string },
    caption?: string,
  ) {
    return this.withTelegramRetry(() =>
      this.bot.telegram.sendPhoto(
        this.normalizeTelegramGroupChatId(chatId),
        { source: file.buffer, filename: file.filename },
        {
          message_thread_id: messageThreadId,
          caption,
          parse_mode: "HTML",
        } as any,
      ),
    );
  }

  async getFileBuffer(fileId: string) {
    const link = await this.withTelegramRetry(() =>
      this.bot.telegram.getFileLink(fileId),
    );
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

    return this.withTelegramRetry(() =>
      this.bot.telegram.copyMessage(
        target,
        sourceChatId,
        messageId,
        options as any,
      ),
    );
  }

  normalizeTelegramChatId(chatId: string) {
    return normalizeTelegramChatId(chatId);
  }

  normalizeTelegramGroupChatId(chatId: string) {
    return normalizeTelegramGroupChatId(chatId);
  }

  private async getPhotoInput(photoUrl: string, cookie?: string) {
    return getPhotoInput(photoUrl, cookie);
  }

  private getFilename(url: string) {
    return getFilename(url);
  }

  private async withTelegramRetry<T>(request: () => Promise<T>) {
    const maxAttempts = 3;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        return await request();
      } catch (error) {
        if (attempt >= maxAttempts || !isRetryableTelegramError(error)) {
          throw error;
        }

        const retryAfter = getTelegramRetryAfterMs(error);
        const delayMs = retryAfter || 500 * attempt;

        console.warn(
          `Telegram request failed, retry ${attempt}/${maxAttempts - 1} in ${delayMs}ms`,
          getTelegramErrorSummary(error),
        );
        await sleep(delayMs);
      }
    }

    return request();
  }
}
