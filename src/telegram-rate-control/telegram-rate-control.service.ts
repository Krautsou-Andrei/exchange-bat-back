import { Injectable } from "@nestjs/common";
import { ADMIN_ROLES } from "@prisma/client";
import { Context } from "telegraf";

import { AuthService } from "src/auth/auth.service";
import {
  QrPaymentProviderScope,
  RubPaymentProvider,
  RubPaymentProviderService,
} from "src/exchange/rub-payment-provider.service";
import {
  RateAutoUpdateService,
  RateCalculationSettings,
  RatePercentSetting,
  RubUsdtRateSource,
} from "src/rates/rate-auto-update.service";
import { RatesService } from "src/rates/rates.service";
import { RUB_SOURCE_TITLE } from "src/rates/lib/rub-source";
import { TelegramButtonService } from "src/shared/services/telegram-button.service";

export type TelegramRateControlState = {
  rateEditKey?: RatePercentSetting;
  ratePairId?: string;
  rateMenuMessageId?: number;
};

export type TelegramRateControlStateStore = {
  get: () => TelegramRateControlState;
  set: (state: TelegramRateControlState) => void;
};

type TelegramInlineKeyboard = Array<
  Array<{
    text: string;
    callback_data?: string;
    url?: string;
    web_app?: { url: string };
  }>
>;

type RateControlOptions = {
  rootBackCallbackData?: string | null;
  syncBackCallbackData?: string;
  forceNewMessage?: boolean;
};

type RateEditContext = Context & {
  session?: TelegramRateControlState;
};

const RATE_PERCENT_LABELS: Record<RatePercentSetting, string> = {
  cbrCostMarkupPercent: "ЦБ: себестоимость",
  rapiraCostMarkupPercent: "Rapira: себестоимость",
  cbrMarginPercent: "ЦБ: маржа",
  rapiraMarginPercent: "Rapira: маржа",
  cbrPairCostMarkupPercent: "Пара RUB↔USD: ЦБ себестоимость",
  rapiraPairCostMarkupPercent: "Пара RUB↔USD: Rapira себестоимость",
  cbrPairMarginPercent: "Пара RUB↔USD: ЦБ маржа",
  rapiraPairMarginPercent: "Пара RUB↔USD: Rapira маржа",
  abcexCostMarkupPercent: "ABCEX: себестоимость",
  abcexMarginPercent: "ABCEX: маржа",
  abcexPairCostMarkupPercent: "Пара RUB↔USD: ABCEX себестоимость",
  abcexPairMarginPercent: "Пара RUB↔USD: ABCEX маржа",
  binanceCostMarkupPercent: "Binance TH: себестоимость",
  binanceMarginPercent: "Binance TH: маржа",
  vexoMarginPercent: "Vexo VND: маржа",
  reverseDiscountPercent: "Минус обратных курсов",
  rubThbMethodDelta: "RUB→THB: корректировка банкомат",
  usdThbMethodDelta: "USD→THB: корректировка банкомат",
};

@Injectable()
export class TelegramRateControlService {
  constructor(
    private readonly authService: AuthService,
    private readonly ratesService: RatesService,
    private readonly rateAutoUpdateService: RateAutoUpdateService,
    private readonly telegramButtonService: TelegramButtonService,
    private readonly rubPaymentProvider: RubPaymentProviderService,
  ) {}

  async canEditByTelegramId(telegramId: string) {
    const role = await this.authService.getAdminRoleByTelegramId(telegramId);

    return role === ADMIN_ROLES.ADMIN || role === ADMIN_ROLES.SUPER_ADMIN;
  }

  async showRootMenu(
    ctx: Context,
    language = "ru",
    store?: TelegramRateControlStateStore,
    options: RateControlOptions = {},
  ) {
    if (!(await this.canEdit(ctx))) return;
    await this.answerCallbackQuerySafe(ctx);
    const summary = await this.rateAutoUpdateService.getCurrentRatesSummary();
    const keyboard =
      await this.telegramButtonService.adminRateRootMenu(language);

    await this.sendOrEditRateMessage(
      ctx,
      this.buildStoredRatesReport(summary),
      {
        parse_mode: "HTML",
        inlineKeyboard: this.withBackButton(
          keyboard,
          options.rootBackCallbackData ?? "admin_rates:admin",
        ),
      },
      store,
      { forceNewMessage: options.forceNewMessage },
    );
  }

  async syncRates(
    ctx: Context,
    language = "ru",
    store?: TelegramRateControlStateStore,
    options: RateControlOptions = {},
  ) {
    if (!(await this.canEdit(ctx))) return;
    await this.answerCallbackQuerySafe(ctx, "Обновляю курсы...");

    try {
      if (options.forceNewMessage) {
        await this.sendOrEditRateMessage(
          ctx,
          "⏳ Обновляю курсы...",
          {
            inlineKeyboard: this.withBackButton(
              [],
              options.syncBackCallbackData ??
                options.rootBackCallbackData ??
                "admin_rates:admin",
            ),
          },
          store,
          { forceNewMessage: true },
        );
      }

      const result = await this.rateAutoUpdateService.updateAllExchangeRates();
      await this.sendOrEditRateMessage(
        ctx,
        this.buildRateUpdateReport(result),
        {
          parse_mode: "HTML",
          inlineKeyboard: this.withBackButton(
            await this.telegramButtonService.adminRateRootMenu(language),
            options.syncBackCallbackData ??
              options.rootBackCallbackData ??
              "admin_rates:admin",
          ),
        },
        store,
        { forceNewMessage: false },
      );
    } catch (error) {
      await this.sendOrEditRateMessage(
        ctx,
        `Не удалось обновить курсы: ${
          error instanceof Error ? error.message : String(error)
        }`,
        {
          inlineKeyboard: this.withBackButton(
            [],
            options.syncBackCallbackData ??
              options.rootBackCallbackData ??
              "admin_rates:admin",
          ),
        },
        store,
        { forceNewMessage: false },
      );
    }
  }

  async showFormulaMenu(
    ctx: Context,
    language = "ru",
    store?: TelegramRateControlStateStore,
  ) {
    if (!(await this.canEdit(ctx))) return;
    await this.answerCallbackQuerySafe(ctx);
    const summary = await this.rateAutoUpdateService.getCurrentRatesSummary();

    await this.sendOrEditRateMessage(
      ctx,
      this.buildStoredRatesReport(summary),
      {
        parse_mode: "HTML",
        inlineKeyboard: this.withBackButton(
          await this.telegramButtonService.adminRateSettingsMenu(language),
        ),
      },
      store,
    );
  }

  async showQrProviderMenu(
    ctx: Context,
    _language = "ru",
    store?: TelegramRateControlStateStore,
  ) {
    if (!(await this.canEdit(ctx))) return;
    await this.answerCallbackQuerySafe(ctx);
    const providers = await this.rubPaymentProvider.getQrPaymentProviders();
    await this.sendOrEditRateMessage(
      ctx,
      [
        "<b>Провайдеры RUB QR</b>",
        `Администратор: <code>${this.formatRubPaymentProvider(providers.admin)}</code>`,
        `Менеджер / продавец / Mini App: <code>${this.formatRubPaymentProvider(providers.staff)}</code>`,
        "",
        "Выберите провайдер для нужного сценария.",
      ].join("\n"),
      {
        parse_mode: "HTML",
        inlineKeyboard: this.withBackButton(
          await this.telegramButtonService.adminQrProviderMenu(providers),
        ),
      },
      store,
    );
  }

  async showPairsMenu(
    ctx: Context,
    page: number,
    store?: TelegramRateControlStateStore,
  ) {
    if (!(await this.canEdit(ctx))) return;
    await this.answerCallbackQuerySafe(ctx);

    const pairs = await this.ratesService.getTelegramRatePairs(page, 8);
    const keyboard: Array<Array<{ text: string; callback_data: string }>> =
      pairs.data.map((pair) => [
        {
          text: `${pair.fromCurrency} → ${pair.toCurrency}`,
          callback_data: `admin_rates:pair:${encodeURIComponent(pair.id)}`,
        },
      ]);
    const pagination: Array<{ text: string; callback_data: string }> = [];

    if (pairs.page > 1) {
      pagination.push({
        text: "←",
        callback_data: `admin_rates:pairs:${pairs.page - 1}`,
      });
    }

    if (pairs.page < pairs.totalPages) {
      pagination.push({
        text: "→",
        callback_data: `admin_rates:pairs:${pairs.page + 1}`,
      });
    }

    if (pagination.length) {
      keyboard.push(pagination);
    }

    keyboard.push([{ text: "← Назад", callback_data: "admin_rates:menu" }]);

    await this.sendOrEditRateMessage(
      ctx,
      [
        "<b>Выберите пару для ручной установки курса</b>",
        `Страница ${pairs.page}/${pairs.totalPages}. Всего пар: ${pairs.total}`,
        "",
        ...this.formatTelegramPairs(pairs.data),
      ].join("\n"),
      {
        parse_mode: "HTML",
        inlineKeyboard: keyboard,
      },
      store,
    );
  }

  async selectPair(
    ctx: Context,
    pairId: string,
    store?: TelegramRateControlStateStore,
  ) {
    if (!(await this.canEdit(ctx))) return;
    const pair = await this.ratesService.getTelegramRatePair(pairId);

    this.updateState(store, ctx, { ratePairId: pair.id });
    await this.answerCallbackQuerySafe(ctx);
    await this.sendOrEditRateMessage(
      ctx,
      [
        `<b>${pair.fromCurrency} → ${pair.toCurrency}</b>`,
        `Текущий курс: <code>${this.formatRateNumber(
          pair.fromAmount,
        )} ${pair.fromCurrency} = ${this.formatRateNumber(
          pair.toAmount,
        )} ${pair.toCurrency}</code>`,
        "",
        "<b>Диапазоны и методы</b>",
        ...this.formatTelegramPairRanges(pair.ranges),
        "",
        "Введите новый курс для диапазонов с методом.",
        "Можно одним числом: <code>35.2</code>",
        "Или форматом: <code>1=35.2</code>",
      ].join("\n"),
      {
        parse_mode: "HTML",
        inlineKeyboard: [
          [{ text: "← Назад", callback_data: "admin_rates:pairs:1" }],
        ],
      },
      store,
    );
  }

  async editPercent(
    ctx: Context,
    key: RatePercentSetting,
    store?: TelegramRateControlStateStore,
  ) {
    if (!(await this.canEdit(ctx))) return;
    const settings = await this.rateAutoUpdateService.getRatePercentSettings();
    const currentValue = settings[key];

    this.updateState(store, ctx, { rateEditKey: key });
    await this.answerCallbackQuerySafe(ctx);
    await this.sendOrEditRateMessage(
      ctx,
      [
        `Текущее значение «${RATE_PERCENT_LABELS[key]}»: <code>${this.formatRateNumber(
          currentValue,
        )}${this.getRateSettingSuffix(key)}</code>`,
        "",
        "Введите новое значение.",
        "Например: <code>2</code>, <code>0.25</code> или <code>-0.3</code>",
      ].join("\n"),
      {
        parse_mode: "HTML",
        inlineKeyboard: [
          [{ text: "← Назад", callback_data: "admin_rates:formulas" }],
        ],
      },
      store,
    );
  }

  async updateSource(
    ctx: Context,
    source: RubUsdtRateSource,
    language = "ru",
    store?: TelegramRateControlStateStore,
  ) {
    if (!(await this.canEdit(ctx))) return;
    await this.answerCallbackQuerySafe(ctx);

    try {
      const result =
        await this.rateAutoUpdateService.updateRubUsdtRateSource(source);
      await this.sendOrEditRateMessage(
        ctx,
        this.buildRateUpdateReport(result),
        {
          parse_mode: "HTML",
          inlineKeyboard: this.withBackButton(
            await this.telegramButtonService.adminRateSettingsMenu(language),
            "admin_rates:formulas",
          ),
        },
        store,
      );
    } catch (error) {
      await this.sendOrEditRateMessage(
        ctx,
        `Не удалось переключить источник курса: ${
          error instanceof Error ? error.message : String(error)
        }`,
        {
          inlineKeyboard: this.withBackButton(
            await this.telegramButtonService.adminRateSettingsMenu(language),
            "admin_rates:formulas",
          ),
        },
        store,
      );
    }
  }

  async updatePairSource(
    ctx: Context,
    source: RubUsdtRateSource,
    language = "ru",
    store?: TelegramRateControlStateStore,
  ) {
    if (!(await this.canEdit(ctx))) return;
    await this.answerCallbackQuerySafe(ctx);

    try {
      const result =
        await this.rateAutoUpdateService.updateRubUsdtPairRateSource(source);
      await this.sendOrEditRateMessage(
        ctx,
        this.buildRateUpdateReport(result),
        {
          parse_mode: "HTML",
          inlineKeyboard: this.withBackButton(
            await this.telegramButtonService.adminRateSettingsMenu(language),
            "admin_rates:formulas",
          ),
        },
        store,
      );
    } catch (error) {
      await this.sendOrEditRateMessage(
        ctx,
        `Не удалось переключить источник курса пары RUB↔USD: ${
          error instanceof Error ? error.message : String(error)
        }`,
        {
          inlineKeyboard: this.withBackButton(
            await this.telegramButtonService.adminRateSettingsMenu(language),
            "admin_rates:formulas",
          ),
        },
        store,
      );
    }
  }

  async updateQrPaymentProvider(
    ctx: Context,
    scope: QrPaymentProviderScope,
    provider: RubPaymentProvider,
    language = "ru",
    store?: TelegramRateControlStateStore,
  ) {
    if (!(await this.canEdit(ctx))) return;
    await this.answerCallbackQuerySafe(ctx);

    try {
      const result = await this.rubPaymentProvider.updateQrPaymentProvider(
        scope,
        provider,
      );
      const providers = await this.rubPaymentProvider.getQrPaymentProviders();
      await this.sendOrEditRateMessage(
        ctx,
        [
          "<b>Провайдер QR переключён</b>",
          `${scope === "admin" ? "Администратор" : "Менеджер / продавец / Mini App"}: <code>${this.formatRubPaymentProvider(result)}</code>`,
        ].join("\n"),
        {
          parse_mode: "HTML",
          inlineKeyboard: this.withBackButton(
            await this.telegramButtonService.adminQrProviderMenu(providers),
            "admin_rates:providers",
          ),
        },
        store,
      );
    } catch (error) {
      await this.sendOrEditRateMessage(
        ctx,
        `Не удалось переключить провайдера QR: ${
          error instanceof Error ? error.message : String(error)
        }`,
        {
          inlineKeyboard: this.withBackButton(
            await this.telegramButtonService.adminQrProviderMenu(
              await this.rubPaymentProvider.getQrPaymentProviders(),
            ),
            "admin_rates:providers",
          ),
        },
        store,
      );
    }
  }

  async handleTextInput(
    ctx: Context,
    message: { text?: string },
    language = "ru",
    store?: TelegramRateControlStateStore,
  ) {
    if (await this.handleRatePercentInput(ctx, message, language, store)) {
      return true;
    }

    return this.handleRatePairInput(ctx, message, language, store);
  }

  private async handleRatePercentInput(
    ctx: Context,
    message: { text?: string },
    language: string,
    store?: TelegramRateControlStateStore,
  ) {
    const state = this.getState(store, ctx);
    const key = state.rateEditKey;
    const text = message.text?.trim();

    if (!ctx.from || !key || !text || ctx.chat?.type !== "private") {
      return false;
    }

    if (!(await this.canEdit(ctx))) {
      this.updateState(store, ctx, { rateEditKey: undefined });
      return true;
    }

    const value = Number(text.replace(",", "."));
    if (!Number.isFinite(value) || value < -100) {
      await this.sendOrEditRateMessage(
        ctx,
        [
          "Введите корректное число.",
          "",
          `Текущее значение «${RATE_PERCENT_LABELS[key]}»: <code>${this.formatRateNumber(
            await this.getCurrentRateSettingValue(key),
          )}${this.getRateSettingSuffix(key)}</code>`,
          "",
          "Например: <code>2</code>, <code>0.25</code> или <code>-0.3</code>",
        ].join("\n"),
        {
          parse_mode: "HTML",
          inlineKeyboard: [
            [{ text: "← Назад", callback_data: "admin_rates:formulas" }],
          ],
        },
        store,
      );
      return true;
    }

    this.updateState(store, ctx, { rateEditKey: undefined });

    try {
      const result = await this.rateAutoUpdateService.updateRatePercentSetting(
        key,
        value,
      );
      await this.sendOrEditRateMessage(
        ctx,
        this.buildRateUpdateReport(result),
        {
          parse_mode: "HTML",
          inlineKeyboard: this.withBackButton(
            await this.telegramButtonService.adminRateSettingsMenu(language),
            "admin_rates:formulas",
          ),
        },
        store,
      );
    } catch (error) {
      await this.sendOrEditRateMessage(
        ctx,
        `Не удалось изменить значение: ${
          error instanceof Error ? error.message : String(error)
        }`,
        {
          inlineKeyboard: this.withBackButton(
            await this.telegramButtonService.adminRateSettingsMenu(language),
            "admin_rates:formulas",
          ),
        },
        store,
      );
    }

    return true;
  }

  private async handleRatePairInput(
    ctx: Context,
    message: { text?: string },
    language: string,
    store?: TelegramRateControlStateStore,
  ) {
    const state = this.getState(store, ctx);
    const pairId = state.ratePairId;
    const text = message.text?.trim();

    if (!ctx.from || !pairId || !text || ctx.chat?.type !== "private") {
      return false;
    }

    if (!(await this.canEdit(ctx))) {
      this.updateState(store, ctx, { ratePairId: undefined });
      return true;
    }

    try {
      const pair = await this.ratesService.getTelegramRatePair(pairId);
      const { fromAmount, toAmount } = this.parseRatePairInput(text, pair);
      const settings =
        await this.rateAutoUpdateService.getRatePercentSettings();
      const methodDelta = this.getRatePairMethodDelta(pair, settings);

      this.updateState(store, ctx, { ratePairId: undefined });
      await this.ratesService.updateTelegramRatePair(
        pairId,
        fromAmount,
        toAmount,
        methodDelta,
      );
      const summary = await this.rateAutoUpdateService.getCurrentRatesSummary();
      await this.sendOrEditRateMessage(
        ctx,
        [
          "<b>Курс пары обновлён</b>",
          `<b>${pair.fromCurrency} → ${pair.toCurrency}</b>: <code>${this.formatRateNumber(
            fromAmount,
          )} ${pair.fromCurrency} = ${this.formatRateNumber(
            toAmount,
          )} ${pair.toCurrency}</code>`,
          "",
          "<b>Применяемые курсы RUB/USDT</b>",
          ...this.formatStoredRubUsdtRates(summary),
          "",
          ...this.formatTelegramPairs(summary.pairs),
        ].join("\n"),
        {
          parse_mode: "HTML",
          inlineKeyboard: this.withBackButton(
            await this.telegramButtonService.adminRateRootMenu(language),
          ),
        },
        store,
      );
    } catch (error) {
      await this.sendOrEditRateMessage(
        ctx,
        error instanceof Error
          ? error.message
          : "Не удалось обновить курс пары",
        {
          inlineKeyboard: [
            [{ text: "← Назад", callback_data: "admin_rates:pairs:1" }],
          ],
        },
        store,
      );
    }

    return true;
  }

  private parseRatePairInput(
    text: string,
    pair: { fromAmount: number; toAmount: number },
  ) {
    const normalized = text.replace(",", ".").replace(/\s+/g, "");

    if (normalized.includes("=")) {
      const [left, right] = normalized.split("=");
      const fromAmount = Number(left);
      const toAmount = Number(right);

      if (
        this.isPositiveNumber(fromAmount) &&
        this.isPositiveNumber(toAmount)
      ) {
        return { fromAmount, toAmount };
      }
    }

    const value = Number(normalized);
    if (!this.isPositiveNumber(value)) {
      throw new Error("Введите положительное число или формат 1=35.2");
    }

    return Number(pair.toAmount) === 1
      ? { fromAmount: value, toAmount: 1 }
      : { fromAmount: 1, toAmount: value };
  }

  private isPositiveNumber(value: number) {
    return Number.isFinite(value) && value > 0;
  }

  private getRatePairMethodDelta(
    pair: { fromCurrency: string; toCurrency: string },
    settings: Record<RatePercentSetting, number>,
  ) {
    const fromCurrency = pair.fromCurrency.toUpperCase();
    const toCurrency = pair.toCurrency.toUpperCase();

    if (fromCurrency === "RUB" && toCurrency === "THB") {
      return {
        methodDelta: settings.rubThbMethodDelta,
        methodDeltaSide: "from" as const,
      };
    }

    if (fromCurrency === "USD ONLINE" && toCurrency === "THB") {
      return {
        methodDelta: settings.usdThbMethodDelta,
        methodDeltaSide: "to" as const,
      };
    }

    return {
      methodDelta: 0,
      methodDeltaSide: "to" as const,
    };
  }

  private async getCurrentRateSettingValue(key: RatePercentSetting) {
    const settings = await this.rateAutoUpdateService.getRatePercentSettings();

    return settings[key];
  }

  private async sendOrEditRateMessage(
    ctx: Context,
    text: string,
    options: {
      parse_mode?: "HTML";
      inlineKeyboard?: TelegramInlineKeyboard;
    } = {},
    store?: TelegramRateControlStateStore,
    delivery: { forceNewMessage?: boolean } = {},
  ) {
    if (!ctx.from) return;

    const state = this.getState(store, ctx);
    const callbackMessage = (ctx.callbackQuery as any)?.message;
    const chatId = ctx.from.id;
    const callbackMessageId =
      callbackMessage?.chat?.id === chatId ? callbackMessage.message_id : null;
    const messageId = callbackMessageId ?? state.rateMenuMessageId;
    const extra = {
      ...(options.parse_mode ? { parse_mode: options.parse_mode } : {}),
      ...(options.inlineKeyboard
        ? { reply_markup: { inline_keyboard: options.inlineKeyboard } }
        : {}),
    };

    if (delivery.forceNewMessage) {
      await this.deleteRateMessageSafe(chatId, state.rateMenuMessageId, ctx);

      const sent = await ctx.telegram.sendMessage(chatId, text, extra as any);
      this.updateState(store, ctx, { rateMenuMessageId: sent.message_id });
      return;
    }

    if (messageId) {
      try {
        await ctx.telegram.editMessageText(
          chatId,
          messageId,
          undefined,
          text,
          extra as any,
        );
        this.updateState(store, ctx, { rateMenuMessageId: messageId });
        return;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);

        if (message.includes("message is not modified")) {
          this.updateState(store, ctx, { rateMenuMessageId: messageId });
          return;
        }

        console.warn("[telegram] rate menu edit failed", message);
      }
    }

    const sent = await ctx.telegram.sendMessage(chatId, text, extra as any);
    this.updateState(store, ctx, { rateMenuMessageId: sent.message_id });
  }

  private async deleteRateMessageSafe(
    chatId: number,
    messageId: number | undefined,
    ctx: Context,
  ) {
    if (!messageId) return;

    try {
      await ctx.telegram.deleteMessage(chatId, messageId);
    } catch {
      // Сообщение могло быть уже удалено или быть слишком старым для удаления.
    }
  }

  private withBackButton<T extends { text: string; callback_data?: string }>(
    keyboard: T[][],
    callbackData: string | null = "admin_rates:menu",
  ) {
    if (!callbackData) return keyboard;

    return [
      ...keyboard,
      [{ text: "← Назад", callback_data: callbackData } as T],
    ];
  }

  private formatTelegramPairRanges(
    ranges: Array<{ title: string; rate: string }>,
  ) {
    if (!ranges.length) {
      return ["— диапазоны не заданы"];
    }

    return ranges.map(
      (range) =>
        `— ${this.escapeTelegramHtml(range.title)}: <code>${this.escapeTelegramHtml(range.rate)}</code>`,
    );
  }

  private formatTelegramPairs(
    pairs: Array<{
      fromCurrency: string;
      toCurrency: string;
      ranges: Array<{ title: string; rate: string }>;
    }>,
  ) {
    if (!pairs.length) {
      return ["Курсы не заданы"];
    }

    return pairs.flatMap((pair, index) => [
      ...(index > 0 ? [""] : []),
      `<b>${pair.fromCurrency} → ${pair.toCurrency}</b>`,
      ...this.formatTelegramPairRanges(pair.ranges),
    ]);
  }

  private buildStoredRatesReport(
    summary: Awaited<
      ReturnType<RateAutoUpdateService["getCurrentRatesSummary"]>
    >,
  ) {
    return [
      "<b>Настройки курса</b>",
      ...this.formatRateSettings(summary.settings),
      "",
      "<b>Применяемые курсы RUB/USDT</b>",
      ...this.formatStoredRubUsdtRates(summary),
      "",
      "<b>Текущие курсы для пользователя</b>",
      ...this.formatTelegramPairs(summary.pairs),
      "",
      "Выберите действие.",
    ].join("\n");
  }

  private buildRateUpdateReport(
    result: Awaited<
      ReturnType<RateAutoUpdateService["updateAllExchangeRates"]>
    >,
  ) {
    return [
      "<b>Курсы обновлены</b>",
      "",
      "<b>Настройки курса</b>",
      ...this.formatRateSettings(result.settings),
      "",
      "<b>Применяемые курсы RUB/USDT</b>",
      ...this.formatUpdatedRubUsdtRates(result),
      "",
      "<b>Курсы себестоимости</b>",
      `Источник RUB/USDT для формул: <code>${this.formatRubUsdtRateSource(
        result.settings.rubUsdtRateSource,
      )}</code>`,
      `Источник RUB↔USD пары: <code>${this.formatRubUsdtRateSource(
        result.settings.rubUsdtPairRateSource,
      )}</code>`,
      `ЦБ себестоимость: <code>${this.formatRateNumber(
        result.costRates.cbrCost,
      )}</code>`,
      `Rapira себестоимость: <code>${this.formatRateNumber(
        result.costRates.rapiraCost,
      )}</code>`,
      `ABCEX себестоимость: <code>${this.formatRateNumber(
        result.costRates.abcexCost,
      )}</code>`,
      `RUB/USDT себестоимость для формул: <code>${this.formatRateNumber(
        result.costRates.rubUsdtCost,
      )}</code>`,
      `RUB↔USD себестоимость пары: <code>${this.formatRateNumber(
        result.costRates.pairRubUsdtCost,
      )}</code>`,
      `Binance себестоимость: <code>${this.formatRateNumber(
        result.costRates.binanceCost,
      )}</code>`,
      `Vexo VND себестоимость: <code>${this.formatRateNumber(
        result.costRates.vexoCost,
      )}</code>`,
      `RUB→THB банкомат: <code>${this.formatRateNumber(
        result.settings.rubThbMethodDelta,
      )}</code>`,
      `USD→THB банкомат: <code>${this.formatRateNumber(
        result.settings.usdThbMethodDelta,
      )}</code>`,
      "",
      "<b>Курсы для пользователя</b>",
      ...this.formatTelegramPairs(result.pairs),
      "",
      "Можно изменить следующие настройки или курс пары.",
    ].join("\n");
  }

  private formatRateSettings(settings: RateCalculationSettings) {
    return [
      `Источник RUB/USDT для формул: <code>${this.formatRubUsdtRateSource(
        settings.rubUsdtRateSource,
      )}</code>`,
      `Источник RUB↔USD пары: <code>${this.formatRubUsdtRateSource(
        settings.rubUsdtPairRateSource,
      )}</code>`,
      ...(Object.keys(RATE_PERCENT_LABELS) as RatePercentSetting[]).map(
        (key) =>
          `${RATE_PERCENT_LABELS[key]}: <code>${this.formatRateNumber(
            settings[key],
          )}${this.getRateSettingSuffix(key)}</code>`,
      ),
    ];
  }

  private formatStoredRubUsdtRates(
    summary: Awaited<
      ReturnType<RateAutoUpdateService["getCurrentRatesSummary"]>
    >,
  ) {
    return [
      `Для расчёта остальных курсов: <code>${this.formatOptionalRateNumber(
        summary.storedRates.formulaRubUsdtAppliedRate,
      )}</code> RUB = 1 USD ONLINE`,
      `Источник: <code>${this.formatRubUsdtRateSource(
        summary.settings.rubUsdtRateSource,
      )}</code>; API: <code>${this.formatOptionalRateNumber(
        summary.storedRates.formulaRubUsdtRate,
      )}</code>; себестоимость: <code>${this.formatOptionalRateNumber(
        summary.storedRates.formulaRubUsdtCostRate,
      )}</code>`,
    ];
  }

  private formatUpdatedRubUsdtRates(
    result: Awaited<
      ReturnType<RateAutoUpdateService["updateAllExchangeRates"]>
    >,
  ) {
    return [
      `Для расчёта остальных курсов: <code>${this.formatOptionalRateNumber(
        result.costRates.formulaRubUsdtAppliedRate,
      )}</code> RUB = 1 USD ONLINE`,
      `Источник: <code>${this.formatRubUsdtRateSource(
        result.settings.rubUsdtRateSource,
      )}</code>; себестоимость: <code>${this.formatOptionalRateNumber(
        result.costRates.rubUsdtCost,
      )}</code>`,
    ];
  }

  private formatRubUsdtRateSource(source: RubUsdtRateSource) {
    return RUB_SOURCE_TITLE[source] ?? "ЦБ"; // ЦБ, Rapira, ABCEX
  }

  private formatRubPaymentProvider(source: RubPaymentProvider) {
    if (source === "ARBIPAY") return "ARBIPAY / SBP RUB";
    if (source === "TWO_CAN") return "2can / SBP RUB";
    if (source === "MULTIFLOW") return "MultiFlow / SBP RUB";
    if (source === "DOVERKAPAY") return "DoverkaPay / SBP RUB";
    return source === "RAPIRA" ? "Rapira / NSPK" : "ЦБ / SBP";
  }

  private formatOptionalRateNumber(value?: number | null) {
    return Number.isFinite(value) ? this.formatRateNumber(Number(value)) : "-";
  }

  private getRateSettingSuffix(key: RatePercentSetting) {
    return key === "rubThbMethodDelta" || key === "usdThbMethodDelta"
      ? ""
      : "%";
  }

  private getState(
    store: TelegramRateControlStateStore | undefined,
    ctx: Context,
  ) {
    if (store) return store.get();

    const rateCtx = ctx as RateEditContext;
    rateCtx.session = rateCtx.session || {};
    return rateCtx.session;
  }

  private updateState(
    store: TelegramRateControlStateStore | undefined,
    ctx: Context,
    patch: TelegramRateControlState,
  ) {
    const current = this.getState(store, ctx);
    const next = { ...current, ...patch };

    Object.keys(next).forEach((key) => {
      if (next[key as keyof TelegramRateControlState] === undefined) {
        delete next[key as keyof TelegramRateControlState];
      }
    });

    if (store) {
      store.set(next);
      return;
    }

    (ctx as RateEditContext).session = next;
  }

  private async canEdit(ctx: Context) {
    if (!ctx.from) return false;
    const allowed = await this.canEditByTelegramId(ctx.from.id.toString());

    if (!allowed) {
      await this.answerCallbackQuerySafe(ctx, "Недостаточно прав");
    }

    return allowed;
  }

  private async answerCallbackQuerySafe(ctx: Context, text?: string) {
    if (!ctx.callbackQuery) return;

    try {
      await ctx.answerCbQuery(text);
    } catch {
      // Callback queries can expire or be unavailable for non-callback updates.
    }
  }

  private formatRateNumber(value: number | string | null | undefined) {
    const numeric = Number(value);

    if (!Number.isFinite(numeric)) {
      return String(value ?? "");
    }

    return new Intl.NumberFormat("ru-RU", {
      maximumFractionDigits: 8,
    }).format(numeric);
  }

  private escapeTelegramHtml(value: string) {
    return value
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  }
}
