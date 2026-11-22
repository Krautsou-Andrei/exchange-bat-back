import {
  BadRequestException,
  Injectable,
  OnModuleDestroy,
  OnModuleInit,
} from "@nestjs/common";
import {
  ADMIN_ROLES,
  QR_BOT_STAFF_ROLE,
  TELEGRAM_BOT_FUNCTIONALITY,
  TelegramBot,
} from "@prisma/client";
import { Context, Markup, Telegraf } from "telegraf";
import { AuthService } from "src/auth/auth.service";
import { PrismaService } from "src/prisma/prisma.service";
import { UserService } from "src/user/user.service";
import {
  CreateTelegramBotDto,
  UpdateTelegramBotDto,
} from "./dto/telegram-bot.dto";
import { SecretCryptoService } from "src/shared/services/secret-crypto.service";
import { TelegramMessageService } from "src/shared/services/telegram-message.service";
import { TelegramBalancesBotService } from "src/telegram-balance/telegram-balances-bot.service";
import { TelegramPostBotService } from "src/telegram-post/telegram-post-bot.service";
import { TelegramQrBotService } from "src/telegram-qr/telegram-qr-bot.service";
import { TelegramQrStaffService } from "src/telegram-qr/telegram-qr-staff.service";
import { TelegramThaiNamesService } from "src/telegram-thai-name/telegram-thai-names.service";
import { TelegramP2pOrdersBotService } from "src/telegram-p2p-orders/telegram-p2p-orders-bot.service";
import { TelegramOfflineCashBotService } from "src/telegram-offline-cash/telegram-offline-cash-bot.service";
import {
  QrStaffPayload,
  QrStaffUpdatePayload,
  TelegramBotWizardState,
} from "src/telegram-qr/types/telegram-bot-registry.types";

@Injectable()
export class TelegramBotRegistryService
  implements OnModuleInit, OnModuleDestroy
{
  private readonly bots = new Map<string, Telegraf<Context>>();
  private readonly states = new Map<string, TelegramBotWizardState>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly auth: AuthService,
    private readonly users: UserService,
    private readonly secretCrypto: SecretCryptoService,
    private readonly telegramMessageService: TelegramMessageService,
    private readonly postBot: TelegramPostBotService,
    private readonly qrBot: TelegramQrBotService,
    private readonly qrStaff: TelegramQrStaffService,
    private readonly thaiNames: TelegramThaiNamesService,
    private readonly balancesBot: TelegramBalancesBotService,
    private readonly p2pOrdersBot: TelegramP2pOrdersBotService,
    private readonly offlineCashBot: TelegramOfflineCashBotService,
  ) {}

  async onModuleInit() {
    const configs = await this.prisma.telegramBot.findMany({
      where: { isActive: true },
    });
    configs.forEach((config) => void this.launch(config));
  }

  onModuleDestroy() {
    this.bots.forEach((bot, id) => {
      this.p2pOrdersBot.stop(id);
      bot.stop("application shutdown");
    });
  }

  async list() {
    const data = await this.prisma.telegramBot.findMany({
      include: { offlineSettings: { select: { diditWorkflowId: true } } },
      orderBy: { createdAt: "desc" },
    });
    return { data: data.map((item) => this.safe(item)), total: data.length };
  }

  async get(id: string) {
    return this.safe(
      await this.prisma.telegramBot.findUniqueOrThrow({
        where: { id },
        include: { offlineSettings: { select: { diditWorkflowId: true } } },
      }),
    );
  }

  async listQrStaff(params: {
    botId?: string;
    role?: QR_BOT_STAFF_ROLE;
    page?: number;
    limit?: number;
  }) {
    return this.qrStaff.list(params);
  }

  async getQrStaff(id: string) {
    return this.qrStaff.get(id);
  }

  async createQrStaff(dto: QrStaffPayload) {
    return this.qrStaff.create(dto);
  }

  async updateQrStaff(id: string, dto: QrStaffUpdatePayload) {
    return this.qrStaff.update(id, dto);
  }

  async removeQrStaff(id: string, reassignToStaffId?: string | null) {
    return this.qrStaff.remove(id, reassignToStaffId);
  }

  async buildQrSalesExcel(botId: string) {
    return this.qrStaff.buildSalesExcel(botId);
  }

  async create(dto: CreateTelegramBotDto) {
    this.qrBot.assertRequiredChannel(dto);
    await this.checkToken(dto.botToken, dto.botUsername);
    if (dto.functionality === TELEGRAM_BOT_FUNCTIONALITY.EXCHANGE_QR) {
      await this.checkForumAccess(dto.botToken, dto.adminChatId);
    }
    const item = await this.prisma.telegramBot.create({
      data: this.clean(dto),
    });
    await this.updateOfflineDiditWorkflow(item.id, item.functionality, dto);
    if (item.isActive) await this.launch(item);
    return this.safe(item);
  }

  async update(id: string, dto: UpdateTelegramBotDto) {
    const current = await this.prisma.telegramBot.findUniqueOrThrow({
      where: { id },
    });
    this.qrBot.assertRequiredChannel({ ...current, ...dto });
    if (dto.botToken || dto.botUsername) {
      await this.checkToken(
        dto.botToken || this.secretCrypto.decrypt(current.botToken)!,
        dto.botUsername || current.botUsername,
      );
    }
    if (
      (dto.functionality || current.functionality) ===
      TELEGRAM_BOT_FUNCTIONALITY.EXCHANGE_QR
    ) {
      await this.checkForumAccess(
        dto.botToken || this.secretCrypto.decrypt(current.botToken)!,
        dto.adminChatId === undefined ? current.adminChatId : dto.adminChatId,
      );
    }
    this.stop(id);
    const item = await this.prisma.telegramBot.update({
      where: { id },
      data: this.clean(dto),
    });
    await this.updateOfflineDiditWorkflow(item.id, item.functionality, dto);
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
    bot.use(async (ctx, next) => {
      if (
        config.functionality === TELEGRAM_BOT_FUNCTIONALITY.EXCHANGE_QR &&
        this.isGroupChat(ctx)
      ) {
        const callbackData = (
          ctx.callbackQuery as { data?: string } | undefined
        )?.data;
        // Groups configured for QR notifications must stay operationally
        // quiet: only payment-review actions belong to a status message.
        if (
          !callbackData ||
          !/^(payrev|ext(?:kyc|review)):/.test(callbackData)
        ) {
          return;
        }
      }
      return next();
    });
    bot.start(async (ctx) => {
      await this.users.findOrCreateUser(String(ctx.from.id), ctx.from.username);
      if (config.functionality === TELEGRAM_BOT_FUNCTIONALITY.OFFLINE_CASH) {
        await this.offlineCashBot.onStart(config, ctx);
        return;
      }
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
      bot.command("create", (ctx) => this.qrBot.begin(config, ctx));
      bot.hears("Создать QR", (ctx) => this.qrBot.begin(config, ctx));
      bot.hears("Отменить QR", (ctx) => this.qrBot.cancel(config, ctx));
      bot.command("usdt", (ctx) => this.qrBot.beginUsdt(config, ctx));
      bot.hears("Создать USDT", (ctx) => this.qrBot.beginUsdt(config, ctx));
      bot.hears("Отменить USDT", (ctx) => this.qrBot.cancel(config, ctx));
      bot.command("verification", (ctx) =>
        this.qrBot.beginVerification(config, ctx),
      );
      bot.hears("Верификация", (ctx) =>
        this.qrBot.beginVerification(config, ctx),
      );
      bot.command("manager", (ctx) =>
        this.qrBot.beginCreateManager(config, ctx),
      );
      bot.hears("Создать менеджера", (ctx) =>
        this.qrBot.beginCreateManager(config, ctx),
      );
      bot.command("seller", (ctx) => this.qrBot.beginCreateSeller(config, ctx));
      bot.hears("Создать продавца", (ctx) =>
        this.qrBot.beginCreateSeller(config, ctx),
      );
      bot.command("staff", (ctx) => this.qrBot.showQrStaff(config, ctx));
      bot.hears("Сотрудники QR", (ctx) => this.qrBot.showQrStaff(config, ctx));
      bot.command("sales", (ctx) => this.qrBot.sendQrSalesReport(config, ctx));
      bot.hears("Продажи QR", (ctx) =>
        this.qrBot.sendQrSalesReport(config, ctx),
      );
      bot.hears("Обновить курсы", (ctx) =>
        this.qrBot.syncQrRates(config, ctx, true),
      );
      bot.hears("Изменить курс", (ctx) =>
        this.qrBot.showQrRateMenu(config, ctx, true),
      );
      bot.action(/^admin_rates:(.+)$/, (ctx) =>
        this.qrBot.handleRateAction(config, ctx),
      );
      bot.action("create:begin", async (ctx) => {
        await this.qrBot.answerCallbackQuerySafe(ctx);
        await this.qrBot.begin(config, ctx);
      });
      bot.command("cancel", (ctx) => this.qrBot.cancel(config, ctx));
      bot.action(/^staff:toggle:(.+)$/, (ctx) =>
        this.qrBot.toggleQrStaffAccess(config, ctx),
      );
      bot.action(/^staff:percent:(.+)$/, (ctx) =>
        this.qrBot.beginUpdateQrStaffPercent(config, ctx),
      );
      bot.action(/^staff:channel:(.+)$/, (ctx) =>
        this.qrBot.beginUpdateQrStaffChannel(config, ctx),
      );
      bot.action(/^staff:disable-manager:(.+)$/, (ctx) =>
        this.qrBot.askDisableManagerStrategy(config, ctx),
      );
      bot.action(/^staff:disable-manager-keep:(.+)$/, (ctx) =>
        this.qrBot.disableManagerAndKeepSellers(config, ctx),
      );
      bot.action(/^staff:disable-manager-sellers:(.+)$/, (ctx) =>
        this.qrBot.disableManagerAndSellers(config, ctx),
      );
      bot.action(/^staff:disable-manager-transfer:(.+)$/, (ctx) =>
        this.qrBot.askTransferManager(config, ctx),
      );
      bot.action(/^staff:disable-manager-transfer-to:([^:]+):([^:]+)$/, (ctx) =>
        this.qrBot.disableManagerAndTransferSellers(config, ctx),
      );
      bot.action(/^create:pair:(.+)$/, (ctx) =>
        this.qrBot.choosePair(config, ctx),
      );
      bot.action("create:confirm", (ctx) =>
        this.qrBot.confirmCreate(config, ctx),
      );
      bot.action(/^usdt-exchange:(complete|cancel):(.+)$/, (ctx) =>
        this.qrBot.handleUsdtExchangeAction(config, ctx),
      );
      bot.action(
        /^payrev:(confirm|admin|admin-confirm|admin-cancel|bank|admin-bank):(.+)$/,
        (ctx) => this.qrBot.handleProviderPaymentReviewAction(config, ctx),
      );
      bot.action(/^ext(?:kyc|review):(approve|cancel):(.+)$/, (ctx) =>
        this.qrBot.handleExternalPaymentReviewAction(config, ctx),
      );
      bot.action("create:edit-from", (ctx) =>
        this.qrBot.editFromAmount(config, ctx),
      );
      bot.action("create:edit-to", (ctx) =>
        this.qrBot.editToAmount(config, ctx),
      );
      bot.on("text", (ctx) => this.qrBot.onText(config, ctx));
    }
    if (config.functionality === TELEGRAM_BOT_FUNCTIONALITY.OFFLINE_CASH) {
      bot.command("shift", (ctx) =>
        this.offlineCashBot.beginOpenShift(config, ctx),
      );
      bot.action("offline_cash:shift:open", (ctx) =>
        this.offlineCashBot.confirmOpenShift(config, ctx),
      );
      bot.action("oc:so:edit", (ctx) =>
        this.offlineCashBot.beginEditOpeningBalance(config, ctx),
      );
      bot.action(/^oc:so:c:(.+)$/, (ctx) =>
        this.offlineCashBot.chooseOpeningBalanceCurrency(
          config,
          ctx,
          (ctx.match as RegExpExecArray)[1],
        ),
      );
      bot.action("oc:so:send", (ctx) =>
        this.offlineCashBot.sendOpeningBalancesToAdmin(config, ctx),
      );
      bot.action("oc:so:cancel", (ctx) =>
        this.offlineCashBot.cancelOpeningEdit(config, ctx),
      );
      bot.action("oc:so:final", (ctx) =>
        this.offlineCashBot.confirmOpeningAfterAdmin(config, ctx),
      );
      bot.action(/^oa:e:([^:]+):([^:]+)$/, (ctx) =>
        this.offlineCashBot.beginAdminEditOpening(
          config,
          ctx,
          (ctx.match as RegExpExecArray)[1],
          (ctx.match as RegExpExecArray)[2],
        ),
      );
      bot.action(/^oa:c:([^:]+):([^:]+)$/, (ctx) =>
        this.offlineCashBot.confirmOpeningByAdmin(
          config,
          ctx,
          (ctx.match as RegExpExecArray)[1],
          (ctx.match as RegExpExecArray)[2],
        ),
      );
      bot.action("offline_cash:shift:close", (ctx) =>
        this.offlineCashBot.confirmCloseShift(config, ctx),
      );
      bot.action("offline_cash:shift:close:cancel", (ctx) =>
        this.offlineCashBot.cancelCloseShift(config, ctx),
      );
      bot.action(/^oc:cd:edit:(.+)$/, (ctx) =>
        this.offlineCashBot.beginCloseReconciliation(
          config,
          ctx,
          (ctx.match as RegExpExecArray)[1],
        ),
      );
      bot.action(/^oc:cd:retry:(.+)$/, (ctx) =>
        this.offlineCashBot.allowCloseDiscrepancyRetry(
          config,
          ctx,
          (ctx.match as RegExpExecArray)[1],
        ),
      );
      bot.action(/^oc:cr:currency:(.+)$/, (ctx) =>
        this.offlineCashBot.chooseCloseReconciliationCurrency(
          config,
          ctx,
          (ctx.match as RegExpExecArray)[1],
        ),
      );
      bot.action("oc:cr:edit", (ctx) =>
        this.offlineCashBot.editCloseReconciliation(config, ctx),
      );
      bot.action(/^oc:cr:admin-edit:(.+)$/, (ctx) =>
        this.offlineCashBot.beginAdminCloseReconciliationEdit(
          config,
          ctx,
          (ctx.match as RegExpExecArray)[1],
        ),
      );
      bot.action("oc:cr:send", (ctx) =>
        this.offlineCashBot.sendCloseReconciliation(config, ctx),
      );
      bot.action("oc:cr:cancel", (ctx) =>
        this.offlineCashBot.cancelCloseReconciliationEdit(config, ctx),
      );
      bot.action(/^oc:cr:admin-confirm:(.+)$/, (ctx) =>
        this.offlineCashBot.confirmCloseReconciliationByAdmin(
          config,
          ctx,
          (ctx.match as RegExpExecArray)[1],
        ),
      );
      bot.action("oc:cr:cashier-confirm", (ctx) =>
        this.offlineCashBot.confirmCloseReconciliationByCashier(config, ctx),
      );
      bot.action(/^offline_cash:admin:stop:desk:(.+)$/, (ctx) =>
        this.offlineCashBot.chooseDeskToStop(
          config,
          ctx,
          (ctx.match as RegExpExecArray)[1],
        ),
      );
      bot.action("offline_cash:admin:stop:confirm", (ctx) =>
        this.offlineCashBot.confirmStopDesk(config, ctx),
      );
      bot.action("offline_cash:admin:stop:cancel", (ctx) =>
        this.offlineCashBot.cancelStopDesk(config, ctx),
      );
      bot.action("offline_cash:admin:desk:create:confirm", (ctx) =>
        this.offlineCashBot.confirmDeskCreation(config, ctx),
      );
      bot.action("offline_cash:admin:desk:create:cancel", (ctx) =>
        this.offlineCashBot.cancelDeskCreation(config, ctx),
      );
      bot.action("oc:dcm:existing", (ctx) =>
        this.offlineCashBot.showEmptyDesksForCashierCreation(config, ctx),
      );
      bot.action("oc:dcm:new", (ctx) =>
        this.offlineCashBot.beginNewCashierDeskCreation(config, ctx),
      );
      bot.action(/^oc:dce:(.+)$/, (ctx) =>
        this.offlineCashBot.chooseEmptyDeskForCashierCreation(
          config,
          ctx,
          (ctx.match as RegExpExecArray)[1],
        ),
      );
      bot.action("oc:dc:input", (ctx) =>
        this.offlineCashBot.beginCashierTelegramIdInput(config, ctx),
      );
      bot.action(/^oc:dc:p:(\d+)$/, (ctx) =>
        this.offlineCashBot.showCashierCandidatePage(
          config,
          ctx,
          Number((ctx.match as RegExpExecArray)[1]),
        ),
      );
      bot.action(/^oc:dc:(.+)$/, (ctx) =>
        this.offlineCashBot.chooseCashierForDeskCreation(
          config,
          ctx,
          (ctx.match as RegExpExecArray)[1],
        ),
      );
      bot.action(/^oc:cdel:(.+)$/, (ctx) =>
        this.offlineCashBot.removeCashierFromDesk(
          config,
          ctx,
          (ctx.match as RegExpExecArray)[1],
        ),
      );
      bot.action(
        /^offline_cash:movement:desk:(DEPOSIT|WITHDRAWAL):(.+)$/,
        (ctx) =>
          this.offlineCashBot.chooseMovementDesk(
            config,
            ctx,
            (ctx.match as RegExpExecArray)[1] as "DEPOSIT" | "WITHDRAWAL",
            (ctx.match as RegExpExecArray)[2],
          ),
      );
      bot.action(/^oc:mc:(D|W):([^:]+):(.+)$/, (ctx) =>
        this.offlineCashBot.chooseMovementCurrency(
          config,
          ctx,
          (ctx.match as RegExpExecArray)[1] === "D" ? "DEPOSIT" : "WITHDRAWAL",
          (ctx.match as RegExpExecArray)[2],
          (ctx.match as RegExpExecArray)[3],
        ),
      );
      bot.action("oc:mo:add", (ctx) =>
        this.offlineCashBot.addMovementOperationCurrency(config, ctx),
      );
      bot.action(/^oc:mo:confirm:(.+)$/, (ctx) =>
        this.offlineCashBot.confirmMovementOperationByAdmin(
          config,
          ctx,
          (ctx.match as RegExpExecArray)[1],
        ),
      );
      bot.action(/^oc:mo:cancel:(.+)$/, (ctx) =>
        this.offlineCashBot.cancelMovementOperation(
          config,
          ctx,
          (ctx.match as RegExpExecArray)[1],
        ),
      );
      bot.action(/^oc:mo:cashier:(.+)$/, (ctx) =>
        this.offlineCashBot.confirmMovementOperationByCashier(
          config,
          ctx,
          (ctx.match as RegExpExecArray)[1],
        ),
      );
      bot.action(/^oc:mo:receipt:(.+)$/, (ctx) =>
        this.offlineCashBot.confirmMovementOperationWithdrawalReceipt(
          config,
          ctx,
          (ctx.match as RegExpExecArray)[1],
        ),
      );
      bot.action(/^offline_cash:movement:admin-confirm:(.+)$/, (ctx) =>
        this.offlineCashBot.confirmMovementByAdmin(
          config,
          ctx,
          (ctx.match as RegExpExecArray)[1],
        ),
      );
      bot.action(/^offline_cash:movement:cancel(?::(.+))?$/, (ctx) =>
        this.offlineCashBot.cancelMovement(
          config,
          ctx,
          (ctx.match as RegExpExecArray)[1],
        ),
      );
      bot.action(/^offline_cash:movement:cashier-confirm:(.+)$/, (ctx) =>
        this.offlineCashBot.confirmMovementByCashier(
          config,
          ctx,
          (ctx.match as RegExpExecArray)[1],
        ),
      );
      bot.action(/^offline_cash:movement:receipt:(.+)$/, (ctx) =>
        this.offlineCashBot.confirmWithdrawalReceipt(
          config,
          ctx,
          (ctx.match as RegExpExecArray)[1],
        ),
      );
      bot.action(/^offline_cash:exchange:pair:(.+)$/, (ctx) =>
        this.offlineCashBot.chooseDirection(
          config,
          ctx,
          (ctx.match as RegExpExecArray)[1],
        ),
      );
      bot.action(/^oc:xp:([^:]+):(f|t)$/, (ctx) =>
        this.offlineCashBot.chooseDirection(
          config,
          ctx,
          (ctx.match as RegExpExecArray)[1],
          (ctx.match as RegExpExecArray)[2] === "t" ? "to" : "from",
        ),
      );
      bot.action(/^oc:xe:(from|to)$/, (ctx) =>
        this.offlineCashBot.editExchangeAmount(
          config,
          ctx,
          (ctx.match as RegExpExecArray)[1] as "from" | "to",
        ),
      );
      bot.action("offline_cash:exchange:create", (ctx) =>
        this.offlineCashBot.confirmExchange(config, ctx),
      );
      bot.action("offline_cash:exchange:cancel", (ctx) =>
        this.offlineCashBot.cancelExchange(config, ctx),
      );
      bot.action(/^offline_cash:exchange:kyc:(.+)$/, (ctx) =>
        this.offlineCashBot.startExchangeKyc(
          config,
          ctx,
          (ctx.match as RegExpExecArray)[1],
        ),
      );
      bot.action(/^oc:xm:start:(.+)$/, (ctx) =>
        this.offlineCashBot.beginManualExchangeApproval(
          config,
          ctx,
          (ctx.match as RegExpExecArray)[1],
        ),
      );
      bot.action(/^oc:xm:send:(.+)$/, (ctx) =>
        this.offlineCashBot.sendManualExchangeForApproval(
          config,
          ctx,
          (ctx.match as RegExpExecArray)[1],
        ),
      );
      bot.action(/^oc:xa:(approve|reject):(.+)$/, (ctx) =>
        this.offlineCashBot.resolveManualExchangeApproval(
          config,
          ctx,
          (ctx.match as RegExpExecArray)[2],
          (ctx.match as RegExpExecArray)[1] as "approve" | "reject",
        ),
      );
      bot.action(/^offline_cash:exchange:complete:(.+)$/, (ctx) =>
        this.offlineCashBot.completeCreatedExchange(
          config,
          ctx,
          (ctx.match as RegExpExecArray)[1],
        ),
      );
      bot.action(/^offline_cash:exchange:cancel-created:(.+)$/, (ctx) =>
        this.offlineCashBot.cancelCreatedExchange(
          config,
          ctx,
          (ctx.match as RegExpExecArray)[1],
        ),
      );
      bot.on("text", async (ctx) => {
        if (await this.offlineCashBot.handleAdminButton(config, ctx)) {
          return;
        }
        if (
          await this.offlineCashBot.isButton(
            config,
            ctx,
            "OFFLINE_CASH_OPEN_SHIFT",
          )
        ) {
          await this.offlineCashBot.beginOpenShift(config, ctx);
          return;
        }
        if (
          await this.offlineCashBot.isButton(
            config,
            ctx,
            "OFFLINE_CASH_CREATE_EXCHANGE",
          )
        ) {
          await this.offlineCashBot.beginExchange(config, ctx);
          return;
        }
        if (
          await this.offlineCashBot.isButton(
            config,
            ctx,
            "OFFLINE_CASH_CLOSE_SHIFT",
          )
        ) {
          await this.offlineCashBot.beginCloseShift(config, ctx);
          return;
        }
        await this.offlineCashBot.onText(config, ctx);
      });
    }
    if (this.postBot.isPostingBot(config)) {
      bot.command("posts", (ctx) =>
        this.postBot.showPostMenu(config, ctx, this.postingRuntime(config)),
      );
      bot.hears("Отправить посты", (ctx) =>
        this.postBot.showPostMenu(config, ctx, this.postingRuntime(config)),
      );
      bot.action(/^post:send:(.+)$/, (ctx) =>
        this.postBot.sendSavedPost(config, ctx, this.postingRuntime(config)),
      );
      bot.action(/^post:confirm:(.+)$/, (ctx) =>
        this.postBot.confirmSavedPost(config, ctx, this.postingRuntime(config)),
      );
      bot.action(/^post:button:(app|bot|none):(.+)$/, (ctx) =>
        this.postBot.sendSavedPostWithButton(
          config,
          ctx,
          this.postingRuntime(config),
        ),
      );
      bot.action(/^post:custom-button:(app|bot|none)$/, (ctx) =>
        this.postBot.sendCustomPostWithButton(
          config,
          ctx,
          this.postingRuntime(config),
        ),
      );
      bot.action("post:custom", (ctx) =>
        this.postBot.showPostChannels(config, ctx, this.postingRuntime(config)),
      );
      bot.action(/^post:channel:(.+)$/, (ctx) =>
        this.postBot.selectPostChannel(
          config,
          ctx,
          this.postingRuntime(config),
        ),
      );
      bot.on(["photo", "document", "video", "animation"], (ctx) =>
        this.postBot.onPostContent(config, ctx, this.postingRuntime(config)),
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
    if (config.functionality === TELEGRAM_BOT_FUNCTIONALITY.P2P_OPEN_ORDERS) {
      bot.command("check", (ctx) => this.checkP2pOpenOrders(config, ctx));
      bot.hears("Проверить P2P", (ctx) => this.checkP2pOpenOrders(config, ctx));
      bot.hears("Включить/отключить проверку", (ctx) =>
        this.toggleP2pOpenOrders(config, ctx, bot),
      );
      bot.hears("Таймер P2P-ордера", (ctx) =>
        this.promptP2pOrderTtl(config, ctx),
      );
      bot.hears("Интервал P2P", (ctx) =>
        this.promptP2pPollingInterval(config, ctx),
      );
      bot.action("p2p_orders:check", async (ctx) => {
        await this.answerCallbackQuerySafe(ctx, "Проверяю P2P-ордера…");
        await this.checkP2pOpenOrders(config, ctx);
      });
      bot.action("p2p_orders:toggle", async (ctx) => {
        await this.answerCallbackQuerySafe(ctx);
        await this.toggleP2pOpenOrders(config, ctx, bot);
      });
      bot.action("p2p_orders:ttl", async (ctx) => {
        await this.answerCallbackQuerySafe(ctx);
        await this.promptP2pOrderTtl(config, ctx);
      });
      bot.action("p2p_orders:interval", async (ctx) => {
        await this.answerCallbackQuerySafe(ctx);
        await this.promptP2pPollingInterval(config, ctx);
      });
      bot.on("text", (ctx) => this.onText(config, ctx));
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
            { command: "verification", description: "Отправить верификацию" },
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
          : config.functionality === TELEGRAM_BOT_FUNCTIONALITY.P2P_OPEN_ORDERS
            ? [
                {
                  command: "start",
                  description: "Регистрация или авторизация",
                },
                { command: "check", description: "Проверить P2P-ордера" },
              ]
            : config.functionality === TELEGRAM_BOT_FUNCTIONALITY.OFFLINE_CASH
              ? [
                  {
                    command: "start",
                    description: "Открыть меню кассы",
                  },
                  { command: "shift", description: "Открыть смену" },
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
    await this.p2pOrdersBot.start(config, bot);
    void bot.launch().catch((error) => {
      this.bots.delete(config.id);
      console.error(`Failed to launch @${config.botUsername}`, error);
    });
  }

  private isGroupChat(ctx: Context) {
    return ctx.chat?.type === "group" || ctx.chat?.type === "supergroup";
  }

  private postRuntime() {
    return {
      states: this.states,
      stateKey: (config: TelegramBot, telegramId: number) =>
        this.stateKey(config, telegramId),
      ensureCanPost: (config: TelegramBot, ctx: Context) =>
        this.ensureCanPost(config, ctx),
      answerCallbackQuerySafe: (
        ctx: Context,
        text?: string,
        extra?: Parameters<Context["answerCbQuery"]>[1],
      ) => this.answerCallbackQuerySafe(ctx, text, extra),
      createMainKeyboard: (config: TelegramBot, ctx?: Context) =>
        this.createMainKeyboard(config, ctx),
    };
  }

  private postingRuntime(config: TelegramBot) {
    return config.functionality === TELEGRAM_BOT_FUNCTIONALITY.EXCHANGE_QR
      ? this.qrBot.postRuntime()
      : this.postRuntime();
  }

  private stop(id: string) {
    this.p2pOrdersBot.stop(id);
    this.bots.get(id)?.stop("configuration changed");
    this.bots.delete(id);
  }

  private stateKey(config: TelegramBot, telegramId: number) {
    return `${config.id}:${telegramId}`;
  }

  private async getConfiguredBotAccess(config: TelegramBot, ctx: Context) {
    if (!ctx.from) return null;
    const telegramId = String(ctx.from.id);
    const admin = await this.prisma.admin.findUnique({
      where: { telegramId },
      select: { id: true, role: true, hasSuperAdminAccess: true },
    });
    const role = await this.auth.getAdminRoleByTelegramId(telegramId);
    const isSuperAdmin =
      role === ADMIN_ROLES.SUPER_ADMIN ||
      Boolean(admin?.hasSuperAdminAccess && admin.role === ADMIN_ROLES.ADMIN);
    if (isSuperAdmin) {
      return { role: ADMIN_ROLES.SUPER_ADMIN, isSuperAdmin: true };
    }
    if (role !== ADMIN_ROLES.ADMIN && role !== ADMIN_ROLES.OPERATOR) {
      return null;
    }
    if (!admin || !config.allowedAdminIds.includes(admin.id)) {
      return null;
    }
    return { role, adminId: admin.id, isSuperAdmin: false };
  }

  private async allowed(config: TelegramBot, ctx: Context) {
    const access = await this.getConfiguredBotAccess(config, ctx);
    if (!access) await ctx.reply("Недостаточно прав");
    return Boolean(access);
  }

  private async ensureCanPost(config: TelegramBot, ctx: Context) {
    const access = await this.getConfiguredBotAccess(config, ctx);
    if (!access) {
      await ctx.reply("Недостаточно прав для отправки постов.");
      return false;
    }
    return true;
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
    const chatId = this.qrBot.normalizeGroupChatId(adminChatId);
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

  private async createThaiNamesKeyboard(config: TelegramBot) {
    return this.thaiNames.keyboard(config);
  }

  private async createMainKeyboard(config: TelegramBot, ctx?: Context) {
    if (config.functionality === TELEGRAM_BOT_FUNCTIONALITY.EXCHANGE_QR) {
      return this.qrBot.createMainKeyboard(config, ctx);
    }

    if (config.functionality === TELEGRAM_BOT_FUNCTIONALITY.OFFLINE_CASH) {
      return this.offlineCashBot.createMainKeyboard(config, ctx);
    }

    const rows: string[][] = [];

    if (this.postBot.isPostingBot(config)) {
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

    if (config.functionality === TELEGRAM_BOT_FUNCTIONALITY.P2P_OPEN_ORDERS) {
      rows.push(["Проверить P2P", "Включить/отключить проверку"]);
      rows.push(["Интервал P2P", "Таймер P2P-ордера"]);
    }

    if (config.functionality === TELEGRAM_BOT_FUNCTIONALITY.THAI_NAMES) {
      rows.push(["Сгенерировать список имен"]);
    }

    return rows.length ? Markup.keyboard(rows).resize() : undefined;
  }

  private async onText(config: TelegramBot, ctx: Context) {
    if (!ctx.from || !(await this.allowed(config, ctx))) return;
    const key = this.stateKey(config, ctx.from.id);
    const state = this.states.get(key);
    const value = (ctx.message as { text: string }).text.trim();
    if (value.startsWith("/")) return;

    if (config.functionality === TELEGRAM_BOT_FUNCTIONALITY.P2P_OPEN_ORDERS) {
      if (value === "Проверить P2P") {
        await this.checkP2pOpenOrders(config, ctx);
        return;
      }
      if (value === "Включить/отключить проверку") {
        const bot = this.bots.get(config.id);
        if (bot) await this.toggleP2pOpenOrders(config, ctx, bot);
        return;
      }
      if (value === "Интервал P2P") {
        await this.promptP2pPollingInterval(config, ctx);
        return;
      }
      if (value === "Таймер P2P-ордера") {
        await this.promptP2pOrderTtl(config, ctx);
        return;
      }
    }

    if (value === "Отправить посты" && this.postBot.isPostingBot(config)) {
      await this.postBot.showPostMenu(config, ctx, this.postingRuntime(config));
      return;
    }

    if (state?.step === "post_custom_message") {
      await this.postBot.onPostContent(
        config,
        ctx,
        this.postingRuntime(config),
      );
      return;
    }

    if (state?.step === "post_custom_button") return;

    if (state?.step === "thai_count") {
      await this.generateThaiNames(config, ctx, key, value);
      return;
    }

    if (state?.step === "p2p_order_ttl") {
      await this.setP2pOrderTtl(config, ctx, key, value);
      return;
    }

    if (state?.step === "p2p_polling_interval") {
      await this.setP2pPollingInterval(config, ctx, key, value);
    }
  }

  private async checkBalances(config: TelegramBot, ctx: Context) {
    if (!ctx.from || !(await this.allowed(config, ctx))) return;
    await this.balancesBot.check(config, ctx);
  }

  private async checkP2pOpenOrders(config: TelegramBot, ctx: Context) {
    if (!ctx.from || !(await this.allowed(config, ctx))) return;
    await this.p2pOrdersBot.checkNow(config, ctx);
  }

  private async toggleP2pOpenOrders(
    config: TelegramBot,
    ctx: Context,
    bot: Telegraf<Context>,
  ) {
    if (!ctx.from || !(await this.allowed(config, ctx))) return;
    await this.p2pOrdersBot.toggle(config, ctx, bot);
  }

  private async promptP2pOrderTtl(config: TelegramBot, ctx: Context) {
    if (!ctx.from || !(await this.allowed(config, ctx))) return;
    this.states.set(this.stateKey(config, ctx.from.id), {
      step: "p2p_order_ttl",
    });
    await this.p2pOrdersBot.promptOrderTtl(config, ctx);
  }

  private async promptP2pPollingInterval(config: TelegramBot, ctx: Context) {
    if (!ctx.from || !(await this.allowed(config, ctx))) return;
    this.states.set(this.stateKey(config, ctx.from.id), {
      step: "p2p_polling_interval",
    });
    await this.p2pOrdersBot.promptPollingInterval(config, ctx);
  }

  private async setP2pOrderTtl(
    config: TelegramBot,
    ctx: Context,
    stateKey: string,
    value: string,
  ) {
    if (!ctx.from || !(await this.allowed(config, ctx))) return;
    await this.p2pOrdersBot.setOrderTtl(config, ctx, value);
    this.states.delete(stateKey);
  }

  private async setP2pPollingInterval(
    config: TelegramBot,
    ctx: Context,
    stateKey: string,
    value: string,
  ) {
    if (!ctx.from || !(await this.allowed(config, ctx))) return;
    const bot = this.bots.get(config.id);
    await this.p2pOrdersBot.setPollingInterval(config, ctx, value, bot);
    this.states.delete(stateKey);
  }

  private async beginThaiNames(config: TelegramBot, ctx: Context) {
    if (!ctx.from || !(await this.allowed(config, ctx))) return;
    await this.thaiNames.begin(config, ctx, () =>
      this.states.set(this.stateKey(config, ctx.from!.id), {
        step: "thai_count",
      }),
    );
  }

  private async generateThaiNames(
    config: TelegramBot,
    ctx: Context,
    key: string,
    value: string,
  ) {
    const generated = await this.thaiNames.generate(config, ctx, value);
    if (generated) {
      this.states.delete(key);
      await this.sendThaiNamesMenu(config, ctx);
    }
  }

  private async downloadThaiNames(config: TelegramBot, ctx: Context) {
    if (!ctx.from || !(await this.allowed(config, ctx))) return;
    await this.thaiNames.download(ctx);
    await this.sendThaiNamesMenu(config, ctx);
  }

  private async cancel(config: TelegramBot, ctx: Context) {
    if (!ctx.from) return;
    this.states.delete(this.stateKey(config, ctx.from.id));
    if (config.functionality === TELEGRAM_BOT_FUNCTIONALITY.THAI_NAMES) {
      await ctx.reply(
        "Генерация отменена.",
        await this.createThaiNamesKeyboard(config),
      );
    }
  }

  private async sendThaiNamesMenu(config: TelegramBot, ctx: Context) {
    const keyboard = await this.createThaiNamesKeyboard(config);
    if (keyboard) {
      await ctx.reply("Выберите действие:", keyboard);
    }
  }

  private clean<T extends Partial<CreateTelegramBotDto>>(dto: T) {
    // p2pNotificationSettings is stored inside TelegramBot.channelConfigs,
    // not as a standalone Prisma column.
    const {
      p2pNotificationSettings,
      diditWorkflowId: _diditWorkflowId,
      ...baseDto
    } = dto;
    const normalizedChannels = baseDto.channelConfigs
      ? this.normalizeChannelConfigs(baseDto.channelConfigs)
      : undefined;

    return {
      ...baseDto,
      ...(baseDto.botToken
        ? { botToken: this.secretCrypto.encrypt(baseDto.botToken)! }
        : {}),
      appUrl: baseDto.appUrl ?? "",
      ...(baseDto.botUsername
        ? { botUsername: baseDto.botUsername.replace(/^@/, "") }
        : {}),
      ...(baseDto.appUrl ? { appUrl: baseDto.appUrl.replace(/\/$/, "") } : {}),
      ...(baseDto.channelConfigs ? { channelConfigs: normalizedChannels } : {}),
      ...(p2pNotificationSettings !== undefined
        ? {
            channelConfigs: {
              ...this.normalizeChannelConfigObject(
                (baseDto as { channelConfigs?: unknown }).channelConfigs,
              ),
              ...(normalizedChannels ? { channels: normalizedChannels } : {}),
              p2pNotificationSettings: this.normalizeP2pNotificationSettings(
                p2pNotificationSettings,
              ),
            },
          }
        : {}),
      ...(baseDto.p2pExchangeAccountIds
        ? {
            p2pExchangeAccountIds: baseDto.p2pExchangeAccountIds
              .map((id) => String(id || "").trim())
              .filter(Boolean),
          }
        : {}),
      ...(baseDto.p2pPollingIntervalMinutes !== undefined
        ? {
            p2pPollingIntervalMinutes: Math.max(
              1,
              Math.floor(Number(baseDto.p2pPollingIntervalMinutes) || 10),
            ),
          }
        : {}),
      ...(baseDto.p2pOrderTtlMinutes !== undefined
        ? {
            p2pOrderTtlMinutes: Math.max(
              1,
              Math.floor(Number(baseDto.p2pOrderTtlMinutes) || 15),
            ),
          }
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

  private normalizeChannelConfigObject(value: unknown) {
    if (!value || Array.isArray(value) || typeof value !== "object") {
      return {};
    }

    return value as Record<string, unknown>;
  }

  private normalizeP2pNotificationSettings(
    settings?: Array<{
      telegramId?: string;
      chatId?: string;
      pollingEnabled?: boolean;
      pollingIntervalMinutes?: number;
      orderTtlMinutes?: number;
    }> | null,
  ) {
    if (!Array.isArray(settings)) {
      return [];
    }

    return settings
      .map((setting) => {
        const telegramId = String(setting.telegramId || "").trim();
        const chatId = String(setting.chatId || telegramId).trim();

        return {
          telegramId,
          chatId,
          pollingEnabled: Boolean(setting.pollingEnabled),
          pollingIntervalMinutes: Math.max(
            1,
            Math.floor(Number(setting.pollingIntervalMinutes || 10)),
          ),
          orderTtlMinutes: Math.max(
            1,
            Math.floor(Number(setting.orderTtlMinutes || 15)),
          ),
        };
      })
      .filter((setting) => setting.telegramId && setting.chatId);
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

  private async updateOfflineDiditWorkflow(
    botId: string,
    functionality: TELEGRAM_BOT_FUNCTIONALITY,
    dto: Pick<CreateTelegramBotDto, "diditWorkflowId"> | UpdateTelegramBotDto,
  ) {
    if (
      functionality !== TELEGRAM_BOT_FUNCTIONALITY.OFFLINE_CASH ||
      dto.diditWorkflowId === undefined
    ) {
      return;
    }
    await this.prisma.offlineBotSettings.upsert({
      where: { botId },
      create: { botId, diditWorkflowId: dto.diditWorkflowId?.trim() || null },
      update: { diditWorkflowId: dto.diditWorkflowId?.trim() || null },
    });
  }

  private safe(
    item: TelegramBot & {
      offlineSettings?: { diditWorkflowId: string | null } | null;
    },
  ) {
    const rawChannelConfigs =
      item.channelConfigs &&
      typeof item.channelConfigs === "object" &&
      !Array.isArray(item.channelConfigs)
        ? (item.channelConfigs as Record<string, unknown>)
        : undefined;
    const channelConfigs = Array.isArray(item.channelConfigs)
      ? item.channelConfigs
      : Array.isArray(rawChannelConfigs?.channels)
        ? rawChannelConfigs.channels
        : [];
    const p2pNotificationSettings = Array.isArray(
      rawChannelConfigs?.p2pNotificationSettings,
    )
      ? rawChannelConfigs.p2pNotificationSettings
      : [];

    return {
      ...item,
      channelConfigs,
      p2pNotificationSettings,
      diditWorkflowId: item.offlineSettings?.diditWorkflowId || null,
      botToken: "",
      hasBotToken: true,
    };
  }
}
