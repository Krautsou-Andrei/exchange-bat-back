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

    return this.withTelegramRetry(() =>
      this.bot.telegram.sendMessage(userId, message, options),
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

    return this.withTelegramRetry(() =>
      this.bot.telegram.sendPhoto(
        this.normalizeTelegramChatId(userId),
        photoInput,
        options,
      ),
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

  private async withTelegramRetry<T>(request: () => Promise<T>) {
    const maxAttempts = 3;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        return await request();
      } catch (error) {
        if (attempt >= maxAttempts || !this.isRetryableTelegramError(error)) {
          throw error;
        }

        const retryAfter = this.getTelegramRetryAfterMs(error);
        const delayMs = retryAfter || 500 * attempt;

        console.warn(
          `Telegram request failed, retry ${attempt}/${maxAttempts - 1} in ${delayMs}ms`,
          this.getTelegramErrorSummary(error),
        );
        await this.sleep(delayMs);
      }
    }

    return request();
  }

  private isRetryableTelegramError(error: unknown) {
    const code = this.getErrorCode(error);
    const status = this.getTelegramStatus(error);

    return (
      status === 429 ||
      status === 500 ||
      status === 502 ||
      status === 503 ||
      status === 504 ||
      [
        "ECONNRESET",
        "ETIMEDOUT",
        "ECONNREFUSED",
        "EAI_AGAIN",
        "ENOTFOUND",
        "EPIPE",
      ].includes(code || "") ||
      this.getTelegramErrorMessage(error).toLowerCase().includes("socket hang up")
    );
  }

  private getTelegramRetryAfterMs(error: unknown) {
    const retryAfter =
      (error as any)?.parameters?.retry_after ||
      (error as any)?.response?.parameters?.retry_after;

    return Number(retryAfter) > 0 ? Number(retryAfter) * 1000 : 0;
  }

  private getTelegramStatus(error: unknown) {
    return (error as any)?.status || (error as any)?.response?.statusCode;
  }

  private getErrorCode(error: unknown) {
    return (error as any)?.code || (error as any)?.errno;
  }

  private getTelegramErrorMessage(error: unknown) {
    return error instanceof Error ? error.message : String(error);
  }

  private getTelegramErrorSummary(error: unknown) {
    return {
      code: this.getErrorCode(error),
      status: this.getTelegramStatus(error),
      message: this.getTelegramErrorMessage(error),
    };
  }

  private sleep(ms: number) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
