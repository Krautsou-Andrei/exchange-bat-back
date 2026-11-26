import { Injectable } from "@nestjs/common";
import { TelegramService } from "src/telegram/telegram.service";
import {
  Exchange,
  Payment,
  Payout,
  START_VERIFY,
  STATUS_EXCHANGE,
  Transaction,
  User,
} from "@prisma/client";
import { SendMessagesDto } from "./dto/send-messages.dto";
import { STATUS_EXCHANGE_DTO } from "src/shared/status/exchange.status";
import { PrismaService } from "src/prisma/prisma.service";
import { TelegramMessageService } from "src/shared/services/telegram-message.service";
import { TelegramButtonService } from "src/shared/services/telegram-button.service";
import { SupportChatGateway } from "src/support-chat/support-chat.gateway";
import { SUPPORT_MESSAGE_SOURCE } from "src/support-chat/support-chat.constants";
import { Markup, Telegraf } from "telegraf";
import type { InlineKeyboardButton } from "telegraf/types";
import { SecretCryptoService } from "src/shared/services/secret-crypto.service";
import { QrImageService } from "src/shared/services/qr-image.service";
import { SupportChatService } from "src/support-chat/support-chat.service";
import { getStatusLabel } from "src/shared/constants/status-labels";

type ManualReviewMessage = {
  chatId: string;
  messageId: number;
  threadId?: number;
  isCreatorDirect?: boolean;
};

@Injectable()
export class NotificationService {
  private superAdminTelegramID = process.env.SUPER_ADMIN_TELEGRAM_ID;
  private readonly manualReviewUpdateLocks = new Map<string, Promise<void>>();
  constructor(
    private readonly prisma: PrismaService,
    private readonly telegram: TelegramService,
    private readonly telegramMessageService: TelegramMessageService,
    private readonly telegramButtonService: TelegramButtonService,
    private readonly supportChatGateway: SupportChatGateway,
    private readonly supportChatService: SupportChatService,
    private readonly secretCrypto: SecretCryptoService,
    private readonly qrImages: QrImageService,
  ) {}

  async errorApp(errorText: string) {
    console.error("[app-error]", errorText);
  }

  async updatePayment(
    payment: Payment & { exchange: Exchange | null },
    status: number,
    options?: { telegramIds?: string[]; userIds?: string[] },
  ) {
    const messageAdmin =
      await this.telegramMessageService.updateUserMessagePayment(
        `${payment?.exchange?.fromAmount} ${payment?.exchange?.fromCurrency}`,
        STATUS_EXCHANGE_DTO[status],
      );
    await this.sendMessages({
      messageAdmin,
      messageUser: (language) =>
        this.telegramMessageService.updateUserMessagePayment(
          `${payment?.exchange?.fromAmount} ${payment?.exchange?.fromCurrency}`,
          STATUS_EXCHANGE_DTO[status],
          language,
        ),
      buttonAdmin: await this.telegramButtonService.goToAdmin(),
      buttonUser: (language) =>
        this.telegramButtonService.goToAppHistory(language),
      telegramIds: options?.telegramIds,
      userIds: options?.userIds,
    });
  }

  async updatePaymentByStatus(
    payment: Payment & { exchange: Exchange | null },
    status: STATUS_EXCHANGE,
    options?: {
      telegramIds?: string[];
      userIds?: string[];
      multiflowPayerName?: string;
      multiflowKycName?: string;
      multiflowKycUserId?: string;
      suppressBotExchangeStatusMessage?: boolean;
    },
  ) {
    const amount =
      String(payment.exchange?.fromAmount || payment.fromAmount) +
      " " +
      (payment.exchange?.fromCurrency || payment.fromCurrency);
    const toAmount = String(payment.exchange?.toAmount || payment.toAmount);
    const toCurrency = payment.exchange?.toCurrency || payment.toCurrency;
    const paymentUser = await this.prisma.user.findUnique({
      where: { id: payment.userId },
    });
    const isMultiflow = payment.provider === "multiflow";
    const kycUser =
      isMultiflow && options?.multiflowKycUserId
        ? await this.prisma.user.findUnique({
            where: { id: options.multiflowKycUserId },
          })
        : null;
    // A MultiFlow order is created on behalf of the saved KYC client. For a
    // QR created by an administrator this is intentionally not the admin who
    // initiated the exchange.
    const statusUser = kycUser || paymentUser;
    let messageAdmin =
      await this.telegramMessageService.updateAdminMessagePayment(
        amount,
        status,
        statusUser,
        undefined,
        toAmount,
        toCurrency,
        payment.exchange?.id || payment.exchangeId,
      );

    if (status === STATUS_EXCHANGE.OK && payment.exchange && statusUser) {
      const orderNumber = await this.buildShortOrderNumber(
        payment.exchange,
        statusUser,
      );
      const orderLine = await this.telegramMessageService.renderTemplate(
        "PAYMENT_RECEIVED_ADMIN_ORDER",
        { orderNumber },
      );
      messageAdmin += "\n" + orderLine;
    }

    if (isMultiflow && status === STATUS_EXCHANGE.OK) {
      messageAdmin +=
        "\n" +
        (await this.telegramMessageService.renderTemplate(
          "MULTIFLOW_PAYMENT_IDENTITY",
          {
            kycFullName: this.escapeTelegramHtml(
              options?.multiflowKycName || "не получено",
            ),
            payerFullName: this.escapeTelegramHtml(
              options?.multiflowPayerName || "не передано MultiFlow",
            ),
          },
        ));
    }

    const exchangeRoute = payment.exchange
      ? await this.getBotExchangeRoute(payment.exchange)
      : null;

    if (!exchangeRoute) {
      await this.sendMessages({
        messageUser: (language) =>
          this.telegramMessageService.updateUserMessagePayment(
            amount,
            status,
            language,
          ),
        buttonUser: (language) =>
          this.telegramButtonService.goToAppHistory(language),
        telegramIds: options?.telegramIds,
        userIds: options?.userIds,
      });
    }

    if (exchangeRoute) {
      if (!options?.suppressBotExchangeStatusMessage) {
        // QR channel messages contain only the payment status.
        await this.sendBotExchangeTopic(exchangeRoute, messageAdmin);
        await this.sendBotExchangeCreator(exchangeRoute, messageAdmin).catch(
          (error) => {
            console.error("[notification] QR creator status delivery failed", {
              exchangeId: payment.exchange?.id,
              creatorTelegramId: exchangeRoute.creatorTelegramId,
              message: error instanceof Error ? error.message : String(error),
            });
          },
        );
      }
    } else if (statusUser) {
      const keyboard =
        status === STATUS_EXCHANGE.OK || status === STATUS_EXCHANGE.CANCELED
          ? undefined
          : await this.telegramButtonService.adminExchangeActions(
              undefined,
              statusUser.id,
              "exchange",
            );
      await this.createUserSupportTopic(statusUser, messageAdmin, keyboard);
    }
  }

  async externalPaymentChannelStatus(
    paymentId: string,
    status: STATUS_EXCHANGE,
  ) {
    const invoice = await this.prisma.externalPaymentInvoice.findUnique({
      where: { paymentId },
      include: { service: true, partner: true },
    });
    const chatId = invoice?.service.telegramStatusChatId;
    if (!invoice || invoice.service.type !== "API" || !chatId) return;

    if (
      invoice.telegramStatusValue === status &&
      invoice.telegramStatusMessageId &&
      invoice.telegramStatusChatId === chatId
    ) {
      return;
    }

    const payment = await this.prisma.payment.findUnique({
      where: { id: paymentId },
      include: { exchange: true },
    });
    if (!payment) return;

    const exchange = payment.exchange;
    const text = await this.telegramMessageService.renderTemplate(
      "EXTERNAL_PAYMENT_CHANNEL_STATUS",
      {
        status: this.escapeTelegramHtml(String(getStatusLabel(status, "ru"))),
        serviceTitle: this.escapeTelegramHtml(invoice.service.title),
        partnerTitle: this.escapeTelegramHtml(
          invoice.partner?.title || "не указан",
        ),
        externalId: this.escapeTelegramHtml(
          invoice.standaloneExternalId || "не указан",
        ),
        paymentId: this.escapeTelegramHtml(payment.id),
        providerPaymentId: this.escapeTelegramHtml(
          payment.providerPaymentId || invoice.providerPaymentId || "не указан",
        ),
        provider: this.escapeTelegramHtml(payment.provider || "не указан"),
        paymentAmount: this.escapeTelegramHtml(
          this.formatAmount(invoice.amount),
        ),
        paymentCurrency: this.escapeTelegramHtml(invoice.currency),
        fromAmount: this.escapeTelegramHtml(
          this.formatAmount(exchange?.fromAmount || payment.fromAmount),
        ),
        fromCurrency: this.escapeTelegramHtml(
          exchange?.fromCurrency || payment.fromCurrency,
        ),
        toAmount: this.escapeTelegramHtml(
          this.formatAmount(exchange?.toAmount || payment.toAmount),
        ),
        toCurrency: this.escapeTelegramHtml(
          exchange?.toCurrency || payment.toCurrency,
        ),
        rate: this.escapeTelegramHtml(
          exchange?.rate || payment.rate || "не указан",
        ),
        declaredName: this.escapeTelegramHtml(
          payment.payerName ||
            this.getExternalPaymentPayerName(payment.callbackPayload) ||
            "не передано",
        ),
        description: this.escapeTelegramHtml(
          invoice.description || "не указано",
        ),
        error: this.escapeTelegramHtml(invoice.lastStatusSendError || "нет"),
      },
    );

    if (
      invoice.telegramStatusMessageId &&
      invoice.telegramStatusChatId === chatId
    ) {
      await this.telegram.editChannelMessage(
        chatId,
        invoice.telegramStatusMessageId,
        text,
      );
    } else {
      const sent = await this.telegram.sendMessageToChannel(chatId, text);
      await this.prisma.externalPaymentInvoice.update({
        where: { id: invoice.id },
        data: {
          telegramStatusChatId: chatId,
          telegramStatusMessageId: sent.message_id,
          telegramStatusValue: status,
        },
      });
      return;
    }

    await this.prisma.externalPaymentInvoice.update({
      where: { id: invoice.id },
      data: { telegramStatusValue: status },
    });
  }

  async renderPaymentManualReviewMessage(
    payment: Payment & {
      exchange: Exchange | null;
    },
  ) {
    const user = await this.prisma.user.findUnique({
      where: { id: payment.userId },
      select: { firstName: true, lastName: true },
    });
    const callback = this.getManualPaymentReviewCallback(
      payment.callbackPayload,
      payment.provider,
    );
    const hasBankIdentity =
      Boolean(payment.payerName?.trim()) ||
      this.hasManualPaymentReviewBankIdentity(
        payment.provider,
        payment.callbackPayload,
      );
    const expectedPayerName =
      [user?.firstName, user?.lastName].filter(Boolean).join(" ") ||
      "не указано";
    const payerName =
      payment.payerName ||
      this.firstString(
        callback,
        payment.provider === "arbipay"
          ? ["payer.declared_name", "payer.provider_name", "payer_name"]
          : ["payer_name", "payer.name"],
      ) ||
      "не передано";
    const payerPhone =
      this.firstString(callback, [
        "payer_phone",
        "payer.provider_contact",
        "payer.declared_phone",
      ]) || "не передан";
    const provider = payment.provider === "arbipay" ? "ArbiPay" : "DoverkaPay";
    const fromAmount = payment.exchange?.fromAmount || payment.fromAmount;
    const fromCurrency = payment.exchange?.fromCurrency || payment.fromCurrency;
    const toAmount = payment.exchange?.toAmount || payment.toAmount;
    const toCurrency = payment.exchange?.toCurrency || payment.toCurrency;
    const amount = `${fromAmount} ${fromCurrency}`;

    return this.telegramMessageService.renderTemplate(
      hasBankIdentity
        ? "PAYMENT_MANUAL_REVIEW_REQUIRED"
        : "PAYMENT_MANUAL_REVIEW_BANK_DATA_PENDING",
      {
        provider: this.escapeTelegramHtml(provider),
        paymentId: this.escapeTelegramHtml(payment.externalId),
        amount: this.escapeTelegramHtml(amount),
        exchangeId: this.escapeTelegramHtml(
          payment.exchange?.id || payment.exchangeId || payment.id,
        ),
        toAmount: this.escapeTelegramHtml(
          toAmount === undefined || toAmount === null
            ? "не указано"
            : String(toAmount),
        ),
        toCurrency: this.escapeTelegramHtml(toCurrency || "не указана"),
        expectedPayerName: this.escapeTelegramHtml(expectedPayerName),
        payerName: this.escapeTelegramHtml(payerName),
        payerPhone: this.escapeTelegramHtml(payerPhone),
      },
    );
  }

  async paymentManualReviewKeyboard(
    payment: Pick<Payment, "id" | "provider" | "callbackPayload" | "payerName">,
    target: "creator" | "admin" = "creator",
  ) {
    const hasBankIdentity =
      Boolean(payment.payerName?.trim()) ||
      this.hasManualPaymentReviewBankIdentity(
        payment.provider,
        payment.callbackPayload,
      );
    if (!hasBankIdentity) {
      return [];
    }
    const [confirmButton, sendToAdminButton, cancelButton] = await Promise.all([
      this.telegramButtonService.callbackButton(
        "PAYMENT_MANUAL_REVIEW_CONFIRM",
        `payrev:${target === "admin" ? "admin-confirm" : "confirm"}:${payment.id}`,
      ),
      target === "creator"
        ? this.telegramButtonService.callbackButton(
            "PAYMENT_MANUAL_REVIEW_SEND_TO_ADMIN",
            `payrev:admin:${payment.id}`,
          )
        : Promise.resolve(null),
      target === "admin" && payment.provider === "doverkapay"
        ? this.telegramButtonService.callbackButton(
            "PAYMENT_MANUAL_REVIEW_CANCEL",
            `payrev:admin-cancel:${payment.id}`,
          )
        : Promise.resolve(null),
    ]);
    return [
      [confirmButton],
      ...(sendToAdminButton ? [[sendToAdminButton]] : []),
      ...(cancelButton ? [[cancelButton]] : []),
    ];
  }

  async paymentManualReviewRequired(
    payment: Payment & {
      exchange: Exchange | null;
    },
  ) {
    const message = await this.renderPaymentManualReviewMessage(payment);
    const exchangeRoute = payment.exchange
      ? await this.getBotExchangeRoute(payment.exchange)
      : null;
    const keyboard = await this.paymentManualReviewKeyboard(
      payment,
      exchangeRoute ? "creator" : "admin",
    );

    if (exchangeRoute) {
      const messages: ManualReviewMessage[] = [];
      const channelMessage = await this.sendBotExchangeTopic(
        exchangeRoute,
        message,
        keyboard,
      );
      messages.push({
        chatId: String(exchangeRoute.chatId),
        messageId: channelMessage.message_id,
        ...(exchangeRoute.threadId ? { threadId: exchangeRoute.threadId } : {}),
      });
      const creatorMessage = await this.sendBotExchangeCreator(
        exchangeRoute,
        message,
        keyboard,
      ).catch((error) => {
        console.error("[payment-manual-review] QR creator delivery failed", {
          paymentId: payment.id,
          creatorTelegramId: exchangeRoute.creatorTelegramId,
          message: error instanceof Error ? error.message : String(error),
        });
        return null;
      });
      if (creatorMessage && exchangeRoute.creatorTelegramId) {
        messages.push({
          chatId: exchangeRoute.creatorTelegramId,
          messageId: creatorMessage.message_id,
          isCreatorDirect: true,
        });
      }
      await this.prisma.payment.update({
        where: { id: payment.id },
        data: { manualReviewMessages: messages },
      });
      return;
    }

    const { sentMessage, topic } =
      await this.supportChatService.sendAdminTopicNotice(
        payment.userId,
        message,
        keyboard,
      );
    await this.prisma.payment.update({
      where: { id: payment.id },
      data: {
        manualReviewMessages: [
          {
            chatId: String(topic.adminChatId),
            messageId: sentMessage.message_id,
            threadId: topic.messageThreadId,
          },
        ],
      },
    });
  }

  async updatePaymentManualReviewMessages(
    payment: Payment & { exchange: Exchange | null },
    outcome: "review" | "confirmed" | "refund-requested",
  ) {
    const activeUpdate = this.manualReviewUpdateLocks.get(payment.id);
    if (activeUpdate) {
      return activeUpdate;
    }

    const update = this.updatePaymentManualReviewMessagesUnlocked(
      payment,
      outcome,
    );
    this.manualReviewUpdateLocks.set(payment.id, update);
    try {
      await update;
    } finally {
      if (this.manualReviewUpdateLocks.get(payment.id) === update) {
        this.manualReviewUpdateLocks.delete(payment.id);
      }
    }
  }

  private async updatePaymentManualReviewMessagesUnlocked(
    payment: Payment & { exchange: Exchange | null },
    outcome: "review" | "confirmed" | "refund-requested",
  ) {
    const currentPayment = await this.prisma.payment.findUnique({
      where: { id: payment.id },
      select: { manualReviewMessages: true },
    });
    const messages = this.getManualReviewMessages(
      currentPayment?.manualReviewMessages ?? payment.manualReviewMessages,
    );
    if (!messages.length) return;

    const route = payment.exchange
      ? await this.getBotExchangeRoute(payment.exchange)
      : null;
    const [message, keyboard] = await Promise.all([
      this.renderPaymentManualReviewOutcomeMessage(payment, outcome),
      outcome === "review"
        ? this.paymentManualReviewKeyboard(payment, route ? "creator" : "admin")
        : Promise.resolve(undefined),
    ]);
    const updatedMessages = await Promise.all(
      messages.map(async (target) => {
        try {
          if (route) {
            await route.bot.telegram.editMessageText(
              target.chatId,
              target.messageId,
              undefined,
              message,
              {
                parse_mode: "HTML",
                ...(keyboard
                  ? {
                      reply_markup:
                        Markup.inlineKeyboard(keyboard).reply_markup,
                    }
                  : { reply_markup: { inline_keyboard: [] } }),
              },
            );
          } else {
            await this.telegram.editMessage(
              target.chatId,
              target.messageId,
              message,
              keyboard,
            );
          }
          return target;
        } catch (error) {
          const errorMessage =
            error instanceof Error ? error.message : String(error);
          if (errorMessage.includes("message is not modified")) {
            return target;
          }

          if (route && errorMessage.includes("message can't be edited")) {
            try {
              const replacement = target.isCreatorDirect
                ? await this.sendBotExchangeCreator(route, message, keyboard)
                : await this.sendBotExchangeTopic(route, message, keyboard);
              if (!replacement) return target;
              return {
                chatId: target.isCreatorDirect
                  ? String(route.creatorTelegramId)
                  : String(route.chatId),
                messageId: replacement.message_id,
                ...(target.isCreatorDirect
                  ? { isCreatorDirect: true }
                  : route.threadId
                    ? { threadId: route.threadId }
                    : {}),
              };
            } catch (replacementError) {
              console.error(
                "[payment-manual-review] replacement message failed",
                {
                  paymentId: payment.id,
                  chatId: target.chatId,
                  messageId: target.messageId,
                  message:
                    replacementError instanceof Error
                      ? replacementError.message
                      : String(replacementError),
                },
              );
              return target;
            }
          }

          console.error("[payment-manual-review] message update failed", {
            paymentId: payment.id,
            chatId: target.chatId,
            messageId: target.messageId,
            message: errorMessage,
          });
          return target;
        }
      }),
    );

    if (
      updatedMessages.some(
        (target, index) => target.messageId !== messages[index].messageId,
      )
    ) {
      await this.prisma.payment.update({
        where: { id: payment.id },
        data: { manualReviewMessages: updatedMessages },
      });
    }
  }

  async renderPaymentManualReviewOutcomeMessage(
    payment: Payment & { exchange: Exchange | null },
    outcome: "review" | "confirmed" | "refund-requested",
  ) {
    if (outcome === "review") {
      return this.renderPaymentManualReviewMessage(payment);
    }
    if (outcome === "refund-requested") {
      return this.telegramMessageService.renderTemplate(
        "PAYMENT_MANUAL_REVIEW_ADMIN_REFUND_REQUESTED_IN_CHAT",
        { paymentId: this.escapeTelegramHtml(payment.id) },
      );
    }
    const user = await this.prisma.user.findUnique({
      where: { id: payment.userId },
      select: { firstName: true, lastName: true },
    });
    const callback = this.getManualPaymentReviewCallback(
      payment.callbackPayload,
      payment.provider,
    );
    const expectedPayerName =
      [user?.firstName, user?.lastName].filter(Boolean).join(" ") ||
      "не указано";
    const payerName =
      payment.payerName ||
      this.firstString(
        callback,
        payment.provider === "arbipay"
          ? ["payer.declared_name", "payer.provider_name", "payer_name"]
          : ["payer_name", "payer.name"],
      ) ||
      "не передано";
    const payerPhone =
      this.firstString(callback, [
        "payer_phone",
        "payer.provider_contact",
        "payer.declared_phone",
      ]) || "не передан";
    const provider = payment.provider === "arbipay" ? "ArbiPay" : "DoverkaPay";
    const fromAmount = payment.exchange?.fromAmount || payment.fromAmount;
    const fromCurrency = payment.exchange?.fromCurrency || payment.fromCurrency;
    const toAmount = payment.exchange?.toAmount || payment.toAmount;
    const toCurrency = payment.exchange?.toCurrency || payment.toCurrency;
    const amount = `${fromAmount} ${fromCurrency}`;
    return this.telegramMessageService.renderTemplate(
      "PAYMENT_MANUAL_REVIEW_CONFIRMED_IN_CHAT",
      {
        provider: this.escapeTelegramHtml(provider),
        paymentId: this.escapeTelegramHtml(payment.externalId),
        amount: this.escapeTelegramHtml(amount),
        toAmount: this.escapeTelegramHtml(
          toAmount === undefined || toAmount === null
            ? "не указано"
            : String(toAmount),
        ),
        toCurrency: this.escapeTelegramHtml(toCurrency || "не указана"),
        expectedPayerName: this.escapeTelegramHtml(expectedPayerName),
        payerName: this.escapeTelegramHtml(payerName),
        payerPhone: this.escapeTelegramHtml(payerPhone),
      },
    );
  }

  private getManualReviewMessages(value: unknown): ManualReviewMessage[] {
    if (!Array.isArray(value)) return [];
    return value.filter(
      (item): item is ManualReviewMessage =>
        Boolean(item) &&
        typeof item === "object" &&
        typeof (item as ManualReviewMessage).chatId === "string" &&
        typeof (item as ManualReviewMessage).messageId === "number",
    );
  }

  private asObject(value: unknown): Record<string, unknown> | null {
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  }

  private getManualPaymentReviewCallbacks(value: unknown) {
    const payload = this.asObject(value);
    const data = this.asObject(payload?.data);
    return [
      this.asObject(payload?.latestCallback),
      this.asObject(payload?.previousCallback),
      this.asObject(payload?.callback),
      this.asObject(payload?.data),
      this.asObject(payload?.response),
      this.asObject(payload?.payment),
      this.asObject(payload?.order),
      this.asObject(data?.payment),
      this.asObject(data?.order),
      payload,
    ].filter((callback): callback is Record<string, unknown> =>
      Boolean(callback),
    );
  }

  private getManualPaymentReviewCallback(
    value: unknown,
    provider?: string | null,
  ) {
    const callbacks = this.getManualPaymentReviewCallbacks(value);
    return (
      callbacks.find((callback) =>
        this.hasManualPaymentReviewBankIdentity(provider || null, callback),
      ) ||
      callbacks[0] ||
      null
    );
  }

  private getExternalPaymentPayerName(value: unknown) {
    const callback = this.getManualPaymentReviewCallback(value);
    return (
      this.firstString(callback, ["payer_name", "declared_name"]) ||
      this.firstString(this.asObject(callback?.payer), [
        "declared_name",
        "provider_name",
        "name",
      ])
    );
  }

  private hasManualPaymentReviewBankIdentity(
    provider: string | null,
    payload: unknown,
  ) {
    return this.getManualPaymentReviewCallbacks(payload).some((callback) => {
      if (provider === "arbipay") {
        return Boolean(
          this.firstString(callback, ["payer_name", "declared_name"]) ||
            this.firstString(this.asObject(callback.payer), [
              "declared_name",
              "provider_name",
              "name",
            ]),
        );
      }
      return Boolean(
        this.firstString(callback, ["payer_name"]) ||
          this.firstString(this.asObject(callback.payer), ["name"]),
      );
    });
  }

  private firstString(object: Record<string, unknown> | null, paths: string[]) {
    for (const path of paths) {
      const value = path.split(".").reduce<unknown>((current, key) => {
        return this.asObject(current)?.[key];
      }, object);
      if (typeof value === "string" && value.trim()) return value.trim();
    }
    return undefined;
  }

  private escapeTelegramHtml(value: string) {
    return value
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  }

  private formatAmount(value: number) {
    return Number(value || 0).toFixed(2);
  }

  /**
   * QR exchanges are routed to the channel configured for the manager who
   * created the exchange.
   */
  private async getBotExchangeRoute(exchange: Exchange) {
    if (!exchange.telegramBotId || !exchange.notificationChatId) {
      return null;
    }
    const [config, creatorStaff] = await Promise.all([
      this.prisma.telegramBot.findUnique({
        where: { id: exchange.telegramBotId },
        select: { botToken: true, botUsername: true },
      }),
      exchange.qrBotCreatorTelegramId || !exchange.qrBotStaffId
        ? Promise.resolve(null)
        : this.prisma.qrBotStaff.findUnique({
            where: { id: exchange.qrBotStaffId },
            select: { telegramId: true },
          }),
    ]);
    if (!config) {
      console.error("[notification] exchange Telegram bot was deleted", {
        exchangeId: exchange.id,
        telegramBotId: exchange.telegramBotId,
      });
      return null;
    }
    return {
      bot: new Telegraf(this.secretCrypto.decrypt(config.botToken)!),
      botUsername: config.botUsername,
      chatId: exchange.notificationChatId,
      threadId: exchange.notificationThreadId || undefined,
      exchangeId: exchange.id,
      creatorTelegramId:
        exchange.qrBotCreatorTelegramId ||
        creatorStaff?.telegramId ||
        undefined,
    };
  }

  private async sendBotExchangeTopic(
    route: Awaited<ReturnType<NotificationService["getBotExchangeRoute"]>> & {},
    message: string,
    keyboard?: InlineKeyboardButton[][],
  ) {
    const replyMarkup = keyboard?.length
      ? Markup.inlineKeyboard(keyboard).reply_markup
      : Markup.removeKeyboard().reply_markup;
    return route.bot.telegram.sendMessage(route.chatId, message, {
      ...(route.threadId ? { message_thread_id: route.threadId } : {}),
      parse_mode: "HTML",
      reply_markup: replyMarkup,
    });
  }

  private async sendBotExchangeCreator(
    route: Awaited<ReturnType<NotificationService["getBotExchangeRoute"]>> & {},
    message: string,
    keyboard?: InlineKeyboardButton[][],
  ) {
    if (!route.creatorTelegramId) return null;
    return route.bot.telegram.sendMessage(route.creatorTelegramId, message, {
      parse_mode: "HTML",
      ...(keyboard?.length
        ? { reply_markup: Markup.inlineKeyboard(keyboard).reply_markup }
        : {}),
    });
  }

  async exchangePaymentCreated(
    exchange: Exchange,
    payment: Payment,
    details?: {
      paymentCurrency?: string;
      paymentUrl?: string;
      qrUrl?: string;
      qrCookie?: string;
    },
  ) {
    await this.sendQrImage(
      exchange.userId,
      details?.qrUrl || payment.qrUrl,
      details?.qrCookie,
      {
        caption: (language) =>
          this.buildQrPaymentCaption(exchange, payment, details, language),
      },
    );
    await this.saveQrImageToSupportChat(exchange, payment, details).catch(
      (error) => {
        console.error("[notification] failed to save QR to support chat", {
          exchangeId: exchange.id,
          paymentId: payment.id,
          message: error instanceof Error ? error.message : String(error),
        });
      },
    );
  }

  private removeEmptyQrLine(message: string) {
    return message
      .split("\n")
      .filter((line) => !/^\s*QR\s*:\s*$/i.test(line))
      .join("\n")
      .trimEnd();
  }

  private async buildQrPaymentText(
    exchange: Exchange,
    payment: Payment,
    details?: {
      paymentCurrency?: string;
      paymentUrl?: string;
    },
    language?: string,
  ) {
    return this.removeEmptyQrLine(
      await this.telegramMessageService.exchangePaymentCreated(
        {
          exchangeId: exchange.id,
          externalId: exchange.externalId,
          fromAmount: exchange.fromAmount,
          fromCurrency: exchange.fromCurrency,
          toAmount: exchange.toAmount,
          toCurrency: exchange.toCurrency,
          paymentCurrency: details?.paymentCurrency || payment.fromCurrency,
          paymentUrl: details?.paymentUrl || payment.paymentUrl,
        },
        language,
      ),
    );
  }

  private async buildQrPaymentCaption(
    exchange: Exchange,
    payment: Payment,
    details?: {
      paymentCurrency?: string;
      paymentUrl?: string;
    },
    language?: string,
  ) {
    const [paymentText, qrCaption] = await Promise.all([
      this.buildQrPaymentText(exchange, payment, details, language),
      this.telegramMessageService.qrPaymentCaption(language),
    ]);

    return this.truncateTelegramCaption(
      [paymentText, qrCaption].filter(Boolean).join("\n\n"),
    );
  }

  private truncateTelegramCaption(value: string) {
    return value.length > 1024 ? value.slice(0, 1020) + "..." : value;
  }

  private async saveQrImageToSupportChat(
    exchange: Exchange,
    payment: Payment,
    details?: {
      paymentUrl?: string;
      qrUrl?: string;
    },
  ) {
    const user = await this.prisma.user.findUnique({
      where: { id: exchange.userId },
      select: { id: true, telegramId: true },
    });

    if (!user?.telegramId) {
      return;
    }

    const qrImageUrl = this.getSupportChatQrImageUrl(
      details?.qrUrl || payment.qrUrl,
      payment,
    );

    if (!qrImageUrl) {
      return;
    }

    const paymentUrl = details?.paymentUrl || payment.paymentUrl;
    const paymentText = await this.buildQrPaymentText(exchange, payment, {
      paymentCurrency: payment.fromCurrency,
      paymentUrl: paymentUrl || undefined,
    });
    const text = [paymentText, qrImageUrl].filter(Boolean).join("\n");
    const existing = await this.prisma.supportMessage.findFirst({
      where: {
        userId: user.id,
        transactionId: exchange.id,
        source: SUPPORT_MESSAGE_SOURCE.ADMIN,
        text,
      },
      select: { id: true },
    });

    if (existing) {
      return;
    }

    const topic = await this.prisma.userSupportTopic.findFirst({
      where: { userId: user.id },
      orderBy: { createdAt: "desc" },
      select: { adminChatId: true, messageThreadId: true },
    });
    const message = await this.prisma.supportMessage.create({
      data: {
        userId: user.id,
        telegramId: user.telegramId,
        text,
        source: SUPPORT_MESSAGE_SOURCE.ADMIN,
        transactionId: exchange.id,
        adminChatId: topic?.adminChatId,
        messageThreadId: topic?.messageThreadId,
      },
    });

    this.supportChatGateway.emitSupportMessage(user.id, message);
  }

  private getSupportChatQrImageUrl(
    qrUrl: string | null | undefined,
    payment: Payment,
  ) {
    if (qrUrl && /^https?:\/\//i.test(qrUrl)) {
      return qrUrl;
    }

    const payload =
      payment.providerPayload &&
      typeof payment.providerPayload === "object" &&
      !Array.isArray(payment.providerPayload)
        ? (payment.providerPayload as Record<string, unknown>)
        : {};
    const qrPayload =
      typeof payload.qrPayload === "string" ? payload.qrPayload : "";

    if (!qrPayload) {
      return "";
    }

    return `https://api.qrserver.com/v1/create-qr-code/?size=480x480&data=${encodeURIComponent(
      qrPayload,
    )}`;
  }

  async exchangeCreated(
    exchange: Exchange,
    payment: Payment,
    user: User,
    details?: { paymentCurrency?: string; receiveMethodId?: string | null },
  ) {
    const workingHours = await this.getExchangeWorkingHours();
    const isOffHours = !this.isBusinessTime(
      workingHours.workStart,
      workingHours.workEnd,
      workingHours.workTimeZone,
    );
    const payoutMethod = await this.getExchangePayoutMethodTitle(
      exchange,
      details?.receiveMethodId,
    );

    const baseMessageAdmin =
      await this.telegramMessageService.exchangeCreatedAdmin({
        exchangeId: exchange.id,
        externalId: exchange.externalId,
        fromAmount: exchange.fromAmount,
        fromCurrency: exchange.fromCurrency,
        toAmount: exchange.toAmount,
        toCurrency: exchange.toCurrency,
        rate: exchange.rate,
        paymentCurrency: details?.paymentCurrency || payment.fromCurrency,
        paymentMethod: payment.paymentMethod,
        payoutMethod,
        wallet: exchange.wallet,
        status: exchange.statusExchange,
        user,
      });
    const messageAdmin =
      baseMessageAdmin +
      (isOffHours
        ? await this.telegramMessageService.renderTemplate(
            "SUPPORT_ADMIN_OFFHOURS_EXCHANGE_NOTICE",
            workingHours,
          )
        : "");
    const topicKeyboard = await this.telegramButtonService.adminExchangeActions(
      undefined,
      user.id,
      "exchange",
    );

    await this.sendExchangeCreatedMessageToUser(
      exchange,
      user,
      isOffHours ? workingHours : undefined,
    );

    await this.createUserSupportTopic(user, messageAdmin, topicKeyboard).catch(
      (error) => {
        console.error(
          "[notification] failed to create exchange support topic",
          {
            exchangeId: exchange.id,
            userId: user.id,
            message: error instanceof Error ? error.message : String(error),
          },
        );
      },
    );
  }

  private async getExchangePayoutMethodTitle(
    exchange: Exchange,
    selectedReceiveMethodId?: string | null,
  ) {
    const explicitMethodId = selectedReceiveMethodId?.trim();

    if (explicitMethodId) {
      return this.getReceiveMethodTitle(explicitMethodId);
    }

    if (!exchange.rateId) {
      return null;
    }

    const rate = await this.prisma.currencyRate.findUnique({
      where: { id: exchange.rateId },
      select: { receiveMethodId: true },
    });

    if (!rate?.receiveMethodId) {
      return null;
    }

    return this.getReceiveMethodTitle(rate.receiveMethodId);
  }

  private async getReceiveMethodTitle(methodId: string) {
    const method = await this.prisma.exchangeMethod.findUnique({
      where: { id: methodId },
      select: { title: true },
    });

    return method?.title || methodId;
  }

  async transactionCreated(transaction: Transaction, user: User) {
    const workingHoursStatus = await this.getWorkingHoursStatus(
      user.telegramLanguage,
    );
    const baseMessageAdmin =
      await this.telegramMessageService.transactionCreatedAdmin({
        transactionId: transaction.id,
        amount: transaction.amount,
        currencyFrom: transaction.currency_from,
        currencyTo: transaction.currency_to,
        commission: transaction.commission,
        walletFrom: transaction.wallet_from,
        walletTo: transaction.wallet_to,
        addressTo: transaction.address_to,
        status: transaction.status,
        user,
      });
    const messageAdmin =
      baseMessageAdmin +
      (workingHoursStatus.isOffHours
        ? await this.telegramMessageService.renderTemplate(
            "SUPPORT_ADMIN_OFFHOURS_TRANSACTION_NOTICE",
            {
              workStart: workingHoursStatus.workStart,
              workEnd: workingHoursStatus.workEnd,
              workTimeZone: workingHoursStatus.workTimeZone,
            },
          )
        : "");
    const topicKeyboard = await this.telegramButtonService.adminExchangeActions(
      undefined,
      user.id,
      "transactions",
    );

    await this.sendTransactionCreatedMessageToUser(
      transaction,
      user,
      workingHoursStatus.isOffHours ? workingHoursStatus : undefined,
    );

    await this.createTransactionSupportTopic(
      user,
      messageAdmin,
      topicKeyboard,
    ).catch((error) => {
      console.error(
        "[notification] failed to create transaction support topic",
        {
          transactionId: transaction.id,
          userId: user.id,
          message: error instanceof Error ? error.message : String(error),
        },
      );
    });
  }

  private async sendExchangeCreatedMessageToUser(
    exchange: Exchange,
    user: User,
    offHours?: { workStart: string; workEnd: string; workTimeZone: string },
  ) {
    if (!user.telegramId) {
      console.error("[notification] exchange user has no telegramId", {
        exchangeId: exchange.id,
        userId: user.id,
      });
      return;
    }

    const language = user.telegramLanguage || "ru";
    const [message, button] = await Promise.all([
      offHours
        ? this.telegramMessageService.exchangeCreatedUserOffHours(
            {
              exchangeId: exchange.id,
              fromAmount: exchange.fromAmount,
              fromCurrency: exchange.fromCurrency,
              toAmount: exchange.toAmount,
              toCurrency: exchange.toCurrency,
              status: exchange.statusExchange,
              ...offHours,
            },
            language,
          )
        : this.telegramMessageService.exchangeCreatedUser(
            {
              exchangeId: exchange.id,
              fromAmount: exchange.fromAmount,
              fromCurrency: exchange.fromCurrency,
              toAmount: exchange.toAmount,
              toCurrency: exchange.toCurrency,
              rate: exchange.rate,
              status: exchange.statusExchange,
            },
            language,
          ),
      this.telegramButtonService.goToAppHistory(language),
    ]);

    await this.sendTelegramMessageToUser(user, message, button, {
      exchangeId: exchange.id,
    });
  }

  private async sendTransactionCreatedMessageToUser(
    transaction: Transaction,
    user: User,
    offHours?: { workStart: string; workEnd: string; workTimeZone: string },
  ) {
    if (!user.telegramId) {
      console.error("[notification] transaction user has no telegramId", {
        transactionId: transaction.id,
        userId: user.id,
      });
      return;
    }

    const language = user.telegramLanguage || "ru";
    const [message, button] = await Promise.all([
      offHours
        ? this.telegramMessageService.transactionCreatedUserOffHours(
            {
              transactionId: transaction.id,
              amount: transaction.amount,
              currencyFrom: transaction.currency_from,
              currencyTo: transaction.currency_to,
              status: transaction.status,
              ...offHours,
            },
            language,
          )
        : this.telegramMessageService.transactionCreatedUser(
            {
              transactionId: transaction.id,
              amount: transaction.amount,
              currencyFrom: transaction.currency_from,
              currencyTo: transaction.currency_to,
              status: transaction.status,
            },
            language,
          ),
      this.telegramButtonService.goToAppHistory(language),
    ]);

    await this.sendTelegramMessageToUser(user, message, button, {
      transactionId: transaction.id,
    });
  }

  private async sendTelegramMessageToUser(
    user: User,
    message: string,
    button: Awaited<ReturnType<TelegramButtonService["goToAppHistory"]>>,
    meta: Record<string, string>,
  ) {
    if (!user.telegramId) {
      return;
    }

    try {
      await this.telegram.sendMessageUser(user.telegramId, message, button);
    } catch (error) {
      console.error("[notification] failed to send created request to user", {
        ...meta,
        userId: user.id,
        telegramId: user.telegramId,
        message: error instanceof Error ? error.message : String(error),
      });
    }

    try {
      await this.saveUserSupportMessages([user], () => message);
    } catch (error) {
      console.error("[notification] failed to save user mini app message", {
        ...meta,
        userId: user.id,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  async updatePayout(
    amount: number,
    payout: Payout,
    options?: { telegramIds?: string[]; userIds?: string[] },
  ) {
    const message = await this.telegramMessageService.updateUserMessagePayout(
      `${amount} ${payout.toCurrency}`,
      payout.statusPayout,
    );
    await this.sendMessages({
      messageAdmin: message,
      messageUser: (language) =>
        this.telegramMessageService.updateUserMessagePayout(
          `${amount} ${payout.toCurrency}`,
          payout.statusPayout,
          language,
        ),
      buttonAdmin: await this.telegramButtonService.goToAdmin(),
      buttonUser: (language) =>
        this.telegramButtonService.goToAppHistory(language),
      telegramIds: options?.telegramIds,
      userIds: options?.userIds,
    });
  }

  async referralPayment(amount: number, user: User) {
    await this.sendMessages({
      messageUser: (language) =>
        this.telegramMessageService.messageReferralPayment(
          amount,
          user.balance,
          language,
        ),
      buttonUser: (language) =>
        this.telegramButtonService.goToAppReferral(language),
      userIds: [user.id],
    });
  }

  async verifyStatus(
    status: START_VERIFY,
    user: User,
    options?: { telegramIds?: string[]; userIds?: string[] },
  ) {
    const adminTelegramIds = await this.getVerificationAdminTelegramIds();
    await this.sendMessages({
      messageAdmin:
        await this.telegramMessageService.updateAdminMessageVerification(
          status,
          user,
        ),
      messageUser: (language) =>
        this.telegramMessageService.updateUserMessageVerification(
          status,
          language,
        ),
      buttonAdmin: await this.telegramButtonService.goToAdmin(),
      buttonUser: (language) =>
        this.telegramButtonService.goToAppProfile(language),
      telegramIds: options?.telegramIds,
      userIds: options?.userIds,
      adminTelegramIds,
    });
  }

  private async getVerificationAdminTelegramIds() {
    const admins = await this.prisma.admin.findMany({
      where: {
        telegramId: { not: null },
        role: { in: ["ADMIN", "SUPER_ADMIN"] },
      },
      select: { telegramId: true },
    });
    return admins
      .map((admin) => admin.telegramId)
      .filter((id): id is string => Boolean(id));
  }

  async withdrawalRequest(
    amount: number,
    options?: { telegramIds?: string[]; userIds?: string[] },
  ) {
    await this.sendMessages({
      messageAdmin: await this.telegramMessageService.createWithdraw(amount),
      messageUser: (language) =>
        this.telegramMessageService.createWithdrawUser(amount, language),
      buttonAdmin: await this.telegramButtonService.goToAdmin(),
      buttonUser: (language) => this.telegramButtonService.goToApp(language),
      telegramIds: options?.telegramIds,
      userIds: options?.userIds,
    });
  }

  async withdrawalCanceled(
    amount: number,
    options?: { telegramIds?: string[]; userIds?: string[] },
  ) {
    await this.sendMessages({
      messageUser: (language) =>
        this.telegramMessageService.canceledWithdraw(amount, language),
      buttonUser: (language) => this.telegramButtonService.goToApp(language),
      telegramIds: options?.telegramIds,
      userIds: options?.userIds,
    });
  }

  async withdrawalStatusChanged(
    withdraw: {
      amount: number;
      status: STATUS_EXCHANGE;
      wallet_to: string;
      user: User;
    },
    report?: Buffer,
  ) {
    const [adminIds, userMessage] = await Promise.all([
      this.getWithdrawalAdminTelegramIds(),
      this.telegramMessageService.withdrawStatusUser(
        withdraw.amount,
        withdraw.status,
        withdraw.wallet_to,
        withdraw.user.telegramLanguage,
      ),
    ]);
    const adminMessage = await this.telegramMessageService.withdrawStatusAdmin(
      withdraw.amount,
      withdraw.status,
      withdraw.wallet_to,
    );
    if (withdraw.user.telegramId) {
      await this.telegram
        .sendMessageUser(withdraw.user.telegramId, userMessage)
        .catch((error) =>
          console.error("[notification] failed to send withdrawal status", {
            userId: withdraw.user.id,
            error: error instanceof Error ? error.message : String(error),
          }),
        );
    }
    for (const adminId of adminIds) {
      await this.telegram
        .sendMessageUser(adminId, adminMessage)
        .catch((error) =>
          console.error("[notification] failed to send withdrawal status", {
            adminId,
            error: error instanceof Error ? error.message : String(error),
          }),
        );
      if (report) {
        const caption = await this.telegramMessageService.withdrawExportCaption(
          withdraw.amount,
          withdraw.status,
        );
        await this.telegram
          .sendDocumentUser(
            adminId,
            {
              buffer: report,
              filename: `user-referrals-${withdraw.user.id}.xlsx`,
            },
            caption,
          )
          .catch((error) =>
            console.error("[notification] failed to send withdrawal report", {
              adminId,
              error: error instanceof Error ? error.message : String(error),
            }),
          );
      }
    }
  }

  private async getWithdrawalAdminTelegramIds() {
    const admins = await this.prisma.admin.findMany({
      where: {
        telegramId: { not: null },
        role: { in: ["ADMIN", "SUPER_ADMIN"] },
      },
      select: { telegramId: true },
    });
    return [
      this.superAdminTelegramID,
      ...admins
        .map((admin) => admin.telegramId)
        .filter((id): id is string => Boolean(id)),
    ].filter(
      (id, index, values): id is string =>
        Boolean(id) && values.indexOf(id) === index,
    );
  }

  async inviteReferral(options?: {
    telegramIds?: string[];
    userIds?: string[];
  }) {
    await this.sendMessages({
      messageUser: (language) => this.telegramMessageService.inviter(language),
      buttonUser: (language) => this.telegramButtonService.goToApp(language),
      telegramIds: options?.telegramIds,
      userIds: options?.userIds,
    });
  }

  private async sendMessages({
    messageAdmin,
    messageUser,
    buttonAdmin,
    buttonUser,
    telegramIds,
    userIds,
    adminTelegramIds,
  }: SendMessagesDto) {
    const users = userIds?.length
      ? await this.prisma.user.findMany({
          where: {
            id: { in: userIds },
          },
          select: {
            id: true,
            telegramId: true,
            telegramLanguage: true,
          },
        })
      : [];

    const telegramIdsFromUsers = users
      .map((user) => user.telegramId)
      .filter((id): id is string => Boolean(id));

    const userRecipients = [
      ...(telegramIds || []),
      ...telegramIdsFromUsers,
    ].filter(
      (id, index, self): id is string =>
        id !== undefined && self.indexOf(id) === index,
    );
    const adminRecipients = [
      this.superAdminTelegramID,
      ...(adminTelegramIds || []),
    ].filter(
      (id, index, self): id is string =>
        id !== undefined &&
        !userRecipients.includes(id) &&
        self.indexOf(id) === index,
    );
    const languageByTelegramId = new Map(
      users
        .filter((user) => user.telegramId)
        .map((user) => [user.telegramId!, user.telegramLanguage]),
    );

    for (const telegramId of userRecipients) {
      const language = languageByTelegramId.get(telegramId) || "ru";
      const message = await this.resolveLocalizedValue(messageUser, language);
      const button = await this.resolveLocalizedValue(buttonUser, language);

      try {
        if (message && message !== "") {
          await this.telegram.sendMessageUser(telegramId, message, button);
        }
      } catch (error) {
        console.error("[notification] failed to send user telegram message", {
          telegramId,
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }

    for (const telegramId of adminRecipients) {
      try {
        if (messageAdmin && messageAdmin !== "") {
          await this.telegram.sendMessageUser(
            telegramId,
            messageAdmin,
            buttonAdmin,
          );
        }
      } catch (error) {
        console.error("[notification] failed to send admin telegram message", {
          telegramId,
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }

    await this.saveUserSupportMessages(users, messageUser);
  }

  private async resolveLocalizedValue<T>(
    value: T | ((language?: string) => T | Promise<T>) | undefined,
    language?: string,
  ) {
    return typeof value === "function"
      ? await (value as (language?: string) => T | Promise<T>)(language)
      : value;
  }

  private async saveUserSupportMessages(
    users: Array<{
      id: string;
      telegramId: string | null;
      telegramLanguage: string;
    }>,
    messageUser?: SendMessagesDto["messageUser"],
  ) {
    if (!messageUser || users.length === 0) {
      return;
    }

    for (const user of users) {
      if (!user.telegramId) {
        continue;
      }

      const text = await this.resolveLocalizedValue(
        messageUser,
        user.telegramLanguage,
      );

      if (!text) {
        continue;
      }

      const topic = await this.getLatestSupportTopic(user.id);
      const message = await this.prisma.supportMessage.create({
        data: {
          userId: user.id,
          telegramId: user.telegramId,
          text: this.stripHtml(text),
          source: SUPPORT_MESSAGE_SOURCE.ADMIN,
          adminChatId: topic?.adminChatId,
          messageThreadId: topic?.messageThreadId,
        },
      });

      this.supportChatGateway.emitSupportMessage(user.id, message);
    }
  }

  private async getLatestSupportTopic(userId: string) {
    const adminChatId = process.env.TELEGRAM_ADMIN_CHAT_ID
      ? this.telegram.normalizeTelegramGroupChatId(
          process.env.TELEGRAM_ADMIN_CHAT_ID!,
        )
      : undefined;

    if (!adminChatId) {
      return null;
    }

    return this.prisma.userSupportTopic.findFirst({
      where: {
        adminChatId,
        userId,
      },
      orderBy: { createdAt: "desc" },
    });
  }

  async sendQrImage(
    userId: string,
    qrUrl?: string | null,
    qrCookie?: string,
    options?: {
      caption?: string | ((language?: string) => string | Promise<string>);
    },
  ) {
    if (!qrUrl) {
      throw new Error("QR URL is missing");
    }

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { telegramId: true, telegramLanguage: true },
    });
    const caption =
      (await this.resolveLocalizedValue(
        options?.caption,
        user?.telegramLanguage,
      )) ||
      (await this.telegramMessageService.qrPaymentCaption(
        user?.telegramLanguage,
      ));
    const keyboard = await this.telegramButtonService.goToAppHistory(
      user?.telegramLanguage,
    );
    const recipients = [user?.telegramId].filter(
      (id, index, self): id is string =>
        Boolean(id) && self.indexOf(id) === index,
    );

    if (recipients.length === 0) {
      throw new Error("User Telegram ID is missing");
    }

    const qrImage = await this.qrImages.resolveImage(qrUrl, {
      cookie: qrCookie,
    });

    await Promise.all(
      recipients.map((telegramId) =>
        this.telegram.sendPhotoBufferUser(
          telegramId,
          {
            buffer: qrImage.buffer,
            filename: this.getQrImageFilename(qrImage.contentType),
          },
          caption,
          keyboard,
        ),
      ),
    );
  }

  private getQrImageFilename(contentType: string) {
    const extension = contentType.split("/", 2)[1]?.replace(/[^a-z0-9]/gi, "");

    return `payment-qr.${extension || "png"}`;
  }

  private async createTransactionSupportTopic(
    user: User,
    messageAdmin: string,
    keyboard?: Parameters<TelegramService["sendMessageToThread"]>[3],
  ) {
    await this.createUserSupportTopic(user, messageAdmin, keyboard);
  }

  private async createUserSupportTopic(
    user: User,
    messageAdmin: string,
    keyboard?: Parameters<TelegramService["sendMessageToThread"]>[3],
  ) {
    const adminChatId = process.env.TELEGRAM_ADMIN_CHAT_ID
      ? this.telegram.normalizeTelegramGroupChatId(
          process.env.TELEGRAM_ADMIN_CHAT_ID,
        )
      : undefined;

    if (!adminChatId || !user.telegramId) {
      return;
    }

    const existingTopic = await this.prisma.userSupportTopic.findUnique({
      where: {
        adminChatId_userId: {
          adminChatId,
          userId: user.id,
        },
      },
    });

    if (existingTopic) {
      try {
        await this.telegram.sendMessageToThread(
          adminChatId,
          existingTopic.messageThreadId,
          messageAdmin,
          keyboard,
        );
        return;
      } catch (error) {
        console.error("[notification] existing support topic is unavailable", {
          adminChatId,
          userId: user.id,
          messageThreadId: existingTopic.messageThreadId,
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }

    const topic = await this.telegram.createForumTopic(
      adminChatId,
      this.formatTopicName(user),
    );

    const messageThreadId = (topic as any).message_thread_id;

    if (!messageThreadId) {
      return;
    }

    await this.prisma.userSupportTopic.upsert({
      where: {
        adminChatId_userId: {
          adminChatId,
          userId: user.id,
        },
      },
      create: {
        userId: user.id,
        telegramId: user.telegramId,
        adminChatId,
        messageThreadId,
      },
      update: {
        telegramId: user.telegramId,
        messageThreadId,
      },
    });

    await this.telegram.sendMessageToThread(
      adminChatId,
      messageThreadId,
      [
        messageAdmin,
        await this.telegramMessageService.renderTemplate(
          "SUPPORT_TOPIC_REPLY_HINT",
        ),
      ].join("\n\n"),
      keyboard,
    );
  }

  private async buildShortOrderNumber(exchange: Exchange, user: User) {
    const createdAt = exchange.createdAt;
    const startOfDay = new Date(
      Date.UTC(
        createdAt.getUTCFullYear(),
        createdAt.getUTCMonth(),
        createdAt.getUTCDate(),
      ),
    );
    const endOfDay = new Date(startOfDay);
    endOfDay.setUTCDate(endOfDay.getUTCDate() + 1);
    const sequence = await this.prisma.exchange.count({
      where: {
        userId: exchange.userId,
        createdAt: { gte: startOfDay, lt: endOfDay, lte: createdAt },
      },
    });
    const date =
      String(createdAt.getUTCFullYear()) +
      String(createdAt.getUTCMonth() + 1).padStart(2, "0") +
      String(createdAt.getUTCDate()).padStart(2, "0");
    const loginSource = user.username || user.telegramId || user.id;
    const loginDigit = loginSource.match(/\d/g)?.at(-1) || "0";

    return date + "-" + loginDigit + "-" + Math.max(sequence, 1);
  }

  private formatTopicName(user: User) {
    const fullName = [user.firstName, user.lastName].filter(Boolean).join(" ");
    const fallback = user.username
      ? `@${user.username}`
      : user.telegramId || user.id;

    return (fullName || fallback).slice(0, 128);
  }

  private shouldShowUsdtWallet(exchange: Exchange) {
    return ![exchange.fromCurrency, exchange.toCurrency].some(
      (currency) => currency.trim().toUpperCase() === "RUB",
    );
  }

  async getWorkingHoursStatus(language?: string) {
    const workingHours = await this.getExchangeWorkingHours();
    const isOffHours = !this.isBusinessTime(
      workingHours.workStart,
      workingHours.workEnd,
      workingHours.workTimeZone,
    );

    return {
      ...workingHours,
      isOffHours,
      message: isOffHours
        ? await this.telegramMessageService.renderTemplate(
            "SUPPORT_WORKING_HOURS_OFFLINE",
            workingHours,
            language,
          )
        : null,
    };
  }

  private async getExchangeWorkingHours() {
    const config = await this.prisma.diditConfig.findUnique({
      where: { id: "default" },
      select: {
        exchangeWorkStartTime: true,
        exchangeWorkEndTime: true,
        exchangeWorkTimeZone: true,
      },
    });

    return {
      workStart: config?.exchangeWorkStartTime || "10:00",
      workEnd: config?.exchangeWorkEndTime || "23:30",
      workTimeZone: config?.exchangeWorkTimeZone || "UTC+7",
    };
  }

  private isBusinessTime(start: string, end: string, timeZone: string) {
    const offset = this.parseUtcOffset(timeZone);
    const now = new Date(Date.now() + offset * 60 * 60 * 1000);
    const minutesNow = now.getUTCHours() * 60 + now.getUTCMinutes();
    const startMinutes = this.parseTimeMinutes(start);
    const endMinutes = this.parseTimeMinutes(end);

    if (startMinutes === null || endMinutes === null) {
      return true;
    }

    if (startMinutes <= endMinutes) {
      return minutesNow >= startMinutes && minutesNow <= endMinutes;
    }

    return minutesNow >= startMinutes || minutesNow <= endMinutes;
  }

  private parseTimeMinutes(value: string) {
    const [hoursText, minutesText] = value.split(":");
    const hours = Number(hoursText);
    const minutes = Number(minutesText);

    if (
      !Number.isInteger(hours) ||
      !Number.isInteger(minutes) ||
      hours < 0 ||
      hours > 23 ||
      minutes < 0 ||
      minutes > 59
    ) {
      return null;
    }

    return hours * 60 + minutes;
  }

  private parseUtcOffset(value: string) {
    const normalized = value.replace("UTC", "");
    const offset = Number(normalized);

    return Number.isFinite(offset) ? offset : 7;
  }

  private stripHtml(value: string) {
    return value
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/p>/gi, "\n")
      .replace(/<[^>]+>/g, "")
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .trim();
  }
}
