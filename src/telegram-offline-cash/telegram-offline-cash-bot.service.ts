import { Injectable } from "@nestjs/common";
import { ADMIN_ROLES, TelegramBot } from "@prisma/client";
import { AuthService } from "src/auth/auth.service";
import { PrismaService } from "src/prisma/prisma.service";
import { Context, Markup } from "telegraf";
import { TelegramButtonService } from "src/shared/services/telegram-button.service";
import { TelegramMessageService } from "src/shared/services/telegram-message.service";
import { OfflineCashService, OfflineQuote } from "./offline-cash.service";

type PendingOpenShift = { deskId: string; cashierId: string };
type PendingExchange = PendingOpenShift & {
  rateId?: string;
  quote?: OfflineQuote;
};
type PendingCloseShift = PendingOpenShift & {
  currencies: string[];
  balances: Record<string, number>;
};
type PendingStopDesk = {
  deskId: string;
  deskTitle: string;
  reason?: string;
};
type PendingDeskCreation = {
  step: "title" | "telegramId" | "confirm";
  title?: string;
  telegramId?: string;
};
type PendingMovement = {
  type: "DEPOSIT" | "WITHDRAWAL";
  deskId?: string;
  currency?: string;
  movementId?: string;
};

@Injectable()
export class TelegramOfflineCashBotService {
  private readonly pendingOpenShifts = new Map<string, PendingOpenShift>();
  private readonly pendingExchanges = new Map<string, PendingExchange>();
  private readonly pendingCloseShifts = new Map<string, PendingCloseShift>();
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

    this.pendingOpenShifts.set(this.stateKey(config, ctx), {
      deskId: desk.id,
      cashierId: cashier.id,
    });
    const balances = await this.offlineCash.getDeskBalances(desk.id);
    const balanceText = this.formatBalances(balances);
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
          Markup.button.callback(confirmText, "offline_cash:shift:open"),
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

    try {
      await this.offlineCash.openShift(
        pending.deskId,
        pending.cashierId,
        pending.cashierId,
      );
      this.pendingOpenShifts.delete(this.stateKey(config, ctx));
      const desk = await this.offlineCash.getDesk(pending.deskId);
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
        "Сначала подтвердите ожидающее движение кассы. Создание обмена временно недоступно.",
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
        directions.map((direction) =>
          Markup.button.callback(
            `${direction.fromCurrency} -> ${direction.toCurrency}`,
            `offline_cash:exchange:pair:${direction.id}`,
          ),
        ),
      ),
    );
  }

  async chooseDirection(config: TelegramBot, ctx: Context, rateId: string) {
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
    });
    await ctx.reply(
      await this.telegramMessage.renderTemplate("OFFLINE_CASH_ENTER_AMOUNT", {
        currency: direction.fromCurrency,
      }),
    );
  }

  async onText(config: TelegramBot, ctx: Context) {
    if (!ctx.message || !("text" in ctx.message)) return;
    const key = this.stateKey(config, ctx);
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
        this.pendingDeskCreations.set(key, { step: "telegramId", title });
        await ctx.reply(
          await this.telegramMessage.renderTemplate(
            "OFFLINE_CASH_ADMIN_CREATE_DESK_ENTER_TELEGRAM_ID",
            { title },
          ),
        );
        return;
      }
      if (pendingDeskCreation.step === "telegramId") {
        const telegramId = ctx.message.text.trim();
        if (!/^\d+$/.test(telegramId)) {
          await ctx.reply(
            await this.telegramMessage.renderTemplate(
              "OFFLINE_CASH_ADMIN_CREATE_DESK_INVALID_TELEGRAM_ID",
            ),
          );
          return;
        }
        const pending = {
          step: "confirm" as const,
          title: pendingDeskCreation.title,
          telegramId,
        };
        this.pendingDeskCreations.set(key, pending);
        const [confirmText, cancelText] = await Promise.all([
          this.telegramButton.getText("OFFLINE_CASH_ADMIN_CONFIRM_CREATE_DESK"),
          this.telegramButton.getText("OFFLINE_CASH_ADMIN_CANCEL_CREATE_DESK"),
        ]);
        await ctx.reply(
          await this.telegramMessage.renderTemplate(
            "OFFLINE_CASH_ADMIN_CREATE_DESK_CONFIRM",
            pending,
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
        return;
      }
    }
    const pendingMovement = this.pendingMovements.get(key);
    if (pendingMovement?.deskId && pendingMovement.currency) {
      try {
        const movement = await this.offlineCash.createMovement({
          deskId: pendingMovement.deskId,
          type: pendingMovement.type,
          currency: pendingMovement.currency,
          amount: ctx.message.text,
        });
        this.pendingMovements.set(key, {
          ...pendingMovement,
          movementId: movement.id,
        });
        const [confirmText, cancelText] = await Promise.all([
          this.telegramButton.getText("OFFLINE_CASH_ADMIN_CONFIRM_MOVEMENT"),
          this.telegramButton.getText("OFFLINE_CASH_ADMIN_CANCEL_MOVEMENT"),
        ]);
        await ctx.reply(
          await this.telegramMessage.renderTemplate(
            "OFFLINE_CASH_MOVEMENT_REVIEW",
            {
              movementType:
                pendingMovement.type === "DEPOSIT" ? "пополнение" : "вывод",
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
                  `offline_cash:movement:admin-confirm:${movement.id}`,
                ),
              ],
              [
                Markup.button.callback(
                  cancelText,
                  `offline_cash:movement:cancel:${movement.id}`,
                ),
              ],
            ]),
          },
        );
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
      );
      this.pendingExchanges.set(key, { ...pending, quote });
      const [confirmText, cancelText] = await Promise.all([
        this.telegramButton.getText("OFFLINE_CASH_CONFIRM_EXCHANGE"),
        this.telegramButton.getText("OFFLINE_CASH_CANCEL_EXCHANGE"),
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
      const [completeText, cancelText] = await Promise.all([
        this.telegramButton.getText("OFFLINE_CASH_COMPLETE_EXCHANGE"),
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
                completeText,
                `offline_cash:exchange:complete:${exchangeId}`,
              ),
            ],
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

  async beginCloseShift(config: TelegramBot, ctx: Context) {
    const cashier = await this.getCashier(config, ctx);
    const desk = cashier?.desks[0];
    if (!cashier || !desk) return;
    if (!(await this.offlineCash.getActiveShift(desk.id, cashier.id))) {
      await ctx.reply("Открытая смена не найдена.");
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
      this.pendingCloseShifts.delete(key);
      const desk = await this.offlineCash.getDesk(pending.deskId);
      await ctx.reply(
        await this.telegramMessage.renderTemplate("OFFLINE_CASH_SHIFT_CLOSED", {
          deskTitle: desk.title,
        }),
        await this.createMainKeyboard(config, ctx),
      );
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Не удалось закрыть смену.";
      await ctx.reply(
        message.includes("Остатки не совпали")
          ? await this.telegramMessage.renderTemplate(
              "OFFLINE_CASH_SHIFT_DISCREPANCY",
            )
          : message,
      );
    }
  }

  async cancelCloseShift(config: TelegramBot, ctx: Context) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    this.pendingCloseShifts.delete(this.stateKey(config, ctx));
    await ctx.reply(
      "Закрытие смены отменено.",
      await this.createMainKeyboard(config, ctx),
    );
  }

  async handleAdminButton(config: TelegramBot, ctx: Context) {
    if (!ctx.message || !("text" in ctx.message)) return false;
    const [
      addCashierText,
      depositText,
      withdrawalText,
      reportsText,
      stopDeskText,
    ] = await Promise.all([
      this.telegramButton.getText("OFFLINE_CASH_ADMIN_ADD_CASHIER"),
      this.telegramButton.getText("OFFLINE_CASH_ADMIN_DEPOSIT"),
      this.telegramButton.getText("OFFLINE_CASH_ADMIN_WITHDRAWAL"),
      this.telegramButton.getText("OFFLINE_CASH_ADMIN_REPORTS"),
      this.telegramButton.getText("OFFLINE_CASH_ADMIN_STOP_DESK"),
    ]);
    if (
      ctx.message.text !== addCashierText &&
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
      this.pendingDeskCreations.set(this.stateKey(config, ctx), {
        step: "title",
      });
      await ctx.reply(
        await this.telegramMessage.renderTemplate(
          "OFFLINE_CASH_ADMIN_CREATE_DESK_ENTER_TITLE",
        ),
      );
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
      const result = await this.offlineCash.provisionCashierDesk({
        botId: config.id,
        title: pending.title,
        telegramId: pending.telegramId,
        actorId: await this.getAdminActorId(ctx),
      });
      this.pendingDeskCreations.delete(key);
      await ctx.reply(
        await this.telegramMessage.renderTemplate(
          "OFFLINE_CASH_ADMIN_CREATE_DESK_SUCCESS",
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

  async chooseMovementDesk(
    config: TelegramBot,
    ctx: Context,
    type: "DEPOSIT" | "WITHDRAWAL",
    deskId: string,
  ) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    const desk = (await this.offlineCash.listDesks(config.id)).data.find(
      (item) => item.id === deskId,
    );
    if (!desk) return;
    this.pendingMovements.set(this.stateKey(config, ctx), { type, deskId });
    await ctx.reply(
      "Выберите валюту.",
      Markup.inlineKeyboard(
        desk.currencies
          .filter((item) => item.isActive)
          .map((item) =>
            Markup.button.callback(
              item.currency,
              `offline_cash:movement:currency:${type}:${deskId}:${item.currency}`,
            ),
          ),
      ),
    );
  }

  async chooseMovementCurrency(
    config: TelegramBot,
    ctx: Context,
    type: "DEPOSIT" | "WITHDRAWAL",
    deskId: string,
    currency: string,
  ) {
    if (ctx.callbackQuery) await ctx.answerCbQuery();
    this.pendingMovements.set(this.stateKey(config, ctx), {
      type,
      deskId,
      currency,
    });
    await ctx.reply(`Введите сумму в ${currency}.`);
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
          await this.telegramMessage.renderTemplate(
            "OFFLINE_CASH_DEPOSIT_POSTED",
          ),
          await this.createMainKeyboard(config, ctx),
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
        await ctx.telegram
          .sendMessage(
            movement.cashier.telegramId,
            await this.telegramMessage.renderTemplate(
              "OFFLINE_CASH_WITHDRAWAL_COMPLETED_CASHIER",
            ),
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
    await ctx.reply(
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

  private async beginMovement(
    config: TelegramBot,
    ctx: Context,
    type: "DEPOSIT" | "WITHDRAWAL",
  ) {
    const desks = (await this.offlineCash.listDesks(config.id)).data.filter(
      (desk) => desk.isActive,
    );
    await ctx.reply(
      "Выберите кассу.",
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

  private async requestNextCloseBalance(config: TelegramBot, ctx: Context) {
    const pending = this.pendingCloseShifts.get(this.stateKey(config, ctx));
    if (!pending) return;
    const nextCurrency = pending.currencies.find(
      (currency) => pending.balances[currency] === undefined,
    );
    if (nextCurrency) {
      await ctx.reply(
        await this.telegramMessage.renderTemplate(
          "OFFLINE_CASH_CLOSE_SELECT_CURRENCY",
          {
            completed: Object.keys(pending.balances).length,
            total: pending.currencies.length,
          },
        ),
      );
      await ctx.reply(
        await this.telegramMessage.renderTemplate(
          "OFFLINE_CASH_CLOSE_ENTER_AMOUNT",
          {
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
    await ctx.reply(
      await this.telegramMessage.renderTemplate("OFFLINE_CASH_CLOSE_REVIEW", {
        balances: this.formatBalances(pending.balances),
      }),
      {
        parse_mode: "HTML",
        ...Markup.inlineKeyboard([
          [Markup.button.callback(confirmText, "offline_cash:shift:close")],
          [
            Markup.button.callback(
              cancelText,
              "offline_cash:shift:close:cancel",
            ),
          ],
        ]),
      },
    );
  }
}
