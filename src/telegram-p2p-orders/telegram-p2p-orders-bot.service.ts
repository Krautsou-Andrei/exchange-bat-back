import { Injectable } from "@nestjs/common";
import { TelegramBot, TELEGRAM_BOT_FUNCTIONALITY } from "@prisma/client";
import { Context, Markup, Telegraf } from "telegraf";
import {
  ExchangeApiAccountsService,
  P2pOpenOrder,
  P2pOpenOrdersReport,
} from "src/exchange-api-accounts/exchange-api-accounts.service";
import { PrismaService } from "src/prisma/prisma.service";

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

  keyboard(config: TelegramBot) {
    if (!this.isP2pOrdersBot(config)) {
      return undefined;
    }

    return Markup.inlineKeyboard([
      [
        Markup.button.callback(
          config.p2pPollingEnabled ? "Отключить проверку" : "Включить проверку",
          "p2p_orders:toggle",
        ),
      ],
      [Markup.button.callback("Проверить сейчас", "p2p_orders:check")],
      [Markup.button.callback("Таймер ордера", "p2p_orders:ttl")],
    ]);
  }

  async start(config: TelegramBot, bot: Telegraf<Context>) {
    this.stop(config.id);

    if (!this.isP2pOrdersBot(config) || !config.p2pPollingEnabled) {
      return;
    }

    const intervalMs = this.getIntervalMs(config);
    const timer = setInterval(
      () => void this.checkAndNotify(config.id, bot),
      intervalMs,
    );
    this.timers.set(config.id, timer);
    void this.checkAndNotify(config.id, bot);
  }

  stop(botId: string) {
    const timer = this.timers.get(botId);

    if (timer) {
      clearInterval(timer);
      this.timers.delete(botId);
    }
  }

  async toggle(config: TelegramBot, ctx: Context, bot: Telegraf<Context>) {
    const currentConfig = await this.getFreshConfig(config.id);
    await this.rememberNotificationChat(currentConfig, ctx);
    const enabled = !currentConfig.p2pPollingEnabled;
    const updated = await this.prisma.telegramBot.update({
      where: { id: currentConfig.id },
      data: { p2pPollingEnabled: enabled },
    });

    if (enabled) {
      await this.start(updated, bot);
    } else {
      this.stop(currentConfig.id);
    }

    await ctx.reply(
      enabled
        ? "Проверка открытых P2P-ордеров включена."
        : "Проверка открытых P2P-ордеров отключена.",
      this.keyboard(updated),
    );
  }

  async promptOrderTtl(config: TelegramBot, ctx: Context) {
    const currentConfig = await this.getFreshConfig(config.id);
    await ctx.reply(
      `Текущий таймер окончания P2P-ордера: ${this.formatMinutes(
        currentConfig.p2pOrderTtlMinutes,
      )}.\n\nВведите новое значение в минутах:`,
      this.keyboard(currentConfig),
    );
  }

  async setOrderTtl(config: TelegramBot, ctx: Context, value: string) {
    const minutes = Math.floor(Number(String(value).replace(",", ".")));

    if (!Number.isFinite(minutes) || minutes < 1) {
      await ctx.reply(
        "Введите корректное количество минут, например: 15",
        this.keyboard(await this.getFreshConfig(config.id)),
      );
      return;
    }

    await this.prisma.telegramBot.update({
      where: { id: config.id },
      data: { p2pOrderTtlMinutes: minutes },
    });
    const updated = await this.getFreshConfig(config.id);

    await ctx.reply(
      `Таймер окончания P2P-ордера установлен: ${this.formatMinutes(minutes)}.`,
      this.keyboard(updated),
    );
  }

  async checkNow(config: TelegramBot, ctx: Context) {
    const currentConfig = await this.getFreshConfig(config.id);
    const configAfterChatUpdate =
      (await this.rememberNotificationChat(currentConfig, ctx)) ||
      currentConfig;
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
          ttlMinutes: freshConfig.p2pOrderTtlMinutes,
        }),
        {
          parse_mode: "HTML",
          ...this.keyboard(freshConfig),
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
        this.keyboard(await this.getFreshConfig(config.id)),
      );
    }
  }

  async checkAndNotify(botId: string, bot: Telegraf<Context>) {
    if (this.runningChecks.has(botId)) {
      return;
    }

    this.runningChecks.add(botId);

    try {
      const config = await this.prisma.telegramBot.findUnique({
        where: { id: botId },
      });

      if (!config || !this.isP2pOrdersBot(config) || !config.p2pPollingEnabled) {
        this.stop(botId);
        return;
      }

      const reports = await this.fetchReports(config);

      const recipients = await this.getRecipients(config);
      const message = this.formatReports(reports, {
        includeEmpty: true,
        ttlMinutes: config.p2pOrderTtlMinutes,
      });

      await Promise.all(
        recipients.map((telegramId) =>
          bot.telegram
            .sendMessage(telegramId, message, {
              parse_mode: "HTML",
              ...this.keyboard(config),
            })
            .catch((error) =>
              console.error("[telegram-p2p-orders] notify failed", {
                botId: config.id,
                telegramId,
                message: error instanceof Error ? error.message : String(error),
              }),
            ),
        ),
      );
    } finally {
      this.runningChecks.delete(botId);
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

  private async rememberNotificationChat(config: TelegramBot, ctx: Context) {
    if (!ctx.chat?.id) {
      return null;
    }

    const current = this.parseChannelConfigs(config.channelConfigs);
    const chatId = String(ctx.chat.id);
    const chatIds = Array.from(
      new Set([...(current.p2pNotificationChatIds || []), chatId]),
    );

    return this.prisma.telegramBot.update({
      where: { id: config.id },
      data: {
        channelConfigs: {
          ...current,
          p2pNotificationChatIds: chatIds,
        },
      },
    });
  }

  private async getRecipients(config: TelegramBot) {
    const p2pChatIds = this.parseChannelConfigs(
      config.channelConfigs,
    ).p2pNotificationChatIds;

    if (p2pChatIds?.length) {
      return p2pChatIds;
    }

    if (config.adminChatId?.trim()) {
      return [config.adminChatId.trim()];
    }

    const admins = await this.prisma.admin.findMany({
      where: {
        OR: [
          { role: "SUPER_ADMIN" },
          { id: { in: config.allowedAdminIds } },
        ],
        telegramId: { not: null },
      },
      select: { telegramId: true },
    });

    return [
      ...new Set(
        admins
          .map((admin) => admin.telegramId)
          .filter((telegramId): telegramId is string => Boolean(telegramId)),
      ),
    ];
  }

  private getIntervalMs(config: TelegramBot) {
    const minutes = Math.max(
      1,
      Math.floor(Number(config.p2pPollingIntervalMinutes || 10)),
    );

    return minutes * 60 * 1000;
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

      for (const order of report.orders) {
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

    if (totalOrders === 0 && !hasErrors && !options?.includeEmpty) {
      lines.push("");
      lines.push("Новых открытых ордеров нет.");
    }

    return lines.join("\n");
  }

  private parseChannelConfigs(value: unknown): {
    p2pNotificationChatIds?: string[];
  } {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      return {};
    }

    const source = value as Record<string, unknown>;
    const rawChatIds = Array.isArray(source.p2pNotificationChatIds)
      ? source.p2pNotificationChatIds
      : source.p2pNotificationChatId
        ? [source.p2pNotificationChatId]
        : [];
    const p2pNotificationChatIds = rawChatIds
      .map((item) => String(item || "").trim())
      .filter(Boolean);

    return {
      ...source,
      p2pNotificationChatIds,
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
