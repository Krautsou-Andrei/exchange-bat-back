import {
  BadRequestException,
  HttpException,
  Injectable,
  OnModuleDestroy,
  OnModuleInit,
} from "@nestjs/common";
import {
  ADMIN_ROLES,
  TELEGRAM_BOT_FUNCTIONALITY,
  TelegramBot,
} from "@prisma/client";
import { Context, Markup, Telegraf } from "telegraf";
import axios from "axios";
import { AuthService } from "src/auth/auth.service";
import { ExchangeService } from "src/exchange/exchange.service";
import { PrismaService } from "src/prisma/prisma.service";
import { UserService } from "src/user/user.service";
import {
  CreateTelegramBotDto,
  UpdateTelegramBotDto,
} from "./dto/telegram-bot.dto";

type Wizard = {
  step: "user" | "pair" | "from" | "to";
  userId?: string;
  rateId?: string;
  fromCurrency?: string;
  toCurrency?: string;
  fromAmount?: number;
  useCurrentUser?: boolean;
};

@Injectable()
export class TelegramBotRegistryService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly bots = new Map<string, Telegraf<Context>>();
  private readonly states = new Map<string, Wizard>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly auth: AuthService,
    private readonly users: UserService,
    private readonly exchange: ExchangeService,
  ) {}

  async onModuleInit() {
    const configs = await this.prisma.telegramBot.findMany({
      where: { isActive: true },
    });
    configs.forEach((config) => void this.launch(config));
  }

  onModuleDestroy() {
    this.bots.forEach((bot) => bot.stop("application shutdown"));
  }

  async list() {
    const data = await this.prisma.telegramBot.findMany({
      orderBy: { createdAt: "desc" },
    });
    return { data: data.map((item) => this.safe(item)), total: data.length };
  }

  async get(id: string) {
    return this.safe(
      await this.prisma.telegramBot.findUniqueOrThrow({ where: { id } }),
    );
  }

  async create(dto: CreateTelegramBotDto) {
    await this.checkToken(dto.botToken, dto.botUsername);
    const item = await this.prisma.telegramBot.create({
      data: this.clean(dto),
    });
    if (item.isActive) await this.launch(item);
    return this.safe(item);
  }

  async update(id: string, dto: UpdateTelegramBotDto) {
    const current = await this.prisma.telegramBot.findUniqueOrThrow({
      where: { id },
    });
    if (dto.botToken || dto.botUsername) {
      await this.checkToken(
        dto.botToken || current.botToken,
        dto.botUsername || current.botUsername,
      );
    }
    this.stop(id);
    const item = await this.prisma.telegramBot.update({
      where: { id },
      data: this.clean(dto),
    });
    if (item.isActive) await this.launch(item);
    return this.safe(item);
  }

  async remove(id: string) {
    this.stop(id);
    await this.prisma.telegramBot.delete({ where: { id } });
    return { id };
  }

  private async launch(config: TelegramBot) {
    if (this.bots.has(config.id)) return;
    const bot = new Telegraf<Context>(config.botToken);
    bot.start(async (ctx) => {
      await this.users.findOrCreateUser(String(ctx.from.id), ctx.from.username);
      await ctx.reply(`Добро пожаловать в ${config.title}`);
    });
    if (config.functionality === TELEGRAM_BOT_FUNCTIONALITY.EXCHANGE_QR) {
      bot.command("create", (ctx) => this.begin(config, ctx));
      bot.command("cancel", (ctx) => this.cancel(config, ctx));
      bot.action("create:skip", (ctx) => this.useOwnUser(config, ctx));
      bot.action(/^create:pair:(.+)$/, (ctx) => this.choosePair(config, ctx));
      bot.on("text", (ctx) => this.onText(config, ctx));
    }
    bot.catch((error) =>
      console.error(`[telegram:${config.botUsername}]`, error),
    );
    this.bots.set(config.id, bot);
    await bot.telegram.setMyCommands(
      config.functionality === TELEGRAM_BOT_FUNCTIONALITY.EXCHANGE_QR
        ? [
            { command: "start", description: "Регистрация или авторизация" },
            { command: "create", description: "Создать QR для обмена" },
            { command: "cancel", description: "Отменить создание" },
          ]
        : [{ command: "start", description: "Регистрация или авторизация" }],
    );
    void bot.launch().catch((error) => {
      this.bots.delete(config.id);
      console.error(`Failed to launch @${config.botUsername}`, error);
    });
  }

  private stop(id: string) {
    this.bots.get(id)?.stop("configuration changed");
    this.bots.delete(id);
  }

  private stateKey(config: TelegramBot, telegramId: number) {
    return `${config.id}:${telegramId}`;
  }

  private async allowed(config: TelegramBot, ctx: Context) {
    if (!ctx.from) return false;
    const telegramId = String(ctx.from.id);
    const role = await this.auth.getAdminRoleByTelegramId(telegramId);
    let allowed = role === ADMIN_ROLES.SUPER_ADMIN;

    if (role === ADMIN_ROLES.ADMIN || role === ADMIN_ROLES.OPERATOR) {
      const admin = await this.prisma.admin.findUnique({
        where: { telegramId },
        select: { id: true },
      });
      allowed = Boolean(admin && config.allowedAdminIds.includes(admin.id));
    }
    if (!allowed) await ctx.reply("Недостаточно прав");
    return allowed;
  }

  private async begin(config: TelegramBot, ctx: Context) {
    if (!ctx.from || !(await this.allowed(config, ctx))) return;
    this.states.set(this.stateKey(config, ctx.from.id), { step: "user" });
    await ctx.reply(
      "Введите Telegram ID пользователя или нажмите «Пропустить».\n/cancel — отмена",
      Markup.inlineKeyboard([
        Markup.button.callback("Пропустить", "create:skip"),
      ]),
    );
  }

  private async useOwnUser(config: TelegramBot, ctx: Context) {
    if (!ctx.from || !(await this.allowed(config, ctx))) return;
    await ctx.answerCbQuery();
    const state = this.states.get(this.stateKey(config, ctx.from.id));
    if (!state) return;
    const user = await this.users.findOrCreateUser(
      String(ctx.from.id),
      ctx.from.username,
    );
    state.userId = user.id;
    state.useCurrentUser = true;
    await ctx.reply(
      `Обмен будет создан для вашего Telegram ID: ${ctx.from.id}`,
    );
    await this.showPairs(ctx, state);
  }

  private async showPairs(ctx: Context, state: Wizard) {
    const rates = await this.prisma.currencyRate.findMany({
      where: { fromCurrency: { equals: "RUB", mode: "insensitive" } },
      distinct: ["fromCurrency", "toCurrency"],
      orderBy: [{ order: "asc" }, { toCurrency: "asc" }],
    });
    if (!rates.length) {
      await ctx.reply("Нет пар, у которых первой валютой является RUB.");
      return;
    }
    state.step = "pair";
    await ctx.reply(
      "Выберите валютную пару:",
      Markup.inlineKeyboard(
        rates.map((rate) => [
          Markup.button.callback(
            `${rate.fromCurrency} → ${rate.toCurrency}`,
            `create:pair:${rate.id}`,
          ),
        ]),
      ),
    );
  }

  private async choosePair(config: TelegramBot, ctx: Context) {
    if (!ctx.from || !(await this.allowed(config, ctx))) return;
    const state = this.states.get(this.stateKey(config, ctx.from.id));
    const data = (ctx.callbackQuery as { data?: string }).data || "";
    const rate = await this.prisma.currencyRate.findUnique({
      where: { id: data.replace("create:pair:", "") },
    });
    if (!state || !rate || rate.fromCurrency.toUpperCase() !== "RUB") return;
    Object.assign(state, {
      step: "from",
      rateId: rate.id,
      fromCurrency: rate.fromCurrency,
      toCurrency: rate.toCurrency,
    });
    await ctx.answerCbQuery();
    await ctx.reply(`Введите сумму отдачи в ${rate.fromCurrency}:`);
  }

  private async onText(config: TelegramBot, ctx: Context) {
    if (!ctx.from || !(await this.allowed(config, ctx))) return;
    const key = this.stateKey(config, ctx.from.id);
    const state = this.states.get(key);
    if (!state || state.step === "pair") return;
    const value = (ctx.message as { text: string }).text.trim();
    if (value.startsWith("/")) return;

    if (state.step === "user") {
      const telegramId = value.replace(/^@/, "").trim();
      if (!/^\d+$/.test(telegramId)) {
        await ctx.reply("Telegram ID должен состоять только из цифр.");
        return;
      }
      const user = await this.prisma.user.findUnique({
        where: { telegramId },
      });
      if (!user) {
        await ctx.reply(
          "Пользователь с таким Telegram ID не найден. Он должен сначала запустить одного из ботов.",
        );
        return;
      }
      state.userId = user.id;
      state.useCurrentUser = false;
      await this.showPairs(ctx, state);
      return;
    }

    const amount = Number(value.replace(",", "."));
    if (!Number.isFinite(amount) || amount <= 0) {
      await ctx.reply("Введите положительное число.");
      return;
    }
    if (state.step === "from") {
      state.fromAmount = amount;
      state.step = "to";
      await ctx.reply(`Введите сумму получения в ${state.toCurrency}:`);
      return;
    }

    try {
      const deliveryOptions = {
        suppressNotifications: Boolean(state.useCurrentUser),
      };
      const result = await this.exchange.create(
        state.userId!,
        {
          fromCurrency: state.fromCurrency!,
          toCurrency: state.toCurrency!,
          fromAmount: state.fromAmount!,
          toAmount: amount,
          rate: `${state.fromAmount}/${amount}`,
          rateId: state.rateId,
        },
        deliveryOptions,
      );
      await this.exchange.sendRubQr(result.data.id, deliveryOptions);
      const saved = await this.prisma.exchange.findUnique({
        where: { id: result.data.id },
        include: { payment: true },
      });
      if (!saved?.payment?.qrUrl)
        throw new BadRequestException("Провайдер не вернул QR");
      const qrFile = await this.downloadQr(
        saved.payment.qrUrl,
        saved.payment.providerPayload,
      );
      await ctx.replyWithPhoto(qrFile, {
        caption: `QR обмена #${saved.id}\n${saved.fromAmount} ${saved.fromCurrency} → ${saved.toAmount} ${saved.toCurrency}`,
      });
      if (config.adminChatId && String(ctx.chat?.id) !== config.adminChatId) {
        await ctx.telegram
          .sendPhoto(config.adminChatId, qrFile, {
            caption: `Создан QR обмена #${saved.id}`,
          })
          .catch((notificationError) =>
            console.error(
              `[telegram:${config.botUsername}] admin notification failed`,
              notificationError,
            ),
          );
      }
      this.states.delete(key);
    } catch (error) {
      await ctx.reply(
        `Не удалось создать QR: ${this.getSafeErrorMessage(error)}`,
      );
    }
  }

  private async cancel(config: TelegramBot, ctx: Context) {
    if (!ctx.from) return;
    this.states.delete(this.stateKey(config, ctx.from.id));
    await ctx.reply("Создание обмена отменено.");
  }

  private async checkToken(token: string, username: string) {
    const me = await new Telegraf(token).telegram.getMe().catch(() => {
      throw new BadRequestException("BOT_TOKEN не принят Telegram");
    });
    if (
      me.username.toLowerCase() !== username.replace(/^@/, "").toLowerCase()
    ) {
      throw new BadRequestException(
        `BOT_USERNAME не совпадает: Telegram вернул @${me.username}`,
      );
    }
  }

  private async downloadQr(qrUrl: string, providerPayload: unknown) {
    const payload =
      providerPayload &&
      typeof providerPayload === "object" &&
      !Array.isArray(providerPayload)
        ? (providerPayload as Record<string, unknown>)
        : undefined;
    const cookie =
      typeof payload?.__setCookie === "string"
        ? payload.__setCookie
        : undefined;
    const response = await axios.get<ArrayBuffer>(qrUrl, {
      responseType: "arraybuffer",
      timeout: 15000,
      headers: {
        Accept: "image/*,*/*",
        ...(cookie ? { Cookie: cookie } : {}),
      },
    });

    return {
      source: Buffer.from(response.data),
      filename: "exchange-qr.jpg",
    };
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
        const providerMessage =
          typeof details.error === "string" ? details.error.trim() : "";
        const message =
          typeof details.message === "string" ? details.message.trim() : "";
        const code =
          typeof details.code === "string" && details.code.trim()
            ? ` (${details.code.trim()})`
            : "";

        if (providerMessage) return `${providerMessage}${code}`;
        if (message) return `${message}${code}`;
      }
    }

    return error instanceof Error ? error.message : "неизвестная ошибка";
  }

  private clean<T extends Partial<CreateTelegramBotDto>>(dto: T) {
    return {
      ...dto,
      ...(dto.botUsername
        ? { botUsername: dto.botUsername.replace(/^@/, "") }
        : {}),
      ...(dto.appUrl ? { appUrl: dto.appUrl.replace(/\/$/, "") } : {}),
    };
  }

  private safe(item: TelegramBot) {
    return { ...item, botToken: "", hasBotToken: true };
  }
}
