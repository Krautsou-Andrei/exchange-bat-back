import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { User } from "@prisma/client";
import type { InlineKeyboardButton } from "telegraf/types";
import axios from "axios";

import { PrismaService } from "src/prisma/prisma.service";
import { TelegramService } from "src/telegram/telegram.service";

import { SendSupportMessageDto } from "./dto/send-support-message.dto";
import {
  SUPPORT_CHAT_LIMITS,
  SUPPORT_CHAT_TEXT,
  SUPPORT_MESSAGE_SOURCE,
} from "./support-chat.constants";
import { SupportChatGateway } from "./support-chat.gateway";

@Injectable()
export class SupportChatService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly telegramService: TelegramService,
    private readonly supportChatGateway: SupportChatGateway,
  ) {}

  async getMessages(userId: string, before?: string) {
    await this.assertUser(userId);
    const beforeDate = before ? new Date(before) : undefined;

    if (before && Number.isNaN(beforeDate?.getTime())) {
      throw new BadRequestException("Invalid before cursor");
    }

    const where = {
      userId,
      ...(beforeDate ? { createdAt: { lt: beforeDate } } : {}),
    };
    const messages = await this.prisma.supportMessage.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: SUPPORT_CHAT_LIMITS.HISTORY_LIMIT,
    });
    const oldestMessage = messages[messages.length - 1];
    const hasMore = oldestMessage
      ? Boolean(
          await this.prisma.supportMessage.findFirst({
            where: {
              userId,
              createdAt: { lt: oldestMessage.createdAt },
            },
            select: { id: true },
          }),
        )
      : false;

    return {
      data: messages.reverse(),
      hasMore,
      nextBefore: oldestMessage?.createdAt.toISOString() || null,
    };
  }

  async markAdminMessagesRead(userId: string) {
    await this.assertUser(userId);

    await this.prisma.supportMessage.updateMany({
      where: {
        userId,
        source: SUPPORT_MESSAGE_SOURCE.ADMIN,
        readAt: null,
      },
      data: { readAt: new Date() },
    });

    return { success: true };
  }

  async sendMessage(
    userId: string,
    dto: SendSupportMessageDto,
    file?: Express.Multer.File,
  ) {
    const user = await this.assertUser(userId);

    if (!user.telegramId) {
      throw new BadRequestException(SUPPORT_CHAT_TEXT.ERRORS.NO_TELEGRAM_ID);
    }

    const text = dto.text?.trim() || "";
    const topic = await this.getOrCreateTopic(user);
    const attachmentUrl = file
      ? await this.sendAttachmentToTelegram(user.telegramId, topic, file)
      : "";
    const messageText = [text, attachmentUrl].filter(Boolean).join("\n");

    if (!messageText) {
      throw new BadRequestException(SUPPORT_CHAT_TEXT.ERRORS.EMPTY_MESSAGE);
    }

    const transactionId = text ? dto.transactionId : undefined;
    const messageToTelegram = [
      `<b>${SUPPORT_CHAT_TEXT.TELEGRAM.MINI_APP_MESSAGE_TITLE}</b>`,
      transactionId
        ? `<b>${SUPPORT_CHAT_TEXT.TELEGRAM.TRANSACTION_LABEL}:</b> <code>${escapeHtml(transactionId)}</code>`
        : null,
      "",
      escapeHtml(messageText),
    ]
      .filter(Boolean)
      .join("\n");

    const sentMessage = await this.telegramService.sendMessageToThread(
      topic.adminChatId,
      topic.messageThreadId,
      messageToTelegram,
    );
    await this.telegramService
      .sendMessageUser(
        user.telegramId,
        `<b>${escapeHtml(messageText)}</b>`,
      )
      .catch((error) => {
        console.error("Failed to send support message echo to user", error);
      });

    const message = await this.prisma.supportMessage.create({
      data: {
        userId: user.id,
        telegramId: user.telegramId,
        text: messageText,
        source: SUPPORT_MESSAGE_SOURCE.USER,
        transactionId,
        telegramMessageId: sentMessage.message_id,
        adminChatId: topic.adminChatId,
        messageThreadId: topic.messageThreadId,
      },
    });

    this.supportChatGateway.emitSupportMessage(user.id, message);

    return { data: message };
  }

  async proxyImage(userId: string, url: string) {
    await this.assertUser(userId);

    const imageUrl = this.assertHttpUrl(url);
    const telegramFileId = this.getTelegramFileIdFromUrl(imageUrl);

    if (telegramFileId) {
      return this.telegramService.getFileBuffer(telegramFileId);
    }

    const cookie = await this.findProviderCookieForUrl(userId, imageUrl);
    const response = await axios.get<ArrayBuffer>(imageUrl, {
      responseType: "arraybuffer",
      timeout: 15000,
      headers: {
        Accept: "image/*,*/*",
        ...(cookie ? { Cookie: cookie } : {}),
      },
    });

    return {
      buffer: Buffer.from(response.data),
      contentType:
        typeof response.headers["content-type"] === "string"
          ? response.headers["content-type"]
          : "image/jpeg",
    };
  }

  async proxyTelegramFile(fileId: string) {
    if (!fileId) {
      throw new BadRequestException("Telegram file id is required");
    }

    return this.telegramService.getFileBuffer(fileId);
  }

  async saveAdminTopicMessage(params: {
    adminChatId: string;
    messageThreadId: number;
    telegramMessageId: number;
    text: string;
  }) {
    const topic = await this.prisma.userSupportTopic.findFirst({
      where: {
        adminChatId: params.adminChatId,
        messageThreadId: params.messageThreadId,
      },
    });

    if (!topic || !params.text.trim()) {
      return null;
    }

    const message = await this.prisma.supportMessage.create({
      data: {
        userId: topic.userId,
        telegramId: topic.telegramId,
        text: params.text.trim(),
        source: SUPPORT_MESSAGE_SOURCE.ADMIN,
        telegramMessageId: params.telegramMessageId,
        adminChatId: params.adminChatId,
        messageThreadId: params.messageThreadId,
      },
    });

    this.supportChatGateway.emitSupportMessage(topic.userId, message);

    return message;
  }

  async sendAdminQuickReply(
    userId: string,
    text: string,
    keyboard?: InlineKeyboardButton[][],
  ) {
    const user = await this.assertUser(userId);

    if (!user.telegramId) {
      throw new BadRequestException(SUPPORT_CHAT_TEXT.ERRORS.NO_TELEGRAM_ID);
    }

    const topic = await this.getOrCreateTopic(user);
    const sentThreadMessage = await this.telegramService.sendMessageToThread(
      topic.adminChatId,
      topic.messageThreadId,
      text,
    );

    await this.telegramService.sendMessageUser(user.telegramId, text, keyboard);

    const message = await this.prisma.supportMessage.create({
      data: {
        userId: user.id,
        telegramId: user.telegramId,
        text,
        source: SUPPORT_MESSAGE_SOURCE.ADMIN,
        telegramMessageId: sentThreadMessage.message_id,
        adminChatId: topic.adminChatId,
        messageThreadId: topic.messageThreadId,
      },
    });

    this.supportChatGateway.emitSupportMessage(user.id, message);

    return { data: message };
  }

  private async getOrCreateTopic(
    user: Pick<
      User,
      "id" | "telegramId" | "username" | "firstName" | "lastName"
    >,
  ) {
    const adminChatId = process.env.TELEGRAM_ADMIN_CHAT_ID
      ? this.telegramService.normalizeTelegramGroupChatId(
          process.env.TELEGRAM_ADMIN_CHAT_ID,
        )
      : "";

    if (!adminChatId) {
      throw new BadRequestException(SUPPORT_CHAT_TEXT.ERRORS.NO_ADMIN_CHAT_ID);
    }

    const existingTopic = await this.prisma.userSupportTopic.findFirst({
      where: { userId: user.id, adminChatId },
      orderBy: { createdAt: "desc" },
    });

    if (existingTopic) {
      return existingTopic;
    }

    const forumTopic = await this.telegramService.createForumTopic(
      adminChatId,
      this.formatTopicName(user),
    );

    return this.prisma.userSupportTopic.create({
      data: {
        userId: user.id,
        telegramId: user.telegramId!,
        adminChatId,
        messageThreadId: forumTopic.message_thread_id,
      },
    });
  }

  private formatTopicName(user: {
    firstName?: string | null;
    lastName?: string | null;
    username?: string | null;
    telegramId?: string | null;
    id: string;
  }) {
    const fullName = [user.firstName, user.lastName].filter(Boolean).join(" ");
    const fallback = user.username
      ? `@${user.username}`
      : user.telegramId || user.id;

    return (fullName || fallback).slice(0, 128);
  }

  private async assertUser(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
    });

    if (!user) {
      throw new NotFoundException(SUPPORT_CHAT_TEXT.ERRORS.USER_NOT_FOUND);
    }

    return user;
  }

  private async sendAttachmentToTelegram(
    telegramId: string,
    topic: { adminChatId: string; messageThreadId: number },
    file: Express.Multer.File,
  ) {
    this.assertImageAttachment(file);

    const filename = file.originalname || "support-image.jpg";
    const sentThreadPhoto = await this.telegramService.sendPhotoBufferToThread(
      topic.adminChatId,
      topic.messageThreadId,
      { buffer: file.buffer, filename },
    );

    await this.telegramService
      .sendPhotoBufferUser(telegramId, { buffer: file.buffer, filename })
      .catch((error) => {
        console.error("Failed to send support attachment echo to user", error);
      });

    const fileId = this.getLargestPhotoFileId(sentThreadPhoto);

    if (!fileId) {
      throw new BadRequestException("Telegram did not return image file id");
    }

    return this.getTelegramFileProxyUrl(fileId, filename);
  }

  private assertImageAttachment(file: Express.Multer.File) {
    if (!["image/jpeg", "image/jpg", "image/png"].includes(file.mimetype)) {
      throw new BadRequestException("Only jpg, jpeg and png images are allowed");
    }
  }

  private getLargestPhotoFileId(message: any) {
    const photos = Array.isArray(message?.photo) ? message.photo : [];
    const largestPhoto = photos
      .filter((photo: any) => typeof photo?.file_id === "string")
      .sort((first: any, second: any) => {
        const firstSize = Number(first.file_size || 0);
        const secondSize = Number(second.file_size || 0);

        return secondSize - firstSize;
      })[0];

    return largestPhoto?.file_id as string | undefined;
  }

  getSafeImageFilename(filename?: string | null, fallback?: string) {
    const source = filename || fallback || "support-image.jpg";
    const sanitized = source
      .replace(/[\\/:*?"<>|]+/g, "-")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 120);
    const withExtension = /\.(jpe?g|png)$/i.test(sanitized)
      ? sanitized
      : `${sanitized || "support-image"}.jpg`;

    return withExtension.replace(/"/g, "");
  }

  private getTelegramFileProxyUrl(fileId: string, filename?: string) {
    const publicApiUrl = (
      process.env.PUBLIC_API_URL ||
      process.env.APP_URL_API ||
      ""
    ).replace(/\/$/, "");

    if (!publicApiUrl) {
      throw new BadRequestException("PUBLIC_API_URL is not configured");
    }

    const url = new URL(`${publicApiUrl}/api/support-chat/telegram-file`);
    url.searchParams.set("fileId", fileId);
    url.searchParams.set("filename", this.getSafeImageFilename(filename));

    return url.toString();
  }

  private getTelegramFileIdFromUrl(url: string) {
    const parsedUrl = new URL(url);

    if (!parsedUrl.pathname.includes("/support-chat/telegram-file")) {
      return undefined;
    }

    return parsedUrl.searchParams.get("fileId") || undefined;
  }

  private assertHttpUrl(url: string) {
    try {
      const parsedUrl = new URL(url);

      if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
        throw new Error();
      }

      return parsedUrl.toString();
    } catch {
      throw new BadRequestException("Invalid image url");
    }
  }

  private async findProviderCookieForUrl(userId: string, url: string) {
    const payment = await this.prisma.payment.findFirst({
      where: {
        userId,
        OR: [{ qrUrl: url }, { paymentUrl: url }],
      },
      select: {
        providerPayload: true,
      },
      orderBy: { createdAt: "desc" },
    });
    const payload =
      payment?.providerPayload && typeof payment.providerPayload === "object"
        ? (payment.providerPayload as Record<string, unknown>)
        : {};
    const cookie = payload.__setCookie;

    return typeof cookie === "string" ? cookie : undefined;
  }
}

const escapeHtml = (value: string) =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
