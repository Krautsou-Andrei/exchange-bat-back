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

@Injectable()
export class NotificationService {
  private superAdminTelegramID = process.env.SUPER_ADMIN_TELEGRAM_ID;
  constructor(
    private readonly prisma: PrismaService,
    private readonly telegram: TelegramService,
    private readonly telegramMessageService: TelegramMessageService,
    private readonly telegramButtonService: TelegramButtonService,
  ) {}

  async errorApp(errorText: string) {
    this.sendMessages({
      messageAdmin: await this.telegramMessageService.errorMessage(),
    });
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
    this.sendMessages({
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
    options?: { telegramIds?: string[]; userIds?: string[] },
  ) {
    const message = await this.telegramMessageService.updateUserMessagePayment(
      `${payment?.exchange?.fromAmount || payment.fromAmount} ${payment?.exchange?.fromCurrency || payment.fromCurrency}`,
      status,
    );

    this.sendMessages({
      messageAdmin: message,
      messageUser: (language) =>
        this.telegramMessageService.updateUserMessagePayment(
          `${payment?.exchange?.fromAmount || payment.fromAmount} ${payment?.exchange?.fromCurrency || payment.fromCurrency}`,
          status,
          language,
        ),
      buttonAdmin: await this.telegramButtonService.goToAdmin(),
      buttonUser: (language) =>
        this.telegramButtonService.goToAppHistory(language),
      telegramIds: options?.telegramIds,
      userIds: options?.userIds,
    });
  }

  async exchangePaymentCreated(
    exchange: Exchange,
    payment: Payment,
    details?: {
      paymentCurrency?: string;
      paymentUrl?: string;
      qrUrl?: string;
      walletAddress?: string;
    },
  ) {
    const message = await this.telegramMessageService.exchangePaymentCreated({
      exchangeId: exchange.id,
      externalId: exchange.externalId,
      fromAmount: exchange.fromAmount,
      fromCurrency: exchange.fromCurrency,
      toAmount: exchange.toAmount,
      toCurrency: exchange.toCurrency,
      paymentCurrency: details?.paymentCurrency || payment.fromCurrency,
      paymentUrl: details?.paymentUrl || payment.paymentUrl,
      qrUrl: details?.qrUrl || payment.qrUrl,
      walletAddress: details?.walletAddress || payment.walletAddress,
    });

    this.sendMessages({
      messageAdmin: message,
      messageUser: (language) =>
        this.telegramMessageService.exchangePaymentCreated(
          {
            exchangeId: exchange.id,
            externalId: exchange.externalId,
            fromAmount: exchange.fromAmount,
            fromCurrency: exchange.fromCurrency,
            toAmount: exchange.toAmount,
            toCurrency: exchange.toCurrency,
            paymentCurrency: details?.paymentCurrency || payment.fromCurrency,
            paymentUrl: details?.paymentUrl || payment.paymentUrl,
            qrUrl: details?.qrUrl || payment.qrUrl,
            walletAddress: details?.walletAddress || payment.walletAddress,
          },
          language,
        ),
      buttonAdmin: await this.telegramButtonService.goToAdmin(),
      buttonUser: (language) =>
        this.telegramButtonService.goToAppHistory(language),
      userIds: [exchange.userId],
    });
  }

  async transactionCreated(transaction: Transaction, user: User) {
    const messageAdmin = this.formatTransactionCreatedAdmin(transaction, user);

    await this.createTransactionSupportTopic(transaction, user, messageAdmin);

    this.sendMessages({
      messageAdmin,
      messageUser: (language) =>
        this.formatTransactionCreatedUser(transaction, language),
      buttonAdmin: await this.telegramButtonService.goToAdmin(),
      buttonUser: (language) =>
        this.telegramButtonService.goToAppHistory(language),
      userIds: [transaction.userId],
    });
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
    this.sendMessages({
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
    this.sendMessages({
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
    this.sendMessages({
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
    });
  }

  async withdrawalRequest(
    amount: number,
    options?: { telegramIds?: string[]; userIds?: string[] },
  ) {
    this.sendMessages({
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
    this.sendMessages({
      messageUser: (language) =>
        this.telegramMessageService.canceledWithdraw(amount, language),
      buttonUser: (language) => this.telegramButtonService.goToApp(language),
      telegramIds: options?.telegramIds,
      userIds: options?.userIds,
    });
  }

  async inviteReferral(options?: {
    telegramIds?: string[];
    userIds?: string[];
  }) {
    this.sendMessages({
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

    const telegramRecipients = [
      ...(telegramIds || []),
      ...telegramIdsFromUsers,
      this.superAdminTelegramID,
    ].filter(
      (id, index, self): id is string =>
        id !== undefined && self.indexOf(id) === index,
    );
    const languageByTelegramId = new Map(
      users
        .filter((user) => user.telegramId)
        .map((user) => [user.telegramId!, user.telegramLanguage]),
    );

    for (const telegramId of telegramRecipients) {
      const language = languageByTelegramId.get(telegramId) || "ru";
      const message =
        telegramId === this.superAdminTelegramID
          ? messageAdmin
          : await this.resolveLocalizedValue(messageUser, language);
      const button =
        telegramId === this.superAdminTelegramID
          ? buttonAdmin
          : await this.resolveLocalizedValue(buttonUser, language);

      try {
        if (message && message !== "") {
          await this.telegram.sendMessageUser(telegramId, message, button);
        }
      } catch (error) {
        console.log(
          `Ошибка отправки сообщения для пользователя: ${telegramId}`,
        );
        this.errorApp(
          `Ошибка отправки сообщения для пользователя: ${telegramId}`,
        );
      }
    }
  }

  private async resolveLocalizedValue<T>(
    value: T | ((language?: string) => T | Promise<T>) | undefined,
    language?: string,
  ) {
    return typeof value === "function"
      ? await (value as (language?: string) => T | Promise<T>)(language)
      : value;
  }

  private async createTransactionSupportTopic(
    transaction: Transaction,
    user: User,
    messageAdmin: string,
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
      await this.telegram.sendMessageToThread(
        adminChatId,
        existingTopic.messageThreadId,
        messageAdmin,
      );
      return;
    }

    try {
      const topic = await this.telegram.createForumTopic(
        adminChatId,
        this.formatTopicName(user),
      );

      const messageThreadId = (topic as any).message_thread_id;

      if (!messageThreadId) {
        return;
      }

      await this.prisma.userSupportTopic.create({
        data: {
          userId: transaction.userId,
          telegramId: user.telegramId,
          adminChatId,
          messageThreadId,
        },
      });

      await this.telegram.sendMessageToThread(
        adminChatId,
        messageThreadId,
        `${messageAdmin}\n\nОтветьте в этом топике, чтобы отправить сообщение пользователю через бота.`,
      );
    } catch (error) {
      console.error(
        `Failed to create transaction support topic for chat ${adminChatId}`,
        error,
      );
    }
  }

  private formatTopicName(user: User) {
    return (
      user.username ? `@${user.username}` : user.telegramId || user.id
    ).slice(0, 128);
  }

  private formatTransactionCreatedAdmin(transaction: Transaction, user: User) {
    return [
      "<b>Новый перевод</b>",
      `ID: <code>${this.escapeHtml(transaction.id)}</code>`,
      `Пользователь: ${this.escapeHtml(user.username ? `@${user.username}` : user.id)}`,
      `Telegram ID: ${this.escapeHtml(user.telegramId || "не привязан")}`,
      `Сумма: ${transaction.amount} ${this.escapeHtml(transaction.currency_from)} -> ${this.escapeHtml(transaction.currency_to)}`,
      `Комиссия: ${transaction.commission}`,
      `Кошелек отправителя: <code>${this.escapeHtml(transaction.wallet_from)}</code>`,
      `Кошелек получателя: <code>${this.escapeHtml(transaction.wallet_to)}</code>`,
      `Адрес получателя: <code>${this.escapeHtml(transaction.address_to)}</code>`,
      `Статус: ${this.escapeHtml(transaction.status)}`,
    ].join("\n");
  }

  private formatTransactionCreatedUser(
    transaction: Transaction,
    language?: string,
  ) {
    if (language === "en") {
      return [
        "<b>Your transaction has been created</b>",
        `ID: <code>${this.escapeHtml(transaction.id)}</code>`,
        `Amount: ${transaction.amount} ${this.escapeHtml(transaction.currency_from)} -> ${this.escapeHtml(transaction.currency_to)}`,
        `Status: ${this.escapeHtml(transaction.status)}`,
        "",
        "The administrator received your request and can message you here through the bot.",
      ].join("\n");
    }

    return [
      "<b>Ваш перевод создан</b>",
      `ID: <code>${this.escapeHtml(transaction.id)}</code>`,
      `Сумма: ${transaction.amount} ${this.escapeHtml(transaction.currency_from)} -> ${this.escapeHtml(transaction.currency_to)}`,
      `Статус: ${this.escapeHtml(transaction.status)}`,
      "",
      "Администратор получил заявку и сможет написать вам здесь через бота.",
    ].join("\n");
  }

  private escapeHtml(value: string) {
    return value
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  }
}
