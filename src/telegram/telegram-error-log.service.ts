import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "src/prisma/prisma.service";
import { TelegramService } from "./telegram.service";

type ErrorLogInput = {
  title: string;
  text: string;
  topicKey: string;
};

@Injectable()
export class TelegramErrorLogService {
  private readonly topicIds = new Map<string, number>();
  private readonly pendingTopicCreation = new Map<string, Promise<number>>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly telegram: TelegramService,
  ) {}

  async reportHttp(input: {
    statusCode: number;
    method: string;
    path: string;
    message: string;
    stack?: string;
  }) {
    const statusCode = Number.isInteger(input.statusCode)
      ? input.statusCode
      : 500;
    await this.report({
      title: `HTTP ${statusCode}`,
      topicKey: `http-${statusCode}`,
      text: [
        `<b>HTTP ${statusCode}</b>`,
        `<b>${this.escape(input.method)}</b> <code>${this.escape(input.path)}</code>`,
        `<b>Ошибка:</b> ${this.escape(input.message)}`,
        ...(input.stack ? [`<pre>${this.escape(input.stack)}</pre>`] : []),
      ].join("\n"),
    });
  }

  async reportBackground(error: unknown) {
    const text = this.stringify(error);
    await this.report({
      title: "Фоновые задачи",
      topicKey: "background",
      text: `<b>Ошибка фоновой задачи</b>\n<pre>${this.escape(text)}</pre>`,
    });
  }

  private async report(input: ErrorLogInput) {
    try {
      const config = await this.prisma.diditConfig.findUnique({
        where: { id: "default" },
        select: { errorLogTelegramChatId: true },
      });
      const chatId = config?.errorLogTelegramChatId?.trim();
      if (!chatId) return;

      const threadId = await this.getOrCreateTopic(
        chatId,
        input.topicKey,
        input.title,
      );
      await this.telegram.sendMessageToThread(chatId, threadId, input.text);
    } catch {
      // A broken logging chat must never break the original request or retry
      // itself through console.error.
    }
  }

  private async getOrCreateTopic(chatId: string, key: string, title: string) {
    const cacheKey = `${chatId}:${key}`;
    const cached = this.topicIds.get(cacheKey);
    if (cached) return cached;

    const pending = this.pendingTopicCreation.get(cacheKey);
    if (pending) return pending;

    const creation = this.findOrCreateTopic(chatId, key, title, cacheKey);
    this.pendingTopicCreation.set(cacheKey, creation);
    try {
      return await creation;
    } finally {
      this.pendingTopicCreation.delete(cacheKey);
    }
  }

  private async findOrCreateTopic(
    chatId: string,
    key: string,
    title: string,
    cacheKey: string,
  ) {
    const existing = await this.prisma.telegramErrorLogTopic.findUnique({
      where: { chatId_key: { chatId, key } },
    });
    if (existing) {
      this.topicIds.set(cacheKey, existing.threadId);
      return existing.threadId;
    }

    const createdTopic = await this.telegram.createForumTopic(chatId, title);
    const threadId = createdTopic.message_thread_id;
    if (!Number.isInteger(threadId)) {
      throw new Error("Telegram did not return a forum topic ID");
    }
    try {
      const topic = await this.prisma.telegramErrorLogTopic.create({
        data: { chatId, key, threadId },
      });
      this.topicIds.set(cacheKey, topic.threadId);
      return topic.threadId;
    } catch (error) {
      if (
        !(error instanceof Prisma.PrismaClientKnownRequestError) ||
        error.code !== "P2002"
      ) {
        throw error;
      }
      const concurrent =
        await this.prisma.telegramErrorLogTopic.findUniqueOrThrow({
          where: { chatId_key: { chatId, key } },
        });
      this.topicIds.set(cacheKey, concurrent.threadId);
      return concurrent.threadId;
    }
  }

  private stringify(value: unknown) {
    if (value instanceof Error) {
      return [value.message, value.stack].filter(Boolean).join("\n");
    }
    if (typeof value === "string") return value;
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }

  private escape(value: string) {
    return this.redact(value)
      .slice(0, 3500)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  }

  private redact(value: string) {
    return value
      .replace(
        /(["']?(?:authorization|api[_-]?key|secret|token|signature|password)["']?\s*[:=]\s*)["']?[^\s,;}"']+["']?/gi,
        "$1<REDACTED>",
      )
      .replace(/(bearer)\s+[a-z0-9._-]+/gi, "$1 <REDACTED>")
      .replace(
        /(["']?(?:first_?name|last_?name|full_?name|payer_?name|declared_?name|provider_?name|passport(?:_?number)?|document(?:_?number)?|phone|email|address)["']?\s*[:=]\s*)["']?[^,}\]\n"']+["']?/gi,
        "$1<PERSONAL_DATA_REDACTED>",
      )
      .replace(/\b\+?\d[\d ()-]{8,}\d\b/g, "<PHONE_REDACTED>")
      .replace(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g, "<EMAIL_REDACTED>")
      .replace(/\b\d{4}[ -]?\d{4}[ -]?\d{4}[ -]?\d{4}\b/g, "<CARD_REDACTED>");
  }
}
