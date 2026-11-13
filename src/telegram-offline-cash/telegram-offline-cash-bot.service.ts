import { Injectable } from "@nestjs/common";
import { ADMIN_ROLES, TelegramBot } from "@prisma/client";
import { AuthService } from "src/auth/auth.service";
import { PrismaService } from "src/prisma/prisma.service";
import { SecretCryptoService } from "src/shared/services/secret-crypto.service";
import { Context, Markup, Telegraf } from "telegraf";
import { TelegramButtonService } from "src/shared/services/telegram-button.service";
import { TelegramMessageService } from "src/shared/services/telegram-message.service";
import { OfflineCashService, OfflineQuote } from "./offline-cash.service";

type PendingOpenShift = {
  deskId: string;
  cashierId: string;
  balances?: Record<string, number>;
  expectedBalances?: Record<string, number>;
  previousShiftBalances?: Record<string, number>;
  submittedBalances?: Record<string, number>;
  approvedBalances?: Record<string, number>;
  awaitingAdmin?: boolean;
  approvedByAdmin?: boolean;
  editingByAdmin?: boolean;
};
type PendingExchange = PendingOpenShift & {
  rateId?: string;
  quote?: OfflineQuote;
  enteredCurrency?: string;
};
type PendingManualExchangeApproval = {
  exchangeId: string;
  cashierId: string;
  customer?: {
    userId: string;
    fullName: string;
    phone: string;
    passport: string;
  };
};
type PendingCloseShift = PendingOpenShift & {
  currencies: string[];
  balances: Record<string, number>;
  promptMessageId?: number;
  promptChatId?: string;
};
type PendingCloseReconciliation = PendingOpenShift & {
  shiftId: string;
};
type PendingStopDesk = {
  deskId: string;
  deskTitle: string;
  reason?: string;
};
type PendingDeskCreation = {
  step: "title" | "cashier" | "cashierId" | "confirm";
  title?: string;
  telegramId?: string;
  deskId?: string;
};
type PendingMovement = {
  type: "DEPOSIT" | "WITHDRAWAL";
  deskId?: string;
  currency?: string;
  operationId?: string;
  // Supports callbacks created before the grouped-operation flow was deployed.
  movementId?: string;
};

@Injectable()
export class TelegramOfflineCashBotService {
  private readonly pendingOpenShifts = new Map<string, PendingOpenShift>();
  private readonly pendingOpeningBalanceCurrencies = new Map<string, string>();
  private readonly pendingExchanges = new Map<string, PendingExchange>();
  private readonly pendingManualExchangeApprovals = new Map<
    string,
    PendingManualExchangeApproval
  >();
  private readonly pendingCloseShifts = new Map<string, PendingCloseShift>();
  private readonly pendingCloseReconciliations = new Map<
    string,
    PendingCloseReconciliation
  >();
  private readonly pendingCloseReconciliationCurrencies = new Map<
    string,
    string
  >();
  private readonly pendingStopDesks = new Map<string, PendingStopDesk>();
  private readonly pendingDeskCreations = new Map<
    string,
    PendingDeskCreation
  >();
  private readonly pendingMovements = new Map<string, PendingMovement>();

  constructor(
    private readonly offlineCash: OfflineCashService,
    private readonly telegramMessage: TelegramMessageService,
    private readonly telegramButton: TelegramButtonService,
    private readonly auth: AuthService,
    private readonly prisma: PrismaService,
    private readonly secretCrypto: SecretCryptoService,
  ) {}

  async onStart(config: TelegramBot, ctx: Context) {
    const cashier = await this.getCashier(config, ctx);
    const isAdmin = await this.hasAdminAccess(config, ctx);
    if ((!cashier || !cashier.desks[0]) && !isAdmin) {
      await ctx.reply(
        await this.telegramMessage.renderTemplate("OFFLINE_CASH_NOT_ASSIGNED", {
          telegramId: ctx.from?.id,
        }),
        { parse_mode: "HTML", ...Markup.removeKeyboard() },
      );
      return;
    }

    if ((!cashier || !cashier.desks[0]) && isAdmin) {
      await ctx.reply(
        await this.telegramMessage.renderTemplate("OFFLINE_CASH_ADMIN_WELCOME"),
        await this.createMainKeyboard(config, ctx),
      );
      return;
    }

    const desk = cashier!.desks[0];
    if (desk.isStopped) {
      await ctx.reply(
        await this.telegramMessage.renderTemplate("OFFLINE_CASH_UNAVAILABLE"),
        Markup.removeKeyboard(),
      );
      return;
    }

    await ctx.reply(
      await this.telegramMessage.renderTemplate("OFFLINE_CASH_WELCOME", {
        deskTitle: desk.title,
      }),
      await this.createMainKeyboard(config, ctx),
    );
  }

  async createMainKeyboard(config: TelegramBot, ctx?: Context) {
    const cashier = ctx ? await this.getCashier(config, ctx) : null;
    const isAdmin = ctx ? await this.hasAdminAccess(config, ctx) : false;
    const desk = cashier?.desks[0];
    const rows: string[][] = isAdmin
      ? await this.createAdminKeyboardRows()
      : [];
    if (!cashier || !desk || desk.isStopped) {
      return rows.length ? Markup.keyboard(rows).resize() : undefined;
    }

    const activeShift = await this.offlineCash.getActiveShift(
      desk.id,
      cashier.id,
    );
    if (!activeShift) {
      rows.push([await this.telegramButton.getText("OFFLINE_CASH_OPEN_SHIFT")]);
      return Markup.keyboard(rows).resize();
    }

    if (activeShift.status !== "OPEN") {
      return rows.length
        ? Markup.keyboard(rows).resize()
        : Markup.removeKeyboard();
    }

    rows.push([
      await this.telegramButton.getText("OFFLINE_CASH_CREATE_EXCHANGE"),
    ]);
    rows.push([await this.telegramButton.getText("OFFLINE_CASH_CLOSE_SHIFT")]);
    return Markup.keyboard(rows).resize();
  }

  async beginOpenShift(config: TelegramBot, ctx: Context) {
    const cashier = await this.getCashier(config, ctx);
    const desk = cashier?.desks[0];
    if (!cashier || !desk || desk.isStopped) {
      await ctx.reply(
        await this.telegramMessage.renderTemplate("OFFLINE_CASH_UNAVAILABLE"),
      );
      return;
    }

    if (await this.offlineCash.getActiveShift(desk.id, cashier.id)) {
      await ctx.reply(
        await this.telegramMessage.renderTemplate(
          "OFFLINE_CASH_SHIFT_ALREADY_OPEN",
          { deskTitle: desk.title },
        ),
        await this.createMainKeyboard(config, ctx),
      );
      return;
    }

    const [balances, previousShiftBalances] = await Promise.all([
      this.offlineCash.getDeskBalances(desk.id),
      this.offlineCash.getLastClosedShiftBalances(desk.id),
    ]);
    this.pendingOpenShifts.set(this.stateKey(config, ctx), {
      deskId: desk.id,
      cashierId: cashier.id,
      balances,
      expectedBalances: balances,
      previousShiftBalances: previousShiftBalances || balances,
    });
    const balanceText = this.formatBalances(previousShiftBalances || balances);
    const confirmText = await this.telegramButton.getText(
      "OFFLINE_CASH_CONFIRM_OPEN_SHIFT",
    );
    await ctx.reply(
      await this.telegramMessage.renderTemplate(
        "OFFLINE_CASH_OPEN_SHIFT_REVIEW",
        {
          deskTitle: desk.title,
          balances: balanceText,
        },
      ),
      {
        parse_mode: "HTML",
        ...Markup.inlineKeyboard([
          [Markup.button.callback(confirmText, "offline_cash:shift:open")],
          [
            Markup.button.callback(
              await this.telegramButton.getText(
                "OFFLINE_CASH_EDIT_OPENING_BALANCE",
              ),
              "oc:so:edit",
            ),
          ],
        ]),
      },
    );
  }

  async confirmOpenShift(config: TelegramBot, ctx: Context) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    const pending = this.pendingOpenShifts.get(this.stateKey(config, ctx));
    if (!pending) {
      await ctx.reply("Запрос на открытие смены устарел. Начните заново.");
      return;
    }
    if (
      !this.areBalancesEqual(
        pending.balances || {},
        pending.expectedBalances || {},
      )
    ) {
      await ctx.reply("Изменённые остатки должен подтвердить администратор.");
      return;
    }

    try {
      await this.offlineCash.openShift(
        pending.deskId,
        pending.cashierId,
        pending.cashierId,
      );
      this.pendingOpenShifts.delete(this.stateKey(config, ctx));
      const desk = await this.offlineCash.getDesk(pending.deskId);
      await this.notifyAdminAboutShiftOpened(
        config,
        ctx,
        pending.deskId,
        desk.title,
        pending.balances || {},
      );
      await ctx.reply(
        await this.telegramMessage.renderTemplate("OFFLINE_CASH_SHIFT_OPENED", {
          deskTitle: desk.title,
        }),
        await this.createMainKeyboard(config, ctx),
      );
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Не удалось открыть смену";
      await ctx.reply(message);
    }
  }

  async beginEditOpeningBalance(config: TelegramBot, ctx: Context) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    const pending = this.pendingOpenShifts.get(this.stateKey(config, ctx));
    if (!pending) {
      await ctx.reply("Запрос на открытие смены устарел. Начните заново.");
      return;
    }
    if (pending.approvedByAdmin) {
      pending.approvedByAdmin = false;
      this.pendingOpenShifts.set(this.stateKey(config, ctx), pending);
    }
    await this.showOpeningCurrencyChoices(config, ctx, pending);
  }

  async chooseOpeningBalanceCurrency(
    config: TelegramBot,
    ctx: Context,
    currency: string,
  ) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    const pending = this.pendingOpenShifts.get(this.stateKey(config, ctx));
    if (!pending) return;
    this.pendingOpeningBalanceCurrencies.set(
      this.stateKey(config, ctx),
      currency,
    );
    await ctx.reply(
      await this.telegramMessage.renderTemplate(
        "OFFLINE_CASH_OPENING_ENTER_BALANCE",
        { currency },
      ),
    );
  }

  async sendOpeningBalancesToAdmin(config: TelegramBot, ctx: Context) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    const key = this.stateKey(config, ctx);
    const pending = this.pendingOpenShifts.get(key);
    if (!pending?.balances) return;
    const editedByAdmin = Boolean(pending.editingByAdmin);
    pending.awaitingAdmin = !editedByAdmin;
    pending.approvedByAdmin = editedByAdmin;
    pending.editingByAdmin = false;
    const cashier = (await this.offlineCash.listCashiers(config.id)).data.find(
      (item) => item.id === pending.cashierId,
    );
    const desk = await this.offlineCash.getDesk(pending.deskId);
    if (editedByAdmin) {
      if (!cashier) {
        await ctx.reply("Не удалось определить чат кассира.");
        return;
      }
      pending.approvedBalances = { ...pending.balances };
      this.pendingOpenShifts.delete(key);
      this.pendingOpenShifts.set(`${config.id}:${cashier.telegramId}`, pending);
      await this.sendOpeningApprovalToCashier(
        config,
        ctx,
        pending,
        cashier.telegramId,
      );
      await ctx.reply(
        await this.telegramMessage.renderTemplate(
          "OFFLINE_CASH_OPENING_SENT_TO_CASHIER",
        ),
      );
      return;
    }

    const assignedAdminTelegramId =
      await this.offlineCash.getAssignedAdminTelegramId(pending.deskId);
    const adminChatId =
      assignedAdminTelegramId ||
      (await this.offlineCash.getAdminChatId(config.id));
    if (!adminChatId) {
      await ctx.reply("Настройте чат администраторов офлайн-кассы.");
      return;
    }
    pending.submittedBalances = { ...pending.balances };
    this.pendingOpenShifts.set(key, pending);
    const [editText, confirmText] = await Promise.all([
      this.telegramButton.getText("OFFLINE_CASH_EDIT_OPENING_BALANCE"),
      this.telegramButton.getText("OFFLINE_CASH_ADMIN_CONFIRM_OPENING"),
    ]);
    await ctx.telegram.sendMessage(
      adminChatId,
      await this.telegramMessage.renderTemplate(
        "OFFLINE_CASH_OPENING_ADMIN_REVIEW",
        {
          deskTitle: desk.title,
          balances: this.formatOpeningChange(
            pending.approvedBalances ||
              pending.previousShiftBalances ||
              pending.expectedBalances ||
              {},
            pending.balances || {},
          ),
        },
      ),
      {
        parse_mode: "HTML",
        ...Markup.inlineKeyboard([
          [
            Markup.button.callback(
              editText,
              `oa:e:${pending.deskId}:${pending.cashierId}`,
            ),
          ],
          [
            Markup.button.callback(
              confirmText,
              `oa:c:${pending.deskId}:${pending.cashierId}`,
            ),
          ],
        ]),
      },
    );
    await ctx.reply(
      await this.telegramMessage.renderTemplate(
        "OFFLINE_CASH_OPENING_SENT_FOR_APPROVAL",
      ),
    );
  }

  async confirmOpeningByAdmin(
    config: TelegramBot,
    ctx: Context,
    deskId: string,
    cashierId: string,
  ) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    if (!(await this.hasAdminAccess(config, ctx))) return;
    const entry = this.findPendingOpening(config.id, deskId, cashierId);
    if (!entry?.pending.balances) {
      await ctx.reply("Данные открытия смены устарели.");
      return;
    }
    entry.pending.approvedByAdmin = true;
    entry.pending.awaitingAdmin = false;
    entry.pending.approvedBalances = { ...entry.pending.balances };
    const cashier = (await this.offlineCash.listCashiers(config.id)).data.find(
      (item) => item.id === cashierId,
    );
    if (!cashier) return;
    this.pendingOpenShifts.delete(entry.key);
    this.pendingOpenShifts.set(
      `${config.id}:${cashier.telegramId}`,
      entry.pending,
    );
    await this.sendOpeningApprovalToCashier(
      config,
      ctx,
      entry.pending,
      cashier.telegramId,
    );
    await ctx.reply("Остатки подтверждены и отправлены кассиру.");
  }

  async beginAdminEditOpening(
    config: TelegramBot,
    ctx: Context,
    deskId: string,
    cashierId: string,
  ) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    if (!(await this.hasAdminAccess(config, ctx))) return;
    const entry = this.findPendingOpening(config.id, deskId, cashierId);
    if (!entry) {
      await ctx.reply("Данные открытия смены устарели.");
      return;
    }
    this.pendingOpenShifts.delete(entry.key);
    entry.pending.editingByAdmin = true;
    this.pendingOpenShifts.set(this.stateKey(config, ctx), entry.pending);
    await this.showOpeningCurrencyChoices(config, ctx, entry.pending);
  }

  async confirmOpeningAfterAdmin(config: TelegramBot, ctx: Context) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    const key = this.stateKey(config, ctx);
    const pending = this.pendingOpenShifts.get(key);
    if (
      !pending?.approvedByAdmin ||
      !pending.balances ||
      !this.areBalancesEqual(pending.balances, pending.approvedBalances || {})
    ) {
      await ctx.reply("Ожидается подтверждение остатков администратором.");
      return;
    }
    try {
      await this.offlineCash.openShiftWithApprovedBalances(
        pending.deskId,
        pending.cashierId,
        pending.balances,
        pending.cashierId,
      );
      this.pendingOpenShifts.delete(key);
      const desk = await this.offlineCash.getDesk(pending.deskId);
      await this.notifyAdminAboutShiftOpened(
        config,
        ctx,
        pending.deskId,
        desk.title,
        pending.balances,
      );
      await ctx.reply(
        await this.telegramMessage.renderTemplate("OFFLINE_CASH_SHIFT_OPENED", {
          deskTitle: desk.title,
        }),
        await this.createMainKeyboard(config, ctx),
      );
    } catch (error) {
      await ctx.reply(
        error instanceof Error ? error.message : "Не удалось открыть смену.",
      );
    }
  }

  async cancelOpeningEdit(config: TelegramBot, ctx: Context) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    const key = this.stateKey(config, ctx);
    const pending = this.pendingOpenShifts.get(key);
    if (!pending) {
      await ctx.reply("Данные открытия смены устарели.");
      return;
    }
    this.pendingOpeningBalanceCurrencies.delete(key);
    if (pending.editingByAdmin) {
      pending.balances = {
        ...(pending.submittedBalances || pending.expectedBalances || {}),
      };
      pending.editingByAdmin = false;
      pending.awaitingAdmin = true;
      pending.approvedByAdmin = false;
      this.pendingOpenShifts.set(key, pending);
      await this.showAdminOpeningReview(config, ctx, pending);
      return;
    }
    if (pending.approvedBalances) {
      pending.balances = { ...pending.approvedBalances };
      pending.approvedByAdmin = true;
      this.pendingOpenShifts.set(key, pending);
      await this.replyOpeningApprovalForCashier(ctx, pending);
      return;
    }
    pending.balances = { ...(pending.expectedBalances || {}) };
    pending.awaitingAdmin = false;
    this.pendingOpenShifts.set(key, pending);
    await this.showInitialOpeningReview(config, ctx, pending);
  }

  async beginExchange(config: TelegramBot, ctx: Context) {
    const cashier = await this.getCashier(config, ctx);
    const desk = cashier?.desks[0];
    if (
      !cashier ||
      !desk ||
      !(await this.offlineCash.getActiveShift(desk.id, cashier.id))
    ) {
      await ctx.reply("Сначала откройте смену.");
      return;
    }
    if (await this.offlineCash.hasPendingMovement(desk.id)) {
      await ctx.reply(
        await this.telegramMessage.renderTemplate(
          "OFFLINE_CASH_PENDING_MOVEMENT_BLOCKED",
          { action: "Создание обмена" },
        ),
      );
      return;
    }
    const directions = await this.offlineCash.getOfflineDirections();
    if (!directions.length) {
      await ctx.reply("Для офлайн-кассы нет доступных направлений обмена.");
      return;
    }
    await ctx.reply(
      await this.telegramMessage.renderTemplate(
        "OFFLINE_CASH_SELECT_DIRECTION",
      ),
      Markup.inlineKeyboard(
        await Promise.all(
          directions.map(async (direction) => [
            Markup.button.callback(
              `${direction.fromCurrency} → ${direction.toCurrency}`,
              `oc:xp:${direction.id}:f`,
            ),
            Markup.button.callback(
              await this.telegramButton.getText("OFFLINE_CASH_REVERSE_EXCHANGE"),
              `oc:xp:${direction.id}:t`,
            ),
          ]),
        ),
      ),
    );
  }

  async chooseDirection(
    config: TelegramBot,
    ctx: Context,
    rateId: string,
    enteredCurrency?: "from" | "to",
  ) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    const cashier = await this.getCashier(config, ctx);
    const desk = cashier?.desks[0];
    if (!cashier || !desk) return;
    const direction = (await this.offlineCash.getOfflineDirections()).find(
      (item) => item.id === rateId,
    );
    if (!direction) {
      await ctx.reply("Направление больше недоступно. Выберите его заново.");
      return;
    }
    this.pendingExchanges.set(this.stateKey(config, ctx), {
      deskId: desk.id,
      cashierId: cashier.id,
      rateId,
      enteredCurrency:
        enteredCurrency === "to" ? direction.toCurrency : direction.fromCurrency,
    });
    await ctx.reply(
      await this.telegramMessage.renderTemplate(
        enteredCurrency === "to"
          ? "OFFLINE_CASH_ENTER_RECEIVE_AMOUNT"
          : "OFFLINE_CASH_ENTER_AMOUNT",
        { currency: enteredCurrency === "to" ? direction.toCurrency : direction.fromCurrency },
      ),
    );
  }

  async onText(config: TelegramBot, ctx: Context) {
    if (!ctx.message || !("text" in ctx.message)) return;
    const key = this.stateKey(config, ctx);
    const pendingManualApproval = this.pendingManualExchangeApprovals.get(key);
    if (pendingManualApproval && !pendingManualApproval.customer) {
      const customer = await this.offlineCash.findManualExchangeCustomer(
        ctx.message.text,
      );
      if (!customer) {
        await ctx.reply(
          await this.telegramMessage.renderTemplate(
            "OFFLINE_CASH_MANUAL_EXCHANGE_CUSTOMER_NOT_FOUND",
          ),
        );
        return;
      }
      const selected = {
        ...pendingManualApproval,
        customer: {
          userId: customer.userId,
          fullName: customer.fullName,
          phone: customer.phone,
          passport: customer.passport,
        },
      };
      this.pendingManualExchangeApprovals.set(key, selected);
      const [sendText, cancelText] = await Promise.all([
        this.telegramButton.getText("OFFLINE_CASH_SEND_EXCHANGE_TO_ADMIN"),
        this.telegramButton.getText("OFFLINE_CASH_CANCEL_CREATED_EXCHANGE"),
      ]);
      await ctx.reply(
        await this.telegramMessage.renderTemplate(
          "OFFLINE_CASH_MANUAL_EXCHANGE_CUSTOMER_REVIEW",
          selected.customer,
        ),
        {
          parse_mode: "HTML",
          ...Markup.inlineKeyboard([
            [Markup.button.callback(sendText, `oc:xm:send:${selected.exchangeId}`)],
            [
              Markup.button.callback(
                cancelText,
                `offline_cash:exchange:cancel-created:${selected.exchangeId}`,
              ),
            ],
          ]),
        },
      );
      return;
    }
    const pendingStop = this.pendingStopDesks.get(key);
    if (pendingStop) {
      const reason = ctx.message.text.trim();
      if (!reason) {
        await ctx.reply(
          await this.telegramMessage.renderTemplate(
            "OFFLINE_CASH_ADMIN_STOP_DESK_ENTER_REASON",
          ),
        );
        return;
      }
      pendingStop.reason = reason;
      this.pendingStopDesks.set(key, pendingStop);
      const [confirmText, cancelText] = await Promise.all([
        this.telegramButton.getText("OFFLINE_CASH_ADMIN_CONFIRM_STOP_DESK"),
        this.telegramButton.getText("OFFLINE_CASH_ADMIN_CANCEL_STOP_DESK"),
      ]);
      await ctx.reply(
        await this.telegramMessage.renderTemplate(
          "OFFLINE_CASH_ADMIN_STOP_DESK_CONFIRM",
          { deskTitle: pendingStop.deskTitle, reason },
        ),
        {
          parse_mode: "HTML",
          ...Markup.inlineKeyboard([
            [
              Markup.button.callback(
                confirmText,
                "offline_cash:admin:stop:confirm",
              ),
            ],
            [
              Markup.button.callback(
                cancelText,
                "offline_cash:admin:stop:cancel",
              ),
            ],
          ]),
        },
      );
      return;
    }
    const pendingDeskCreation = this.pendingDeskCreations.get(key);
    if (pendingDeskCreation) {
      if (pendingDeskCreation.step === "title") {
        const title = ctx.message.text.trim();
        if (!title) {
          await ctx.reply(
            await this.telegramMessage.renderTemplate(
              "OFFLINE_CASH_ADMIN_CREATE_DESK_ENTER_TITLE",
            ),
          );
          return;
        }
        await this.showCashierCandidates(
          config,
          ctx,
          title,
          pendingDeskCreation.deskId,
        );
        return;
      }
      if (pendingDeskCreation.step === "cashierId") {
        const telegramId = ctx.message.text.trim();
        if (!/^\d+$/.test(telegramId)) {
          await ctx.reply(
            await this.telegramMessage.renderTemplate(
              "OFFLINE_CASH_ADMIN_CREATE_DESK_INVALID_TELEGRAM_ID",
            ),
          );
          return;
        }
        const candidate = await this.prisma.user.findUnique({
          where: { telegramId },
          select: { telegramId: true },
        });
        if (!candidate?.telegramId) {
          await ctx.reply(
            await this.telegramMessage.renderTemplate(
              "OFFLINE_CASH_ADMIN_CREATE_DESK_CASHIER_UNAVAILABLE",
            ),
          );
          return;
        }
        await this.prepareCashierDeskCreationConfirmation(
          config,
          ctx,
          pendingDeskCreation,
          candidate.telegramId,
        );
        return;
      }
    }
    const openingCurrency = this.pendingOpeningBalanceCurrencies.get(key);
    const pendingOpening = this.pendingOpenShifts.get(key);
    if (openingCurrency && pendingOpening?.balances) {
      const amount = Number(ctx.message.text.trim().replace(",", "."));
      if (!Number.isFinite(amount) || amount < 0) {
        await ctx.reply("Введите неотрицательное число.");
        return;
      }
      pendingOpening.balances[openingCurrency] = amount;
      pendingOpening.approvedByAdmin = false;
      pendingOpening.awaitingAdmin = false;
      this.pendingOpenShifts.set(key, pendingOpening);
      this.pendingOpeningBalanceCurrencies.delete(key);
      await this.showOpeningBalancesReview(config, ctx, pendingOpening);
      return;
    }
    const closeReconciliationCurrency =
      this.pendingCloseReconciliationCurrencies.get(key);
    const pendingCloseReconciliation =
      this.pendingCloseReconciliations.get(key);
    if (closeReconciliationCurrency && pendingCloseReconciliation?.balances) {
      const amount = Number(ctx.message.text.trim().replace(",", "."));
      if (!Number.isFinite(amount) || amount < 0) {
        await ctx.reply("Введите неотрицательное число.");
        return;
      }
      pendingCloseReconciliation.balances[closeReconciliationCurrency] = amount;
      this.pendingCloseReconciliations.set(key, pendingCloseReconciliation);
      this.pendingCloseReconciliationCurrencies.delete(key);
      await this.showCloseReconciliationReview(
        config,
        ctx,
        pendingCloseReconciliation,
      );
      return;
    }
    const pendingMovement = this.pendingMovements.get(key);
    if (pendingMovement?.operationId && pendingMovement.currency) {
      try {
        const operation = await this.offlineCash.addMovementOperationAmount(
          pendingMovement.operationId,
          pendingMovement.currency,
          ctx.message.text,
          await this.getAdminActorId(ctx),
        );
        this.pendingMovements.set(key, {
          ...pendingMovement,
          currency: undefined,
        });
        await this.showMovementOperationReview(config, ctx, operation.id);
      } catch (error) {
        await ctx.reply(
          error instanceof Error
            ? error.message
            : "Введите положительную сумму.",
        );
      }
      return;
    }
    const pendingClose = this.pendingCloseShifts.get(key);
    if (pendingClose) {
      const currency = pendingClose.currencies.find(
        (item) => pendingClose.balances[item] === undefined,
      );
      if (!currency) return;
      const amount = Number(ctx.message.text.trim().replace(",", "."));
      if (!Number.isFinite(amount) || amount < 0) {
        await ctx.reply("Введите неотрицательное число.");
        return;
      }
      pendingClose.balances[currency] = amount;
      this.pendingCloseShifts.set(key, pendingClose);
      await this.requestNextCloseBalance(config, ctx);
      return;
    }
    const pending = this.pendingExchanges.get(key);
    if (!pending?.rateId) return;
    try {
      const quote = await this.offlineCash.calculateQuote(
        pending.rateId,
        ctx.message.text,
        pending.enteredCurrency,
      );
      this.pendingExchanges.set(key, { ...pending, quote });
      const [confirmText, cancelText, editFromText, editToText] = await Promise.all([
        this.telegramButton.getText("OFFLINE_CASH_CONFIRM_EXCHANGE"),
        this.telegramButton.getText("OFFLINE_CASH_CANCEL_EXCHANGE"),
        this.telegramButton.getText("OFFLINE_CASH_EDIT_EXCHANGE_FROM"),
        this.telegramButton.getText("OFFLINE_CASH_EDIT_EXCHANGE_TO"),
      ]);
      await ctx.reply(
        await this.telegramMessage.renderTemplate("OFFLINE_CASH_QUOTE", {
          fromAmount: quote.fromAmount,
          fromCurrency: quote.fromCurrency,
          toAmount: quote.toAmount,
          toCurrency: quote.toCurrency,
          rate: quote.rate,
        }),
        {
          parse_mode: "HTML",
          ...Markup.inlineKeyboard([
            [
              Markup.button.callback(editFromText, "oc:xe:from"),
              Markup.button.callback(editToText, "oc:xe:to"),
            ],
            [
              Markup.button.callback(
                confirmText,
                "offline_cash:exchange:create",
              ),
            ],
            [
              Markup.button.callback(
                cancelText,
                "offline_cash:exchange:cancel",
              ),
            ],
          ]),
        },
      );
    } catch {
      await ctx.reply(
        await this.telegramMessage.renderTemplate(
          "OFFLINE_CASH_INVALID_AMOUNT",
        ),
      );
    }
  }

  async confirmExchange(config: TelegramBot, ctx: Context) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    const key = this.stateKey(config, ctx);
    const pending = this.pendingExchanges.get(key);
    if (!pending?.quote) {
      await ctx.reply("Расчёт устарел. Создайте обмен заново.");
      return;
    }
    try {
      const exchange = await this.offlineCash.createExchangeDraft({
        deskId: pending.deskId,
        cashierId: pending.cashierId,
        quote: pending.quote,
      });
      this.pendingExchanges.delete(key);
      const [startKycText, cancelText] = await Promise.all([
        this.telegramButton.getText("OFFLINE_CASH_START_KYC"),
        this.telegramButton.getText("OFFLINE_CASH_CANCEL_CREATED_EXCHANGE"),
        this.telegramButton.getText("OFFLINE_CASH_REQUEST_ADMIN_EXCHANGE"),
      ]);
      await ctx.reply(
        await this.telegramMessage.renderTemplate(
          "OFFLINE_CASH_EXCHANGE_DRAFT_CREATED",
          { exchangeId: exchange.id },
        ),
        {
          parse_mode: "HTML",
          ...Markup.inlineKeyboard([
            [
              Markup.button.callback(
                startKycText,
                `offline_cash:exchange:kyc:${exchange.id}`,
              ),
            ],
            [
              Markup.button.callback(
                await this.telegramButton.getText("OFFLINE_CASH_REQUEST_ADMIN_EXCHANGE"),
                `oc:xm:start:${exchange.id}`,
              ),
            ],
            [
              Markup.button.callback(
                cancelText,
                `offline_cash:exchange:cancel-created:${exchange.id}`,
              ),
            ],
          ]),
        },
      );
    } catch (error) {
      await ctx.reply(
        error instanceof Error ? error.message : "Не удалось создать обмен.",
      );
    }
  }

  async cancelExchange(config: TelegramBot, ctx: Context) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    this.pendingExchanges.delete(this.stateKey(config, ctx));
    await ctx.reply(
      "Создание обмена отменено.",
      await this.createMainKeyboard(config, ctx),
    );
  }

  async startExchangeKyc(
    config: TelegramBot,
    ctx: Context,
    exchangeId: string,
  ) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    const cashier = await this.getCashier(config, ctx);
    if (!cashier) return;
    try {
      const result =
        await this.offlineCash.createExchangeKycSession(exchangeId);
      const [cancelText] = await Promise.all([
        this.telegramButton.getText("OFFLINE_CASH_CANCEL_CREATED_EXCHANGE"),
      ]);
      await ctx.reply(
        await this.telegramMessage.renderTemplate("OFFLINE_CASH_KYC_LINK", {
          url: result.url,
        }),
        {
          ...Markup.inlineKeyboard([
            [
              Markup.button.callback(
                cancelText,
                `offline_cash:exchange:cancel-created:${exchangeId}`,
              ),
            ],
          ]),
        },
      );
    } catch (error) {
      await ctx.reply(
        error instanceof Error ? error.message : "Не удалось запустить KYC.",
      );
    }
  }

  async notifyExchangeKycDecision(exchangeId: string) {
    const exchange = await this.prisma.offlineExchange.findUnique({
      where: { id: exchangeId },
      include: { cashier: true, bot: true },
    });
    if (!exchange || !["KYC_APPROVED", "KYC_FAILED"].includes(exchange.status)) {
      return;
    }
    const token = this.secretCrypto.decrypt(exchange.bot.botToken);
    if (!token || !exchange.cashier.telegramId) return;
    const buttons =
      exchange.status === "KYC_APPROVED"
        ? [
            [
              Markup.button.callback(
                await this.telegramButton.getText("OFFLINE_CASH_COMPLETE_EXCHANGE"),
                `offline_cash:exchange:complete:${exchange.id}`,
              ),
            ],
            [
              Markup.button.callback(
                await this.telegramButton.getText("OFFLINE_CASH_CANCEL_CREATED_EXCHANGE"),
                `offline_cash:exchange:cancel-created:${exchange.id}`,
              ),
            ],
          ]
        : [
            [
              Markup.button.callback(
                await this.telegramButton.getText("OFFLINE_CASH_RETRY_KYC"),
                `offline_cash:exchange:kyc:${exchange.id}`,
              ),
            ],
            [
              Markup.button.callback(
                await this.telegramButton.getText("OFFLINE_CASH_CANCEL_CREATED_EXCHANGE"),
                `offline_cash:exchange:cancel-created:${exchange.id}`,
              ),
            ],
          ];
    await new Telegraf(token).telegram
      .sendMessage(
        exchange.cashier.telegramId,
        await this.telegramMessage.renderTemplate(
          exchange.status === "KYC_APPROVED"
            ? "OFFLINE_CASH_KYC_APPROVED"
            : "OFFLINE_CASH_KYC_FAILED",
        ),
        { ...Markup.inlineKeyboard(buttons) },
      )
      .catch(() => undefined);
  }

  async completeCreatedExchange(
    config: TelegramBot,
    ctx: Context,
    exchangeId: string,
  ) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    const cashier = await this.getCashier(config, ctx);
    if (!cashier) return;
    try {
      const exchange = await this.offlineCash.completeExchange(
        exchangeId,
        cashier.id,
      );
      await ctx.reply(
        await this.telegramMessage.renderTemplate(
          "OFFLINE_CASH_EXCHANGE_COMPLETED",
          { exchangeId: exchange.id },
        ),
        { parse_mode: "HTML", ...(await this.createMainKeyboard(config, ctx)) },
      );
    } catch (error) {
      await ctx.reply(
        error instanceof Error ? error.message : "Не удалось завершить сделку.",
      );
    }
  }

  async cancelCreatedExchange(
    config: TelegramBot,
    ctx: Context,
    exchangeId: string,
  ) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    const cashier = await this.getCashier(config, ctx);
    if (!cashier) return;
    try {
      await this.offlineCash.cancelExchange(
        exchangeId,
        "Отменено кассиром",
        cashier.id,
      );
      this.pendingManualExchangeApprovals.delete(this.stateKey(config, ctx));
      await ctx.reply(
        "Сделка отменена.",
        await this.createMainKeyboard(config, ctx),
      );
    } catch (error) {
      await ctx.reply(
        error instanceof Error ? error.message : "Не удалось отменить сделку.",
      );
    }
  }

  async editExchangeAmount(
    config: TelegramBot,
    ctx: Context,
    mode: "from" | "to",
  ) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    const pending = this.pendingExchanges.get(this.stateKey(config, ctx));
    if (!pending?.rateId) {
      await ctx.reply("Расчёт устарел. Создайте обмен заново.");
      return;
    }
    const direction = (await this.offlineCash.getOfflineDirections()).find(
      (item) => item.id === pending.rateId,
    );
    if (!direction) {
      await ctx.reply("Направление больше недоступно. Создайте обмен заново.");
      return;
    }
    const currency = mode === "from" ? direction.fromCurrency : direction.toCurrency;
    this.pendingExchanges.set(this.stateKey(config, ctx), {
      ...pending,
      quote: undefined,
      enteredCurrency: currency,
    });
    await ctx.reply(
      await this.telegramMessage.renderTemplate(
        mode === "from"
          ? "OFFLINE_CASH_ENTER_AMOUNT"
          : "OFFLINE_CASH_ENTER_RECEIVE_AMOUNT",
        { currency },
      ),
    );
  }

  async beginManualExchangeApproval(
    config: TelegramBot,
    ctx: Context,
    exchangeId: string,
  ) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    const cashier = await this.getCashier(config, ctx);
    if (!cashier) return;
    try {
      await this.offlineCash.getExchangeForCashier(exchangeId, cashier.id);
      this.pendingManualExchangeApprovals.set(this.stateKey(config, ctx), {
        exchangeId,
        cashierId: cashier.id,
      });
      await ctx.reply(
        await this.telegramMessage.renderTemplate(
          "OFFLINE_CASH_MANUAL_EXCHANGE_ENTER_CUSTOMER",
        ),
      );
    } catch (error) {
      await ctx.reply(error instanceof Error ? error.message : "Не удалось начать согласование.");
    }
  }

  async sendManualExchangeForApproval(
    config: TelegramBot,
    ctx: Context,
    exchangeId: string,
  ) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    const key = this.stateKey(config, ctx);
    const pending = this.pendingManualExchangeApprovals.get(key);
    if (!pending?.customer || pending.exchangeId !== exchangeId) {
      await ctx.reply("Данные согласования устарели. Начните заново.");
      return;
    }
    try {
      const exchange = await this.offlineCash.requestManualExchangeApproval({
        exchangeId,
        cashierId: pending.cashierId,
        userId: pending.customer.userId,
      });
      const adminChatId =
        (await this.offlineCash.getAssignedAdminTelegramId(exchange.deskId)) ||
        (await this.offlineCash.getAdminChatId(config.id));
      if (!adminChatId) throw new Error("Настройте чат администраторов офлайн-кассы.");
      const [approveText, rejectText] = await Promise.all([
        this.telegramButton.getText("OFFLINE_CASH_ADMIN_APPROVE_EXCHANGE"),
        this.telegramButton.getText("OFFLINE_CASH_ADMIN_REJECT_EXCHANGE"),
      ]);
      await ctx.telegram.sendMessage(
        adminChatId,
        await this.telegramMessage.renderTemplate(
          "OFFLINE_CASH_MANUAL_EXCHANGE_ADMIN_REVIEW",
          {
            exchangeId: exchange.id,
            deskTitle: exchange.desk.title,
            cashierName: exchange.cashier.displayName,
            fromAmount: exchange.fromAmount,
            fromCurrency: exchange.fromCurrency,
            toAmount: exchange.toAmount,
            toCurrency: exchange.toCurrency,
            fullName: pending.customer.fullName,
            phone: pending.customer.phone,
            passport: pending.customer.passport,
          },
        ),
        {
          parse_mode: "HTML",
          ...Markup.inlineKeyboard([
            [Markup.button.callback(approveText, `oc:xa:approve:${exchange.id}`)],
            [Markup.button.callback(rejectText, `oc:xa:reject:${exchange.id}`)],
          ]),
        },
      );
      this.pendingManualExchangeApprovals.delete(key);
      await ctx.reply(
        await this.telegramMessage.renderTemplate("OFFLINE_CASH_MANUAL_EXCHANGE_SENT"),
      );
    } catch (error) {
      await ctx.reply(error instanceof Error ? error.message : "Не удалось отправить запрос администратору.");
    }
  }

  async resolveManualExchangeApproval(
    config: TelegramBot,
    ctx: Context,
    exchangeId: string,
    decision: "approve" | "reject",
  ) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    if (!(await this.hasAdminAccess(config, ctx))) {
      await ctx.reply("Недостаточно прав.");
      return;
    }
    try {
      const exchange =
        decision === "approve"
          ? await this.offlineCash.approveExchange(
              exchangeId,
              await this.getAdminActorId(ctx),
            )
          : await this.offlineCash.rejectExchange(
              exchangeId,
              "Отклонено администратором",
              await this.getAdminActorId(ctx),
            );
      const cashier = (await this.offlineCash.listCashiers(config.id)).data.find(
        (item) => item.id === exchange.cashierId,
      );
      if (cashier?.telegramId) {
        const buttons =
          decision === "approve"
            ? [
                [
                  Markup.button.callback(
                    await this.telegramButton.getText("OFFLINE_CASH_COMPLETE_EXCHANGE"),
                    `offline_cash:exchange:complete:${exchange.id}`,
                  ),
                ],
                [
                  Markup.button.callback(
                    await this.telegramButton.getText("OFFLINE_CASH_CANCEL_CREATED_EXCHANGE"),
                    `offline_cash:exchange:cancel-created:${exchange.id}`,
                  ),
                ],
              ]
            : [
                [
                  Markup.button.callback(
                    await this.telegramButton.getText("OFFLINE_CASH_CANCEL_CREATED_EXCHANGE"),
                    `offline_cash:exchange:cancel-created:${exchange.id}`,
                  ),
                ],
              ];
        await ctx.telegram
          .sendMessage(
            cashier.telegramId,
            await this.telegramMessage.renderTemplate(
              decision === "approve"
                ? "OFFLINE_CASH_MANUAL_EXCHANGE_APPROVED"
                : "OFFLINE_CASH_MANUAL_EXCHANGE_REJECTED",
            ),
            { ...Markup.inlineKeyboard(buttons) },
          )
          .catch(() => undefined);
      }
      await ctx.reply(
        decision === "approve" ? "Обмен разрешён." : "Обмен отклонён.",
      );
    } catch (error) {
      await ctx.reply(error instanceof Error ? error.message : "Не удалось обработать запрос.");
    }
  }

  async beginCloseShift(config: TelegramBot, ctx: Context) {
    const cashier = await this.getCashier(config, ctx);
    const desk = cashier?.desks[0];
    if (!cashier || !desk) return;
    if (await this.offlineCash.hasPendingMovement(desk.id)) {
      await ctx.reply(
        await this.telegramMessage.renderTemplate(
          "OFFLINE_CASH_PENDING_MOVEMENT_BLOCKED",
          { action: "Закрытие смены" },
        ),
      );
      return;
    }
    const activeShift = await this.offlineCash.getActiveShift(
      desk.id,
      cashier.id,
    );
    if (!activeShift) {
      await ctx.reply("Открытая смена не найдена.");
      return;
    }
    if (activeShift.status !== "OPEN") {
      await ctx.reply(
        await this.telegramMessage.renderTemplate(
          "OFFLINE_CASH_SHIFT_DISCREPANCY",
        ),
        Markup.removeKeyboard(),
      );
      return;
    }
    const detail = await this.offlineCash.getDesk(desk.id);
    const currencies = detail.currencies
      .filter((currency) => currency.isActive)
      .map((currency) => currency.currency);
    if (!currencies.length) {
      await ctx.reply("В кассе нет включённых валют.");
      return;
    }
    this.pendingCloseShifts.set(this.stateKey(config, ctx), {
      deskId: desk.id,
      cashierId: cashier.id,
      currencies,
      balances: {},
    });
    await this.requestNextCloseBalance(config, ctx);
  }

  async confirmCloseShift(config: TelegramBot, ctx: Context) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    const key = this.stateKey(config, ctx);
    const pending = this.pendingCloseShifts.get(key);
    if (
      !pending ||
      Object.keys(pending.balances).length !== pending.currencies.length
    ) {
      await ctx.reply("Данные закрытия смены устарели. Начните заново.");
      return;
    }
    try {
      await this.offlineCash.closeShift(
        pending.deskId,
        pending.cashierId,
        pending.balances,
        pending.cashierId,
      );
      await this.clearCloseShiftPrompt(ctx, pending);
      this.pendingCloseShifts.delete(key);
      const desk = await this.offlineCash.getDesk(pending.deskId);
      await this.notifyAdminAboutShiftClosed(
        config,
        ctx,
        pending.deskId,
        desk.title,
        pending.balances,
      );
      await ctx.reply(
        await this.telegramMessage.renderTemplate("OFFLINE_CASH_SHIFT_CLOSED", {
          deskTitle: desk.title,
        }),
        await this.createMainKeyboard(config, ctx),
      );
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Не удалось закрыть смену.";
      if (!message.includes("Остатки не совпали")) {
        await ctx.reply(message);
        return;
      }

      this.pendingCloseShifts.delete(key);
      await this.clearCloseShiftPrompt(ctx, pending);
      const shift = await this.offlineCash.getActiveShift(
        pending.deskId,
        pending.cashierId,
      );
      if (shift?.status === "DISCREPANCY_PENDING") {
        await this.notifyAdminAboutCloseDiscrepancy(config, ctx, shift.id);
      }
      await ctx.reply(
        await this.telegramMessage.renderTemplate(
          "OFFLINE_CASH_SHIFT_DISCREPANCY",
        ),
        Markup.removeKeyboard(),
      );
    }
  }

  async cancelCloseShift(config: TelegramBot, ctx: Context) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    const key = this.stateKey(config, ctx);
    const pending = this.pendingCloseShifts.get(key);
    if (pending) await this.clearCloseShiftPrompt(ctx, pending);
    this.pendingCloseShifts.delete(key);
    await ctx.reply(
      "Закрытие смены отменено.",
      await this.createMainKeyboard(config, ctx),
    );
  }

  async beginCloseReconciliation(
    config: TelegramBot,
    ctx: Context,
    shiftId: string,
  ) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    if (!(await this.hasAdminAccess(config, ctx))) return;
    const shift = await this.offlineCash.getDiscrepantShift(shiftId);
    if (!shift) return;
    const expectedBalances = await this.offlineCash.getDeskBalances(
      shift.deskId,
    );
    this.pendingCloseReconciliations.set(this.stateKey(config, ctx), {
      shiftId,
      deskId: shift.deskId,
      cashierId: shift.cashierId,
      balances: this.asBalance(shift.actualBalances),
      expectedBalances,
      submittedBalances: this.asBalance(shift.actualBalances),
      editingByAdmin: true,
    });
    await this.showCloseReconciliationCurrencyChoices(config, ctx);
  }

  async chooseCloseReconciliationCurrency(
    config: TelegramBot,
    ctx: Context,
    currency: string,
  ) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    const key = this.stateKey(config, ctx);
    if (!this.pendingCloseReconciliations.has(key)) return;
    this.pendingCloseReconciliationCurrencies.set(key, currency);
    await ctx.reply(
      await this.telegramMessage.renderTemplate(
        "OFFLINE_CASH_CLOSE_RECONCILIATION_ENTER_BALANCE",
        { currency },
      ),
    );
  }

  async editCloseReconciliation(config: TelegramBot, ctx: Context) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    const pending = this.pendingCloseReconciliations.get(
      this.stateKey(config, ctx),
    );
    if (!pending) return;
    if (await this.hasAdminAccess(config, ctx)) {
      pending.editingByAdmin = true;
    } else {
      pending.editingByAdmin = false;
    }
    this.pendingCloseReconciliations.set(this.stateKey(config, ctx), pending);
    await this.showCloseReconciliationCurrencyChoices(config, ctx);
  }

  async beginAdminCloseReconciliationEdit(
    config: TelegramBot,
    ctx: Context,
    shiftId: string,
  ) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    if (!(await this.hasAdminAccess(config, ctx))) return;
    const entry = this.findPendingCloseReconciliation(config.id, shiftId);
    if (!entry) return;
    this.pendingCloseReconciliations.delete(entry.key);
    entry.pending.editingByAdmin = true;
    this.pendingCloseReconciliations.set(
      this.stateKey(config, ctx),
      entry.pending,
    );
    await this.showCloseReconciliationCurrencyChoices(config, ctx);
  }

  async cancelCloseReconciliationEdit(config: TelegramBot, ctx: Context) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    const key = this.stateKey(config, ctx);
    const pending = this.pendingCloseReconciliations.get(key);
    if (!pending) return;
    this.pendingCloseReconciliationCurrencies.delete(key);
    if (pending.editingByAdmin) {
      pending.balances = {
        ...(pending.submittedBalances || pending.expectedBalances || {}),
      };
      pending.editingByAdmin = false;
      await this.showCloseReconciliationAdminReview(ctx, pending);
      return;
    }
    if (pending.approvedBalances) {
      pending.balances = { ...pending.approvedBalances };
      await this.sendCloseReconciliationToCashier(
        ctx,
        pending,
        ctx.from?.id ? String(ctx.from.id) : "",
      );
    }
  }

  async sendCloseReconciliation(config: TelegramBot, ctx: Context) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    const key = this.stateKey(config, ctx);
    const pending = this.pendingCloseReconciliations.get(key);
    if (!pending?.balances) return;
    const cashier = (await this.offlineCash.listCashiers(config.id)).data.find(
      (item) => item.id === pending.cashierId,
    );
    if (!cashier) return;
    if (pending.editingByAdmin) {
      pending.approvedBalances = { ...pending.balances };
      pending.editingByAdmin = false;
      this.pendingCloseReconciliations.delete(key);
      this.pendingCloseReconciliations.set(
        `${config.id}:${cashier.telegramId}`,
        pending,
      );
      await this.sendCloseReconciliationToCashier(
        ctx,
        pending,
        cashier.telegramId,
      );
      await ctx.reply(
        await this.telegramMessage.renderTemplate(
          "OFFLINE_CASH_CLOSE_RECONCILIATION_SENT_TO_CASHIER",
        ),
      );
      return;
    }
    const targetAdmin =
      (await this.offlineCash.getAssignedAdminTelegramId(pending.deskId)) ||
      (await this.offlineCash.getAdminChatId(config.id));
    if (!targetAdmin) return;
    pending.submittedBalances = { ...pending.balances };
    this.pendingCloseReconciliations.delete(key);
    this.pendingCloseReconciliations.set(
      `${config.id}:${targetAdmin}`,
      pending,
    );
    const [editText, confirmText] = await Promise.all([
      this.telegramButton.getText("OFFLINE_CASH_EDIT_CLOSE_BALANCE"),
      this.telegramButton.getText("OFFLINE_CASH_ADMIN_CONFIRM_CLOSE_BALANCE"),
    ]);
    await ctx.telegram.sendMessage(
      targetAdmin,
      await this.telegramMessage.renderTemplate(
        "OFFLINE_CASH_CLOSE_RECONCILIATION_ADMIN_REVIEW",
        {
          balances: this.formatBalanceDifference(
            pending.expectedBalances || {},
            pending.balances,
          ),
        },
      ),
      {
        parse_mode: "HTML",
        ...Markup.inlineKeyboard([
          [
            Markup.button.callback(
              editText,
              `oc:cr:admin-edit:${pending.shiftId}`,
            ),
          ],
          [
            Markup.button.callback(
              confirmText,
              `oc:cr:admin-confirm:${pending.shiftId}`,
            ),
          ],
        ]),
      },
    );
    await ctx.reply(
      await this.telegramMessage.renderTemplate(
        "OFFLINE_CASH_CLOSE_RECONCILIATION_SENT_TO_ADMIN",
      ),
    );
  }

  async confirmCloseReconciliationByAdmin(
    config: TelegramBot,
    ctx: Context,
    shiftId: string,
  ) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    if (!(await this.hasAdminAccess(config, ctx))) return;
    const key = this.stateKey(config, ctx);
    const entry = this.findPendingCloseReconciliation(config.id, shiftId);
    const pending = entry?.pending;
    if (!pending || pending.shiftId !== shiftId || !pending.balances) return;
    const cashier = (await this.offlineCash.listCashiers(config.id)).data.find(
      (item) => item.id === pending.cashierId,
    );
    if (!cashier) return;
    pending.approvedBalances = { ...pending.balances };
    this.pendingCloseReconciliations.delete(entry.key);
    this.pendingCloseReconciliations.set(
      `${config.id}:${cashier.telegramId}`,
      pending,
    );
    await this.sendCloseReconciliationToCashier(
      ctx,
      pending,
      cashier.telegramId,
    );
  }

  async confirmCloseReconciliationByCashier(config: TelegramBot, ctx: Context) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    const key = this.stateKey(config, ctx);
    const pending = this.pendingCloseReconciliations.get(key);
    if (
      !pending?.balances ||
      !pending.approvedBalances ||
      !this.areBalancesEqual(pending.balances, pending.approvedBalances)
    )
      return;
    const cashier = await this.getCashier(config, ctx);
    if (!cashier || cashier.id !== pending.cashierId) return;
    await this.offlineCash.closeShiftWithApprovedBalances(
      pending.deskId,
      pending.cashierId,
      pending.balances,
      pending.cashierId,
    );
    this.pendingCloseReconciliations.delete(key);
    const desk = await this.offlineCash.getDesk(pending.deskId);
    await this.notifyAdminAboutShiftClosed(
      config,
      ctx,
      pending.deskId,
      desk.title,
      pending.balances,
    );
    await ctx.reply(
      await this.telegramMessage.renderTemplate("OFFLINE_CASH_SHIFT_CLOSED", {
        deskTitle: desk.title,
      }),
      await this.createMainKeyboard(config, ctx),
    );
  }

  async allowCloseDiscrepancyRetry(
    config: TelegramBot,
    ctx: Context,
    shiftId: string,
  ) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    if (!(await this.hasAdminAccess(config, ctx))) {
      await ctx.reply("Недостаточно прав.");
      return;
    }
    try {
      const shift = await this.offlineCash.resumeDiscrepantShift(
        shiftId,
        await this.getAdminActorId(ctx),
      );
      await this.notifyCashierCloseRetryAvailable(config, ctx, shift);
    } catch (error) {
      await ctx.reply(
        error instanceof Error
          ? error.message
          : "Не удалось разрешить повторное закрытие смены.",
      );
    }
  }

  async handleAdminButton(config: TelegramBot, ctx: Context) {
    if (!ctx.message || !("text" in ctx.message)) return false;
    const [
      addCashierText,
      removeCashierText,
      depositText,
      withdrawalText,
      reportsText,
      stopDeskText,
    ] = await Promise.all([
      this.telegramButton.getText("OFFLINE_CASH_ADMIN_ADD_CASHIER"),
      this.telegramButton.getText("OFFLINE_CASH_ADMIN_REMOVE_CASHIER"),
      this.telegramButton.getText("OFFLINE_CASH_ADMIN_DEPOSIT"),
      this.telegramButton.getText("OFFLINE_CASH_ADMIN_WITHDRAWAL"),
      this.telegramButton.getText("OFFLINE_CASH_ADMIN_REPORTS"),
      this.telegramButton.getText("OFFLINE_CASH_ADMIN_STOP_DESK"),
    ]);
    if (
      ctx.message.text !== addCashierText &&
      ctx.message.text !== removeCashierText &&
      ctx.message.text !== depositText &&
      ctx.message.text !== withdrawalText &&
      ctx.message.text !== reportsText &&
      ctx.message.text !== stopDeskText
    ) {
      return false;
    }
    if (!(await this.hasAdminAccess(config, ctx))) {
      await ctx.reply("Недостаточно прав.");
      return true;
    }
    if (ctx.message.text === addCashierText) {
      await this.beginCashierCreation(config, ctx);
      return true;
    }
    if (ctx.message.text === removeCashierText) {
      await this.beginRemoveCashier(config, ctx);
      return true;
    }
    if (
      ctx.message.text === depositText ||
      ctx.message.text === withdrawalText
    ) {
      await this.beginMovement(
        config,
        ctx,
        ctx.message.text === depositText ? "DEPOSIT" : "WITHDRAWAL",
      );
      return true;
    }
    if (ctx.message.text === reportsText) {
      const report = await this.offlineCash.exportExchanges({});
      await ctx.replyWithDocument({
        source: report,
        filename: `offline-cash-${new Date().toISOString().slice(0, 10)}.xlsx`,
      });
      return true;
    }
    await this.beginStopDesk(config, ctx);
    return true;
  }

  async confirmDeskCreation(config: TelegramBot, ctx: Context) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    if (!(await this.hasAdminAccess(config, ctx))) {
      await ctx.reply("Недостаточно прав.");
      return;
    }
    const key = this.stateKey(config, ctx);
    const pending = this.pendingDeskCreations.get(key);
    if (pending?.step !== "confirm" || !pending.title || !pending.telegramId) {
      await ctx.reply("Данные создания кассы устарели. Начните заново.");
      return;
    }
    try {
      const result = pending.deskId
        ? await this.offlineCash.assignCashierToExistingDesk({
            botId: config.id,
            deskId: pending.deskId,
            title: pending.title,
            telegramId: pending.telegramId,
            actorId: await this.getAdminActorId(ctx),
          })
        : await this.offlineCash.provisionCashierDesk({
            botId: config.id,
            title: pending.title,
            telegramId: pending.telegramId,
            actorId: await this.getAdminActorId(ctx),
          });
      this.pendingDeskCreations.delete(key);
      await ctx.reply(
        await this.telegramMessage.renderTemplate(
          pending.deskId
            ? "OFFLINE_CASH_ADMIN_ASSIGN_CASHIER_SUCCESS"
            : "OFFLINE_CASH_ADMIN_CREATE_DESK_SUCCESS",
          {
            deskTitle: result.desk.title,
            telegramId: result.cashier.telegramId,
          },
        ),
        await this.createMainKeyboard(config, ctx),
      );
      await ctx.telegram
        .sendMessage(
          result.cashier.telegramId,
          await this.telegramMessage.renderTemplate(
            "OFFLINE_CASH_CASHIER_ASSIGNED",
            { deskTitle: result.desk.title },
          ),
          { parse_mode: "HTML" },
        )
        .catch(() => undefined);
    } catch (error) {
      await ctx.reply(
        error instanceof Error ? error.message : "Не удалось создать кассу.",
      );
    }
  }

  async cancelDeskCreation(config: TelegramBot, ctx: Context) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    this.pendingDeskCreations.delete(this.stateKey(config, ctx));
    await ctx.reply(
      "Создание кассы отменено.",
      await this.createMainKeyboard(config, ctx),
    );
  }

  async beginNewCashierDeskCreation(config: TelegramBot, ctx: Context) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    if (!(await this.hasAdminAccess(config, ctx))) return;
    this.pendingDeskCreations.set(this.stateKey(config, ctx), { step: "title" });
    await ctx.reply(
      await this.telegramMessage.renderTemplate(
        "OFFLINE_CASH_ADMIN_CREATE_DESK_ENTER_TITLE",
      ),
    );
  }

  async showEmptyDesksForCashierCreation(config: TelegramBot, ctx: Context) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    if (!(await this.hasAdminAccess(config, ctx))) return;
    const desks = await this.getEmptyActiveDesks(config.id);
    if (!desks.length) {
      await this.beginNewCashierDeskCreation(config, ctx);
      return;
    }
    await ctx.reply(
      await this.telegramMessage.renderTemplate(
        "OFFLINE_CASH_ADMIN_ADD_CASHIER_SELECT_EMPTY_DESK",
      ),
      Markup.inlineKeyboard(
        desks.map((desk) =>
          Markup.button.callback(desk.title, `oc:dce:${desk.id}`),
        ),
      ),
    );
  }

  async chooseEmptyDeskForCashierCreation(
    config: TelegramBot,
    ctx: Context,
    deskId: string,
  ) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    if (!(await this.hasAdminAccess(config, ctx))) return;
    try {
      const desk = await this.offlineCash.getDesk(deskId);
      if (
        desk.botId !== config.id ||
        desk.assignedCashier ||
        !desk.isActive ||
        desk.isStopped
      ) {
        await ctx.reply(
          await this.telegramMessage.renderTemplate(
            "OFFLINE_CASH_ADMIN_EMPTY_DESK_UNAVAILABLE",
          ),
        );
        return;
      }
      this.pendingDeskCreations.set(this.stateKey(config, ctx), {
        step: "title",
        deskId,
        title: desk.title,
      });
      await ctx.reply(
        await this.telegramMessage.renderTemplate(
          "OFFLINE_CASH_ADMIN_REUSE_DESK_ENTER_TITLE",
          { deskTitle: desk.title },
        ),
        { parse_mode: "HTML" },
      );
    } catch (error) {
      await ctx.reply(
        error instanceof Error
          ? error.message
          : await this.telegramMessage.renderTemplate(
              "OFFLINE_CASH_ADMIN_EMPTY_DESK_SELECTION_FAILED",
            ),
      );
    }
  }

  async removeCashierFromDesk(
    config: TelegramBot,
    ctx: Context,
    deskId: string,
  ) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    if (!(await this.hasAdminAccess(config, ctx))) {
      await ctx.reply("Недостаточно прав.");
      return;
    }

    try {
      const desk = await this.offlineCash.getDesk(deskId);
      if (desk.botId !== config.id || !desk.assignedCashier) {
        await ctx.reply(
          await this.telegramMessage.renderTemplate(
            "OFFLINE_CASH_ADMIN_NO_CASHIERS_TO_REMOVE",
          ),
        );
        return;
      }

      await this.offlineCash.deactivateCashier(
        desk.assignedCashier.id,
        await this.getAdminActorId(ctx),
      );
      await ctx.reply(
        await this.telegramMessage.renderTemplate(
          "OFFLINE_CASH_ADMIN_CASHIER_REMOVED",
          { deskTitle: desk.title },
        ),
        {
          parse_mode: "HTML",
          ...(await this.createMainKeyboard(config, ctx)),
        },
      );
    } catch (error) {
      await ctx.reply(
        error instanceof Error ? error.message : "Не удалось удалить кассира.",
      );
    }
  }

  private async showCashierCandidates(
    config: TelegramBot,
    ctx: Context,
    title: string,
    deskId?: string,
    page = 1,
    editMessage = false,
  ) {
    const candidates = await this.offlineCash.listAssignableCashierCandidates(
      config.id,
      page,
    );
    this.pendingDeskCreations.set(this.stateKey(config, ctx), {
      step: "cashier",
      title,
      deskId,
    });
    const buttons: ReturnType<typeof Markup.button.callback>[][] =
      candidates.data.map((candidate) => [
      Markup.button.callback(
        candidate.username
          ? `@${candidate.username}`
          : candidate.firstName || candidate.telegramId || candidate.id,
        `oc:dc:${candidate.id}`,
      ),
      ]);
    const totalPages = Math.max(
      1,
      Math.ceil(candidates.total / candidates.limit),
    );
    if (totalPages > 1) {
      const paginationButtons: ReturnType<typeof Markup.button.callback>[] =
        [];
      if (candidates.page > 1) {
        paginationButtons.push(
          Markup.button.callback(
            await this.telegramButton.getText(
              "OFFLINE_CASH_ADMIN_PREVIOUS_CASHIER_PAGE",
            ),
            `oc:dc:p:${candidates.page - 1}`,
          ),
        );
      }
      if (candidates.page < totalPages) {
        paginationButtons.push(
          Markup.button.callback(
            await this.telegramButton.getText(
              "OFFLINE_CASH_ADMIN_NEXT_CASHIER_PAGE",
            ),
            `oc:dc:p:${candidates.page + 1}`,
          ),
        );
      }
      if (paginationButtons.length) buttons.push(paginationButtons);
    }
    buttons.push([
      Markup.button.callback(
        await this.telegramButton.getText(
          "OFFLINE_CASH_ADMIN_ENTER_CASHIER_TELEGRAM_ID",
        ),
        "oc:dc:input",
      ),
    ]);
    const text = await this.telegramMessage.renderTemplate(
      candidates.data.length
        ? "OFFLINE_CASH_ADMIN_CREATE_DESK_SELECT_CASHIER"
        : "OFFLINE_CASH_ADMIN_CREATE_DESK_NO_CASHIER_CANDIDATES",
      { page: candidates.page, pages: totalPages },
    );
    const keyboard = Markup.inlineKeyboard(buttons);
    if (editMessage) {
      await ctx.editMessageText(text, keyboard);
      return;
    }
    await ctx.reply(text, keyboard);
  }

  async showCashierCandidatePage(
    config: TelegramBot,
    ctx: Context,
    page: number,
  ) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    if (!(await this.hasAdminAccess(config, ctx))) return;
    const pending = this.pendingDeskCreations.get(this.stateKey(config, ctx));
    if (!pending?.title || pending.step !== "cashier") {
      await ctx.reply("Данные создания кассы устарели. Начните заново.");
      return;
    }
    await this.showCashierCandidates(
      config,
      ctx,
      pending.title,
      pending.deskId,
      page,
      true,
    );
  }

  async beginCashierTelegramIdInput(config: TelegramBot, ctx: Context) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    if (!(await this.hasAdminAccess(config, ctx))) return;
    const key = this.stateKey(config, ctx);
    const pending = this.pendingDeskCreations.get(key);
    if (!pending?.title) {
      await ctx.reply("Данные создания кассы устарели. Начните заново.");
      return;
    }
    this.pendingDeskCreations.set(key, { ...pending, step: "cashierId" });
    await ctx.reply(
      await this.telegramMessage.renderTemplate(
        "OFFLINE_CASH_ADMIN_CREATE_DESK_ENTER_TELEGRAM_ID",
        { title: pending.title },
      ),
      { parse_mode: "HTML" },
    );
  }

  async chooseMovementDesk(
    config: TelegramBot,
    ctx: Context,
    type: "DEPOSIT" | "WITHDRAWAL",
    deskId: string,
  ) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    try {
      const operation = await this.offlineCash.createMovementOperation({
        deskId,
        type,
        actorId: await this.getAdminActorId(ctx),
      });
      this.pendingMovements.set(this.stateKey(config, ctx), {
        type,
        deskId,
        operationId: operation.id,
      });
      await this.showMovementCurrencyChoices(config, ctx, operation.id);
    } catch (error) {
      await ctx.reply(
        error instanceof Error ? error.message : "Не удалось начать операцию.",
      );
    }
  }

  async chooseMovementCurrency(
    config: TelegramBot,
    ctx: Context,
    type: "DEPOSIT" | "WITHDRAWAL",
    deskId: string,
    currency: string,
  ) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    const pending = this.pendingMovements.get(this.stateKey(config, ctx));
    if (
      !pending?.operationId ||
      pending.type !== type ||
      pending.deskId !== deskId
    ) {
      await ctx.reply(
        "Данные операции устарели. Начните пополнение или вывод заново.",
      );
      return;
    }
    this.pendingMovements.set(this.stateKey(config, ctx), {
      ...pending,
      currency,
    });
    await ctx.reply(
      await this.telegramMessage.renderTemplate(
        "OFFLINE_CASH_MOVEMENT_ENTER_AMOUNT",
        { currency },
      ),
    );
  }

  async addMovementOperationCurrency(config: TelegramBot, ctx: Context) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    const pending = this.pendingMovements.get(this.stateKey(config, ctx));
    if (!pending?.operationId) {
      await ctx.reply(
        "Данные операции устарели. Начните пополнение или вывод заново.",
      );
      return;
    }
    await this.showMovementCurrencyChoices(config, ctx, pending.operationId);
  }

  async chooseCashierForDeskCreation(
    config: TelegramBot,
    ctx: Context,
    userId: string,
  ) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    if (!(await this.hasAdminAccess(config, ctx))) return;
    const key = this.stateKey(config, ctx);
    const pending = this.pendingDeskCreations.get(key);
    if (!pending?.title) {
      await ctx.reply("Данные создания кассы устарели. Начните заново.");
      return;
    }
    const candidate = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { telegramId: true },
    });
    if (!candidate?.telegramId) {
      await ctx.reply("Пользователь недоступен. Выберите другого кассира.");
      return;
    }
    await this.prepareCashierDeskCreationConfirmation(
      config,
      ctx,
      pending,
      candidate.telegramId,
    );
  }

  private async prepareCashierDeskCreationConfirmation(
    config: TelegramBot,
    ctx: Context,
    pending: PendingDeskCreation,
    telegramId: string,
  ) {
    const selected = {
      step: "confirm" as const,
      title: pending.title,
      telegramId,
      deskId: pending.deskId,
    };
    this.pendingDeskCreations.set(this.stateKey(config, ctx), selected);
    const [confirmText, cancelText] = await Promise.all([
      this.telegramButton.getText(
        selected.deskId
          ? "OFFLINE_CASH_ADMIN_CONFIRM_ASSIGN_CASHIER"
          : "OFFLINE_CASH_ADMIN_CONFIRM_CREATE_DESK",
      ),
      this.telegramButton.getText("OFFLINE_CASH_ADMIN_CANCEL_CREATE_DESK"),
    ]);
    await ctx.reply(
      await this.telegramMessage.renderTemplate(
        selected.deskId
          ? "OFFLINE_CASH_ADMIN_ASSIGN_CASHIER_CONFIRM"
          : "OFFLINE_CASH_ADMIN_CREATE_DESK_CONFIRM",
        selected,
      ),
      {
        parse_mode: "HTML",
        ...Markup.inlineKeyboard([
          [
            Markup.button.callback(
              confirmText,
              "offline_cash:admin:desk:create:confirm",
            ),
          ],
          [
            Markup.button.callback(
              cancelText,
              "offline_cash:admin:desk:create:cancel",
            ),
          ],
        ]),
      },
    );
  }

  async confirmMovementOperationByAdmin(
    config: TelegramBot,
    ctx: Context,
    operationId: string,
  ) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    if (!(await this.hasAdminAccess(config, ctx))) {
      await ctx.reply("Недостаточно прав.");
      return;
    }
    try {
      const operation = await this.offlineCash.confirmMovementOperationByAdmin(
        operationId,
        await this.getAdminActorId(ctx),
      );
      this.pendingMovements.delete(this.stateKey(config, ctx));
      const confirmText = await this.telegramButton.getText(
        "OFFLINE_CASH_CASHIER_CONFIRM_MOVEMENT",
      );
      await ctx.telegram.sendMessage(
        operation.cashier.telegramId,
        await this.telegramMessage.renderTemplate(
          "OFFLINE_CASH_MOVEMENT_OPERATION_CASHIER_CONFIRM",
          {
            movementType: operation.type === "DEPOSIT" ? "пополнение" : "вывод",
            balances: this.formatMovementAmounts(operation.movements),
          },
        ),
        {
          parse_mode: "HTML",
          ...Markup.inlineKeyboard([
            [
              Markup.button.callback(
                confirmText,
                `oc:mo:cashier:${operation.id}`,
              ),
            ],
          ]),
        },
      );
      await ctx.reply(
        await this.telegramMessage.renderTemplate("OFFLINE_CASH_MOVEMENT_SENT"),
      );
    } catch (error) {
      await ctx.reply(
        error instanceof Error ? error.message : "Операция недоступна.",
      );
    }
  }

  async cancelMovementOperation(
    config: TelegramBot,
    ctx: Context,
    operationId: string,
  ) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    if (!(await this.hasAdminAccess(config, ctx))) {
      await ctx.reply("Недостаточно прав.");
      return;
    }
    try {
      await this.offlineCash.cancelMovementOperation(
        operationId,
        await this.getAdminActorId(ctx),
      );
      this.pendingMovements.delete(this.stateKey(config, ctx));
      await ctx.reply(
        await this.telegramMessage.renderTemplate(
          "OFFLINE_CASH_MOVEMENT_CANCELED",
        ),
        await this.createMainKeyboard(config, ctx),
      );
    } catch (error) {
      await ctx.reply(
        error instanceof Error
          ? error.message
          : "Операцию не удалось отменить.",
      );
    }
  }

  async confirmMovementOperationByCashier(
    config: TelegramBot,
    ctx: Context,
    operationId: string,
  ) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    const cashier = await this.getCashier(config, ctx);
    if (!cashier) {
      await ctx.reply("Вы не назначены кассиром.");
      return;
    }
    try {
      const operation =
        await this.offlineCash.confirmMovementOperationByCashier(
          operationId,
          cashier.id,
        );
      await this.clearMovementOperationReview(ctx, operation);
      if (operation.status === "ADMIN_RECEIPT_PENDING") {
        await ctx.reply(
          await this.telegramMessage.renderTemplate(
            "OFFLINE_CASH_WITHDRAWAL_WAITING_RECEIPT",
          ),
        );
        const receiptText = await this.telegramButton.getText(
          "OFFLINE_CASH_ADMIN_CONFIRM_RECEIPT",
        );
        const targetAdmin =
          (await this.offlineCash.getAssignedAdminTelegramId(
            operation.deskId,
          )) || (await this.offlineCash.getAdminChatId(config.id));
        if (targetAdmin) {
          await ctx.telegram.sendMessage(
            targetAdmin,
            await this.telegramMessage.renderTemplate(
              "OFFLINE_CASH_WITHDRAWAL_OPERATION_RECEIPT_REVIEW",
              { balances: this.formatMovementAmounts(operation.movements) },
            ),
            {
              parse_mode: "HTML",
              ...Markup.inlineKeyboard([
                [
                  Markup.button.callback(
                    receiptText,
                    `oc:mo:receipt:${operation.id}`,
                  ),
                ],
              ]),
            },
          );
        }
      } else {
        await ctx.reply(await this.renderCashierMovementCompleted(operation), {
          parse_mode: "HTML",
          ...(await this.createMainKeyboard(config, ctx)),
        });
        await this.notifyMovementOperationPosted(config, ctx, operation.id);
      }
    } catch (error) {
      await ctx.reply(
        error instanceof Error ? error.message : "Операция недоступна.",
      );
    }
  }

  async confirmMovementOperationWithdrawalReceipt(
    config: TelegramBot,
    ctx: Context,
    operationId: string,
  ) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    if (!(await this.hasAdminAccess(config, ctx))) {
      await ctx.reply("Недостаточно прав.");
      return;
    }
    try {
      const operation =
        await this.offlineCash.confirmMovementOperationWithdrawalReceipt(
          operationId,
          await this.getAdminActorId(ctx),
        );
      const balances = await this.offlineCash.getDeskBalances(operation.deskId);
      await ctx.reply(
        await this.telegramMessage.renderTemplate(
          "OFFLINE_CASH_MOVEMENT_OPERATION_POSTED",
          { balances: this.formatBalances(balances) },
        ),
        await this.createMainKeyboard(config, ctx),
      );
      if (operation.cashier.telegramId) {
        await ctx.telegram
          .sendMessage(
            operation.cashier.telegramId,
            await this.renderCashierMovementCompleted(operation, balances),
            { parse_mode: "HTML" },
          )
          .catch(() => undefined);
      }
      await this.resumeCloseAfterMovementIfNeeded(
        config,
        ctx,
        operation.deskId,
      );
    } catch (error) {
      await ctx.reply(
        error instanceof Error
          ? error.message
          : "Подтверждение получения недоступно.",
      );
    }
  }

  async confirmMovementByAdmin(
    config: TelegramBot,
    ctx: Context,
    movementId: string,
  ) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    if (!(await this.hasAdminAccess(config, ctx))) {
      await ctx.reply("Недостаточно прав.");
      return;
    }
    const movement = await this.offlineCash.confirmMovementByAdmin(
      movementId,
      await this.getAdminActorId(ctx),
    );
    this.pendingMovements.delete(this.stateKey(config, ctx));
    if (movement.cashier?.telegramId) {
      const confirmText = await this.telegramButton.getText(
        "OFFLINE_CASH_CASHIER_CONFIRM_MOVEMENT",
      );
      await ctx.telegram.sendMessage(
        movement.cashier.telegramId,
        await this.telegramMessage.renderTemplate(
          "OFFLINE_CASH_MOVEMENT_CASHIER_CONFIRM",
          {
            movementType: movement.type === "DEPOSIT" ? "получение" : "выдачу",
            amount: Math.abs(movement.amount),
            currency: movement.currency,
          },
        ),
        {
          parse_mode: "HTML",
          ...Markup.inlineKeyboard([
            [
              Markup.button.callback(
                confirmText,
                `offline_cash:movement:cashier-confirm:${movement.id}`,
              ),
            ],
          ]),
        },
      );
    }
    await ctx.reply(
      await this.telegramMessage.renderTemplate("OFFLINE_CASH_MOVEMENT_SENT"),
    );
  }

  async cancelMovement(config: TelegramBot, ctx: Context, movementId?: string) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    if (!(await this.hasAdminAccess(config, ctx))) {
      await ctx.reply("Недостаточно прав.");
      return;
    }
    const pending = this.pendingMovements.get(this.stateKey(config, ctx));
    const id = movementId || pending?.movementId;
    if (id) {
      try {
        await this.offlineCash.cancelMovement(
          id,
          await this.getAdminActorId(ctx),
        );
      } catch (error) {
        await ctx.reply(
          error instanceof Error
            ? error.message
            : "Операцию не удалось отменить.",
        );
        return;
      }
    }
    this.pendingMovements.delete(this.stateKey(config, ctx));
    await ctx.reply(
      await this.telegramMessage.renderTemplate(
        "OFFLINE_CASH_MOVEMENT_CANCELED",
      ),
      await this.createMainKeyboard(config, ctx),
    );
  }

  async confirmMovementByCashier(
    config: TelegramBot,
    ctx: Context,
    movementId: string,
  ) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    const cashier = await this.getCashier(config, ctx);
    if (!cashier) {
      await ctx.reply("Вы не назначены кассиром.");
      return;
    }
    try {
      const movement = await this.offlineCash.confirmMovementByCashier(
        movementId,
        cashier.id,
      );
      if (movement.status === "ADMIN_RECEIPT_PENDING") {
        await ctx.reply(
          await this.telegramMessage.renderTemplate(
            "OFFLINE_CASH_WITHDRAWAL_WAITING_RECEIPT",
          ),
        );
        const adminChatId = await this.offlineCash.getAdminChatId(config.id);
        if (adminChatId) {
          const receiptText = await this.telegramButton.getText(
            "OFFLINE_CASH_ADMIN_CONFIRM_RECEIPT",
          );
          await ctx.telegram.sendMessage(
            adminChatId,
            await this.telegramMessage.renderTemplate(
              "OFFLINE_CASH_ADMIN_RECEIPT_REVIEW",
              {
                amount: Math.abs(movement.amount),
                currency: movement.currency,
              },
            ),
            {
              parse_mode: "HTML",
              ...Markup.inlineKeyboard([
                [
                  Markup.button.callback(
                    receiptText,
                    `offline_cash:movement:receipt:${movement.id}`,
                  ),
                ],
              ]),
            },
          );
        }
      } else {
        await ctx.reply(
          await this.renderCashierMovementCompleted({
            type: movement.type,
            deskId: movement.deskId,
            movements: [movement],
          }),
          {
            parse_mode: "HTML",
            ...(await this.createMainKeyboard(config, ctx)),
          },
        );
      }
    } catch (error) {
      await ctx.reply(
        error instanceof Error ? error.message : "Операция недоступна.",
      );
    }
  }

  async confirmWithdrawalReceipt(
    config: TelegramBot,
    ctx: Context,
    movementId: string,
  ) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    if (!(await this.hasAdminAccess(config, ctx))) {
      await ctx.reply("Недостаточно прав.");
      return;
    }
    try {
      const movement = await this.offlineCash.confirmWithdrawalReceipt(
        movementId,
        await this.getAdminActorId(ctx),
      );
      await ctx.reply(
        await this.telegramMessage.renderTemplate(
          "OFFLINE_CASH_WITHDRAWAL_POSTED",
          {
            amount: Math.abs(movement.amount),
            currency: movement.currency,
          },
        ),
        { parse_mode: "HTML", ...(await this.createMainKeyboard(config, ctx)) },
      );
      if (movement.cashier?.telegramId) {
        const balances = await this.offlineCash.getDeskBalances(
          movement.deskId,
        );
        await ctx.telegram
          .sendMessage(
            movement.cashier.telegramId,
            await this.renderCashierMovementCompleted(
              {
                type: movement.type,
                deskId: movement.deskId,
                movements: [movement],
              },
              balances,
            ),
            { parse_mode: "HTML" },
          )
          .catch(() => undefined);
      }
    } catch (error) {
      await ctx.reply(
        error instanceof Error
          ? error.message
          : "Подтверждение получения недоступно.",
      );
    }
  }

  async chooseDeskToStop(config: TelegramBot, ctx: Context, deskId: string) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    if (!(await this.hasAdminAccess(config, ctx))) {
      await ctx.reply("Недостаточно прав.");
      return;
    }
    const desks = await this.offlineCash.listDesks(config.id);
    const desk = desks.data.find(
      (item) => item.id === deskId && item.isActive && !item.isStopped,
    );
    if (!desk) {
      await ctx.reply("Касса недоступна для остановки. Обновите список.");
      return;
    }
    this.pendingStopDesks.set(this.stateKey(config, ctx), {
      deskId: desk.id,
      deskTitle: desk.title,
    });
    const review = await ctx.reply(
      await this.telegramMessage.renderTemplate(
        "OFFLINE_CASH_ADMIN_STOP_DESK_ENTER_REASON",
        { deskTitle: desk.title },
      ),
    );
  }

  async confirmStopDesk(config: TelegramBot, ctx: Context) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    if (!(await this.hasAdminAccess(config, ctx))) {
      await ctx.reply("Недостаточно прав.");
      return;
    }
    const key = this.stateKey(config, ctx);
    const pending = this.pendingStopDesks.get(key);
    if (!pending?.reason) {
      await ctx.reply("Данные остановки кассы устарели. Начните заново.");
      return;
    }
    try {
      const result = await this.offlineCash.stopDesk(
        pending.deskId,
        pending.reason,
        await this.getAdminActorId(ctx),
      );
      this.pendingStopDesks.delete(key);
      await ctx.reply(
        await this.telegramMessage.renderTemplate(
          "OFFLINE_CASH_ADMIN_DESK_STOPPED",
          { deskTitle: result.desk.title, reason: pending.reason },
        ),
        await this.createMainKeyboard(config, ctx),
      );
      if (result.cashierTelegramId) {
        await ctx.telegram
          .sendMessage(
            result.cashierTelegramId,
            await this.telegramMessage.renderTemplate(
              "OFFLINE_CASH_DESK_STOPPED_CASHIER",
              { deskTitle: result.desk.title, reason: pending.reason },
            ),
            { parse_mode: "HTML" },
          )
          .catch(() => undefined);
      }
    } catch (error) {
      await ctx.reply(
        error instanceof Error ? error.message : "Не удалось остановить кассу.",
      );
    }
  }

  async cancelStopDesk(config: TelegramBot, ctx: Context) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    this.pendingStopDesks.delete(this.stateKey(config, ctx));
    await ctx.reply(
      "Остановка кассы отменена.",
      await this.createMainKeyboard(config, ctx),
    );
  }

  async isButton(
    config: TelegramBot,
    ctx: Context,
    key:
      | "OFFLINE_CASH_OPEN_SHIFT"
      | "OFFLINE_CASH_CREATE_EXCHANGE"
      | "OFFLINE_CASH_CLOSE_SHIFT",
  ) {
    if (!ctx.message || !("text" in ctx.message)) return false;
    return ctx.message.text === (await this.telegramButton.getText(key));
  }

  private async getCashier(config: TelegramBot, ctx: Context) {
    if (!ctx.from) return null;
    return this.offlineCash.getCashierForTelegram(
      config.id,
      String(ctx.from.id),
    );
  }

  private async hasAdminAccess(config: TelegramBot, ctx: Context) {
    if (!ctx.from) return false;
    const telegramId = String(ctx.from.id);
    const role = await this.auth.getAdminRoleByTelegramId(telegramId);
    if (role === ADMIN_ROLES.SUPER_ADMIN) return true;
    if (role !== ADMIN_ROLES.ADMIN && role !== ADMIN_ROLES.OPERATOR) {
      return false;
    }
    const admin = await this.prisma.admin.findUnique({
      where: { telegramId },
      select: { id: true },
    });
    return Boolean(admin && config.allowedAdminIds.includes(admin.id));
  }

  private async getAdminActorId(ctx: Context) {
    if (!ctx.from) return undefined;
    const admin = await this.prisma.admin.findUnique({
      where: { telegramId: String(ctx.from.id) },
      select: { id: true },
    });
    return admin?.id || String(ctx.from.id);
  }

  private async createAdminKeyboardRows() {
    const keys = [
      "OFFLINE_CASH_ADMIN_ADD_CASHIER",
      "OFFLINE_CASH_ADMIN_REMOVE_CASHIER",
      "OFFLINE_CASH_ADMIN_DEPOSIT",
      "OFFLINE_CASH_ADMIN_WITHDRAWAL",
      "OFFLINE_CASH_ADMIN_EDIT_PAIRS",
      "OFFLINE_CASH_ADMIN_REPORTS",
      "OFFLINE_CASH_ADMIN_RECOUNT",
      "OFFLINE_CASH_ADMIN_STOP_DESK",
    ] as const;
    const texts = await Promise.all(
      keys.map((key) => this.telegramButton.getText(key)),
    );
    return [
      [texts[0], texts[1]],
      [texts[2], texts[3]],
      [texts[4], texts[5]],
      [texts[6], texts[7]],
    ];
  }

  private async beginStopDesk(config: TelegramBot, ctx: Context) {
    const desks = (await this.offlineCash.listDesks(config.id)).data.filter(
      (desk) => desk.isActive && !desk.isStopped,
    );
    if (!desks.length) {
      await ctx.reply(
        await this.telegramMessage.renderTemplate(
          "OFFLINE_CASH_ADMIN_NO_ACTIVE_DESKS",
        ),
      );
      return;
    }
    await ctx.reply(
      await this.telegramMessage.renderTemplate(
        "OFFLINE_CASH_ADMIN_STOP_DESK_SELECT",
      ),
      Markup.inlineKeyboard(
        desks.map((desk) =>
          Markup.button.callback(
            desk.title,
            `offline_cash:admin:stop:desk:${desk.id}`,
          ),
        ),
      ),
    );
  }

  private async beginRemoveCashier(config: TelegramBot, ctx: Context) {
    const desks = (await this.offlineCash.listDesks(config.id)).data.filter(
      (desk) => Boolean(desk.assignedCashier),
    );
    if (!desks.length) {
      await ctx.reply(
        await this.telegramMessage.renderTemplate(
          "OFFLINE_CASH_ADMIN_NO_CASHIERS_TO_REMOVE",
        ),
      );
      return;
    }

    await ctx.reply(
      await this.telegramMessage.renderTemplate(
        "OFFLINE_CASH_ADMIN_REMOVE_CASHIER_SELECT_DESK",
      ),
      Markup.inlineKeyboard(
        desks.map((desk) =>
          Markup.button.callback(
            desk.title,
            `oc:cdel:${desk.id}`,
          ),
        ),
      ),
    );
  }

  private async beginCashierCreation(config: TelegramBot, ctx: Context) {
    const desks = await this.getEmptyActiveDesks(config.id);
    if (!desks.length) {
      await this.beginNewCashierDeskCreation(config, ctx);
      return;
    }
    const [useEmptyDeskText, createNewDeskText] = await Promise.all([
      this.telegramButton.getText("OFFLINE_CASH_ADMIN_USE_EMPTY_DESK"),
      this.telegramButton.getText("OFFLINE_CASH_ADMIN_CREATE_NEW_DESK"),
    ]);
    await ctx.reply(
      await this.telegramMessage.renderTemplate(
        "OFFLINE_CASH_ADMIN_ADD_CASHIER_CHOOSE_DESK",
      ),
      Markup.inlineKeyboard([
        [Markup.button.callback(useEmptyDeskText, "oc:dcm:existing")],
        [Markup.button.callback(createNewDeskText, "oc:dcm:new")],
      ]),
    );
  }

  private async getEmptyActiveDesks(botId: string) {
    return (await this.offlineCash.listDesks(botId)).data.filter(
      (desk) =>
        desk.isActive && !desk.isStopped && !desk.assignedCashier,
    );
  }

  private async beginMovement(
    config: TelegramBot,
    ctx: Context,
    type: "DEPOSIT" | "WITHDRAWAL",
  ) {
    const desks = (await this.offlineCash.listDesks(config.id)).data.filter(
      (desk) => desk.isActive,
    );
    await ctx.reply(
      await this.telegramMessage.renderTemplate(
        "OFFLINE_CASH_MOVEMENT_SELECT_DESK",
      ),
      Markup.inlineKeyboard(
        desks.map((desk) =>
          Markup.button.callback(
            desk.title,
            `offline_cash:movement:desk:${type}:${desk.id}`,
          ),
        ),
      ),
    );
  }

  private async showMovementCurrencyChoices(
    config: TelegramBot,
    ctx: Context,
    operationId: string,
  ) {
    const operation = await this.offlineCash.getMovementOperation(operationId);
    const desk = await this.offlineCash.getDesk(operation.deskId);
    const currencies = desk.currencies.filter((item) => item.isActive);
    if (!currencies.length) {
      await ctx.reply("В кассе нет включённых валют.");
      return;
    }
    await ctx.reply(
      await this.telegramMessage.renderTemplate(
        "OFFLINE_CASH_MOVEMENT_SELECT_CURRENCY",
      ),
      Markup.inlineKeyboard(
        currencies.map((item) =>
          Markup.button.callback(
            item.currency,
            `oc:mc:${operation.type === "DEPOSIT" ? "D" : "W"}:${operation.deskId}:${item.currency}`,
          ),
        ),
      ),
    );
  }

  private async showMovementOperationReview(
    config: TelegramBot,
    ctx: Context,
    operationId: string,
  ) {
    const operation = await this.offlineCash.getMovementOperation(operationId);
    const expectedBalances = await this.offlineCash.getDeskBalances(
      operation.deskId,
    );
    const projectedBalances = { ...expectedBalances };
    for (const movement of operation.movements) {
      projectedBalances[movement.currency] = Number(
        ((projectedBalances[movement.currency] || 0) + movement.amount).toFixed(
          8,
        ),
      );
    }
    const [confirmText, addText, cancelText] = await Promise.all([
      this.telegramButton.getText("OFFLINE_CASH_ADMIN_CONFIRM_MOVEMENT"),
      this.telegramButton.getText("OFFLINE_CASH_ADD_MOVEMENT_CURRENCY"),
      this.telegramButton.getText("OFFLINE_CASH_ADMIN_CANCEL_MOVEMENT"),
    ]);
    const buttons = [
      [Markup.button.callback(confirmText, `oc:mo:confirm:${operation.id}`)],
      [Markup.button.callback(addText, "oc:mo:add")],
    ];
    if (operation.movements.length > 1) {
      buttons.push([
        Markup.button.callback(cancelText, `oc:mo:cancel:${operation.id}`),
      ]);
    }
    const review = await ctx.reply(
      await this.telegramMessage.renderTemplate(
        "OFFLINE_CASH_MOVEMENT_OPERATION_REVIEW",
        {
          movementType: operation.type === "DEPOSIT" ? "пополнение" : "вывод",
          balances: this.formatMovementAmounts(operation.movements),
          resultingBalances: this.formatBalances(projectedBalances),
        },
      ),
      { parse_mode: "HTML", ...Markup.inlineKeyboard(buttons) },
    );
    if (ctx.chat?.id && review.message_id) {
      await this.offlineCash.setMovementOperationReviewMessage(
        operation.id,
        String(ctx.chat.id),
        review.message_id,
      );
    }
  }

  private async clearMovementOperationReview(
    ctx: Context,
    operation: { reviewChatId: string | null; reviewMessageId: number | null },
  ) {
    if (!operation.reviewChatId || !operation.reviewMessageId) return;
    await ctx.telegram
      .editMessageReplyMarkup(
        operation.reviewChatId,
        operation.reviewMessageId,
        undefined,
        { inline_keyboard: [] },
      )
      .catch(() => undefined);
  }

  private async notifyMovementOperationPosted(
    config: TelegramBot,
    ctx: Context,
    operationId: string,
  ) {
    const operation = await this.offlineCash.getMovementOperation(operationId);
    await this.resumeCloseAfterMovementIfNeeded(config, ctx, operation.deskId);
    const targetAdmin =
      (await this.offlineCash.getAssignedAdminTelegramId(operation.deskId)) ||
      (await this.offlineCash.getAdminChatId(config.id));
    if (!targetAdmin) return;
    const balances = await this.offlineCash.getDeskBalances(operation.deskId);
    await ctx.telegram
      .sendMessage(
        targetAdmin,
        await this.telegramMessage.renderTemplate(
          "OFFLINE_CASH_MOVEMENT_OPERATION_POSTED",
          {
            balances: this.formatBalances(balances),
          },
        ),
        { parse_mode: "HTML" },
      )
      .catch(() => undefined);
  }

  private async notifyAdminAboutShiftOpened(
    config: TelegramBot,
    ctx: Context,
    deskId: string,
    deskTitle: string,
    balances: Record<string, number>,
  ) {
    const targetAdmin =
      (await this.offlineCash.getAssignedAdminTelegramId(deskId)) ||
      (await this.offlineCash.getAdminChatId(config.id));
    if (!targetAdmin) return;
    await ctx.telegram
      .sendMessage(
        targetAdmin,
        await this.telegramMessage.renderTemplate(
          "OFFLINE_CASH_ADMIN_SHIFT_OPENED",
          { deskTitle, balances: this.formatBalances(balances) },
        ),
        { parse_mode: "HTML" },
      )
      .catch(() => undefined);
  }

  private async notifyAdminAboutShiftClosed(
    config: TelegramBot,
    ctx: Context,
    deskId: string,
    deskTitle: string,
    balances: Record<string, number>,
  ) {
    const targetAdmin =
      (await this.offlineCash.getAssignedAdminTelegramId(deskId)) ||
      (await this.offlineCash.getAdminChatId(config.id));
    if (!targetAdmin) return;
    await ctx.telegram
      .sendMessage(
        targetAdmin,
        await this.telegramMessage.renderTemplate(
          "OFFLINE_CASH_ADMIN_SHIFT_CLOSED",
          { deskTitle, balances: this.formatBalances(balances) },
        ),
        { parse_mode: "HTML" },
      )
      .catch(() => undefined);
  }

  private async resumeCloseAfterMovementIfNeeded(
    config: TelegramBot,
    ctx: Context,
    deskId: string,
  ) {
    const shift = await this.offlineCash.resumeDiscrepantShiftForDesk(deskId);
    if (!shift) return;
    await this.notifyCashierCloseRetryAvailable(config, ctx, shift);
  }

  private stateKey(config: TelegramBot, ctx: Context) {
    return `${config.id}:${ctx.from?.id || "unknown"}`;
  }

  private formatBalances(balances: Record<string, number>) {
    const entries = Object.entries(balances);
    return entries.length
      ? entries
          .map(([currency, amount]) => `${currency}: <b>${amount}</b>`)
          .join("\n")
      : "Нет проведённых остатков";
  }

  private formatMovementAmounts(
    movements: Array<{ amount: number; currency: string }>,
  ) {
    return movements
      .map(
        (movement) =>
          `${movement.currency}: <b>${Math.abs(movement.amount)}</b>`,
      )
      .join("\n");
  }

  private formatOpeningBalances(pending: PendingOpenShift) {
    const actual = pending.balances || {};
    const expected =
      pending.previousShiftBalances || pending.expectedBalances || {};
    const currencies = new Set([
      ...Object.keys(expected),
      ...Object.keys(actual),
    ]);
    const rows = [...currencies].map((currency) => {
      const actualAmount = actual[currency] || 0;
      const expectedAmount = expected[currency] || 0;
      const difference = Number((actualAmount - expectedAmount).toFixed(8));
      const differenceText =
        difference > 0 ? `+${difference}` : String(difference);
      return `${currency}: фактически <b>${actualAmount}</b>, расчётно ${expectedAmount}, разница ${differenceText}`;
    });
    return rows.length ? rows.join("\n") : "Нет проведённых остатков";
  }

  private formatOpeningChange(
    previous: Record<string, number>,
    current: Record<string, number>,
  ) {
    const currencies = new Set([
      ...Object.keys(previous),
      ...Object.keys(current),
    ]);
    const rows = [...currencies].map((currency) => {
      const previousAmount = previous[currency] || 0;
      const currentAmount = current[currency] || 0;
      const difference = Number((currentAmount - previousAmount).toFixed(8));
      const differenceText =
        difference > 0 ? `+${difference}` : String(difference);
      return `${currency}: было <b>${previousAmount}</b>, стало <b>${currentAmount}</b>, разница ${differenceText}`;
    });
    return rows.length ? rows.join("\n") : "Нет проведённых остатков";
  }

  private areBalancesEqual(
    left: Record<string, number>,
    right: Record<string, number>,
  ) {
    const currencies = new Set([...Object.keys(left), ...Object.keys(right)]);
    return [...currencies].every(
      (currency) =>
        Number((left[currency] || 0).toFixed(8)) ===
        Number((right[currency] || 0).toFixed(8)),
    );
  }

  private async showOpeningCurrencyChoices(
    config: TelegramBot,
    ctx: Context,
    pending: PendingOpenShift,
  ) {
    const desk = await this.offlineCash.getDesk(pending.deskId);
    const currencies = desk.currencies.filter((currency) => currency.isActive);
    if (!currencies.length) {
      await ctx.reply("В кассе нет включённых валют.");
      return;
    }
    await ctx.reply(
      await this.telegramMessage.renderTemplate(
        "OFFLINE_CASH_OPENING_SELECT_CURRENCY",
      ),
      Markup.inlineKeyboard(
        currencies.map((currency) =>
          Markup.button.callback(
            currency.currency,
            `oc:so:c:${currency.currency}`,
          ),
        ),
      ),
    );
  }

  private async showCloseReconciliationCurrencyChoices(
    config: TelegramBot,
    ctx: Context,
  ) {
    const pending = this.pendingCloseReconciliations.get(
      this.stateKey(config, ctx),
    );
    if (!pending) return;
    const desk = await this.offlineCash.getDesk(pending.deskId);
    const currencies = desk.currencies.filter((currency) => currency.isActive);
    if (!currencies.length) return;
    await ctx.reply(
      await this.telegramMessage.renderTemplate(
        "OFFLINE_CASH_CLOSE_RECONCILIATION_SELECT_CURRENCY",
      ),
      Markup.inlineKeyboard(
        currencies.map((currency) =>
          Markup.button.callback(
            currency.currency,
            `oc:cr:currency:${currency.currency}`,
          ),
        ),
      ),
    );
  }

  private async showCloseReconciliationReview(
    config: TelegramBot,
    ctx: Context,
    pending: PendingCloseReconciliation,
  ) {
    const [addCurrencyText, sendText, cancelText] = await Promise.all([
      this.telegramButton.getText("OFFLINE_CASH_ADD_CLOSE_CURRENCY"),
      this.telegramButton.getText(
        pending.editingByAdmin
          ? "OFFLINE_CASH_SEND_CLOSE_TO_CASHIER"
          : "OFFLINE_CASH_SEND_CLOSE_TO_ADMIN",
      ),
      this.telegramButton.getText("OFFLINE_CASH_CANCEL_CLOSE_EDIT"),
    ]);
    await ctx.reply(
      await this.telegramMessage.renderTemplate(
        "OFFLINE_CASH_CLOSE_RECONCILIATION_REVIEW",
        {
          balances: this.formatBalanceDifference(
            pending.expectedBalances || {},
            pending.balances || {},
          ),
        },
      ),
      {
        parse_mode: "HTML",
        ...Markup.inlineKeyboard([
          [Markup.button.callback(addCurrencyText, "oc:cr:edit")],
          [Markup.button.callback(sendText, "oc:cr:send")],
          [Markup.button.callback(cancelText, "oc:cr:cancel")],
        ]),
      },
    );
  }

  private async showCloseReconciliationAdminReview(
    ctx: Context,
    pending: PendingCloseReconciliation,
  ) {
    const [editText, confirmText] = await Promise.all([
      this.telegramButton.getText("OFFLINE_CASH_EDIT_CLOSE_BALANCE"),
      this.telegramButton.getText("OFFLINE_CASH_ADMIN_CONFIRM_CLOSE_BALANCE"),
    ]);
    await ctx.reply(
      await this.telegramMessage.renderTemplate(
        "OFFLINE_CASH_CLOSE_RECONCILIATION_ADMIN_REVIEW",
        {
          balances: this.formatBalanceDifference(
            pending.expectedBalances || {},
            pending.balances || {},
          ),
        },
      ),
      {
        parse_mode: "HTML",
        ...Markup.inlineKeyboard([
          [
            Markup.button.callback(
              editText,
              `oc:cr:admin-edit:${pending.shiftId}`,
            ),
          ],
          [
            Markup.button.callback(
              confirmText,
              `oc:cr:admin-confirm:${pending.shiftId}`,
            ),
          ],
        ]),
      },
    );
  }

  private async sendCloseReconciliationToCashier(
    ctx: Context,
    pending: PendingCloseReconciliation,
    telegramId: string,
  ) {
    const [confirmText, editText] = await Promise.all([
      this.telegramButton.getText("OFFLINE_CASH_CASHIER_CONFIRM_CLOSE_BALANCE"),
      this.telegramButton.getText("OFFLINE_CASH_EDIT_CLOSE_BALANCE"),
    ]);
    await ctx.telegram.sendMessage(
      telegramId,
      await this.telegramMessage.renderTemplate(
        "OFFLINE_CASH_CLOSE_RECONCILIATION_CASHIER_REVIEW",
        {
          balances: this.formatBalanceDifference(
            pending.expectedBalances || {},
            pending.balances || {},
          ),
        },
      ),
      {
        parse_mode: "HTML",
        ...Markup.inlineKeyboard([
          [Markup.button.callback(confirmText, "oc:cr:cashier-confirm")],
          [Markup.button.callback(editText, "oc:cr:edit")],
        ]),
      },
    );
  }

  private async showOpeningBalancesReview(
    config: TelegramBot,
    ctx: Context,
    pending: PendingOpenShift,
  ) {
    const [addCurrencyText, sendText, cancelText] = await Promise.all([
      this.telegramButton.getText("OFFLINE_CASH_ADD_OPENING_CURRENCY"),
      this.telegramButton.getText(
        pending.editingByAdmin
          ? "OFFLINE_CASH_SEND_OPENING_TO_CASHIER"
          : "OFFLINE_CASH_SEND_OPENING_TO_ADMIN",
      ),
      this.telegramButton.getText("OFFLINE_CASH_CANCEL_OPENING_EDIT"),
    ]);
    await ctx.reply(
      await this.telegramMessage.renderTemplate(
        "OFFLINE_CASH_OPENING_BALANCES_REVIEW",
        { balances: this.formatOpeningBalances(pending) },
      ),
      {
        parse_mode: "HTML",
        ...Markup.inlineKeyboard([
          [Markup.button.callback(addCurrencyText, "oc:so:edit")],
          [Markup.button.callback(sendText, "oc:so:send")],
          [Markup.button.callback(cancelText, "oc:so:cancel")],
        ]),
      },
    );
  }

  private async showInitialOpeningReview(
    config: TelegramBot,
    ctx: Context,
    pending: PendingOpenShift,
  ) {
    const desk = await this.offlineCash.getDesk(pending.deskId);
    const [confirmText, editText] = await Promise.all([
      this.telegramButton.getText("OFFLINE_CASH_CONFIRM_OPEN_SHIFT"),
      this.telegramButton.getText("OFFLINE_CASH_EDIT_OPENING_BALANCE"),
    ]);
    await ctx.reply(
      await this.telegramMessage.renderTemplate(
        "OFFLINE_CASH_OPEN_SHIFT_REVIEW",
        {
          deskTitle: desk.title,
          balances: this.formatBalances(
            pending.previousShiftBalances || pending.expectedBalances || {},
          ),
        },
      ),
      {
        parse_mode: "HTML",
        ...Markup.inlineKeyboard([
          [Markup.button.callback(confirmText, "offline_cash:shift:open")],
          [Markup.button.callback(editText, "oc:so:edit")],
        ]),
      },
    );
  }

  private async showAdminOpeningReview(
    config: TelegramBot,
    ctx: Context,
    pending: PendingOpenShift,
  ) {
    const desk = await this.offlineCash.getDesk(pending.deskId);
    const [editText, confirmText] = await Promise.all([
      this.telegramButton.getText("OFFLINE_CASH_EDIT_OPENING_BALANCE"),
      this.telegramButton.getText("OFFLINE_CASH_ADMIN_CONFIRM_OPENING"),
    ]);
    await ctx.reply(
      await this.telegramMessage.renderTemplate(
        "OFFLINE_CASH_OPENING_ADMIN_REVIEW",
        {
          deskTitle: desk.title,
          balances: this.formatOpeningChange(
            pending.approvedBalances ||
              pending.previousShiftBalances ||
              pending.expectedBalances ||
              {},
            pending.balances || {},
          ),
        },
      ),
      {
        parse_mode: "HTML",
        ...Markup.inlineKeyboard([
          [
            Markup.button.callback(
              editText,
              `oa:e:${pending.deskId}:${pending.cashierId}`,
            ),
          ],
          [
            Markup.button.callback(
              confirmText,
              `oa:c:${pending.deskId}:${pending.cashierId}`,
            ),
          ],
        ]),
      },
    );
  }

  private async sendOpeningApprovalToCashier(
    config: TelegramBot,
    ctx: Context,
    pending: PendingOpenShift,
    telegramId: string,
  ) {
    const [confirmText, editText] = await Promise.all([
      this.telegramButton.getText("OFFLINE_CASH_CONFIRM_OPEN_SHIFT"),
      this.telegramButton.getText("OFFLINE_CASH_EDIT_OPENING_BALANCE"),
    ]);
    await ctx.telegram.sendMessage(
      telegramId,
      await this.telegramMessage.renderTemplate(
        "OFFLINE_CASH_OPENING_APPROVED_FOR_CASHIER",
        { balances: this.formatOpeningBalances(pending) },
      ),
      {
        parse_mode: "HTML",
        ...Markup.inlineKeyboard([
          [Markup.button.callback(confirmText, "oc:so:final")],
          [Markup.button.callback(editText, "oc:so:edit")],
        ]),
      },
    );
  }

  private async replyOpeningApprovalForCashier(
    ctx: Context,
    pending: PendingOpenShift,
  ) {
    const [confirmText, editText] = await Promise.all([
      this.telegramButton.getText("OFFLINE_CASH_CONFIRM_OPEN_SHIFT"),
      this.telegramButton.getText("OFFLINE_CASH_EDIT_OPENING_BALANCE"),
    ]);
    await ctx.reply(
      await this.telegramMessage.renderTemplate(
        "OFFLINE_CASH_OPENING_APPROVED_FOR_CASHIER",
        { balances: this.formatOpeningBalances(pending) },
      ),
      {
        parse_mode: "HTML",
        ...Markup.inlineKeyboard([
          [Markup.button.callback(confirmText, "oc:so:final")],
          [Markup.button.callback(editText, "oc:so:edit")],
        ]),
      },
    );
  }

  private findPendingOpening(botId: string, deskId: string, cashierId: string) {
    return [...this.pendingOpenShifts.entries()]
      .map(([key, pending]) => ({ key, pending }))
      .find(
        (entry) =>
          entry.key.startsWith(`${botId}:`) &&
          entry.pending.deskId === deskId &&
          entry.pending.cashierId === cashierId,
      );
  }

  private findPendingCloseReconciliation(botId: string, shiftId: string) {
    return [...this.pendingCloseReconciliations.entries()]
      .map(([key, pending]) => ({ key, pending }))
      .find(
        (entry) =>
          entry.key.startsWith(`${botId}:`) &&
          entry.pending.shiftId === shiftId,
      );
  }

  private async requestNextCloseBalance(config: TelegramBot, ctx: Context) {
    const pending = this.pendingCloseShifts.get(this.stateKey(config, ctx));
    if (!pending) return;
    const nextCurrency = pending.currencies.find(
      (currency) => pending.balances[currency] === undefined,
    );
    if (nextCurrency) {
      await this.updateCloseShiftPrompt(
        config,
        ctx,
        pending,
        await this.telegramMessage.renderTemplate(
          "OFFLINE_CASH_CLOSE_ENTER_NEXT_BALANCE",
          {
            completed: Object.keys(pending.balances).length,
            total: pending.currencies.length,
            currency: nextCurrency,
          },
        ),
      );
      return;
    }
    const [confirmText, cancelText] = await Promise.all([
      this.telegramButton.getText("OFFLINE_CASH_CONFIRM_CLOSE_SHIFT"),
      this.telegramButton.getText("OFFLINE_CASH_CANCEL_CLOSE_SHIFT"),
    ]);
    await this.updateCloseShiftPrompt(
      config,
      ctx,
      pending,
      await this.telegramMessage.renderTemplate("OFFLINE_CASH_CLOSE_REVIEW", {
        balances: this.formatBalances(pending.balances),
      }),
      Markup.inlineKeyboard([
        [Markup.button.callback(confirmText, "offline_cash:shift:close")],
        [Markup.button.callback(cancelText, "offline_cash:shift:close:cancel")],
      ]),
    );
  }

  private async updateCloseShiftPrompt(
    config: TelegramBot,
    ctx: Context,
    pending: PendingCloseShift,
    text: string,
    keyboard?: ReturnType<typeof Markup.inlineKeyboard>,
  ) {
    const options = { parse_mode: "HTML" as const, ...(keyboard || {}) };
    if (pending.promptChatId && pending.promptMessageId) {
      await ctx.telegram.editMessageText(
        pending.promptChatId,
        pending.promptMessageId,
        undefined,
        text,
        options,
      );
      return;
    }
    const message = await ctx.reply(text, options);
    if (!ctx.chat?.id || !message.message_id) return;
    pending.promptChatId = String(ctx.chat.id);
    pending.promptMessageId = message.message_id;
    this.pendingCloseShifts.set(this.stateKey(config, ctx), pending);
  }

  private async clearCloseShiftPrompt(
    ctx: Context,
    pending: PendingCloseShift,
  ) {
    if (!pending.promptChatId || !pending.promptMessageId) return;
    await ctx.telegram
      .editMessageReplyMarkup(
        pending.promptChatId,
        pending.promptMessageId,
        undefined,
        { inline_keyboard: [] },
      )
      .catch(() => undefined);
  }

  private async notifyAdminAboutCloseDiscrepancy(
    config: TelegramBot,
    ctx: Context,
    shiftId: string,
  ) {
    const shift = await this.offlineCash.getDiscrepantShift(shiftId);
    if (!shift) return;
    const [editText, retryText, expectedBalances] = await Promise.all([
      this.telegramButton.getText("OFFLINE_CASH_EDIT_CLOSE_BALANCE"),
      this.telegramButton.getText("OFFLINE_CASH_ADMIN_REPEAT_CLOSE"),
      this.offlineCash.getDeskBalances(shift.deskId),
    ]);
    const targetAdmin =
      (await this.offlineCash.getAssignedAdminTelegramId(shift.deskId)) ||
      (await this.offlineCash.getAdminChatId(config.id));
    if (!targetAdmin) return;
    await ctx.telegram
      .sendMessage(
        targetAdmin,
        await this.telegramMessage.renderTemplate(
          "OFFLINE_CASH_ADMIN_CLOSE_DISCREPANCY",
          {
            deskTitle: shift.desk.title,
            balances: this.formatBalanceDifference(
              expectedBalances,
              this.asBalance(shift.actualBalances),
            ),
          },
        ),
        {
          parse_mode: "HTML",
          ...Markup.inlineKeyboard([
            [Markup.button.callback(editText, `oc:cd:edit:${shift.id}`)],
            [Markup.button.callback(retryText, `oc:cd:retry:${shift.id}`)],
          ]),
        },
      )
      .catch(() => undefined);
  }

  private async notifyCashierCloseRetryAvailable(
    config: TelegramBot,
    ctx: Context,
    shift: { deskId: string; cashier: { telegramId: string } },
  ) {
    await ctx.telegram
      .sendMessage(
        shift.cashier.telegramId,
        await this.telegramMessage.renderTemplate(
          "OFFLINE_CASH_CLOSE_RETRY_AVAILABLE",
        ),
        {
          parse_mode: "HTML",
          ...(await this.createActiveCashierKeyboard()),
        },
      )
      .catch(() => undefined);
  }

  private async createActiveCashierKeyboard() {
    const [exchangeText, closeText] = await Promise.all([
      this.telegramButton.getText("OFFLINE_CASH_CREATE_EXCHANGE"),
      this.telegramButton.getText("OFFLINE_CASH_CLOSE_SHIFT"),
    ]);
    return Markup.keyboard([[exchangeText], [closeText]]).resize();
  }

  private asBalance(value: unknown): Record<string, number> {
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    return Object.entries(value).reduce<Record<string, number>>(
      (balances, [currency, amount]) => {
        if (typeof amount === "number" && Number.isFinite(amount)) {
          balances[currency] = amount;
        }
        return balances;
      },
      {},
    );
  }

  private formatBalanceDifference(
    expected: Record<string, number>,
    actual: Record<string, number>,
  ) {
    const currencies = new Set([
      ...Object.keys(expected),
      ...Object.keys(actual),
    ]);
    return [...currencies]
      .map((currency) => {
        const expectedAmount = expected[currency] || 0;
        const actualAmount = actual[currency] || 0;
        const difference = Number((actualAmount - expectedAmount).toFixed(8));
        return `${currency}: расчётно — <b>${expectedAmount}</b>, фактически — <b>${actualAmount}</b>, разница — <b>${difference}</b>`;
      })
      .join("\n");
  }

  private async renderCashierMovementCompleted(
    operation: {
      type: string;
      deskId: string;
      movements: Array<{ amount: number; currency: string }>;
    },
    totalBalances?: Record<string, number>,
  ) {
    const balances =
      totalBalances ||
      (await this.offlineCash.getDeskBalances(operation.deskId));
    return this.telegramMessage.renderTemplate(
      "OFFLINE_CASH_MOVEMENT_COMPLETED_CASHIER",
      {
        movementType: operation.type === "DEPOSIT" ? "Пополнение" : "Вывод",
        movementBalances: this.formatMovementAmounts(operation.movements),
        totalBalances: this.formatBalances(balances),
      },
    );
  }
}
