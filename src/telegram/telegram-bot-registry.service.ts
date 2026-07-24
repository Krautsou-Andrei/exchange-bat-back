import {
  BadRequestException,
  HttpException,
  Injectable,
  OnModuleDestroy,
  OnModuleInit,
} from "@nestjs/common";
import {
  ADMIN_ROLES,
  CurrencyRate,
  Prisma,
  QR_BOT_STAFF_ROLE,
  TELEGRAM_BOT_FUNCTIONALITY,
  TelegramBot,
} from "@prisma/client";
import { Context, Markup, Telegraf } from "telegraf";
import axios from "axios";
import { randomUUID } from "crypto";
import * as XLSX from "xlsx";
import { AuthService } from "src/auth/auth.service";
import { ExchangeService } from "src/exchange/exchange.service";
import { PrismaService } from "src/prisma/prisma.service";
import { UserService } from "src/user/user.service";
import {
  CreateTelegramBotDto,
  UpdateTelegramBotDto,
} from "./dto/telegram-bot.dto";
import { ExchangeApiAccountsService } from "src/exchange-api-accounts/exchange-api-accounts.service";
import { SecretCryptoService } from "src/shared/services/secret-crypto.service";
import { TelegramButtonService } from "src/shared/services/telegram-button.service";
import { TelegramMessageService } from "src/shared/services/telegram-message.service";
import { ThaiNameGenerator } from "src/shared/lib/thai-name-generator";
import {
  TelegramPostInlineButton,
  TelegramPostSchedulerService,
} from "./telegram-post-scheduler.service";

type Wizard = {
  step:
    | "user"
    | "pair"
    | "from"
    | "confirm"
    | "editFrom"
    | "editTo"
    | "creating"
    | "managerTelegramId"
    | "managerPercent"
    | "sellerTelegramId"
    | "sellerPercent"
    | "staffUpdatePercent"
    | "thai_count"
    | "post_custom_message"
    | "post_custom_button";
  userId?: string;
  rateId?: string;
  receiveMethodId?: string | null;
  fromCurrency?: string;
  toCurrency?: string;
  fromAmount?: number;
  useCurrentUser?: boolean;
  userTelegramId?: string;
  toAmount?: number;
  rate?: string;
  amountMode?: "from" | "to";
  creatorStaffId?: string;
  creatorMinPercent?: number;
  rateAdjustedByRole?: boolean;
  newStaffTelegramId?: string;
  newStaffUsername?: string;
  updateStaffPercentId?: string;
  postChannelChatIds?: string[];
  postSourceChatId?: number | string;
  postSourceMessageId?: number;
};

@Injectable()
export class TelegramBotRegistryService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly bots = new Map<string, Telegraf<Context>>();
  private readonly states = new Map<string, Wizard>();
  private readonly thaiNameGenerator = new ThaiNameGenerator();
  private readonly thaiNameFiles = new Map<
    string,
    { buffer: Buffer; filename: string; expiresAt: number }
  >();

  constructor(
    private readonly prisma: PrismaService,
    private readonly auth: AuthService,
    private readonly users: UserService,
    private readonly exchange: ExchangeService,
    private readonly exchangeApiAccounts: ExchangeApiAccountsService,
    private readonly secretCrypto: SecretCryptoService,
    private readonly telegramButtonService: TelegramButtonService,
    private readonly telegramMessageService: TelegramMessageService,
    private readonly telegramPostScheduler: TelegramPostSchedulerService,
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

  async listQrStaff(params: {
    botId?: string;
    role?: QR_BOT_STAFF_ROLE;
    page?: number;
    limit?: number;
  }) {
    const page = Math.max(Number(params.page || 1), 1);
    const limit = Math.max(Number(params.limit || 25), 1);
    const where = {
      ...(params.botId ? { botId: params.botId } : {}),
      ...(params.role ? { role: params.role } : {}),
    };
    const [data, total] = await Promise.all([
      this.prisma.qrBotStaff.findMany({
        where,
        skip: (page - 1) * limit,
        take: limit,
        orderBy: [{ createdAt: "desc" }],
      }),
      this.prisma.qrBotStaff.count({ where }),
    ]);

    return { data, total };
  }

  async getQrStaff(id: string) {
    return this.prisma.qrBotStaff.findUniqueOrThrow({ where: { id } });
  }

  async createQrStaff(dto: {
    botId: string;
    role: QR_BOT_STAFF_ROLE;
    telegramId: string;
    username?: string | null;
    name?: string | null;
    minRatePercent?: number | string | null;
    hasAccess?: boolean | string | null;
    createdByAdminId?: string | null;
    parentStaffId?: string | null;
  }) {
    const staff = await this.prisma.qrBotStaff.create({
      data: this.cleanQrStaffPayload(
        dto,
      ) as Prisma.QrBotStaffUncheckedCreateInput,
    });
    await this.notifyQrStaffChanged(staff, "Вам назначена роль в QR-боте.");
    return staff;
  }

  async updateQrStaff(
    id: string,
    dto: Partial<{
      botId: string;
      role: QR_BOT_STAFF_ROLE;
      telegramId: string;
      username: string | null;
      name: string | null;
      minRatePercent: number | string | null;
      hasAccess: boolean | string | null;
      createdByAdminId: string | null;
      parentStaffId: string | null;
    }>,
  ) {
    const staff = await this.prisma.qrBotStaff.update({
      where: { id },
      data: this.cleanQrStaffPayload(
        dto,
        true,
      ) as Prisma.QrBotStaffUncheckedUpdateInput,
    });
    await this.notifyQrStaffChanged(
      staff,
      "Ваши настройки в QR-боте изменены.",
    );
    return staff;
  }

  async removeQrStaff(id: string, reassignToStaffId?: string | null) {
    const staff = await this.prisma.qrBotStaff.findUniqueOrThrow({
      where: { id },
    });

    if (reassignToStaffId) {
      await this.prisma.qrBotStaff.updateMany({
        where: { parentStaffId: staff.id },
        data: { parentStaffId: reassignToStaffId },
      });
    }

    await this.prisma.qrBotStaff.delete({ where: { id } });
    return { id };
  }

  async buildQrSalesExcel(botId: string) {
    const exchanges = await this.prisma.exchange.findMany({
      where: { telegramBotId: botId },
      include: { qrBotStaff: true },
      orderBy: { createdAt: "desc" },
      take: 10000,
    });
    const rows = exchanges.map((exchange) => ({
      "Дата/время": exchange.createdAt.toISOString(),
      "Сумма оплаченная в рублях":
        exchange.fromCurrency.toUpperCase() === "RUB"
          ? exchange.fromAmount
          : "",
      Курс: this.formatDisplayRateText(
        exchange.fromAmount,
        exchange.toAmount,
        exchange.fromCurrency,
        exchange.toCurrency,
      ),
      "Сконвертированная в баты сумма":
        exchange.toCurrency.toUpperCase() === "THB" ? exchange.toAmount : "",
      "Сконвертированная сумма": exchange.toAmount,
      Валюта: exchange.toCurrency,
      Продавец:
        exchange.qrBotStaff?.username || exchange.qrBotStaff?.telegramId || "",
      Статус: exchange.statusExchange,
    }));
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      workbook,
      XLSX.utils.json_to_sheet(rows),
      "QR sales",
    );
    return XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }) as Buffer;
  }

  async create(dto: CreateTelegramBotDto) {
    this.assertRequiredChannel(dto);
    await this.checkToken(dto.botToken, dto.botUsername);
    await this.checkForumAccess(dto.botToken, dto.adminChatId);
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
    this.assertRequiredChannel({ ...current, ...dto });
    if (dto.botToken || dto.botUsername) {
      await this.checkToken(
        dto.botToken || this.secretCrypto.decrypt(current.botToken)!,
        dto.botUsername || current.botUsername,
      );
    }
    await this.checkForumAccess(
      dto.botToken || this.secretCrypto.decrypt(current.botToken)!,
      dto.adminChatId === undefined ? current.adminChatId : dto.adminChatId,
    );
    this.stop(id);
    const item = await this.prisma.telegramBot.update({
      where: { id },
      data: this.clean(dto),
    });
    if (item.isActive) await this.launch(item);
    return this.safe(item);
  }

  async remove(id: string) {
    const exchangeCount = await this.prisma.exchange.count({
      where: { telegramBotId: id },
    });
    if (exchangeCount > 0) {
      throw new BadRequestException(
        "Бота с созданными обменами нельзя удалить: отключите его, чтобы сохранить маршрутизацию уведомлений",
      );
    }
    this.stop(id);
    await this.prisma.telegramBot.delete({ where: { id } });
    return { id };
  }

  private async launch(config: TelegramBot) {
    if (this.bots.has(config.id)) return;
    const bot = new Telegraf<Context>(
      this.secretCrypto.decrypt(config.botToken)!,
    );
    bot.start(async (ctx) => {
      await this.users.findOrCreateUser(String(ctx.from.id), ctx.from.username);
      const keyboard = await this.createMainKeyboard(config, ctx);
      const message =
        config.functionality === TELEGRAM_BOT_FUNCTIONALITY.EXCHANGE_BALANCES
          ? await this.telegramMessageService.renderTemplate(
              "EXCHANGE_BALANCES_WELCOME",
              { titleApp: config.title },
            )
          : config.functionality === TELEGRAM_BOT_FUNCTIONALITY.THAI_NAMES
            ? await this.telegramMessageService.renderTemplate(
                "THAI_NAMES_WELCOME",
                { titleApp: config.title },
              )
            : `Добро пожаловать в ${config.title}`;
      if (keyboard) {
        await ctx.reply(message, keyboard);
      } else {
        await ctx.reply(message);
      }
    });
    if (config.functionality === TELEGRAM_BOT_FUNCTIONALITY.EXCHANGE_QR) {
      bot.command("create", (ctx) => this.begin(config, ctx));
      bot.hears("Создать QR", (ctx) => this.begin(config, ctx));
      bot.hears("Отменить QR", (ctx) => this.cancel(config, ctx));
      bot.command("manager", (ctx) => this.beginCreateManager(config, ctx));
      bot.hears("Создать менеджера", (ctx) =>
        this.beginCreateManager(config, ctx),
      );
      bot.command("seller", (ctx) => this.beginCreateSeller(config, ctx));
      bot.hears("Создать продавца", (ctx) =>
        this.beginCreateSeller(config, ctx),
      );
      bot.command("staff", (ctx) => this.showQrStaff(config, ctx));
      bot.hears("Сотрудники QR", (ctx) => this.showQrStaff(config, ctx));
      bot.command("sales", (ctx) => this.sendQrSalesReport(config, ctx));
      bot.hears("Продажи QR", (ctx) => this.sendQrSalesReport(config, ctx));
      bot.action("create:begin", async (ctx) => {
        await this.answerCallbackQuerySafe(ctx);
        await this.begin(config, ctx);
      });
      bot.command("cancel", (ctx) => this.cancel(config, ctx));
      bot.action(/^staff:toggle:(.+)$/, (ctx) =>
        this.toggleQrStaffAccess(config, ctx),
      );
      bot.action(/^staff:percent:(.+)$/, (ctx) =>
        this.beginUpdateQrStaffPercent(config, ctx),
      );
      bot.action(/^staff:disable-manager:(.+)$/, (ctx) =>
        this.askDisableManagerStrategy(config, ctx),
      );
      bot.action(/^staff:disable-manager-keep:(.+)$/, (ctx) =>
        this.disableManagerAndKeepSellers(config, ctx),
      );
      bot.action(/^staff:disable-manager-sellers:(.+)$/, (ctx) =>
        this.disableManagerAndSellers(config, ctx),
      );
      bot.action(/^staff:disable-manager-transfer:(.+)$/, (ctx) =>
        this.askTransferManager(config, ctx),
      );
      bot.action(/^staff:disable-manager-transfer-to:([^:]+):([^:]+)$/, (ctx) =>
        this.disableManagerAndTransferSellers(config, ctx),
      );
      bot.action("create:skip", (ctx) => this.useOwnUser(config, ctx));
      bot.action(/^create:pair:(.+)$/, (ctx) => this.choosePair(config, ctx));
      bot.action("create:confirm", (ctx) => this.confirmCreate(config, ctx));
      bot.action("create:edit-from", (ctx) => this.editFromAmount(config, ctx));
      bot.action("create:edit-to", (ctx) => this.editToAmount(config, ctx));
      bot.on("text", (ctx) => this.onText(config, ctx));
    }
    if (this.isPostingBot(config)) {
      bot.command("posts", (ctx) => this.showPostMenu(config, ctx));
      bot.hears("Отправить посты", (ctx) => this.showPostMenu(config, ctx));
      bot.action(/^post:send:(.+)$/, (ctx) => this.sendSavedPost(config, ctx));
      bot.action(/^post:confirm:(.+)$/, (ctx) =>
        this.confirmSavedPost(config, ctx),
      );
      bot.action(/^post:button:(app|bot|none):(.+)$/, (ctx) =>
        this.sendSavedPostWithButton(config, ctx),
      );
      bot.action(/^post:custom-button:(app|bot|none)$/, (ctx) =>
        this.sendCustomPostWithButton(config, ctx),
      );
      bot.action("post:custom", (ctx) => this.showPostChannels(config, ctx));
      bot.action(/^post:channel:(.+)$/, (ctx) =>
        this.selectPostChannel(config, ctx),
      );
      bot.on(["photo", "document", "video", "animation"], (ctx) =>
        this.onPostContent(config, ctx),
      );
      if (config.functionality === TELEGRAM_BOT_FUNCTIONALITY.CHANNEL_POSTING) {
        bot.on("text", (ctx) => this.onText(config, ctx));
      }
    }
    if (config.functionality === TELEGRAM_BOT_FUNCTIONALITY.EXCHANGE_BALANCES) {
      bot.command("check", (ctx) => this.checkBalances(config, ctx));
      bot.hears("Проверить балансы", (ctx) => this.checkBalances(config, ctx));
      bot.action("balances:check", async (ctx) => {
        await this.answerCallbackQuerySafe(ctx);
        await this.checkBalances(config, ctx);
      });
    }
    if (config.functionality === TELEGRAM_BOT_FUNCTIONALITY.THAI_NAMES) {
      bot.command("generate", (ctx) => this.beginThaiNames(config, ctx));
      bot.hears("Сгенерировать список имен", (ctx) =>
        this.beginThaiNames(config, ctx),
      );
      bot.command("cancel", (ctx) => this.cancel(config, ctx));
      bot.action("thai_names:begin", async (ctx) => {
        await this.answerCallbackQuerySafe(ctx);
        await this.beginThaiNames(config, ctx);
      });
      bot.action(/^thai_names:download:(.+)$/, (ctx) =>
        this.downloadThaiNames(config, ctx),
      );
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
            { command: "manager", description: "Создать менеджера" },
            { command: "seller", description: "Создать продавца" },
            { command: "staff", description: "Сотрудники QR" },
            { command: "sales", description: "Отчёт продаж QR" },
            { command: "posts", description: "Отправить посты" },
            { command: "cancel", description: "Отменить создание" },
          ]
        : config.functionality === TELEGRAM_BOT_FUNCTIONALITY.EXCHANGE_BALANCES
          ? [
              { command: "start", description: "Регистрация или авторизация" },
              { command: "check", description: "Проверить балансы" },
            ]
          : config.functionality === TELEGRAM_BOT_FUNCTIONALITY.THAI_NAMES
            ? [
                {
                  command: "start",
                  description: "Регистрация или авторизация",
                },
                {
                  command: "generate",
                  description: "Сгенерировать список имен",
                },
                { command: "cancel", description: "Отменить генерацию" },
              ]
            : [
                {
                  command: "start",
                  description: "Регистрация или авторизация",
                },
                { command: "posts", description: "Отправить посты" },
              ],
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

  private async getQrAccess(config: TelegramBot, ctx: Context) {
    if (!ctx.from) return null;
    const telegramId = String(ctx.from.id);
    const role = await this.auth.getAdminRoleByTelegramId(telegramId);
    const admin = role
      ? await this.prisma.admin.findUnique({
          where: { telegramId },
          select: { id: true, role: true },
        })
      : null;
    const isSuperAdmin = role === ADMIN_ROLES.SUPER_ADMIN;
    const isConfiguredAdmin =
      Boolean(admin) &&
      (role === ADMIN_ROLES.ADMIN || role === ADMIN_ROLES.OPERATOR) &&
      config.allowedAdminIds.includes(admin!.id);
    const staff = await this.prisma.qrBotStaff.findUnique({
      where: {
        botId_telegramId: {
          botId: config.id,
          telegramId,
        },
      },
    });
    const staffEffectivePercent = staff?.hasAccess
      ? await this.getQrStaffEffectivePercent(staff.id)
      : 0;

    if (isSuperAdmin || isConfiguredAdmin) {
      return {
        level: "ADMIN" as const,
        adminId: admin?.id,
        isSuperAdmin,
        staff,
        canPost: isSuperAdmin || role === ADMIN_ROLES.ADMIN,
        canCreateManager: isSuperAdmin || role === ADMIN_ROLES.ADMIN,
        canCreateSeller: Boolean(
          staff?.hasAccess && staff.role === QR_BOT_STAFF_ROLE.MANAGER,
        ),
        canCreateQr: true,
        minPercent: staffEffectivePercent,
      };
    }

    if (staff?.hasAccess) {
      return {
        level: staff.role,
        adminId: undefined,
        staff,
        canPost: false,
        canCreateManager: false,
        canCreateSeller: staff.role === QR_BOT_STAFF_ROLE.MANAGER,
        canCreateQr: true,
        minPercent: staffEffectivePercent,
      };
    }

    return null;
  }

  private async allowed(config: TelegramBot, ctx: Context) {
    const access = await this.getQrAccess(config, ctx);
    if (!access?.canCreateQr) await ctx.reply("Недостаточно прав");
    return Boolean(access?.canCreateQr);
  }

  private async ensureCanPost(config: TelegramBot, ctx: Context) {
    if (!ctx.from) return false;
    const access = await this.getQrAccess(config, ctx);
    if (!access?.canPost) {
      await ctx.reply("Недостаточно прав для отправки постов.");
      return false;
    }
    return true;
  }

  private async begin(config: TelegramBot, ctx: Context) {
    if (!ctx.from) return;
    const access = await this.getQrAccess(config, ctx);
    if (!access?.canCreateQr) {
      await ctx.reply("Недостаточно прав");
      return;
    }
    this.states.set(this.stateKey(config, ctx.from.id), {
      step: "user",
      creatorStaffId: access.staff?.id,
      creatorMinPercent: access.minPercent,
    });
    await ctx.reply(
      "Введите Telegram ID пользователя или нажмите «Пропустить».\n/cancel — отмена",
      Markup.inlineKeyboard([
        Markup.button.callback("Пропустить", "create:skip"),
      ]),
    );
  }

  private async useOwnUser(config: TelegramBot, ctx: Context) {
    await this.answerCallbackQuerySafe(ctx);
    if (!ctx.from || !(await this.allowed(config, ctx))) return;
    const state = this.states.get(this.stateKey(config, ctx.from.id));
    if (!state) return;
    const user = await this.users.findOrCreateUser(
      String(ctx.from.id),
      ctx.from.username,
    );
    state.userId = user.id;
    state.useCurrentUser = true;
    state.userTelegramId = String(ctx.from.id);
    await ctx.reply(
      `Обмен будет создан для вашего Telegram ID: ${ctx.from.id}`,
    );
    await this.showPairs(ctx, state);
  }

  private async showPairs(ctx: Context, state: Wizard) {
    const [allRates, methods] = await Promise.all([
      this.prisma.currencyRate.findMany({
        where: { showInQrBot: true },
        orderBy: [
          { order: "asc" },
          { fromCurrency: "asc" },
          { toCurrency: "asc" },
          { minAmount: "asc" },
        ],
      }),
      this.prisma.exchangeMethod.findMany({ where: { isActive: true } }),
    ]);
    const methodTitleById = new Map(
      methods.map((method) => [method.id, method.title]),
    );
    const rates = this.groupQrBotRates(allRates);
    if (!rates.length) {
      await ctx.reply("Нет валютных пар, включенных для QR-бота.");
      return;
    }
    state.step = "pair";
    await ctx.reply(
      "Выберите валютную пару:",
      Markup.inlineKeyboard(
        rates.map((rate) => {
          const methodTitle = rate.receiveMethodId
            ? methodTitleById.get(rate.receiveMethodId) || rate.receiveMethodId
            : "";
          const rangeTitle = this.formatQrRateButtonTitle(rate, methodTitle);

          return [
            Markup.button.callback(rangeTitle, `create:pair:${rate.id}`),
            Markup.button.callback(
              "Обратный обмен",
              `create:pair:${rate.id}:reverse`,
            ),
          ];
        }),
      ),
    );
  }

  private async choosePair(config: TelegramBot, ctx: Context) {
    await this.answerCallbackQuerySafe(ctx);
    if (!ctx.from || !(await this.allowed(config, ctx))) return;
    const state = this.states.get(this.stateKey(config, ctx.from.id));
    const data = (ctx.callbackQuery as { data?: string }).data || "";
    const pairPayload = data.replace("create:pair:", "");
    const reverse = pairPayload.endsWith(":reverse");
    const rateId = reverse ? pairPayload.replace(/:reverse$/, "") : pairPayload;
    const rate = await this.prisma.currencyRate.findUnique({
      where: { id: rateId },
    });
    if (!state || !rate || !rate.showInQrBot) return;
    Object.assign(state, {
      step: "from",
      rateId: rate.id,
      receiveMethodId: rate.receiveMethodId,
      fromCurrency: rate.fromCurrency,
      toCurrency: rate.toCurrency,
      amountMode: reverse ? "to" : "from",
    });

    await ctx.reply(
      reverse
        ? `Введите сумму, которую хотите получить в ${rate.toCurrency}:`
        : `Введите сумму в ${rate.fromCurrency}:`,
    );
  }

  private async onText(config: TelegramBot, ctx: Context) {
    if (!ctx.from || !(await this.allowed(config, ctx))) return;
    const key = this.stateKey(config, ctx.from.id);
    const state = this.states.get(key);
    const value = (ctx.message as { text: string }).text.trim();
    if (value.startsWith("/")) return;

    if (
      value === "Создать QR" &&
      config.functionality === TELEGRAM_BOT_FUNCTIONALITY.EXCHANGE_QR
    ) {
      await this.begin(config, ctx);
      return;
    }

    if (
      value === "Отменить QR" &&
      config.functionality === TELEGRAM_BOT_FUNCTIONALITY.EXCHANGE_QR
    ) {
      await this.cancel(config, ctx);
      return;
    }

    if (value === "Отправить посты" && this.isPostingBot(config)) {
      await this.showPostMenu(config, ctx);
      return;
    }

    if (
      value === "Сотрудники QR" &&
      config.functionality === TELEGRAM_BOT_FUNCTIONALITY.EXCHANGE_QR
    ) {
      await this.showQrStaff(config, ctx);
      return;
    }

    if (state?.step === "thai_count") {
      await this.generateThaiNames(config, ctx, key, value);
      return;
    }

    if (state?.step === "post_custom_message") {
      await this.onPostContent(config, ctx);
      return;
    }

    if (state?.step === "post_custom_button") return;

    if (state?.step === "managerTelegramId") {
      await this.handleManagerTelegramId(config, ctx, key, state, value);
      return;
    }

    if (state?.step === "managerPercent") {
      await this.handleManagerPercent(config, ctx, key, state, value);
      return;
    }

    if (state?.step === "sellerTelegramId") {
      await this.handleSellerTelegramId(config, ctx, key, state, value);
      return;
    }

    if (state?.step === "sellerPercent") {
      await this.handleSellerPercent(config, ctx, key, state, value);
      return;
    }

    if (state?.step === "staffUpdatePercent") {
      await this.handleUpdateQrStaffPercent(config, ctx, key, state, value);
      return;
    }

    if (
      !state ||
      state.step === "pair" ||
      state.step === "confirm" ||
      state.step === "creating"
    )
      return;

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
      state.userTelegramId = telegramId;
      await this.showPairs(ctx, state);
      return;
    }

    const amount = Number(value.replace(",", "."));
    if (!Number.isFinite(amount) || amount <= 0) {
      await ctx.reply("Введите положительное число.");
      return;
    }
    if (state.step === "from") {
      if (state.amountMode === "to") {
        await this.calculateReverseAndConfirm(ctx, state, amount);
      } else {
        await this.calculateAndConfirm(ctx, state, amount);
      }
      return;
    }

    if (state.step === "editTo") {
      await this.updateManualToAmount(ctx, state, amount);
      return;
    }

    if (state.step === "editFrom") {
      await this.updateManualFromAmount(ctx, state, amount);
    }
  }

  private async calculateAndConfirm(
    ctx: Context,
    state: Wizard,
    fromAmount: number,
  ) {
    try {
      const calculation = await this.exchange.calculate({
        fromCurrency: state.fromCurrency!,
        toCurrency: state.toCurrency!,
        amount: fromAmount,
        amountCurrency: state.fromCurrency!,
        calculationFromCurrency: state.fromCurrency!,
        calculationToCurrency: state.toCurrency!,
        receiveMethodId: state.receiveMethodId || undefined,
      });
      const staffToAmount = this.applyQrStaffRate(
        calculation.fromAmount,
        calculation.toAmount,
        state,
      );
      const calculatedToAmount = this.roundCalculatedAmountForQrStaff(
        staffToAmount,
        staffToAmount,
        calculation.rounded,
        calculation.roundingStep,
        state,
      );
      state.fromAmount = calculation.fromAmount;
      state.toAmount = calculatedToAmount;
      state.rate = this.buildManualRate(state.fromAmount, calculatedToAmount);
      state.rateId = calculation.rateId;
      state.step = "confirm";
      await this.enforceQrStaffMinimumRate(state);
      await ctx.reply(
        [
          "<b>Расчёт обмена</b>",
          `Отдаёте: <b>${this.formatAmount(state.fromAmount!)} ${calculation.fromCurrency}</b>`,
          `Курс: <b>${this.formatDisplayRateText(state.fromAmount!, state.toAmount!, calculation.fromCurrency, calculation.toCurrency)}</b>`,
          `Получаете: <b>${this.formatAmount(state.toAmount!)} ${calculation.toCurrency}</b>`,
        ].join("\n"),
        {
          parse_mode: "HTML",
          ...this.createConfirmKeyboard(),
        },
      );
    } catch (error) {
      await ctx.reply(
        `Не удалось рассчитать обмен: ${this.getSafeErrorMessage(error)}`,
      );
    }
  }

  private async calculateReverseAndConfirm(
    ctx: Context,
    state: Wizard,
    toAmount: number,
  ) {
    try {
      const ranges = await this.prisma.currencyRate.findMany({
        where: {
          fromCurrency: state.fromCurrency!,
          toCurrency: state.toCurrency!,
          showInQrBot: true,
          receiveMethodId: state.receiveMethodId || null,
        },
        orderBy: { minAmount: "asc" },
      });
      const range = this.findQrRangeByToAmount(ranges, toAmount, state);

      if (!range) {
        throw new BadRequestException(
          "Для указанной суммы не задан диапазон курса",
        );
      }

      const exchangeRate = this.applyQrStaffRateValue(
        this.getExchangeRate(range),
        state,
      );

      if (!Number.isFinite(exchangeRate) || exchangeRate <= 0) {
        throw new BadRequestException(
          "Для выбранного диапазона задан некорректный курс",
        );
      }

      const fromAmount = this.roundCalculatedFromAmount(
        toAmount / exchangeRate,
        range.rounded,
        range.roundingStep,
        exchangeRate,
        toAmount,
      );

      if (range.exchangeMinAmount > 0 && fromAmount < range.exchangeMinAmount) {
        throw new BadRequestException(
          `Minimum exchange amount is ${range.exchangeMinAmount} ${range.fromCurrency}`,
        );
      }

      state.fromAmount = fromAmount;
      state.toAmount = toAmount;
      state.rate = this.buildManualRate(fromAmount, toAmount);
      state.rateId = range.id;
      state.step = "confirm";
      state.amountMode = "to";
      await this.enforceQrStaffMinimumRate(state);

      await ctx.reply(
        [
          "<b>Расчёт обмена</b>",
          `Отдаёте: <b>${this.formatAmount(state.fromAmount!)} ${range.fromCurrency}</b>`,
          `Курс: <b>${this.formatDisplayRateText(state.fromAmount!, state.toAmount!, range.fromCurrency, range.toCurrency)}</b>`,
          `Получаете: <b>${this.formatAmount(state.toAmount!)} ${range.toCurrency}</b>`,
        ].join("\n"),
        {
          parse_mode: "HTML",
          ...this.createConfirmKeyboard(),
        },
      );
    } catch (error) {
      await ctx.reply(
        `Не удалось рассчитать обмен: ${this.getSafeErrorMessage(error)}`,
      );
    }
  }

  private async confirmCreate(config: TelegramBot, ctx: Context) {
    await this.answerCallbackQuerySafe(ctx);
    if (!ctx.from || !(await this.allowed(config, ctx))) return;
    const state = this.states.get(this.stateKey(config, ctx.from.id));
    if (!state || state.step !== "confirm") return;
    await this.createQr(config, ctx, state);
  }

  private async editFromAmount(config: TelegramBot, ctx: Context) {
    await this.answerCallbackQuerySafe(ctx);
    if (!ctx.from || !(await this.allowed(config, ctx))) return;
    const state = this.states.get(this.stateKey(config, ctx.from.id));
    if (!state || state.step !== "confirm") return;
    state.step = "editFrom";
    await ctx.reply(`Введите новую сумму отдачи в ${state.fromCurrency}:`);
  }

  private async editToAmount(config: TelegramBot, ctx: Context) {
    await this.answerCallbackQuerySafe(ctx);
    if (!ctx.from || !(await this.allowed(config, ctx))) return;
    const state = this.states.get(this.stateKey(config, ctx.from.id));
    if (!state || state.step !== "confirm") return;
    state.step = "editTo";
    await ctx.reply(`Введите новую сумму получения в ${state.toCurrency}:`);
  }

  private async updateManualFromAmount(
    ctx: Context,
    state: Wizard,
    fromAmount: number,
  ) {
    if (!state.toAmount || !state.fromCurrency || !state.toCurrency) {
      await ctx.reply("Сначала рассчитайте обмен.");
      return;
    }

    state.fromAmount = fromAmount;
    state.rate = this.buildManualRate(fromAmount, state.toAmount);
    state.step = "confirm";

    await this.enforceQrStaffMinimumRate(state);

    await this.replyManualCalculation(ctx, state);
  }

  private async updateManualToAmount(
    ctx: Context,
    state: Wizard,
    toAmount: number,
  ) {
    if (!state.fromAmount || !state.fromCurrency || !state.toCurrency) {
      await ctx.reply("Сначала рассчитайте обмен.");
      return;
    }

    state.toAmount = toAmount;
    state.rate = this.buildManualRate(state.fromAmount, toAmount);
    state.step = "confirm";

    await this.enforceQrStaffMinimumRate(state);

    await this.replyManualCalculation(ctx, state);
  }

  private async replyManualCalculation(ctx: Context, state: Wizard) {
    const roleNotice = state.rateAdjustedByRole
      ? [
          "Сумма изменена автоматически: вы не можете уменьшить сумму так, чтобы курс стал выгоднее разрешённого для вашей роли.",
          "",
        ]
      : [];
    state.rateAdjustedByRole = false;
    await ctx.reply(
      [
        ...roleNotice,
        "<b>Расчёт обмена</b>",
        `Отдаёте: <b>${this.formatAmount(state.fromAmount!)} ${state.fromCurrency}</b>`,
        `Курс: <b>${this.formatDisplayRateText(state.fromAmount!, state.toAmount!, state.fromCurrency!, state.toCurrency!)}</b>`,
        `Получаете: <b>${this.formatAmount(state.toAmount!)} ${state.toCurrency}</b>`,
      ].join("\n"),
      {
        parse_mode: "HTML",
        ...this.createConfirmKeyboard(),
      },
    );
  }

  private buildManualRate(fromAmount: number, toAmount: number) {
    return `${this.trimRateNumber(fromAmount)}/${this.trimRateNumber(toAmount)}`;
  }

  private formatDisplayRateText(
    fromAmount: number,
    toAmount: number,
    fromCurrency: string,
    toCurrency: string,
  ) {
    const directRate = toAmount / fromAmount;
    if (Number.isFinite(directRate) && directRate > 0 && directRate < 1) {
      return `${this.formatAmount(fromAmount / toAmount)} ${fromCurrency} = 1 ${toCurrency}`;
    }

    return `1 ${fromCurrency} = ${this.formatAmount(directRate)} ${toCurrency}`;
  }

  private createConfirmKeyboard() {
    return Markup.inlineKeyboard([
      [Markup.button.callback("Создать QR", "create:confirm")],
      [
        Markup.button.callback("Изменить сумму отдачи", "create:edit-from"),
        Markup.button.callback("Изменить сумму получения", "create:edit-to"),
      ],
    ]);
  }

  private async createQr(config: TelegramBot, ctx: Context, state: Wizard) {
    if (!ctx.from || !state.fromAmount || !state.toAmount || !state.rate)
      return;
    const key = this.stateKey(config, ctx.from.id);
    state.step = "creating";

    let notificationRoute: { chatId: string; threadId: number } | undefined;
    try {
      await this.checkForumAccess(
        this.secretCrypto.decrypt(config.botToken)!,
        config.adminChatId,
      );
      const deliveryOptions = {
        suppressNotifications: true,
        telegramBotId: config.id,
        qrBotStaffId: state.creatorStaffId,
        notificationChatId: config.adminChatId || undefined,
      };
      const result = await this.exchange.create(
        state.userId!,
        {
          fromCurrency: state.fromCurrency!,
          toCurrency: state.toCurrency!,
          fromAmount: state.fromAmount!,
          toAmount: state.toAmount,
          rate: state.rate,
          rateId: state.rateId,
        },
        deliveryOptions,
      );
      notificationRoute = await this.createExchangeTopic(
        config,
        ctx,
        result.data.id,
        state,
        state.toAmount,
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
      const qrCaption = this.buildQrCaption(saved);
      await ctx.replyWithPhoto(qrFile, {
        caption: qrCaption,
      });
      await ctx.telegram.sendPhoto(notificationRoute.chatId, qrFile, {
        message_thread_id: notificationRoute.threadId,
        caption: qrCaption,
      });
      if (
        state.userTelegramId &&
        String(ctx.chat?.id) !== state.userTelegramId
      ) {
        await ctx.telegram
          .sendPhoto(state.userTelegramId, qrFile, {
            caption: qrCaption,
          })
          .catch((notificationError) =>
            console.error(
              `[telegram:${config.botUsername}] admin notification failed`,
              notificationError,
            ),
          );
      }
      this.states.delete(key);
      await this.sendCreateExchangeMenu(config, ctx);
    } catch (error) {
      state.step = "confirm";
      if (notificationRoute) {
        await ctx.telegram
          .sendMessage(
            notificationRoute.chatId,
            `❌ Ошибка создания QR: ${this.getSafeErrorMessage(error)}`,
            { message_thread_id: notificationRoute.threadId },
          )
          .catch(() => undefined);
      }
      await ctx.reply(
        `Не удалось создать QR: ${this.getSafeErrorMessage(error)}`,
      );
      await this.sendCreateExchangeMenu(config, ctx);
    }
  }

  private buildQrCaption(exchange: {
    id: string;
    fromAmount: number;
    fromCurrency: string;
    toAmount: number;
    toCurrency: string;
    payment?: { paymentUrl?: string | null; qrUrl?: string | null } | null;
  }) {
    return [
      `QR обмена #${this.shortId(exchange.id)}`,
      `${this.formatAmount(exchange.fromAmount)} ${exchange.fromCurrency} → ${exchange.toAmount} ${exchange.toCurrency}`,
      exchange.payment?.paymentUrl
        ? `Ссылка на оплату: ${exchange.payment.paymentUrl}`
        : undefined,
    ]
      .filter(Boolean)
      .join("\n");
  }

  private shortId(id?: string | null) {
    return id ? id.slice(0, 8) : "";
  }

  private async beginThaiNames(config: TelegramBot, ctx: Context) {
    if (!ctx.from || !(await this.allowed(config, ctx))) return;
    this.states.set(this.stateKey(config, ctx.from.id), {
      step: "thai_count",
    });
    await ctx.reply(
      await this.telegramMessageService.renderTemplate(
        "THAI_NAMES_ENTER_COUNT",
      ),
    );
  }

  private async generateThaiNames(
    config: TelegramBot,
    ctx: Context,
    stateKey: string,
    value: string,
  ) {
    const count = Number(value.replace(",", "."));
    if (!Number.isInteger(count) || count < 1 || count > 1000) {
      await ctx.reply(
        await this.telegramMessageService.renderTemplate(
          "THAI_NAMES_INVALID_COUNT",
        ),
      );
      return;
    }

    const rows = this.thaiNameGenerator.generate(count);
    const buffer = this.thaiNameGenerator.toExcelBuffer(rows);
    const token = randomUUID();
    this.thaiNameFiles.set(token, {
      buffer,
      filename: `thai-names-${new Date().toISOString().slice(0, 10)}-${count}.xls`,
      expiresAt: Date.now() + 15 * 60 * 1000,
    });
    this.states.delete(stateKey);

    await ctx.reply(
      await this.telegramMessageService.renderTemplate("THAI_NAMES_READY", {
        count,
      }),
      Markup.inlineKeyboard(
        await this.telegramButtonService.thaiNamesDownload(token),
      ),
    );
    await this.sendThaiNamesMenu(config, ctx);
  }

  private async downloadThaiNames(config: TelegramBot, ctx: Context) {
    if (!ctx.from || !(await this.allowed(config, ctx))) return;
    const data = (ctx.callbackQuery as { data?: string }).data || "";
    const token = data.replace("thai_names:download:", "");
    const file = this.thaiNameFiles.get(token);

    if (!file || file.expiresAt < Date.now()) {
      this.thaiNameFiles.delete(token);
      await this.answerCallbackQuerySafe(
        ctx,
        await this.telegramMessageService.renderTemplate(
          "THAI_NAMES_FILE_EXPIRED",
        ),
        { show_alert: true },
      );
      return;
    }

    await this.answerCallbackQuerySafe(ctx);
    await ctx.replyWithDocument({
      source: file.buffer,
      filename: file.filename,
    });
  }

  private async cancel(config: TelegramBot, ctx: Context) {
    if (!ctx.from) return;
    this.states.delete(this.stateKey(config, ctx.from.id));
    if (config.functionality === TELEGRAM_BOT_FUNCTIONALITY.THAI_NAMES) {
      await ctx.reply(
        await this.telegramMessageService.renderTemplate("THAI_NAMES_CANCELED"),
      );
      await this.sendThaiNamesMenu(config, ctx);
      return;
    }
    await ctx.reply("Создание обмена отменено.");
    await this.sendCreateExchangeMenu(config, ctx);
  }

  private async beginCreateManager(config: TelegramBot, ctx: Context) {
    if (!ctx.from) return;
    const access = await this.getQrAccess(config, ctx);
    if (!access?.canCreateManager) {
      await ctx.reply(
        "Создавать менеджеров может только админ или супер-админ.",
      );
      return;
    }
    this.states.set(this.stateKey(config, ctx.from.id), {
      step: "managerTelegramId",
    });
    await ctx.reply(
      "Введите Telegram ID менеджера. Пользователь должен сначала нажать /start в этом боте.\n/cancel — отмена",
    );
  }

  private async beginCreateSeller(config: TelegramBot, ctx: Context) {
    if (!ctx.from) return;
    const access = await this.getQrAccess(config, ctx);
    if (!access?.canCreateSeller || !access.staff) {
      await ctx.reply("Создавать продавцов может только менеджер с доступом.");
      return;
    }
    this.states.set(this.stateKey(config, ctx.from.id), {
      step: "sellerTelegramId",
      creatorStaffId: access.staff.id,
    });
    await ctx.reply(
      "Введите Telegram ID продавца. Пользователь должен сначала нажать /start в этом боте.\n/cancel — отмена",
    );
  }

  private async handleManagerTelegramId(
    config: TelegramBot,
    ctx: Context,
    _key: string,
    state: Wizard,
    value: string,
  ) {
    const telegramId = value.replace(/^@/, "").trim();
    if (!/^\d+$/.test(telegramId)) {
      await ctx.reply("Telegram ID должен состоять только из цифр.");
      return;
    }
    const user = await this.prisma.user.findUnique({ where: { telegramId } });
    if (!user) {
      await ctx.reply(
        "Пользователь не найден. Он должен сначала нажать /start в этом боте.",
      );
      return;
    }
    state.newStaffTelegramId = telegramId;
    state.newStaffUsername = user.username || undefined;
    state.step = "managerPercent";
    await ctx.reply(
      "Введите процент надбавки к курсу админки для минимального курса менеджера. Например: 2",
    );
  }

  private async handleManagerPercent(
    config: TelegramBot,
    ctx: Context,
    key: string,
    state: Wizard,
    value: string,
  ) {
    const percent = this.parsePercent(value);
    if (percent === null) {
      await ctx.reply("Введите число от 0 до 100.");
      return;
    }
    const access = await this.getQrAccess(config, ctx);
    const staff = await this.upsertQrStaff({
      botId: config.id,
      role: QR_BOT_STAFF_ROLE.MANAGER,
      telegramId: state.newStaffTelegramId!,
      username: state.newStaffUsername,
      minRatePercent: percent,
      createdByAdminId: access?.adminId,
    });
    await this.notifyQrStaffChanged(
      staff,
      "Вам назначена роль менеджера в QR-боте.",
    );
    this.states.delete(key);
    await ctx.reply(
      `Менеджер добавлен: ${this.formatQrStaffLine(staff)}\nМинимальный курс: курс админки + ${this.formatAmount(percent)}%`,
    );
    await this.sendCreateExchangeMenu(config, ctx);
  }

  private async handleSellerTelegramId(
    config: TelegramBot,
    ctx: Context,
    _key: string,
    state: Wizard,
    value: string,
  ) {
    const telegramId = value.replace(/^@/, "").trim();
    if (!/^\d+$/.test(telegramId)) {
      await ctx.reply("Telegram ID должен состоять только из цифр.");
      return;
    }
    const user = await this.prisma.user.findUnique({ where: { telegramId } });
    if (!user) {
      await ctx.reply(
        "Пользователь не найден. Он должен сначала нажать /start в этом боте.",
      );
      return;
    }
    state.newStaffTelegramId = telegramId;
    state.newStaffUsername = user.username || undefined;
    state.step = "sellerPercent";
    await ctx.reply(
      "Введите процент надбавки к курсу менеджера для минимального курса продавца. Например: 1",
    );
  }

  private async handleSellerPercent(
    config: TelegramBot,
    ctx: Context,
    key: string,
    state: Wizard,
    value: string,
  ) {
    const percent = this.parsePercent(value);
    if (percent === null || !state.creatorStaffId) {
      await ctx.reply("Введите число от 0 до 100.");
      return;
    }
    const staff = await this.upsertQrStaff({
      botId: config.id,
      role: QR_BOT_STAFF_ROLE.SELLER,
      telegramId: state.newStaffTelegramId!,
      username: state.newStaffUsername,
      minRatePercent: percent,
      parentStaffId: state.creatorStaffId,
    });
    await this.notifyQrStaffChanged(
      staff,
      "Вам назначена роль продавца в QR-боте.",
    );
    this.states.delete(key);
    await ctx.reply(
      `Продавец добавлен: ${this.formatQrStaffLine(staff)}\nМинимальный курс: курс менеджера + ${this.formatAmount(percent)}%`,
    );
    await this.sendCreateExchangeMenu(config, ctx);
  }

  private async showQrStaff(config: TelegramBot, ctx: Context) {
    if (!ctx.from) return;
    const access = await this.getQrAccess(config, ctx);
    if (!access) {
      await ctx.reply("Недостаточно прав");
      return;
    }
    const where =
      access.level === "ADMIN"
        ? await this.buildQrStaffVisibilityWhere(config.id, access)
        : { botId: config.id, parentStaffId: access.staff?.id };
    const staff = await this.prisma.qrBotStaff.findMany({
      where,
      orderBy: [{ role: "asc" }, { createdAt: "desc" }],
    });
    if (!staff.length) {
      await ctx.reply("Сотрудников пока нет.");
      return;
    }
    await ctx.reply(
      staff.map((item) => this.formatQrStaffLine(item)).join("\n"),
      Markup.inlineKeyboard(
        staff.map((item) => [
          Markup.button.callback(
            `${item.hasAccess ? "Отключить" : "Включить"} ${this.formatQrStaffButtonName(item)}`,
            item.hasAccess && item.role === QR_BOT_STAFF_ROLE.MANAGER
              ? `staff:disable-manager:${item.id}`
              : `staff:toggle:${item.id}`,
          ),
          Markup.button.callback(
            `Изменить % ${this.formatQrStaffButtonName(item)}`,
            `staff:percent:${item.id}`,
          ),
        ]),
      ),
    );
  }

  private async toggleQrStaffAccess(config: TelegramBot, ctx: Context) {
    await this.answerCallbackQuerySafe(ctx);
    if (!ctx.from) return;
    const data = (ctx.callbackQuery as { data?: string }).data || "";
    const staffId = data.replace("staff:toggle:", "");
    const staff = await this.getManageableQrStaff(config, ctx, staffId);
    if (!staff) return;
    const updated = await this.prisma.qrBotStaff.update({
      where: { id: staff.id },
      data: { hasAccess: !staff.hasAccess },
    });
    await this.notifyQrStaffChanged(
      updated,
      updated.hasAccess
        ? "Доступ к QR-боту включён."
        : "Доступ к QR-боту временно отключён.",
    );
    await ctx.reply(
      `${updated.hasAccess ? "Доступ включён" : "Доступ отключён"}: ${this.formatQrStaffLine(updated)}`,
    );
    await this.showQrStaff(config, ctx);
  }

  private async beginUpdateQrStaffPercent(config: TelegramBot, ctx: Context) {
    await this.answerCallbackQuerySafe(ctx);
    if (!ctx.from) return;
    const data = (ctx.callbackQuery as { data?: string }).data || "";
    const staffId = data.replace("staff:percent:", "");
    const staff = await this.getManageableQrStaff(config, ctx, staffId);
    if (!staff) return;
    this.states.set(this.stateKey(config, ctx.from.id), {
      step: "staffUpdatePercent",
      updateStaffPercentId: staff.id,
    });
    await ctx.reply(
      [
        `Сотрудник: ${this.formatQrStaffButtonName(staff)}`,
        `Текущий процент: +${this.formatAmount(staff.minRatePercent)}%`,
        "Введите новый процент надбавки к курсу.",
      ].join("\n"),
    );
  }

  private async handleUpdateQrStaffPercent(
    config: TelegramBot,
    ctx: Context,
    key: string,
    state: Wizard,
    value: string,
  ) {
    const percent = this.parsePercent(value);
    if (percent === null || !state.updateStaffPercentId) {
      await ctx.reply("Введите число от 0 до 100.");
      return;
    }
    const staff = await this.getManageableQrStaff(
      config,
      ctx,
      state.updateStaffPercentId,
    );
    if (!staff) {
      this.states.delete(key);
      return;
    }
    const updated = await this.prisma.qrBotStaff.update({
      where: { id: staff.id },
      data: { minRatePercent: percent },
    });
    await this.notifyQrStaffChanged(updated, "Ваш процент в QR-боте изменён.");
    this.states.delete(key);
    await ctx.reply(`Процент изменён: ${this.formatQrStaffLine(updated)}`);
    await this.showQrStaff(config, ctx);
  }

  private async askDisableManagerStrategy(config: TelegramBot, ctx: Context) {
    await this.answerCallbackQuerySafe(ctx);
    if (!ctx.from) return;
    const data = (ctx.callbackQuery as { data?: string }).data || "";
    const managerId = data.replace("staff:disable-manager:", "");
    const manager = await this.getManageableQrStaff(config, ctx, managerId);
    if (!manager) return;

    if (manager.role !== QR_BOT_STAFF_ROLE.MANAGER) {
      await this.toggleQrStaffAccess(config, ctx);
      return;
    }

    const sellersCount = await this.prisma.qrBotStaff.count({
      where: { botId: config.id, parentStaffId: manager.id },
    });

    if (!sellersCount) {
      await this.disableManagerAndKeepSellersById(config, ctx, manager.id);
      return;
    }

    await ctx.reply(
      [
        `У менеджера ${this.formatQrStaffButtonName(manager)} есть продавцы: ${sellersCount}.`,
        "Что сделать с продавцами после отключения менеджера?",
      ].join("\n"),
      Markup.inlineKeyboard([
        [
          Markup.button.callback(
            "Отключить продавцов",
            `staff:disable-manager-sellers:${manager.id}`,
          ),
        ],
        [
          Markup.button.callback(
            "Передать другому менеджеру",
            `staff:disable-manager-transfer:${manager.id}`,
          ),
        ],
        [
          Markup.button.callback(
            "Оставить как есть",
            `staff:disable-manager-keep:${manager.id}`,
          ),
        ],
      ]),
    );
  }

  private async disableManagerAndKeepSellers(
    config: TelegramBot,
    ctx: Context,
  ) {
    await this.answerCallbackQuerySafe(ctx);
    if (!ctx.from) return;
    const data = (ctx.callbackQuery as { data?: string }).data || "";
    const managerId = data.replace("staff:disable-manager-keep:", "");
    await this.disableManagerAndKeepSellersById(config, ctx, managerId);
  }

  private async disableManagerAndKeepSellersById(
    config: TelegramBot,
    ctx: Context,
    managerId: string,
  ) {
    const manager = await this.getManageableQrStaff(config, ctx, managerId);
    if (!manager) return;
    const updated = await this.prisma.qrBotStaff.update({
      where: { id: manager.id },
      data: { hasAccess: false },
    });
    await this.notifyQrStaffChanged(
      updated,
      "Доступ к QR-боту временно отключён.",
    );
    await ctx.reply(`Менеджер отключён: ${this.formatQrStaffLine(updated)}`);
    await this.showQrStaff(config, ctx);
  }

  private async disableManagerAndSellers(config: TelegramBot, ctx: Context) {
    await this.answerCallbackQuerySafe(ctx);
    if (!ctx.from) return;
    const data = (ctx.callbackQuery as { data?: string }).data || "";
    const managerId = data.replace("staff:disable-manager-sellers:", "");
    const manager = await this.getManageableQrStaff(config, ctx, managerId);
    if (!manager) return;

    const sellers = await this.prisma.qrBotStaff.findMany({
      where: { botId: config.id, parentStaffId: manager.id, hasAccess: true },
    });
    const [updatedManager] = await this.prisma.$transaction([
      this.prisma.qrBotStaff.update({
        where: { id: manager.id },
        data: { hasAccess: false },
      }),
      this.prisma.qrBotStaff.updateMany({
        where: { botId: config.id, parentStaffId: manager.id },
        data: { hasAccess: false },
      }),
    ]);
    await this.notifyQrStaffChanged(
      updatedManager,
      "Доступ к QR-боту временно отключён.",
    );
    await Promise.all(
      sellers.map((seller) =>
        this.notifyQrStaffChanged(
          { ...seller, hasAccess: false },
          "Доступ к QR-боту временно отключён вместе с менеджером.",
        ),
      ),
    );
    await ctx.reply(
      `Менеджер и продавцы отключены. Продавцов: ${sellers.length}.`,
    );
    await this.showQrStaff(config, ctx);
  }

  private async askTransferManager(config: TelegramBot, ctx: Context) {
    await this.answerCallbackQuerySafe(ctx);
    if (!ctx.from) return;
    const data = (ctx.callbackQuery as { data?: string }).data || "";
    const managerId = data.replace("staff:disable-manager-transfer:", "");
    const manager = await this.getManageableQrStaff(config, ctx, managerId);
    if (!manager) return;
    const managers = await this.prisma.qrBotStaff.findMany({
      where: {
        botId: config.id,
        role: QR_BOT_STAFF_ROLE.MANAGER,
        hasAccess: true,
        id: { not: manager.id },
      },
      orderBy: [{ createdAt: "desc" }],
    });

    if (!managers.length) {
      await ctx.reply(
        "Нет другого активного менеджера для передачи продавцов.",
      );
      await this.showQrStaff(config, ctx);
      return;
    }

    await ctx.reply(
      "Выберите менеджера, которому передать продавцов:",
      Markup.inlineKeyboard(
        managers.map((target) => [
          Markup.button.callback(
            this.formatQrStaffButtonName(target),
            `staff:disable-manager-transfer-to:${manager.id}:${target.id}`,
          ),
        ]),
      ),
    );
  }

  private async disableManagerAndTransferSellers(
    config: TelegramBot,
    ctx: Context,
  ) {
    await this.answerCallbackQuerySafe(ctx);
    if (!ctx.from) return;
    const data = (ctx.callbackQuery as { data?: string }).data || "";
    const match = data.match(
      /^staff:disable-manager-transfer-to:([^:]+):([^:]+)$/,
    );
    if (!match) return;
    const [, managerId, targetManagerId] = match;
    const manager = await this.getManageableQrStaff(config, ctx, managerId);
    if (!manager) return;
    const targetManager = await this.prisma.qrBotStaff.findFirst({
      where: {
        id: targetManagerId,
        botId: config.id,
        role: QR_BOT_STAFF_ROLE.MANAGER,
      },
    });
    if (!targetManager) {
      await ctx.reply("Менеджер для передачи не найден.");
      return;
    }
    const sellers = await this.prisma.qrBotStaff.findMany({
      where: { botId: config.id, parentStaffId: manager.id },
    });
    const [updatedManager] = await this.prisma.$transaction([
      this.prisma.qrBotStaff.update({
        where: { id: manager.id },
        data: { hasAccess: false },
      }),
      this.prisma.qrBotStaff.updateMany({
        where: { botId: config.id, parentStaffId: manager.id },
        data: { parentStaffId: targetManager.id },
      }),
    ]);
    await this.notifyQrStaffChanged(
      updatedManager,
      "Доступ к QR-боту временно отключён.",
    );
    await Promise.all(
      sellers.map((seller) =>
        this.notifyQrStaffChanged(
          seller,
          `Вы переданы менеджеру ${this.formatQrStaffButtonName(targetManager)}.`,
        ),
      ),
    );
    await ctx.reply(
      `Менеджер отключён, продавцы переданы: ${this.formatQrStaffButtonName(targetManager)}.`,
    );
    await this.showQrStaff(config, ctx);
  }

  private async sendQrSalesReport(config: TelegramBot, ctx: Context) {
    if (!ctx.from) return;
    const access = await this.getQrAccess(config, ctx);
    if (!access) {
      await ctx.reply("Недостаточно прав");
      return;
    }
    const staffIds = await this.getVisibleQrStaffIds(config.id, access);
    const staffWhere =
      access.level === "ADMIN" && !access.adminId
        ? {}
        : { qrBotStaffId: { in: staffIds.length ? staffIds : ["__none__"] } };
    const exchanges = await this.prisma.exchange.findMany({
      where: {
        telegramBotId: config.id,
        ...staffWhere,
      },
      include: { qrBotStaff: true },
      orderBy: { createdAt: "desc" },
      take: 5000,
    });
    const paid = exchanges.filter((exchange) =>
      ["OK"].includes(String(exchange.statusExchange)),
    );
    const totalRub = paid.reduce((sum, exchange) => {
      return (
        sum +
        (exchange.fromCurrency.toUpperCase() === "RUB"
          ? exchange.fromAmount
          : 0)
      );
    }, 0);
    const totalTo = paid.reduce((sum, exchange) => sum + exchange.toAmount, 0);
    const rows = exchanges.map((exchange) => ({
      "Дата/время": exchange.createdAt.toISOString(),
      "Сумма оплаченная в рублях":
        exchange.fromCurrency.toUpperCase() === "RUB"
          ? exchange.fromAmount
          : "",
      Курс: this.formatDisplayRateText(
        exchange.fromAmount,
        exchange.toAmount,
        exchange.fromCurrency,
        exchange.toCurrency,
      ),
      "Сконвертированная сумма": exchange.toAmount,
      Валюта: exchange.toCurrency,
      Продавец:
        exchange.qrBotStaff?.username || exchange.qrBotStaff?.telegramId || "",
      Статус: exchange.statusExchange,
    }));
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      workbook,
      XLSX.utils.json_to_sheet(rows),
      "QR sales",
    );
    const buffer = XLSX.write(workbook, {
      type: "buffer",
      bookType: "xlsx",
    }) as Buffer;
    await ctx.reply(
      [
        "<b>Продажи QR</b>",
        `Всего обменов: ${exchanges.length}`,
        `Оплаченных: ${paid.length}`,
        `Оплачено RUB: ${this.formatAmount(totalRub)}`,
        `Сконвертировано: ${this.formatAmount(totalTo)}`,
      ].join("\n"),
      { parse_mode: "HTML" },
    );
    await ctx.replyWithDocument({
      source: buffer,
      filename: `qr-sales-${new Date().toISOString().slice(0, 10)}.xlsx`,
    });
  }

  private async showPostMenu(config: TelegramBot, ctx: Context) {
    if (!(await this.ensureCanPost(config, ctx))) return;
    const posts = await this.prisma.telegramPost.findMany({
      where: {
        botId: config.id,
        createButtonForPost: true,
      },
      orderBy: [{ title: "asc" }, { createdAt: "desc" }],
      take: 40,
    });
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

  private async sendSavedPost(config: TelegramBot, ctx: Context) {
    await this.answerCallbackQuerySafe(ctx);
    if (!(await this.ensureCanPost(config, ctx))) return;
    const data = (ctx.callbackQuery as { data?: string }).data || "";
    const postId = data.replace("post:send:", "");

    await this.showSavedPostPreview(config, ctx, postId);
  }

  private async showSavedPostPreview(
    config: TelegramBot,
    ctx: Context,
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
        await this.createMainKeyboard(config),
      );
    }
  }

  private async confirmSavedPost(config: TelegramBot, ctx: Context) {
    await this.answerCallbackQuerySafe(ctx);
    if (!(await this.ensureCanPost(config, ctx))) return;
    const data = (ctx.callbackQuery as { data?: string }).data || "";
    const postId = data.replace("post:confirm:", "");

    await ctx.reply(
      "Выберите, какую кнопку прикрепить к посту.",
      this.createPostButtonChoiceKeyboard(
        (buttonType) => `post:button:${buttonType}:${postId}`,
      ),
    );
  }

  private async sendSavedPostWithButton(config: TelegramBot, ctx: Context) {
    await this.answerCallbackQuerySafe(ctx);
    if (!(await this.ensureCanPost(config, ctx))) return;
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
        await this.createMainKeyboard(config),
      );
    } catch (error) {
      await ctx.reply(
        `Не удалось отправить пост: ${this.getSafeErrorMessage(error)}`,
        await this.createMainKeyboard(config),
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

  private async showPostChannels(config: TelegramBot, ctx: Context) {
    await this.answerCallbackQuerySafe(ctx);
    if (!(await this.ensureCanPost(config, ctx))) return;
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

  private async selectPostChannel(config: TelegramBot, ctx: Context) {
    await this.answerCallbackQuerySafe(ctx);
    if (!(await this.ensureCanPost(config, ctx))) return;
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

    this.states.set(this.stateKey(config, ctx.from.id), {
      step: "post_custom_message",
      postChannelChatIds: selectedChannels.map((channel) => channel.chatId),
    });
    await ctx.reply(
      "Отправьте следующим сообщением текст, фото, документ, видео или анимацию — бот скопирует это в выбранные каналы.",
      await this.createMainKeyboard(config),
    );
  }

  private async onPostContent(config: TelegramBot, ctx: Context) {
    if (!(await this.ensureCanPost(config, ctx))) return;
    if (!ctx.from) return;
    const key = this.stateKey(config, ctx.from.id);
    const state = this.states.get(key);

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

    this.states.set(key, {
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

  private async sendCustomPostWithButton(config: TelegramBot, ctx: Context) {
    await this.answerCallbackQuerySafe(ctx);
    if (!(await this.ensureCanPost(config, ctx))) return;
    if (!ctx.from) return;
    const data = (ctx.callbackQuery as { data?: string }).data || "";
    const match = data.match(/^post:custom-button:(app|bot|none)$/);
    const buttonType = match?.[1] as "app" | "bot" | "none" | undefined;
    const key = this.stateKey(config, ctx.from.id);
    const state = this.states.get(key);

    if (
      !buttonType ||
      state?.step !== "post_custom_button" ||
      !state.postChannelChatIds?.length ||
      !state.postSourceChatId ||
      !state.postSourceMessageId
    ) {
      await ctx.reply(
        "Сначала выберите каналы и отправьте произвольный пост боту.",
        await this.createMainKeyboard(config),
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
        await this.createMainKeyboard(config),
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

    this.states.delete(key);
    await ctx.reply(
      failed.length
        ? `Пост отправлен не во все каналы:\n${failed.join("\n")}`
        : "Пост отправлен в выбранные каналы.",
      await this.createMainKeyboard(config),
    );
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

  private async answerCallbackQuerySafe(
    ctx: Context,
    text?: string,
    extra?: Parameters<Context["answerCbQuery"]>[1],
  ) {
    if (!ctx.callbackQuery) return;

    try {
      await ctx.answerCbQuery(text, extra);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);

      if (
        message.includes("query is too old") ||
        message.includes("query ID is invalid") ||
        message.includes("response timeout expired")
      ) {
        return;
      }

      console.error("[telegram] answer callback query failed", error);
    }
  }

  private async checkForumAccess(token: string, adminChatId?: string | null) {
    if (!adminChatId?.trim()) return;
    const telegram = new Telegraf(token).telegram;
    const chatId = this.normalizeGroupChatId(adminChatId);
    try {
      const [bot, chat] = await Promise.all([
        telegram.getMe(),
        telegram.getChat(chatId),
      ]);
      if (
        chat.type !== "supergroup" ||
        !(chat as { is_forum?: boolean }).is_forum
      ) {
        throw new BadRequestException(
          "TELEGRAM_ADMIN_CHAT_ID должен указывать на супергруппу с включёнными темами",
        );
      }
      const member = await telegram.getChatMember(chatId, bot.id);
      if (member.status !== "administrator" && member.status !== "creator") {
        throw new BadRequestException(
          "Бот должен быть администратором группы, чтобы создавать темы",
        );
      }
      if (
        member.status === "administrator" &&
        !(member as { can_manage_topics?: boolean }).can_manage_topics
      ) {
        throw new BadRequestException(
          "У бота нет права «Управление темами» в группе",
        );
      }
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      throw new BadRequestException(
        `Бот не имеет доступа к чату ${chatId}: ${error instanceof Error ? error.message : "ошибка Telegram"}. Добавьте этого бота администратором в супергруппу с включёнными темами и проверьте chat ID`,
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
        const message =
          typeof details.message === "string"
            ? details.message.trim()
            : Array.isArray(details.message)
              ? details.message
                  .filter((item) => typeof item === "string")
                  .join("; ")
              : "";
        const providerMessage =
          typeof details.error === "string" ? details.error.trim() : "";
        const code =
          typeof details.code === "string" && details.code.trim()
            ? ` (${details.code.trim()})`
            : "";

        if (message) return `${message}${code}`;
        if (providerMessage) return `${providerMessage}${code}`;
      }
    }

    return error instanceof Error ? error.message : "неизвестная ошибка";
  }

  private async createExchangeTopic(
    config: TelegramBot,
    ctx: Context,
    exchangeId: string,
    state: Wizard,
    toAmount: number,
  ) {
    if (!config.adminChatId) {
      throw new BadRequestException(
        "Для QR-бота не указан TELEGRAM_ADMIN_CHAT_ID",
      );
    }
    const chatId = this.normalizeGroupChatId(config.adminChatId);
    const topic = await ctx.telegram.createForumTopic(
      chatId,
      `Обмен #${this.shortId(exchangeId)}`.slice(0, 128),
    );
    const threadId = topic.message_thread_id;
    await this.prisma.exchange.update({
      where: { id: exchangeId },
      data: {
        notificationChatId: String(chatId),
        notificationThreadId: threadId,
      },
    });
    await ctx.telegram.sendMessage(
      chatId,
      [
        `<b>Создан обмен #${this.shortId(exchangeId)}</b>`,
        `Telegram ID: <code>${state.userTelegramId}</code>`,
        `${state.fromAmount} ${state.fromCurrency} → ${toAmount} ${state.toCurrency}`,
      ].join("\n"),
      { message_thread_id: threadId, parse_mode: "HTML" },
    );
    return { chatId, threadId };
  }

  private normalizeGroupChatId(chatId: string) {
    const normalized = chatId
      .trim()
      .replace(/^['"]+|['"]+$/g, "")
      .replace(/\s/g, "");
    return /^\d{10,}$/.test(normalized) ? `-100${normalized}` : normalized;
  }

  private assertRequiredChannel(config: {
    functionality: TELEGRAM_BOT_FUNCTIONALITY;
    adminChatId?: string | null;
  }) {
    if (
      config.functionality === TELEGRAM_BOT_FUNCTIONALITY.EXCHANGE_QR &&
      !config.adminChatId?.trim()
    ) {
      throw new BadRequestException(
        "TELEGRAM_ADMIN_CHAT_ID обязателен для бота создания QR",
      );
    }
  }

  private parsePercent(value: string) {
    const percent = Number(value.replace(",", "."));
    return Number.isFinite(percent) && percent >= 0 && percent <= 100
      ? percent
      : null;
  }

  private cleanQrStaffPayload(
    dto: Partial<{
      botId: string;
      role: QR_BOT_STAFF_ROLE;
      telegramId: string;
      username: string | null;
      name: string | null;
      minRatePercent: number | string | null;
      hasAccess: boolean | string | null;
      createdByAdminId: string | null;
      parentStaffId: string | null;
    }>,
    partial = false,
  ) {
    const data: Record<string, unknown> = {};

    if (!partial || dto.botId !== undefined) data.botId = dto.botId;
    if (!partial || dto.role !== undefined) data.role = dto.role;
    if (!partial || dto.telegramId !== undefined) {
      data.telegramId = String(dto.telegramId || "").trim();
    }
    if (dto.username !== undefined) {
      data.username = dto.username
        ? String(dto.username).replace(/^@/, "")
        : null;
    }
    if (dto.name !== undefined) data.name = dto.name || null;
    if (!partial || dto.minRatePercent !== undefined) {
      const percent = Number(dto.minRatePercent ?? 0);
      data.minRatePercent = Number.isFinite(percent)
        ? Math.min(Math.max(percent, 0), 100)
        : 0;
    }
    if (dto.hasAccess !== undefined) {
      data.hasAccess =
        dto.hasAccess === true ||
        dto.hasAccess === "true" ||
        dto.hasAccess === "1";
    } else if (!partial) {
      data.hasAccess = true;
    }
    if (dto.createdByAdminId !== undefined) {
      data.createdByAdminId = dto.createdByAdminId || null;
    }
    if (dto.parentStaffId !== undefined) {
      data.parentStaffId = dto.parentStaffId || null;
    }

    return data;
  }

  private async upsertQrStaff(data: {
    botId: string;
    role: QR_BOT_STAFF_ROLE;
    telegramId: string;
    username?: string | null;
    name?: string | null;
    minRatePercent: number;
    createdByAdminId?: string | null;
    parentStaffId?: string | null;
  }) {
    return this.prisma.qrBotStaff.upsert({
      where: {
        botId_telegramId: {
          botId: data.botId,
          telegramId: data.telegramId,
        },
      },
      create: {
        botId: data.botId,
        role: data.role,
        telegramId: data.telegramId,
        username: data.username,
        name: data.name,
        minRatePercent: data.minRatePercent,
        createdByAdminId: data.createdByAdminId,
        parentStaffId: data.parentStaffId,
        hasAccess: true,
      },
      update: {
        role: data.role,
        username: data.username,
        name: data.name,
        minRatePercent: data.minRatePercent,
        createdByAdminId: data.createdByAdminId,
        parentStaffId: data.parentStaffId,
        hasAccess: true,
      },
    });
  }

  private async getQrStaffEffectivePercent(staffId: string) {
    const staff = await this.prisma.qrBotStaff.findUnique({
      where: { id: staffId },
      include: { parent: true },
    });

    if (!staff) return 0;
    if (staff.role === QR_BOT_STAFF_ROLE.SELLER && staff.parent) {
      const managerFactor = 1 + staff.parent.minRatePercent / 100;
      const sellerFactor = 1 + staff.minRatePercent / 100;
      return (managerFactor * sellerFactor - 1) * 100;
    }

    return staff.minRatePercent;
  }

  private async enforceQrStaffMinimumRate(state: Wizard) {
    const percent = Number(state.creatorMinPercent || 0);
    if (!percent || !state.fromAmount || !state.toAmount) {
      return;
    }
    const range = await this.findQrRangeForState(state);
    if (!range) return;
    const baseRate = this.getExchangeRate(range);
    const currentRate = state.toAmount / state.fromAmount;
    const staffMaxRate = this.applyQrStaffRateValue(baseRate, state);

    if (currentRate > staffMaxRate + Number.EPSILON) {
      const previousToAmount = state.toAmount;
      state.toAmount = this.roundCalculatedAmountForQrStaff(
        state.fromAmount * staffMaxRate,
        state.fromAmount * staffMaxRate,
        range.rounded,
        range.roundingStep,
        state,
      );
      state.rate = this.buildManualRate(state.fromAmount, state.toAmount);
      state.rateAdjustedByRole = true;
    }

    state.rateId = range.id;
  }

  private formatQrStaffLine(staff: {
    role: QR_BOT_STAFF_ROLE;
    telegramId: string;
    username?: string | null;
    minRatePercent: number;
    hasAccess: boolean;
  }) {
    const role =
      staff.role === QR_BOT_STAFF_ROLE.MANAGER ? "Менеджер" : "Продавец";
    const name = staff.username ? `@${staff.username}` : staff.telegramId;

    return `${role}: ${name} (${staff.telegramId}), плюс ${this.formatAmount(
      staff.minRatePercent,
    )}%, доступ: ${staff.hasAccess ? "включён" : "отключён"}`;
  }

  private formatQrStaffButtonName(staff: {
    telegramId: string;
    username?: string | null;
  }) {
    return staff.username
      ? `@${staff.username} (${staff.telegramId})`
      : staff.telegramId;
  }

  private async getManageableQrStaff(
    config: TelegramBot,
    ctx: Context,
    staffId: string,
  ) {
    const access = await this.getQrAccess(config, ctx);
    if (!access) return null;
    const staff = await this.prisma.qrBotStaff.findUnique({
      where: { id: staffId },
      include: { parent: true },
    });
    if (!staff || staff.botId !== config.id) return null;

    const canManage =
      access.level === "ADMIN"
        ? access.isSuperAdmin ||
          !access.adminId ||
          staff.createdByAdminId === access.adminId ||
          staff.parent?.createdByAdminId === access.adminId
        : access.staff?.role === QR_BOT_STAFF_ROLE.MANAGER &&
          staff.parentStaffId === access.staff.id;

    if (!canManage) {
      await ctx.reply("Недостаточно прав");
      return null;
    }

    return staff;
  }

  private async buildQrStaffVisibilityWhere(
    botId: string,
    access: Awaited<ReturnType<TelegramBotRegistryService["getQrAccess"]>>,
  ) {
    if (
      !access ||
      access.level !== "ADMIN" ||
      access.isSuperAdmin ||
      !access.adminId
    ) {
      return { botId };
    }

    const managers = await this.prisma.qrBotStaff.findMany({
      where: { botId, createdByAdminId: access.adminId },
      select: { id: true },
    });
    const managerIds = managers.map((manager) => manager.id);

    return {
      botId,
      OR: [
        { createdByAdminId: access.adminId },
        ...(managerIds.length ? [{ parentStaffId: { in: managerIds } }] : []),
      ],
    };
  }

  private async getVisibleQrStaffIds(
    botId: string,
    access: Awaited<ReturnType<TelegramBotRegistryService["getQrAccess"]>>,
  ) {
    if (!access) return [];
    if (access.level === "ADMIN") {
      if (!access.adminId) return [];
      const managers = await this.prisma.qrBotStaff.findMany({
        where: { botId, createdByAdminId: access.adminId },
        select: { id: true },
      });
      const managerIds = managers.map((manager) => manager.id);
      const sellers = managerIds.length
        ? await this.prisma.qrBotStaff.findMany({
            where: { botId, parentStaffId: { in: managerIds } },
            select: { id: true },
          })
        : [];
      return [...managerIds, ...sellers.map((seller) => seller.id)];
    }
    if (!access.staff) return [];
    if (access.staff.role === QR_BOT_STAFF_ROLE.MANAGER) {
      const sellers = await this.prisma.qrBotStaff.findMany({
        where: { botId, parentStaffId: access.staff.id },
        select: { id: true },
      });
      return [access.staff.id, ...sellers.map((seller) => seller.id)];
    }
    return [access.staff.id];
  }

  private groupQrBotRates(rates: CurrencyRate[]) {
    const grouped = new Map<string, CurrencyRate>();

    for (const rate of rates) {
      const key = [
        this.normalizeCurrencyCode(rate.fromCurrency),
        this.normalizeCurrencyCode(rate.toCurrency),
        rate.receiveMethodId || "",
      ].join(":");
      const current = grouped.get(key);

      if (!current || rate.minAmount < current.minAmount) {
        grouped.set(key, rate);
      }
    }

    return [...grouped.values()];
  }

  private applyQrStaffRate(
    fromAmount: number,
    toAmount: number,
    state: Wizard,
  ) {
    const baseRate = toAmount / fromAmount;
    return fromAmount * this.applyQrStaffRateValue(baseRate, state);
  }

  private applyQrStaffRateValue(baseRate: number, state: Wizard) {
    const percent = Number(state.creatorMinPercent || 0);
    return baseRate / (1 + percent / 100);
  }

  private roundCalculatedAmountForQrStaff(
    value: number,
    maximumValue: number,
    rounded: boolean,
    roundingStep: number,
    state: Wizard,
  ) {
    const hasStaffPercent = Number(state.creatorMinPercent || 0) > 0;
    const roundedValue = this.roundCalculatedAmount(
      value,
      rounded,
      roundingStep,
    );

    if (!hasStaffPercent || roundedValue <= maximumValue + Number.EPSILON) {
      return roundedValue;
    }

    const roundedDownValue = this.roundCalculatedAmountDown(
      maximumValue,
      rounded,
      roundingStep,
    );

    return roundedDownValue;
  }

  private roundCalculatedFromAmount(
    value: number,
    rounded: boolean,
    roundingStep: number,
    staffMaxRate: number,
    toAmount: number,
  ) {
    const roundedValue = this.roundCalculatedAmount(
      value,
      rounded,
      roundingStep,
    );

    if (!staffMaxRate || roundedValue <= 0) {
      return roundedValue;
    }

    const currentRate = toAmount / roundedValue;
    if (currentRate <= staffMaxRate + Number.EPSILON) {
      return roundedValue;
    }

    const roundedUpValue = this.roundCalculatedAmountUp(
      toAmount / staffMaxRate,
      rounded,
      roundingStep,
    );

    return roundedUpValue;
  }

  private async findQrRangeForState(state: Wizard) {
    if (!state.fromCurrency || !state.toCurrency || !state.fromAmount) {
      return null;
    }
    const ranges = await this.prisma.currencyRate.findMany({
      where: {
        fromCurrency: state.fromCurrency,
        toCurrency: state.toCurrency,
        showInQrBot: true,
        receiveMethodId: state.receiveMethodId || null,
      },
      orderBy: { minAmount: "asc" },
    });

    return (
      ranges.find((range) => this.isAmountInRange(state.fromAmount!, range)) ||
      ranges[0] ||
      null
    );
  }

  private findQrRangeByToAmount(
    ranges: CurrencyRate[],
    toAmount: number,
    state: Wizard,
  ) {
    const rangeDistances = ranges
      .map((range) => {
        const exchangeRate = this.applyQrStaffRateValue(
          this.getExchangeRate(range),
          state,
        );

        if (!Number.isFinite(exchangeRate) || exchangeRate <= 0) {
          return undefined;
        }

        const fromAmount = toAmount / exchangeRate;

        return {
          range,
          distance: this.getDistanceToRange(fromAmount, range),
        };
      })
      .filter(
        (item): item is { range: CurrencyRate; distance: number } => !!item,
      );
    const matchedRange = rangeDistances.find((item) => item.distance === 0);

    if (matchedRange) {
      return matchedRange.range;
    }

    return rangeDistances.sort((first, second) => {
      if (first.distance !== second.distance) {
        return first.distance - second.distance;
      }

      return first.range.minAmount - second.range.minAmount;
    })[0]?.range;
  }

  private async notifyQrStaffChanged(
    staff: {
      botId: string;
      telegramId: string;
      role: QR_BOT_STAFF_ROLE;
      minRatePercent: number;
      hasAccess: boolean;
    },
    title: string,
  ) {
    const config = await this.prisma.telegramBot.findUnique({
      where: { id: staff.botId },
    });

    if (!config) return;

    const bot =
      this.bots.get(config.id) ||
      new Telegraf<Context>(this.secretCrypto.decrypt(config.botToken)!);
    const role =
      staff.role === QR_BOT_STAFF_ROLE.MANAGER ? "менеджер" : "продавец";

    await bot.telegram
      .sendMessage(
        staff.telegramId,
        [
          title,
          `Бот: ${config.title}`,
          `Роль: ${role}`,
          `Процент к курсу: +${this.formatAmount(staff.minRatePercent)}%`,
          `Доступ: ${staff.hasAccess ? "включён" : "отключён"}`,
        ].join("\n"),
      )
      .catch((error) =>
        console.error("[telegram] QR staff notification failed", {
          botId: staff.botId,
          telegramId: staff.telegramId,
          message: error instanceof Error ? error.message : String(error),
        }),
      );
  }

  private formatQrRateButtonTitle(rate: CurrencyRate, methodTitle: string) {
    return [
      `${rate.fromCurrency} → ${rate.toCurrency}`,
      methodTitle ? `(${methodTitle})` : "",
    ]
      .filter(Boolean)
      .join(" ");
  }

  private formatAmount(value: number) {
    return new Intl.NumberFormat("ru-RU", {
      maximumFractionDigits: 2,
    }).format(value);
  }

  private normalizeCurrencyCode(value: string) {
    return String(value || "")
      .replace(/[\s_-]+/g, "")
      .toUpperCase();
  }

  private isAmountInRange(
    amount: number,
    range: { minAmount: number | null; maxAmount: number | null },
  ) {
    return (
      (range.minAmount === null || range.minAmount <= amount) &&
      (range.maxAmount === null || range.maxAmount >= amount)
    );
  }

  private trimRateNumber(value: number) {
    return Number(value.toFixed(8)).toString();
  }

  private findRangeByToAmount(ranges: CurrencyRate[], toAmount: number) {
    const rangeDistances = ranges
      .map((range) => {
        const exchangeRate = this.getExchangeRate(range);

        if (!Number.isFinite(exchangeRate) || exchangeRate <= 0) {
          return undefined;
        }

        const fromAmount = toAmount / exchangeRate;

        return {
          range,
          distance: this.getDistanceToRange(fromAmount, range),
        };
      })
      .filter(
        (item): item is { range: CurrencyRate; distance: number } => !!item,
      );
    const matchedRange = rangeDistances.find((item) => item.distance === 0);

    if (matchedRange) {
      return matchedRange.range;
    }

    return rangeDistances.sort((first, second) => {
      if (first.distance !== second.distance) {
        return first.distance - second.distance;
      }

      return first.range.minAmount - second.range.minAmount;
    })[0]?.range;
  }

  private getExchangeRate(range: Pick<CurrencyRate, "fromRate" | "toRate">) {
    const fromRateAmount = Number(range.fromRate);
    const toRateAmount = Number(range.toRate);

    if (
      !Number.isFinite(fromRateAmount) ||
      !Number.isFinite(toRateAmount) ||
      fromRateAmount <= 0 ||
      toRateAmount <= 0
    ) {
      return 0;
    }

    return toRateAmount / fromRateAmount;
  }

  private getDistanceToRange(
    amount: number,
    range: Pick<CurrencyRate, "minAmount" | "maxAmount">,
  ) {
    if (
      (range.minAmount === null || range.minAmount <= amount) &&
      (range.maxAmount === null || range.maxAmount >= amount)
    ) {
      return 0;
    }

    if (range.minAmount !== null && amount < range.minAmount) {
      return range.minAmount - amount;
    }

    if (range.maxAmount !== null && amount > range.maxAmount) {
      return amount - range.maxAmount;
    }

    return Number.MAX_SAFE_INTEGER;
  }

  private createExchangeKeyboard(config: TelegramBot) {
    return config.functionality === TELEGRAM_BOT_FUNCTIONALITY.EXCHANGE_QR
      ? Markup.keyboard([
          ["Создать QR", "Отменить QR"],
          ["Отправить посты"],
        ]).resize()
      : undefined;
  }

  private async createBalancesKeyboard(config: TelegramBot) {
    return config.functionality === TELEGRAM_BOT_FUNCTIONALITY.EXCHANGE_BALANCES
      ? Markup.inlineKeyboard(
          await this.telegramButtonService.exchangeBalancesCheck(),
        )
      : undefined;
  }

  private async createThaiNamesKeyboard(config: TelegramBot) {
    return config.functionality === TELEGRAM_BOT_FUNCTIONALITY.THAI_NAMES
      ? Markup.inlineKeyboard(
          await this.telegramButtonService.thaiNamesGenerate(),
        )
      : undefined;
  }

  private async createMainKeyboard(config: TelegramBot, ctx?: Context) {
    const rows: string[][] = [];
    const access =
      ctx && config.functionality === TELEGRAM_BOT_FUNCTIONALITY.EXCHANGE_QR
        ? await this.getQrAccess(config, ctx)
        : null;

    if (
      config.functionality === TELEGRAM_BOT_FUNCTIONALITY.EXCHANGE_QR &&
      access
    ) {
      rows.push(["Создать QR", "Отменить QR"]);
      if (access?.canCreateManager) {
        rows.push(["Создать менеджера", "Сотрудники QR"]);
      } else if (access?.canCreateSeller) {
        rows.push(["Создать продавца", "Сотрудники QR"]);
      } else {
        rows.push(["Сотрудники QR"]);
      }
      if (access) rows.push(["Продажи QR"]);
    }

    if (
      this.isPostingBot(config) &&
      (config.functionality !== TELEGRAM_BOT_FUNCTIONALITY.EXCHANGE_QR ||
        access?.canPost)
    ) {
      const lastRow = rows[rows.length - 1] || [];
      if (lastRow.length < 2) {
        lastRow.push("Отправить посты");
        if (!rows.length) rows.push(lastRow);
      } else {
        rows.push(["Отправить посты"]);
      }
    }

    if (config.functionality === TELEGRAM_BOT_FUNCTIONALITY.EXCHANGE_BALANCES) {
      rows.push(["Проверить балансы"]);
    }

    if (config.functionality === TELEGRAM_BOT_FUNCTIONALITY.THAI_NAMES) {
      rows.push(["Сгенерировать список имен"]);
    }

    return rows.length ? Markup.keyboard(rows).resize() : undefined;
  }

  private isPostingBot(config: Pick<TelegramBot, "functionality">) {
    return (
      config.functionality === TELEGRAM_BOT_FUNCTIONALITY.CHANNEL_POSTING ||
      config.functionality === TELEGRAM_BOT_FUNCTIONALITY.EXCHANGE_QR
    );
  }

  private getPostingChannels(
    config: Pick<TelegramBot, "channelConfigs">,
  ): Array<{ title: string; chatId: string }> {
    return Array.isArray(config.channelConfigs)
      ? config.channelConfigs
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
          .filter((channel) => channel.title && channel.chatId)
      : [];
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

  private async checkBalances(config: TelegramBot, ctx: Context) {
    if (!ctx.from || !(await this.allowed(config, ctx))) return;
    await ctx.reply(
      await this.telegramMessageService.renderTemplate(
        "EXCHANGE_BALANCES_CHECKING",
      ),
    );
    const reports = await this.exchangeApiAccounts.checkAllBalances();
    const report = await this.formatBalanceReports(reports);
    await ctx.reply(report, {
      parse_mode: "HTML",
      ...(await this.createBalancesKeyboard(config)),
    });
  }

  private async formatBalanceReports(
    reports: import("src/exchange-api-accounts/exchange-api-accounts.service").AccountBalanceReport[],
  ) {
    const lines = [
      await this.telegramMessageService.renderTemplate(
        "EXCHANGE_BALANCES_REPORT_TITLE",
      ),
    ];
    let total = 0;
    for (const [index, report] of reports.entries()) {
      if (index > 0) {
        lines.push("");
      }

      if (report.error) {
        lines.push(
          await this.telegramMessageService.renderTemplate(
            "EXCHANGE_BALANCES_REPORT_ERROR_ROW",
            { title: report.title, error: report.error },
          ),
        );
        continue;
      }
      total += report.totalUsd;
      lines.push(
        await this.telegramMessageService.renderTemplate(
          "EXCHANGE_BALANCES_REPORT_EXCHANGE_HEADER",
          {
            title: report.title,
          },
        ),
      );
      if (report.wallets.length) {
        for (const wallet of report.wallets) {
          lines.push(
            await this.telegramMessageService.renderTemplate(
              "EXCHANGE_BALANCES_REPORT_WALLET_ROW",
              {
                wallet: wallet.wallet,
                total: wallet.error
                  ? `ошибка — ${wallet.error}`
                  : this.exchangeApiAccounts.formatMoney(wallet.totalUsd),
              },
            ),
          );
        }
      } else {
        lines.push(
          await this.telegramMessageService.renderTemplate(
            "EXCHANGE_BALANCES_REPORT_WALLET_ROW",
            {
              wallet: "WALLETS",
              total: this.exchangeApiAccounts.formatMoney(0),
            },
          ),
        );
      }
      if (report.balanceHoldUsd > 0) {
        lines.push(
          await this.telegramMessageService.renderTemplate(
            "EXCHANGE_BALANCES_REPORT_WALLET_ROW",
            {
              wallet: "Холд",
              total: `− ${this.exchangeApiAccounts.formatMoney(
                report.balanceHoldUsd,
              )}`,
            },
          ),
        );
      }
      lines.push(
        await this.telegramMessageService.renderTemplate(
          "EXCHANGE_BALANCES_REPORT_EXCHANGE_TOTAL",
          {
            total: this.exchangeApiAccounts.formatMoney(report.totalUsd),
          },
        ),
      );
    }
    lines.push(
      await this.telegramMessageService.renderTemplate(
        "EXCHANGE_BALANCES_REPORT_TOTAL",
        { total: this.exchangeApiAccounts.formatMoney(total) },
      ),
    );
    return lines.join("\n");
  }

  private async sendCreateExchangeMenu(config: TelegramBot, ctx: Context) {
    const keyboard = await this.createMainKeyboard(config, ctx);
    if (keyboard) {
      await ctx.reply("Выберите действие:", keyboard);
    }
  }

  private async sendThaiNamesMenu(config: TelegramBot, ctx: Context) {
    const keyboard = await this.createThaiNamesKeyboard(config);
    if (keyboard) {
      await ctx.reply("Выберите действие:", keyboard);
    }
  }

  private roundCalculatedAmount(
    value: number,
    rounded: boolean,
    roundingStep: number,
  ) {
    if (rounded) {
      const step = Number(roundingStep);
      if (Number.isFinite(step) && step > 0) {
        return Math.floor(value / step) * step;
      }
    }

    return Math.round(value);
  }

  private roundCalculatedAmountDown(
    value: number,
    rounded: boolean,
    roundingStep: number,
  ) {
    if (rounded) {
      const step = Number(roundingStep);
      if (Number.isFinite(step) && step > 0) {
        return Math.floor(value / step) * step;
      }
    }

    return Math.floor(value);
  }

  private roundCalculatedAmountUp(
    value: number,
    rounded: boolean,
    roundingStep: number,
  ) {
    if (rounded) {
      const step = Number(roundingStep);
      if (Number.isFinite(step) && step > 0) {
        return Math.ceil(value / step) * step;
      }
    }

    return Math.ceil(value);
  }

  private clean<T extends Partial<CreateTelegramBotDto>>(dto: T) {
    return {
      ...dto,
      ...(dto.botToken
        ? { botToken: this.secretCrypto.encrypt(dto.botToken)! }
        : {}),
      appUrl: dto.appUrl ?? "",
      ...(dto.botUsername
        ? { botUsername: dto.botUsername.replace(/^@/, "") }
        : {}),
      ...(dto.appUrl ? { appUrl: dto.appUrl.replace(/\/$/, "") } : {}),
      ...(dto.channelConfigs
        ? { channelConfigs: this.normalizeChannelConfigs(dto.channelConfigs) }
        : {}),
    };
  }

  private normalizeChannelConfigs(
    channels?: Array<{ title?: string; chatId?: string }> | null,
  ) {
    if (!Array.isArray(channels)) {
      return [];
    }

    return channels
      .map((channel) => ({
        title: String(channel.title || "").trim(),
        chatId: this.normalizeTelegramChannelId(channel.chatId),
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

  private safe(item: TelegramBot) {
    return { ...item, botToken: "", hasBotToken: true };
  }
}
