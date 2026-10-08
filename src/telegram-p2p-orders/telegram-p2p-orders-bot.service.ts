import { Injectable } from "@nestjs/common";
import { TelegramBot, TELEGRAM_BOT_FUNCTIONALITY } from "@prisma/client";
import { Context, Telegraf } from "telegraf";
import {
  ExchangeApiAccountsService,
  P2pOpenOrder,
  P2pOpenOrdersReport,
} from "src/exchange-api-accounts/exchange-api-accounts.service";
import { PrismaService } from "src/prisma/prisma.service";

type P2pAdminNotificationSetting = {
  telegramId: string;
  chatId: string;
  pollingEnabled: boolean;
  pollingIntervalMinutes: number;
  orderTtlMinutes: number;
};

@Injectable()
export class TelegramP2pOrdersBotService {
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private readonly runningChecks = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly exchangeApiAccounts: ExchangeApiAccountsService,
  ) {}

  isP2pOrdersBot(config: Pick<TelegramBot, "functionality">) {
    return config.functionality === TELEGRAM_BOT_FUNCTIONALITY.P2P_OPEN_ORDERS;
  }

  async start(config: TelegramBot, bot: Telegraf<Context>) {
    this.stop(config.id);

    if (!this.isP2pOrdersBot(config)) {
      return;
    }

    const settings = this.parseChannelConfigs(
      config.channelConfigs,
    ).p2pNotificationSettings.filter((setting) => setting.pollingEnabled);

    for (const setting of settings) {
      this.startAdminTimer(config.id, setting, bot);
    }
  }

  stop(botId: string) {
    for (const [key, timer] of this.timers.entries()) {
      if (key === botId || key.startsWith(`${botId}:`)) {
        clearInterval(timer);
        this.timers.delete(key);
      }
    }
  }

  async toggle(config: TelegramBot, ctx: Context, bot: Telegraf<Context>) {
    const currentConfig = await this.getFreshConfig(config.id);
    const currentSetting = this.getCurrentAdminSetting(currentConfig, ctx);
    const enabled = !currentSetting.pollingEnabled;
    const updated = await this.saveCurrentAdminSetting(currentConfig, ctx, {
      pollingEnabled: enabled,
    });
    const updatedSetting = this.getCurrentAdminSetting(updated, ctx);

    if (enabled) {
      this.startAdminTimer(updated.id, updatedSetting, bot);
    } else {
      this.stopAdminTimer(updated.id, updatedSetting.telegramId);
    }

    await ctx.reply(
      enabled
        ? "Проверка открытых P2P-ордеров включена для вас."
        : "Проверка открытых P2P-ордеров отключена для вас.",
    );
  }

  async promptOrderTtl(config: TelegramBot, ctx: Context) {
    const currentConfig = await this.getFreshConfig(config.id);
    const setting = this.getCurrentAdminSetting(currentConfig, ctx);
    await ctx.reply(
      `Текущий таймер окончания P2P-ордера: ${this.formatMinutes(
        setting.orderTtlMinutes,
      )}.\n\nВведите новое значение в минутах:`,
    );
  }

  async setOrderTtl(config: TelegramBot, ctx: Context, value: string) {
    const minutes = Math.floor(Number(String(value).replace(",", ".")));

    if (!Number.isFinite(minutes) || minutes < 1) {
      await ctx.reply(
        "Введите корректное количество минут, например: 15",
      );
      return;
    }

    await this.saveCurrentAdminSetting(await this.getFreshConfig(config.id), ctx, {
      orderTtlMinutes: minutes,
    });

    await ctx.reply(
      `Таймер окончания P2P-ордера установлен: ${this.formatMinutes(minutes)}.`,
    );
  }

  async promptPollingInterval(config: TelegramBot, ctx: Context) {
    const currentConfig = await this.getFreshConfig(config.id);
    const setting = this.getCurrentAdminSetting(currentConfig, ctx);
    await ctx.reply(
      `Текущий интервал проверки P2P: ${this.formatMinutes(
        setting.pollingIntervalMinutes,
      )}.\n\nВведите новое значение в минутах:`,
    );
  }

  async setPollingInterval(
    config: TelegramBot,
    ctx: Context,
    value: string,
    bot?: Telegraf<Context>,
  ) {
    const minutes = Math.floor(Number(String(value).replace(",", ".")));

    if (!Number.isFinite(minutes) || minutes < 1) {
      await ctx.reply("Введите корректное количество минут, например: 10");
      return;
    }

    const updated = await this.saveCurrentAdminSetting(
      await this.getFreshConfig(config.id),
      ctx,
      { pollingIntervalMinutes: minutes },
    );
    const setting = this.getCurrentAdminSetting(updated, ctx);

    if (setting.pollingEnabled && bot) {
      this.startAdminTimer(updated.id, setting, bot);
    }

    await ctx.reply(
      `Интервал проверки P2P установлен для вас: ${this.formatMinutes(minutes)}.`,
    );
  }

  async checkNow(config: TelegramBot, ctx: Context) {
    const currentConfig = await this.getFreshConfig(config.id);
    const configAfterChatUpdate = await this.saveCurrentAdminSetting(
      currentConfig,
      ctx,
      {},
    );
    const loadingMessage = await ctx.reply("⏳ Проверяю открытые P2P-ордера…");

    try {
      const freshConfig = await this.getFreshConfig(configAfterChatUpdate.id);
      const reports = await this.fetchReports(freshConfig);
      await ctx.telegram.editMessageText(
        loadingMessage.chat.id,
        loadingMessage.message_id,
        undefined,
        this.formatReports(reports, {
          includeEmpty: true,
          ttlMinutes: this.getCurrentAdminSetting(freshConfig, ctx)
            .orderTtlMinutes,
        }),
        {
          parse_mode: "HTML",
        },
      );
    } catch (error) {
      await ctx.telegram.editMessageText(
        loadingMessage.chat.id,
        loadingMessage.message_id,
        undefined,
        `Не удалось проверить P2P-ордера: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  async checkAndNotify(
    botId: string,
    telegramId: string,
    bot: Telegraf<Context>,
  ) {
    const checkKey = `${botId}:${telegramId}`;

    if (this.runningChecks.has(checkKey)) {
      return;
    }

    this.runningChecks.add(checkKey);

    try {
      const config = await this.prisma.telegramBot.findUnique({
        where: { id: botId },
      });

      if (!config || !this.isP2pOrdersBot(config)) {
        this.stopAdminTimer(botId, telegramId);
        return;
      }

      const setting = this.getAdminSetting(config, telegramId);

      if (!setting?.pollingEnabled) {
        this.stopAdminTimer(botId, telegramId);
        return;
      }

      const reports = await this.fetchReports(config);
      const hasOrders = reports.some((report) => report.orders.length > 0);
      const hasErrors = reports.some((report) => Boolean(report.error));

      if (!hasOrders && !hasErrors) {
        return;
      }

      const message = this.formatReports(reports, {
        includeEmpty: false,
        ttlMinutes: setting.orderTtlMinutes,
      });

      await bot.telegram
        .sendMessage(setting.chatId, message, { parse_mode: "HTML" })
        .catch((error) =>
          console.error("[telegram-p2p-orders] notify failed", {
            botId: config.id,
            telegramId,
            chatId: setting.chatId,
            message: error instanceof Error ? error.message : String(error),
          }),
        );
    } finally {
      this.runningChecks.delete(checkKey);
    }
  }

  private async fetchReports(config: TelegramBot) {
    return this.exchangeApiAccounts.checkP2pOpenOrders(
      config.p2pExchangeAccountIds,
    );
  }

  private async getFreshConfig(botId: string) {
    return this.prisma.telegramBot.findUniqueOrThrow({
      where: { id: botId },
    });
  }

  private startAdminTimer(
    botId: string,
    setting: P2pAdminNotificationSetting,
    bot: Telegraf<Context>,
  ) {
    this.stopAdminTimer(botId, setting.telegramId);
    const timer = setInterval(
      () => void this.checkAndNotify(botId, setting.telegramId, bot),
      this.getIntervalMs(setting.pollingIntervalMinutes),
    );

    this.timers.set(this.timerKey(botId, setting.telegramId), timer);
    void this.checkAndNotify(botId, setting.telegramId, bot);
  }

  private stopAdminTimer(botId: string, telegramId: string) {
    const key = this.timerKey(botId, telegramId);
    const timer = this.timers.get(key);

    if (timer) {
      clearInterval(timer);
      this.timers.delete(key);
    }
  }

  private timerKey(botId: string, telegramId: string) {
    return `${botId}:${telegramId}`;
  }

  private getIntervalMs(minutesValue: number) {
    const minutes = Math.max(
      1,
      Math.floor(Number(minutesValue || 10)),
    );

    return minutes * 60 * 1000;
  }

  private getCurrentAdminSetting(config: TelegramBot, ctx: Context) {
    const telegramId = this.getTelegramId(ctx);
    const current = telegramId
      ? this.getAdminSetting(config, telegramId)
      : undefined;

    return (
      current || {
        telegramId: telegramId || "",
        chatId: ctx.chat?.id ? String(ctx.chat.id) : telegramId || "",
        pollingEnabled: false,
        pollingIntervalMinutes: config.p2pPollingIntervalMinutes || 10,
        orderTtlMinutes: config.p2pOrderTtlMinutes || 15,
      }
    );
  }

  private getAdminSetting(config: TelegramBot, telegramId: string) {
    return this.parseChannelConfigs(config.channelConfigs).p2pNotificationSettings.find(
      (setting) => setting.telegramId === telegramId,
    );
  }

  private async saveCurrentAdminSetting(
    config: TelegramBot,
    ctx: Context,
    patch: Partial<
      Pick<
        P2pAdminNotificationSetting,
        "pollingEnabled" | "pollingIntervalMinutes" | "orderTtlMinutes"
      >
    >,
  ) {
    const telegramId = this.getTelegramId(ctx);

    if (!telegramId) {
      return config;
    }

    const current = this.parseChannelConfigs(config.channelConfigs);
    const existing = current.p2pNotificationSettings.find(
      (setting) => setting.telegramId === telegramId,
    );
    const nextSetting: P2pAdminNotificationSetting = {
      telegramId,
      chatId: ctx.chat?.id ? String(ctx.chat.id) : existing?.chatId || telegramId,
      pollingEnabled: existing?.pollingEnabled ?? false,
      pollingIntervalMinutes:
        existing?.pollingIntervalMinutes || config.p2pPollingIntervalMinutes || 10,
      orderTtlMinutes: existing?.orderTtlMinutes || config.p2pOrderTtlMinutes || 15,
      ...patch,
    };
    const p2pNotificationSettings = [
      ...current.p2pNotificationSettings.filter(
        (setting) => setting.telegramId !== telegramId,
      ),
      nextSetting,
    ];

    return this.prisma.telegramBot.update({
      where: { id: config.id },
      data: {
        channelConfigs: {
          ...current.raw,
          p2pNotificationSettings,
        },
      },
    });
  }

  private getTelegramId(ctx: Context) {
    return ctx.from?.id ? String(ctx.from.id) : "";
  }

  private formatReports(
    reports: P2pOpenOrdersReport[],
    options?: { includeEmpty?: boolean; ttlMinutes?: number },
  ) {
    if (!reports.length) {
      return "Аккаунты для проверки P2P-ордеров не выбраны.";
    }

    const lines = ["<b>Открытые P2P-ордера</b>"];
    let totalOrders = 0;
    let hasErrors = false;

    for (const [index, report] of reports.entries()) {
      if (index > 0) {
        lines.push("");
      }

      lines.push(
        `<b>${this.escapeHtml(report.title)}</b> (${report.exchangeId})`,
      );

      if (report.error) {
        hasErrors = true;
        lines.push(`Ошибка: ${this.escapeHtml(report.error)}`);
        continue;
      }

      if (!report.orders.length) {
        if (options?.includeEmpty) {
          lines.push("Открытых ордеров нет.");
        }
        continue;
      }

      totalOrders += report.orders.length;

      for (const [orderIndex, order] of report.orders.entries()) {
        if (orderIndex > 0) {
          lines.push("");
        }

        lines.push(
          [
            `Ордер: <code>${this.escapeHtml(order.orderId)}</code>`,
            `Статус: ${this.escapeHtml(this.formatOrderStatus(order.status))}`,
            `Создан: ${this.escapeHtml(this.formatOrderCreatedAt(order))}`,
            `Осталось: ${this.escapeHtml(
              this.formatOrderRemaining(order, options?.ttlMinutes),
            )}`,
            `Крипта: ${this.escapeHtml(this.formatPair(order.cryptoAmount, order.cryptoCurrency))}`,
            `Фиат: ${this.escapeHtml(this.formatPair(order.fiatAmount, order.fiatCurrency))}`,
            `Контрагент: ${this.escapeHtml(this.formatCounterparty(order))}`,
          ]
            .filter(Boolean)
            .join("\n"),
        );
      }
    }

    return lines.join("\n");
  }

  private parseChannelConfigs(value: unknown): {
    raw: Record<string, unknown>;
    p2pNotificationSettings: P2pAdminNotificationSetting[];
  } {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      return { raw: {}, p2pNotificationSettings: [] };
    }

    const source = value as Record<string, unknown>;
    const settings = Array.isArray(source.p2pNotificationSettings)
      ? source.p2pNotificationSettings
      : [];
    const p2pNotificationSettings = settings
      .map((item) => this.normalizeAdminSetting(item))
      .filter(
        (setting): setting is P2pAdminNotificationSetting => Boolean(setting),
      );
    const rawChatIds = Array.isArray(source.p2pNotificationChatIds)
      ? source.p2pNotificationChatIds
      : source.p2pNotificationChatId
        ? [source.p2pNotificationChatId]
        : [];
    const legacySettings = rawChatIds
      .map((item) => String(item || "").trim())
      .filter(Boolean)
      .filter(
        (chatId) =>
          !p2pNotificationSettings.some(
            (setting) => setting.telegramId === chatId,
          ),
      )
      .map((chatId) => ({
        telegramId: chatId,
        chatId,
        pollingEnabled: true,
        pollingIntervalMinutes: 10,
        orderTtlMinutes: 15,
      }));

    return {
      raw: source,
      p2pNotificationSettings: [...p2pNotificationSettings, ...legacySettings],
    };
  }

  private normalizeAdminSetting(value: unknown) {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      return null;
    }

    const source = value as Record<string, unknown>;
    const telegramId = String(source.telegramId || "").trim();
    const chatId = String(source.chatId || telegramId).trim();

    if (!telegramId || !chatId) {
      return null;
    }

    return {
      telegramId,
      chatId,
      pollingEnabled: this.toBoolean(source.pollingEnabled),
      pollingIntervalMinutes: Math.max(
        1,
        Math.floor(Number(source.pollingIntervalMinutes || 10)),
      ),
      orderTtlMinutes: Math.max(
        1,
        Math.floor(Number(source.orderTtlMinutes || 15)),
      ),
    };
  }

  private formatPair(amount?: string, currency?: string) {
    return [amount, currency].filter(Boolean).join(" ") || "-";
  }

  private formatOrderStatus(status?: string) {
    if (!status) {
      return "неизвестно";
    }

    const normalized = status.toLowerCase().replace(/[\s_-]+/g, "");
    const labels: Record<string, string> = {
      "0": "открыт",
      "1": "оплачен",
      "2": "отменён",
      "3": "завершён",
      "4": "апелляция",
      "5": "апелляция отменена",
      "103": "оплачивается",
      "104": "оплата не прошла",
      "105": "ошибка сделки",
      open: "открыт",
      opened: "открыт",
      created: "создан",
      pending: "ожидает оплаты",
      pendingpayment: "ожидает оплаты",
      trading: "в работе",
      buyerpay: "оплачен",
      buyerpaid: "оплачен",
      buyerpayed: "оплачен",
      distributing: "выдача крипты",
      pendingrelease: "ожидает выдачи",
      pendingappeal: "апелляция",
      inappeal: "апелляция",
      unpaid: "открыт",
      waitpay: "ожидает оплаты",
      waitingpay: "ожидает оплаты",
      waitingpayment: "ожидает оплаты",
      notpaid: "открыт",
      paid: "оплачен",
      completed: "завершён",
      complete: "завершён",
      canceled: "отменён",
      cancelled: "отменён",
      cancel: "отменён",
    };

    return labels[normalized] || status;
  }

  private formatOrderCreatedAt(order: P2pOpenOrder) {
    const date = this.parseOrderDate(order.createdAt);

    if (!date) {
      return "-";
    }

    return new Intl.DateTimeFormat("ru-RU", {
      dateStyle: "short",
      timeStyle: "medium",
      timeZone: "Europe/Moscow",
    }).format(date);
  }

  private formatOrderRemaining(order: P2pOpenOrder, ttlMinutesValue?: number) {
    const createdAt = this.parseOrderDate(order.createdAt);

    if (!createdAt) {
      return "-";
    }

    const ttlMinutes = Math.max(1, Math.floor(Number(ttlMinutesValue || 15)));
    const expiresAt = createdAt.getTime() + ttlMinutes * 60 * 1000;
    const remainingMs = expiresAt - Date.now();

    if (remainingMs <= 0) {
      return "истёк";
    }

    return this.formatDuration(remainingMs);
  }

  private parseOrderDate(value?: string) {
    if (!value) {
      return null;
    }

    const trimmed = String(value).trim();
    const numeric = Number(trimmed);

    if (Number.isFinite(numeric) && numeric > 0) {
      return new Date(numeric < 10_000_000_000 ? numeric * 1000 : numeric);
    }

    const date = new Date(trimmed);

    return Number.isNaN(date.getTime()) ? null : date;
  }

  private formatDuration(ms: number) {
    const totalSeconds = Math.max(0, Math.floor(ms / 1000));
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;

    if (hours > 0) {
      return `${hours} ч ${minutes} мин`;
    }

    return `${minutes} мин ${seconds} сек`;
  }

  private formatMinutes(value: number) {
    const minutes = Math.max(1, Math.floor(Number(value || 15)));

    return `${minutes} мин`;
  }

  private toBoolean(value: unknown) {
    return value === true || value === "true" || value === "1" || value === 1;
  }

  private formatCounterparty(order: P2pOpenOrder) {
    const name = order.counterpartyName || "-";
    const id = order.counterpartyId ? `ID: ${order.counterpartyId}` : "";

    return [name, id].filter(Boolean).join(" / ");
  }

  private escapeHtml(value: string) {
    return value
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  }
}
