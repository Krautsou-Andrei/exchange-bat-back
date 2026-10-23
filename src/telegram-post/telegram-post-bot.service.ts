import { BadRequestException, HttpException, Injectable } from "@nestjs/common";
import { TELEGRAM_BOT_FUNCTIONALITY, TelegramBot } from "@prisma/client";
import { Context, Markup } from "telegraf";

import {
  TelegramPostInlineButton,
  TelegramPostSchedulerService,
} from "./telegram-post-scheduler.service";
import { TelegramBotWizardState } from "src/telegram-qr/types/telegram-bot-registry.types";

type PostingChannel = { title: string; chatId: string };

export type TelegramPostBotRuntime = {
  states: Map<string, TelegramBotWizardState>;
  stateKey: (config: TelegramBot, telegramId: number) => string;
  ensureCanPost: (config: TelegramBot, ctx: Context) => Promise<boolean>;
  answerCallbackQuerySafe: (
    ctx: Context,
    text?: string,
    extra?: Parameters<Context["answerCbQuery"]>[1],
  ) => Promise<void>;
  createMainKeyboard: (config: TelegramBot, ctx?: Context) => Promise<unknown>;
};

@Injectable()
export class TelegramPostBotService {
  constructor(
    private readonly telegramPostScheduler: TelegramPostSchedulerService,
  ) {}

  isPostingBot(config: Pick<TelegramBot, "functionality">) {
    return (
      config.functionality === TELEGRAM_BOT_FUNCTIONALITY.CHANNEL_POSTING ||
      config.functionality === TELEGRAM_BOT_FUNCTIONALITY.EXCHANGE_QR
    );
  }

  async showPostMenu(
    config: TelegramBot,
    ctx: Context,
    runtime: TelegramPostBotRuntime,
  ) {
    if (!(await runtime.ensureCanPost(config, ctx))) return;
    const posts = await this.telegramPostScheduler.listForBotButton(config.id);
    const buttons = posts.map((post) => [
      Markup.button.callback(post.title, `post:send:${post.id}`),
    ]);

    buttons.push([
      Markup.button.callback("Отправить произвольный пост", "post:custom"),
    ]);

    await ctx.reply(
      posts.length
        ? "Выберите пост для отправки или отправьте произвольный пост."
        : "Для этого бота пока нет постов с включённой кнопкой. Можно отправить произвольный пост.",
      Markup.inlineKeyboard(buttons),
    );
  }

  async sendSavedPost(
    config: TelegramBot,
    ctx: Context,
    runtime: TelegramPostBotRuntime,
  ) {
    await runtime.answerCallbackQuerySafe(ctx);
    if (!(await runtime.ensureCanPost(config, ctx))) return;
    const data = (ctx.callbackQuery as { data?: string }).data || "";
    const postId = data.replace("post:send:", "");

    await this.showSavedPostPreview(config, ctx, runtime, postId);
  }

  async confirmSavedPost(
    config: TelegramBot,
    ctx: Context,
    runtime: TelegramPostBotRuntime,
  ) {
    await runtime.answerCallbackQuerySafe(ctx);
    if (!(await runtime.ensureCanPost(config, ctx))) return;
    const data = (ctx.callbackQuery as { data?: string }).data || "";
    const postId = data.replace("post:confirm:", "");

    await ctx.reply(
      "Выберите, какую кнопку прикрепить к посту.",
      this.createPostButtonChoiceKeyboard(
        (buttonType) => `post:button:${buttonType}:${postId}`,
      ),
    );
  }

  async sendSavedPostWithButton(
    config: TelegramBot,
    ctx: Context,
    runtime: TelegramPostBotRuntime,
  ) {
    await runtime.answerCallbackQuerySafe(ctx);
    if (!(await runtime.ensureCanPost(config, ctx))) return;
    const data = (ctx.callbackQuery as { data?: string }).data || "";
    const match = data.match(/^post:button:(app|bot|none):(.+)$/);
    const buttonType = match?.[1] as "app" | "bot" | "none" | undefined;
    const postId = match?.[2];

    if (!buttonType || !postId) {
      await ctx.reply("Не удалось определить вариант отправки поста.");
      return;
    }

    try {
      const preview = await this.telegramPostScheduler.preview(postId);
      if (preview.botId !== config.id || !preview.createButtonForPost) {
        await ctx.reply("Пост недоступен для отправки из этого бота.");
        return;
      }
      await this.telegramPostScheduler.sendNow(
        postId,
        this.createPostInlineButton(config, buttonType),
      );
      await ctx.reply(
        "Пост отправлен в выбранный канал.",
        (await runtime.createMainKeyboard(config)) as any,
      );
    } catch (error) {
      await ctx.reply(
        `Не удалось отправить пост: ${this.getSafeErrorMessage(error)}`,
        (await runtime.createMainKeyboard(config)) as any,
      );
    }
  }

  async showPostChannels(
    config: TelegramBot,
    ctx: Context,
    runtime: TelegramPostBotRuntime,
  ) {
    await runtime.answerCallbackQuerySafe(ctx);
    if (!(await runtime.ensureCanPost(config, ctx))) return;
    const channels = this.getPostingChannels(config);

    if (!channels.length) {
      await ctx.reply("В этом боте не настроены каналы для постинга.");
      return;
    }

    await ctx.reply(
      "Выберите канал для произвольного поста.",
      Markup.inlineKeyboard([
        ...channels.map((channel, index) => [
          Markup.button.callback(
            `${channel.title} — ${channel.chatId}`,
            `post:channel:${index}`,
          ),
        ]),
        ...(channels.length > 1
          ? [[Markup.button.callback("Во все каналы", "post:channel:all")]]
          : []),
      ]),
    );
  }

  async selectPostChannel(
    config: TelegramBot,
    ctx: Context,
    runtime: TelegramPostBotRuntime,
  ) {
    await runtime.answerCallbackQuerySafe(ctx);
    if (!(await runtime.ensureCanPost(config, ctx))) return;
    if (!ctx.from) return;
    const data = (ctx.callbackQuery as { data?: string }).data || "";
    const selected = data.replace("post:channel:", "");
    const channels = this.getPostingChannels(config);
    const selectedChannels =
      selected === "all"
        ? channels
        : [channels[Number(selected)]].filter(Boolean);

    if (!selectedChannels.length) {
      await ctx.reply("Канал не найден в настройках бота.");
      return;
    }

    runtime.states.set(runtime.stateKey(config, ctx.from.id), {
      step: "post_custom_message",
      postChannelChatIds: selectedChannels.map((channel) => channel.chatId),
    });
    await ctx.reply(
      "Отправьте следующим сообщением текст, фото, документ, видео или анимацию — бот скопирует это в выбранные каналы.",
      (await runtime.createMainKeyboard(config)) as any,
    );
  }

  async onPostContent(
    config: TelegramBot,
    ctx: Context,
    runtime: TelegramPostBotRuntime,
  ) {
    if (!(await runtime.ensureCanPost(config, ctx))) return;
    if (!ctx.from) return;
    const key = runtime.stateKey(config, ctx.from.id);
    const state = runtime.states.get(key);

    if (
      state?.step !== "post_custom_message" ||
      !state.postChannelChatIds?.length
    ) {
      return;
    }

    const message = ctx.message as { message_id?: number } | undefined;
    if (!ctx.chat?.id || !message?.message_id) {
      await ctx.reply("Не удалось прочитать сообщение для постинга.");
      return;
    }

    runtime.states.set(key, {
      ...state,
      step: "post_custom_button",
      postSourceChatId: ctx.chat.id,
      postSourceMessageId: message.message_id,
    });
    await ctx.reply(
      "Выберите, какую кнопку прикрепить к произвольному посту.",
      this.createPostButtonChoiceKeyboard(
        (buttonType) => `post:custom-button:${buttonType}`,
      ),
    );
  }

  async sendCustomPostWithButton(
    config: TelegramBot,
    ctx: Context,
    runtime: TelegramPostBotRuntime,
  ) {
    await runtime.answerCallbackQuerySafe(ctx);
    if (!(await runtime.ensureCanPost(config, ctx))) return;
    if (!ctx.from) return;
    const data = (ctx.callbackQuery as { data?: string }).data || "";
    const match = data.match(/^post:custom-button:(app|bot|none)$/);
    const buttonType = match?.[1] as "app" | "bot" | "none" | undefined;
    const key = runtime.stateKey(config, ctx.from.id);
    const state = runtime.states.get(key);

    if (
      !buttonType ||
      state?.step !== "post_custom_button" ||
      !state.postChannelChatIds?.length ||
      !state.postSourceChatId ||
      !state.postSourceMessageId
    ) {
      await ctx.reply(
        "Сначала выберите каналы и отправьте произвольный пост боту.",
        (await runtime.createMainKeyboard(config)) as any,
      );
      return;
    }

    let replyMarkup:
      | { inline_keyboard: Array<Array<{ text: string; url: string }>> }
      | undefined;
    try {
      replyMarkup = this.createPostInlineReplyMarkup(
        this.createPostInlineButton(config, buttonType),
      );
    } catch (error) {
      await ctx.reply(
        `Не удалось подготовить кнопку: ${this.getSafeErrorMessage(error)}`,
        (await runtime.createMainKeyboard(config)) as any,
      );
      return;
    }

    const failed: string[] = [];
    for (const channelChatId of state.postChannelChatIds) {
      try {
        await ctx.telegram.copyMessage(
          channelChatId,
          state.postSourceChatId,
          state.postSourceMessageId,
          replyMarkup ? { reply_markup: replyMarkup } : undefined,
        );
      } catch (error) {
        failed.push(
          `${channelChatId}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }

    runtime.states.delete(key);
    await ctx.reply(
      failed.length
        ? `Пост отправлен не во все каналы:\n${failed.join("\n")}`
        : "Пост отправлен в выбранные каналы.",
      (await runtime.createMainKeyboard(config)) as any,
    );
  }

  private async showSavedPostPreview(
    config: TelegramBot,
    ctx: Context,
    runtime: TelegramPostBotRuntime,
    postId: string,
  ) {
    try {
      const preview = await this.telegramPostScheduler.preview(postId);

      if (preview.botId !== config.id || !preview.createButtonForPost) {
        await ctx.reply("Пост недоступен для отправки из этого бота.");
        return;
      }

      await ctx.reply(
        [
          "<b>Будет отправлен пост</b>",
          `Название: <b>${this.escapeHtml(preview.title)}</b>`,
          `Канал: <b>${this.escapeHtml(preview.channelTitle)}</b>`,
          `Chat ID: <code>${this.escapeHtml(preview.channelChatId)}</code>`,
          preview.hasImage ? "Картинка: прикреплена" : "Картинка: нет",
          "",
          "<b>Текст поста</b>",
          preview.text,
        ].join("\n"),
        {
          parse_mode: "HTML",
          reply_markup: {
            inline_keyboard: [
              [
                {
                  text: "Отправить пост в канал",
                  callback_data: `post:confirm:${postId}`,
                },
              ],
            ],
          },
        },
      );
    } catch (error) {
      await ctx.reply(
        `Не удалось подготовить пост: ${this.getSafeErrorMessage(error)}`,
        (await runtime.createMainKeyboard(config)) as any,
      );
    }
  }

  private createPostInlineButton(
    config: TelegramBot,
    buttonType: "app" | "bot" | "none",
  ): TelegramPostInlineButton | undefined {
    if (buttonType === "none") return undefined;

    if (buttonType === "app") {
      const url = this.resolveMiniAppUrl(config);
      if (!url) {
        throw new BadRequestException("TELEGRAM_MINI_APP_URL не задан");
      }
      return { text: "Перейти в приложение", url };
    }

    const url = this.resolveTelegramBotUrl(config);
    if (!url) {
      throw new BadRequestException("TELEGRAM_BOT_URL не задан");
    }
    return { text: "Перейти в Telegram бот", url };
  }

  private createPostButtonChoiceKeyboard(
    getCallbackData: (buttonType: "app" | "bot" | "none") => string,
  ) {
    return Markup.inlineKeyboard([
      [Markup.button.callback("Перейти в приложение", getCallbackData("app"))],
      [
        Markup.button.callback(
          "Перейти в Telegram бот",
          getCallbackData("bot"),
        ),
      ],
      [Markup.button.callback("Отправить без кнопки", getCallbackData("none"))],
    ]);
  }

  private createPostInlineReplyMarkup(button?: TelegramPostInlineButton) {
    return button
      ? { inline_keyboard: [[{ text: button.text, url: button.url }]] }
      : undefined;
  }

  private getPostingChannels(
    config: Pick<TelegramBot, "channelConfigs">,
  ): PostingChannel[] {
    const source = Array.isArray(config.channelConfigs)
      ? config.channelConfigs
      : config.channelConfigs &&
          typeof config.channelConfigs === "object" &&
          Array.isArray(
            (config.channelConfigs as Record<string, unknown>).channels,
          )
        ? ((config.channelConfigs as Record<string, unknown>).channels as unknown[])
        : [];

    return source
          .map((channel) => ({
            title: String(
              channel && typeof channel === "object"
                ? (channel as Record<string, unknown>).title || ""
                : "",
            ).trim(),
            chatId: this.normalizeTelegramChannelId(
              channel && typeof channel === "object"
                ? (channel as Record<string, unknown>).chatId
                : "",
            ),
          }))
          .filter((channel) => channel.title && channel.chatId);
  }

  private normalizeTelegramChannelId(value: unknown) {
    let channel = String(value || "").trim();
    if (!channel) return "";

    channel = channel
      .replace(/^https?:\/\/(www\.)?t\.me\//i, "")
      .replace(/^t\.me\//i, "")
      .split("?")[0]
      .replace(/\s+/g, "");

    if (channel.startsWith("+") || channel.startsWith("@")) {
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

  private resolveMiniAppUrl(config: Pick<TelegramBot, "appUrl">) {
    return (
      process.env.TELEGRAM_MINI_APP_URL?.trim() || config.appUrl?.trim() || ""
    );
  }

  private resolveTelegramBotUrl(config: Pick<TelegramBot, "botUsername">) {
    return (
      process.env.TELEGRAM_BOT_URL?.trim() ||
      (config.botUsername
        ? `https://t.me/${config.botUsername.replace(/^@/, "")}`
        : "")
    );
  }

  private escapeHtml(value: unknown) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  private getSafeErrorMessage(error: unknown) {
    if (error instanceof HttpException) {
      const response = error.getResponse();

      if (response && typeof response === "object") {
        const details = response as {
          message?: unknown;
          error?: unknown;
          code?: unknown;
        };
        const message =
          Array.isArray(details.message) && details.message.length
            ? details.message.join(", ")
            : typeof details.message === "string"
              ? details.message
              : typeof details.error === "string"
                ? details.error
                : undefined;
        return details.code ? `${message || "Bad Request"} (${details.code})` : message || "Bad Request";
      }

      if (typeof response === "string") return response;
      return error.message || "Bad Request";
    }

    return error instanceof Error ? error.message : String(error);
  }
}
