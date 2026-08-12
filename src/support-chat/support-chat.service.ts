/* eslint-disable no-console */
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
import { TelegramMessageService } from "src/shared/services/telegram-message.service";

type SendAdminQuickReplyOptions = {
  topicText?: string;
  userText?: string;
  supportMessageText?: string;
  topicKeyboard?: InlineKeyboardButton[][];
  userKeyboard?: InlineKeyboardButton[][];
};

type ForwardUserTelegramMessageParams = {
  sourceChatId: string | number;
  messageId: number;
  text: string;
};

@Injectable()
export class SupportChatService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly telegramService: TelegramService,
    private readonly supportChatGateway: SupportChatGateway,
    private readonly telegramMessageService: TelegramMessageService,
  ) {}

  async getMessages(userId: string, before?: string) {
    const beforeDate = before ? new Date(before) : undefined;

    if (before && Number.isNaN(beforeDate?.getTime())) {
      throw new BadRequestException("Invalid before cursor");
    }

    const where = {
      userId,
      ...(beforeDate ? { createdAt: { lt: beforeDate } } : {}),
    };
    const limit = SUPPORT_CHAT_LIMITS.HISTORY_LIMIT;
    const rows = await this.prisma.supportMessage.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: limit + 1,
    });
    const hasMore = rows.length > limit;
    const messages = hasMore ? rows.slice(0, limit) : rows;
    const oldestMessage = messages[messages.length - 1];

    return {
      data: messages.reverse(),
      hasMore,
      nextBefore: oldestMessage?.createdAt.toISOString() || null,
    };
  }

  async getUnreadSummary(userId: string) {
    const unreadCount = await this.prisma.supportMessage.count({
      where: {
        userId,
        source: SUPPORT_MESSAGE_SOURCE.ADMIN,
        readAt: null,
      },
    });

    return {
      data: {
        unreadCount,
        hasUnread: unreadCount > 0,
      },
    };
  }

  async markAdminMessagesRead(userId: string) {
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

  async startSupport(userId: string) {
    const user = await this.assertUser(userId);

    if (user.telegramId) {
      await this.getOrCreateTopic(user);
    }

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
    const [messageTitle, userEchoTitle, transactionLabel] = await Promise.all([
      this.telegramMessageService.renderTemplate(
        "SUPPORT_MINI_APP_MESSAGE_TITLE",
        {},
        user.telegramLanguage,
      ),
      this.telegramMessageService.renderTemplate(
        "SUPPORT_MINI_APP_USER_ECHO_TITLE",
        {},
        user.telegramLanguage,
      ),
      this.telegramMessageService.renderTemplate(
        "SUPPORT_TRANSACTION_LABEL",
        {},
        user.telegramLanguage,
      ),
    ]);
    const attachmentUrl = file
      ? await this.sendAttachmentToTelegram(
          user.telegramId,
          topic,
          file,
          userEchoTitle,
        )
      : "";
    const messageText = [text, attachmentUrl].filter(Boolean).join("\n");

    if (!messageText) {
      throw new BadRequestException(SUPPORT_CHAT_TEXT.ERRORS.EMPTY_MESSAGE);
    }

    const transactionId = text ? dto.transactionId : undefined;
    const messageToTelegram = [
      "<b>" + escapeHtml(messageTitle) + "</b>",
      transactionId
        ? "<b>" +
          escapeHtml(transactionLabel) +
          ":</b> <code>" +
          escapeHtml(transactionId.slice(0, 8)) +
          "</code>"
        : null,
      "",
      text ? escapeHtml(text) : null,
    ]
      .filter(Boolean)
      .join("\n");

    const { sentMessage, topic: freshTopic } = await this.sendMessageToTopic(
      user,
      topic,
      messageToTelegram,
    );
    if (text) {
      const userEchoText = [
        "<b>" + escapeHtml(userEchoTitle) + "</b>",
        "",
        escapeHtml(text),
      ].join("\n");

      await this.telegramService
        .sendMessageUser(user.telegramId, userEchoText)
        .catch((error) => {
          console.error("Failed to send support message echo to user", error);
        });
    }

    const message = await this.prisma.supportMessage.create({
      data: {
        userId: user.id,
        telegramId: user.telegramId,
        text: messageText,
        source: SUPPORT_MESSAGE_SOURCE.USER,
        transactionId,
        telegramMessageId: sentMessage.message_id,
        adminChatId: freshTopic.adminChatId,
        messageThreadId: freshTopic.messageThreadId,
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

  async sendAdminTopicNotice(userId: string, text: string) {
    const user = await this.assertUser(userId);

    if (!user.telegramId) {
      throw new BadRequestException(SUPPORT_CHAT_TEXT.ERRORS.NO_TELEGRAM_ID);
    }

    const topic = await this.getOrCreateTopic(user);
    const { sentMessage, topic: freshTopic } = await this.sendMessageToTopic(
      user,
      topic,
      text,
    );

    return { sentMessage, topic: freshTopic };
  }

  async sendAdminQuickReply(
    userId: string,
    text: string,
    keyboard?: InlineKeyboardButton[][],
    options?: SendAdminQuickReplyOptions,
  ) {
    const user = await this.assertUser(userId);

    if (!user.telegramId) {
      throw new BadRequestException(SUPPORT_CHAT_TEXT.ERRORS.NO_TELEGRAM_ID);
    }

    const topic = await this.getOrCreateTopic(user);
    const topicText = options?.topicText ?? text;
    const userText = options?.userText ?? text;
    const supportMessageText = options?.supportMessageText ?? text;
    const topicKeyboard = options?.topicKeyboard ?? keyboard;
    const userKeyboard = options?.userKeyboard ?? keyboard;
    const { sentMessage: sentThreadMessage, topic: freshTopic } =
      await this.sendMessageToTopic(user, topic, topicText, topicKeyboard);

    await this.telegramService.sendMessageUser(
      user.telegramId,
      userText,
      userKeyboard,
    );

    const message = await this.prisma.supportMessage.create({
      data: {
        userId: user.id,
        telegramId: user.telegramId,
        text: supportMessageText,
        source: SUPPORT_MESSAGE_SOURCE.ADMIN,
        telegramMessageId: sentThreadMessage.message_id,
        adminChatId: freshTopic.adminChatId,
        messageThreadId: freshTopic.messageThreadId,
      },
    });

    this.supportChatGateway.emitSupportMessage(user.id, message);

    return { data: message };
  }

  async forwardUserTelegramMessage(
    userId: string,
    params: ForwardUserTelegramMessageParams,
  ) {
    const user = await this.assertUser(userId);

    if (!user.telegramId) {
      throw new BadRequestException(SUPPORT_CHAT_TEXT.ERRORS.NO_TELEGRAM_ID);
    }

    const topic = await this.getOrCreateTopic(user);
    const { sentMessage, topic: freshTopic } = await this.copyMessageToTopic(
      user,
      topic,
      params.sourceChatId,
      params.messageId,
    );
    const messageText =
      params.text.trim() ||
      (await this.telegramMessageService.renderTemplate(
        "SUPPORT_ATTACHMENT_FALLBACK",
        {},
        user.telegramLanguage,
      ));
    const message = await this.prisma.supportMessage.create({
      data: {
        userId: user.id,
        telegramId: user.telegramId,
        text: messageText,
        source: SUPPORT_MESSAGE_SOURCE.USER,
        telegramMessageId: sentMessage.message_id,
        adminChatId: freshTopic.adminChatId,
        messageThreadId: freshTopic.messageThreadId,
      },
    });

    this.supportChatGateway.emitSupportMessage(user.id, message);

    return { data: message };
  }

  private async sendMessageToTopic(
    user: any,
    topic: { adminChatId: string; messageThreadId: number },
    text: string,
    keyboard?: InlineKeyboardButton[][],
  ) {
    try {
      const sentMessage = await this.telegramService.sendMessageToThread(
        topic.adminChatId,
        topic.messageThreadId,
        text,
        keyboard,
      );

      return { sentMessage, topic };
    } catch (error) {
      console.error(
        "Failed to send message to support topic, recreating",
        error,
      );
      const freshTopic = await this.recreateTopic(user, topic.adminChatId);
      const sentMessage = await this.telegramService.sendMessageToThread(
        freshTopic.adminChatId,
        freshTopic.messageThreadId,
        text,
        keyboard,
      );

      return { sentMessage, topic: freshTopic };
    }
  }

  private async copyMessageToTopic(
    user: any,
    topic: { adminChatId: string; messageThreadId: number },
    sourceChatId: string | number,
    messageId: number,
  ) {
    try {
      const sentMessage = await this.telegramService.copyMessage(
        topic.adminChatId,
        sourceChatId,
        messageId,
        topic.messageThreadId,
      );

      return { sentMessage, topic };
    } catch (error) {
      console.error(
        "Failed to copy message to support topic, recreating",
        error,
      );
      const freshTopic = await this.recreateTopic(user, topic.adminChatId);
      const sentMessage = await this.telegramService.copyMessage(
        freshTopic.adminChatId,
        sourceChatId,
        messageId,
        freshTopic.messageThreadId,
      );

      return { sentMessage, topic: freshTopic };
    }
  }

  private async recreateTopic(user: any, adminChatId: string) {
    const forumTopic = await this.telegramService.createForumTopic(
      adminChatId,
      this.formatTopicName(user),
    );

    return this.prisma.userSupportTopic.upsert({
      where: {
        adminChatId_userId: { adminChatId, userId: user.id },
      },
      update: {
        telegramId: user.telegramId!,
        messageThreadId: forumTopic.message_thread_id,
      },
      create: {
        userId: user.id,
        telegramId: user.telegramId!,
        adminChatId,
        messageThreadId: forumTopic.message_thread_id,
      },
    });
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

    const existingTopic = await this.prisma.userSupportTopic.findUnique({
      where: {
        adminChatId_userId: {
          adminChatId,
          userId: user.id,
        },
      },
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
    userEchoTitle: string,
  ) {
    this.assertImageAttachment(file);

    const filename = file.originalname || "support-image.jpg";
    const sentThreadPhoto = await this.telegramService.sendPhotoBufferToThread(
      topic.adminChatId,
      topic.messageThreadId,
      { buffer: file.buffer, filename },
    );

    await this.telegramService
      .sendPhotoBufferUser(
        telegramId,
        { buffer: file.buffer, filename },
        "<b>" + escapeHtml(userEchoTitle) + "</b>",
      )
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
      throw new BadRequestException(
        "Only jpg, jpeg and png images are allowed",
      );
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
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
