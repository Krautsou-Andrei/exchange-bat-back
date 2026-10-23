import {
  BadRequestException,
  Injectable,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from "@nestjs/common";
import { Prisma, TELEGRAM_BOT_FUNCTIONALITY, TelegramPost } from "@prisma/client";
import { Telegraf } from "telegraf";

import { PrismaService } from "src/prisma/prisma.service";
import { SecretCryptoService } from "src/shared/services/secret-crypto.service";
import {
  buildExchangeRatePostValues,
  EX88_DAILY_RATES_POST_TEMPLATE_KEY,
  renderExchangeRatePostTemplate,
} from "src/shared/lib/exchange-rate-post-template";
import { RatesService } from "src/rates/rates.service";

export type TelegramPostInput = {
  title?: string;
  text?: string;
  templateKey?: string | null;
  botId?: string;
  channelChatId?: string;
  scheduleType?: string;
  weekdays?: number[];
  dates?: string[];
  timeOfDay?: string | null;
  intervalHours?: number | string | null;
  timeZone?: string | null;
  isActive?: boolean;
  createButtonForPost?: boolean;
};

type ChannelConfig = { title: string; chatId: string };
export type TelegramPostInlineButton = {
  text: string;
  url: string;
};
type TelegramPostScheduleSource = {
  scheduleType: string;
  weekdays: number[];
  dates: string[];
  timeOfDay?: string | null;
  intervalHours?: number | null;
  timeZone: string;
};

@Injectable()
export class TelegramPostSchedulerService implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private readonly runningPostIds = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly secretCrypto: SecretCryptoService,
    private readonly ratesService: RatesService,
  ) {}

  onModuleInit() {
    this.timer = setInterval(() => void this.tick(), 60 * 1000);
    void this.tick();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async list(params: {
    page?: number;
    limit?: number;
    botId?: string;
    channelChatId?: string;
  }) {
    const page = Math.max(1, Number(params.page || 1));
    const limit = Math.max(1, Number(params.limit || 25));
    const where: Prisma.TelegramPostWhereInput = {
      ...(params.botId ? { botId: params.botId } : {}),
      ...(params.channelChatId ? { channelChatId: params.channelChatId } : {}),
    };
    const [data, total] = await Promise.all([
      this.prisma.telegramPost.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.telegramPost.count({ where }),
    ]);

    return { data: data.map((post) => this.toResponse(post)), total };
  }

  async listForBotButton(botId: string) {
    return this.prisma.telegramPost.findMany({
      where: {
        botId,
        createButtonForPost: true,
      },
      orderBy: [{ title: "asc" }, { createdAt: "desc" }],
      take: 40,
      select: { id: true, title: true },
    });
  }

  async get(id: string) {
    return this.toResponse(
      await this.prisma.telegramPost.findUniqueOrThrow({ where: { id } }),
    );
  }

  async create(input: TelegramPostInput, image?: Express.Multer.File) {
    this.validateImage(image);
    const data = await this.prepareData(input);

    return this.toResponse(
      await this.prisma.telegramPost.create({
        data: {
          ...data,
          ...(image
            ? { image: image.buffer, imageMimeType: image.mimetype }
            : {}),
        },
      }),
    );
  }

  async update(id: string, input: TelegramPostInput, image?: Express.Multer.File) {
    this.validateImage(image);
    await this.prisma.telegramPost.findUniqueOrThrow({ where: { id } });
    const data = await this.prepareData(input, id);

    return this.toResponse(
      await this.prisma.telegramPost.update({
        where: { id },
        data: {
          ...data,
          ...(image ? { image: image.buffer, imageMimeType: image.mimetype } : {}),
        },
      }),
    );
  }

  async remove(id: string) {
    return this.toResponse(
      await this.prisma.telegramPost.delete({ where: { id } }),
    );
  }

  async sendNow(id: string, button?: TelegramPostInlineButton) {
    const post = await this.prisma.telegramPost.findUnique({
      where: { id },
      include: { bot: true },
    });
    if (!post) throw new NotFoundException("Post was not found");

    await this.sendPost(post, button);
    return this.toResponse(
      await this.prisma.telegramPost.update({
        where: { id },
        data: { lastManualSentAt: new Date() },
      }),
    );
  }

  async getImage(id: string) {
    const post = await this.prisma.telegramPost.findUnique({
      where: { id },
      select: { image: true, imageMimeType: true },
    });
    if (!post?.image) throw new NotFoundException("Post image not found");
    return {
      buffer: post.image,
      mimeType: post.imageMimeType || "image/jpeg",
    };
  }

  async preview(id: string) {
    const post = await this.prisma.telegramPost.findUnique({
      where: { id },
      include: { bot: true },
    });
    if (!post) throw new NotFoundException("Post was not found");
    const channels = this.parseChannels(post.bot.channelConfigs);
    const channelChatId = this.normalizeTelegramChannelId(post.channelChatId);
    const channel = channels.find((item) => item.chatId === channelChatId);

    return {
      id: post.id,
      title: post.title,
      channelTitle: channel?.title || post.channelChatId,
      channelChatId,
      text: await this.renderPostText(post),
      hasImage: Boolean(post.image),
      botId: post.botId,
      createButtonForPost: post.createButtonForPost,
    };
  }

  private async tick() {
    const now = new Date();
    const posts = await this.prisma.telegramPost.findMany({
      where: {
        isActive: true,
        nextRunAt: { lte: now },
        bot: {
          isActive: true,
          functionality: {
            in: [
              TELEGRAM_BOT_FUNCTIONALITY.CHANNEL_POSTING,
              TELEGRAM_BOT_FUNCTIONALITY.EXCHANGE_QR,
            ],
          },
        },
      },
      include: { bot: true },
      take: 20,
      orderBy: { nextRunAt: "asc" },
    });

    for (const post of posts) {
      if (this.runningPostIds.has(post.id)) continue;
      this.runningPostIds.add(post.id);
      try {
        await this.sendPost(post);
        await this.prisma.telegramPost.update({
          where: { id: post.id },
          data: {
            lastSentAt: new Date(),
            nextRunAt: this.calculateNextRun(post, new Date(Date.now() + 60 * 1000)),
          },
        });
      } catch (error) {
        console.error("[telegram-posts] scheduled posting failed", {
          postId: post.id,
          message: error instanceof Error ? error.message : String(error),
        });
      } finally {
        this.runningPostIds.delete(post.id);
      }
    }
  }

  private async sendPost(
    post: TelegramPost & {
      bot: { botToken: string; channelConfigs: Prisma.JsonValue | null };
    },
    button?: TelegramPostInlineButton,
  ) {
    const channels = this.parseChannels(post.bot.channelConfigs);
    const postChannelChatId = this.normalizeTelegramChannelId(
      post.channelChatId,
    );
    const channel = channels.find(
      (item) => item.chatId === postChannelChatId,
    );
    if (!channel) {
      throw new BadRequestException("Post channel is not configured in selected bot");
    }

    const bot = new Telegraf(this.secretCrypto.decrypt(post.bot.botToken)!);
    const replyMarkup = this.buildPostReplyMarkup(button);
    try {
      const text = await this.renderPostText(post);

      if (post.image) {
        const photo = {
          source: Buffer.from(post.image),
          filename: `telegram-post-${post.id}`,
        };
        if (text.length <= 1024) {
          await bot.telegram.sendPhoto(channel.chatId, photo, {
            caption: text,
            parse_mode: "HTML",
            ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
          });
        } else {
          await bot.telegram.sendPhoto(channel.chatId, photo);
          await bot.telegram.sendMessage(channel.chatId, text, {
            parse_mode: "HTML",
            ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
          });
        }
      } else {
        await bot.telegram.sendMessage(channel.chatId, text, {
          parse_mode: "HTML",
          ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
        });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (message.includes("chat not found")) {
        throw new BadRequestException(
          `Канал ${channel.chatId} не найден. Проверьте, что бот добавлен в канал администратором. Для приватного числового ID используйте формат -100..., например ${this.formatChannelIdHint(channel.chatId)}.`,
        );
      }
      throw error;
    }
  }

  private async prepareData(input: TelegramPostInput, id?: string) {
    const current = id
      ? await this.prisma.telegramPost.findUnique({ where: { id } })
      : null;
    const botId = input.botId ?? current?.botId;
    const channelChatId = this.normalizeTelegramChannelId(
      input.channelChatId ?? current?.channelChatId,
    );

    if (!botId) throw new BadRequestException("Bot is required");
    if (!channelChatId) throw new BadRequestException("Channel is required");

    const bot = await this.prisma.telegramBot.findUnique({ where: { id: botId } });
    if (!bot || !this.isPostingBotFunctionality(bot.functionality)) {
      throw new BadRequestException("Select a QR or channel posting bot");
    }
    const channels = this.parseChannels(bot.channelConfigs);
    if (!channels.some((channel) => channel.chatId === channelChatId)) {
      throw new BadRequestException("Selected channel is not configured in bot");
    }

    const scheduleType = this.normalizeScheduleType(input.scheduleType ?? current?.scheduleType);
    const data = {
      title:
        input.title !== undefined
          ? String(input.title).trim()
          : current?.title || "",
      text:
        input.text !== undefined ? String(input.text).trim() : current?.text || "",
      templateKey: this.normalizeTemplateKey(
        input.templateKey !== undefined
          ? input.templateKey
          : current?.templateKey,
      ),
      botId,
      channelChatId,
      scheduleType,
      weekdays: this.normalizeWeekdays(input.weekdays ?? current?.weekdays ?? []),
      dates: this.normalizeDates(input.dates ?? current?.dates ?? []),
      timeOfDay:
        input.timeOfDay !== undefined
          ? this.normalizeTime(input.timeOfDay)
          : current?.timeOfDay || null,
      intervalHours:
        input.intervalHours !== undefined
          ? this.normalizeIntervalHours(input.intervalHours)
          : current?.intervalHours || null,
      timeZone: String(input.timeZone || current?.timeZone || "UTC+7"),
      isActive: this.normalizeBoolean(input.isActive, current?.isActive ?? true),
      createButtonForPost: this.normalizeBoolean(
        input.createButtonForPost,
        current?.createButtonForPost ?? false,
      ),
    };

    if (!data.title) throw new BadRequestException("Title is required");
    if (!data.text) throw new BadRequestException("Text is required");
    if (data.scheduleType === "WEEKLY" && data.weekdays.length === 0) {
      throw new BadRequestException("Select at least one weekday");
    }
    if (data.scheduleType === "DATES" && data.dates.length === 0) {
      throw new BadRequestException("Select at least one date");
    }
    if (data.scheduleType === "INTERVAL" && !data.intervalHours) {
      throw new BadRequestException("Select interval");
    }

    return {
      ...data,
      nextRunAt: data.isActive ? this.calculateNextRun(data) : null,
    };
  }

  private calculateNextRun(
    source: TelegramPostScheduleSource,
    from = new Date(),
  ) {
    if (source.scheduleType === "NONE") return null;
    if (source.scheduleType === "INTERVAL") {
      const hours = source.intervalHours || 1;
      return new Date(from.getTime() + hours * 60 * 60 * 1000);
    }

    const time = this.normalizeTime(source.timeOfDay) || "09:00";
    const [hours, minutes] = time.split(":").map(Number);
    const offset = this.parseUtcOffset(source.timeZone || "UTC+7");
    const start = new Date(from.getTime() + 60 * 1000);

    for (let index = 0; index < 400; index++) {
      const local = new Date(start.getTime() + offset * 60 * 60 * 1000);
      local.setUTCDate(local.getUTCDate() + index);
      local.setUTCHours(hours, minutes, 0, 0);
      const candidate = new Date(local.getTime() - offset * 60 * 60 * 1000);
      if (candidate <= from) continue;

      const isoDate = local.toISOString().slice(0, 10);
      const weekday = local.getUTCDay() === 0 ? 7 : local.getUTCDay();
      if (source.scheduleType === "DAILY") return candidate;
      if (source.scheduleType === "WEEKLY" && source.weekdays.includes(weekday)) {
        return candidate;
      }
      if (source.scheduleType === "DATES" && source.dates.includes(isoDate)) {
        return candidate;
      }
    }

    return null;
  }

  private parseChannels(value: Prisma.JsonValue | null): ChannelConfig[] {
    const source = Array.isArray(value)
      ? value
      : value && typeof value === "object" && !Array.isArray(value)
        ? (value as Record<string, Prisma.JsonValue>).channels
        : undefined;

    return Array.isArray(source)
      ? source
          .map((item) => ({
            title: String(
              item && typeof item === "object"
                ? (item as Record<string, unknown>).title || ""
                : "",
            ).trim(),
            chatId: this.normalizeTelegramChannelId(
              item && typeof item === "object"
                ? (item as Record<string, unknown>).chatId
                : "",
            ),
          }))
          .filter((item) => item.title && item.chatId)
      : [];
  }

  private normalizeTelegramChannelId(value: unknown) {
    let channel = String(value || "").trim();
    if (!channel) return "";

    channel = channel
      .replace(/^https?:\/\/(www\.)?t\.me\//i, "")
      .replace(/^t\.me\//i, "")
      .split("?")[0]
      .replace(/\s+/g, "");

    if (channel.startsWith("+")) {
      return channel;
    }

    if (channel.startsWith("@")) {
      return channel;
    }

    if (/^c\/\d+/i.test(channel)) {
      const id = channel.split("/")[1];
      return id ? `-100${id}` : "";
    }

    if (/^-100\d+$/.test(channel)) {
      return channel;
    }

    if (/^-\d+$/.test(channel)) {
      return `-100${channel.replace(/^-/, "")}`;
    }

    if (/^\d+$/.test(channel)) {
      return `-100${channel}`;
    }

    if (/^[a-zA-Z][\w\d_]{4,}$/.test(channel)) {
      return `@${channel}`;
    }

    return channel;
  }

  private formatChannelIdHint(channelChatId: string) {
    if (/^-100\d+$/.test(channelChatId)) {
      return channelChatId;
    }
    const digits = channelChatId.replace(/\D/g, "");
    return digits ? `-100${digits}` : "-100...";
  }

  private normalizeScheduleType(value?: string | null) {
    const normalized = String(value || "NONE").toUpperCase();
    return ["NONE", "DAILY", "WEEKLY", "DATES", "INTERVAL"].includes(normalized)
      ? normalized
      : "NONE";
  }

  private normalizeWeekdays(value: unknown) {
    if (typeof value === "string") {
      const raw = value;
      try {
        value = JSON.parse(raw);
      } catch {
        value = raw.split(",");
      }
    }
    return Array.isArray(value)
      ? value.map(Number).filter((item) => Number.isInteger(item) && item >= 1 && item <= 7)
      : [];
  }

  private normalizeDates(value: unknown) {
    if (typeof value === "string") {
      const raw = value;
      try {
        value = JSON.parse(raw);
      } catch {
        value = raw.split(",");
      }
    }
    return Array.isArray(value)
      ? value
          .map((item) => String(item).slice(0, 10))
          .filter((item) => /^\d{4}-\d{2}-\d{2}$/.test(item))
      : [];
  }

  private normalizeTime(value?: string | null) {
    const candidate = String(value || "").trim();
    return /^([01]\d|2[0-3]):[0-5]\d$/.test(candidate) ? candidate : null;
  }

  private normalizeIntervalHours(value: number | string | null | undefined) {
    const hours = Number(value);
    return [1, 3, 5, 12].includes(hours) ? hours : null;
  }

  private parseUtcOffset(value: string) {
    const offset = Number(String(value || "UTC+7").replace("UTC", ""));
    return Number.isFinite(offset) ? offset : 7;
  }

  private normalizeBoolean(value: unknown, fallback: boolean) {
    if (value === undefined || value === null || value === "") return fallback;
    if (typeof value === "boolean") return value;
    return String(value).toLowerCase() === "true";
  }

  private normalizeTemplateKey(value: unknown) {
    const key = String(value || "").trim();
    return key || null;
  }

  private async renderPostText(post: Pick<TelegramPost, "text" | "templateKey">) {
    if (post.templateKey !== EX88_DAILY_RATES_POST_TEMPLATE_KEY) {
      return post.text;
    }

    const rates = await this.ratesService.getRates();
    return renderExchangeRatePostTemplate(
      post.text,
      buildExchangeRatePostValues(rates),
    );
  }

  private buildPostReplyMarkup(button?: TelegramPostInlineButton) {
    if (!button?.text || !button.url) return undefined;

    return {
      inline_keyboard: [[{ text: button.text, url: button.url }]],
    };
  }

  private isPostingBotFunctionality(functionality: TELEGRAM_BOT_FUNCTIONALITY) {
    return (
      functionality === TELEGRAM_BOT_FUNCTIONALITY.CHANNEL_POSTING ||
      functionality === TELEGRAM_BOT_FUNCTIONALITY.EXCHANGE_QR
    );
  }

  private validateImage(file?: Express.Multer.File) {
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.mimetype)) {
      throw new BadRequestException("Only JPEG, PNG and WEBP images are allowed");
    }
    if (file.size > 5 * 1024 * 1024) {
      throw new BadRequestException("Image must be smaller than 5 MB");
    }
  }

  private toResponse(post: TelegramPost) {
    const { image, ...data } = post;
    return {
      ...data,
      imagePath: image ? `/admin/telegram-posts/${post.id}/image` : null,
    };
  }
}
