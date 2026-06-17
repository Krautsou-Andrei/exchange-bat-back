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

@Injectable()
export class NotificationService {
  private superAdminTelegramID = process.env.SUPER_ADMIN_TELEGRAM_ID;
  constructor(
    private readonly prisma: PrismaService,
    private readonly telegram: TelegramService,
    private readonly telegramMessageService: TelegramMessageService,
    private readonly telegramButtonService: TelegramButtonService,
    private readonly supportChatGateway: SupportChatGateway,
  ) {}

  async errorApp(errorText: string) {
    await this.sendMessages({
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
    options?: { telegramIds?: string[]; userIds?: string[] },
  ) {
    const amount = `${payment?.exchange?.fromAmount || payment.fromAmount} ${payment?.exchange?.fromCurrency || payment.fromCurrency}`;
    const user = await this.prisma.user.findUnique({
      where: { id: payment.userId },
      select: {
        id: true,
        username: true,
        telegramId: true,
        firstName: true,
        lastName: true,
      },
    });

    await this.sendMessages({
      messageAdmin: await this.telegramMessageService.updateAdminMessagePayment(
        amount,
        status,
        user,
      ),
      messageUser: (language) =>
        this.telegramMessageService.updateUserMessagePayment(
          amount,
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
      qrCookie?: string;
    },
  ) {
    await this.sendMessages({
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
            walletAddress: this.shouldShowUsdtWallet(exchange)
              ? details?.walletAddress || payment.walletAddress
              : "",
          },
          language,
        ),
      buttonUser: (language) =>
        this.telegramButtonService.goToAppHistory(language),
      userIds: [exchange.userId],
    });

    await this.sendQrImage(
      exchange.userId,
      details?.qrUrl || payment.qrUrl,
      details?.qrCookie,
    );
  }

  async exchangeCreated(
    exchange: Exchange,
    payment: Payment,
    user: User,
    details?: { paymentCurrency?: string },
  ) {
    const messageAdmin = await this.telegramMessageService.exchangeCreatedAdmin({
      exchangeId: exchange.id,
      externalId: exchange.externalId,
      fromAmount: exchange.fromAmount,
      fromCurrency: exchange.fromCurrency,
      toAmount: exchange.toAmount,
      toCurrency: exchange.toCurrency,
      rate: exchange.rate,
      paymentCurrency: details?.paymentCurrency || payment.fromCurrency,
      paymentMethod: payment.paymentMethod,
      wallet: exchange.wallet,
      status: exchange.statusExchange,
      user,
    });
    const topicKeyboard = await this.telegramButtonService.adminExchangeActions(
      undefined,
      user.id,
      "exchange",
    );
    const adminBotKeyboard =
      await this.telegramButtonService.adminExchangeBotActions(
        undefined,
        user.id,
        "exchange",
      );

    await this.createUserSupportTopic(user, messageAdmin, topicKeyboard);

    await this.sendMessages({
      messageAdmin,
      messageUser: (language) =>
        this.telegramMessageService.exchangeCreatedUser(
          {
            exchangeId: exchange.id,
            fromAmount: exchange.fromAmount,
            fromCurrency: exchange.fromCurrency,
            toAmount: exchange.toAmount,
            toCurrency: exchange.toCurrency,
            status: exchange.statusExchange,
          },
          language,
        ),
      buttonAdmin: adminBotKeyboard,
      buttonUser: (language) =>
        this.telegramButtonService.goToAppHistory(language),
      userIds: [exchange.userId],
    });
  }

  async transactionCreated(transaction: Transaction, user: User) {
    const messageAdmin = await this.telegramMessageService.transactionCreatedAdmin({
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
    const topicKeyboard = await this.telegramButtonService.adminExchangeActions(
      undefined,
      user.id,
      "transactions",
    );
    const adminBotKeyboard =
      await this.telegramButtonService.adminExchangeBotActions(
        undefined,
        user.id,
        "transactions",
      );

    await this.createTransactionSupportTopic(user, messageAdmin, topicKeyboard);

    await this.sendMessages({
      messageAdmin,
      messageUser: (language) =>
        this.telegramMessageService.transactionCreatedUser(
          {
            transactionId: transaction.id,
            amount: transaction.amount,
            currencyFrom: transaction.currency_from,
            currencyTo: transaction.currency_to,
            status: transaction.status,
          },
          language,
        ),
      buttonAdmin: adminBotKeyboard,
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
    });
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

  private async sendQrImage(
    userId: string,
    qrUrl?: string | null,
    qrCookie?: string,
  ) {
    if (!qrUrl) {
      return;
    }

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { telegramId: true, telegramLanguage: true },
    });
    const caption = await this.telegramMessageService.qrPaymentCaption(
      user?.telegramLanguage,
    );
    const keyboard = await this.telegramButtonService.goToAppHistory(
      user?.telegramLanguage,
    );
    const recipients = [user?.telegramId].filter(
      (id, index, self): id is string =>
        id !== undefined && self.indexOf(id) === index,
    );

    await Promise.all(
      recipients.map((telegramId) =>
        this.telegram
          .sendPhotoUser(telegramId, qrUrl, caption, keyboard, qrCookie)
          .catch((error) => {
            console.error(`Failed to send QR photo to ${telegramId}`, error);
          }),
      ),
    );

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
      await this.telegram.sendMessageToThread(
        adminChatId,
        existingTopic.messageThreadId,
        messageAdmin,
        keyboard,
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
          userId: user.id,
          telegramId: user.telegramId,
          adminChatId,
          messageThreadId,
        },
      });

      await this.telegram.sendMessageToThread(
        adminChatId,
        messageThreadId,
        [
          messageAdmin,
          "Ответьте в этом топике, чтобы отправить сообщение пользователю через бота.",
        ].join("\n\n"),
        keyboard,
      );
    } catch (error) {
      console.error(
        `Failed to create transaction support topic for chat ${adminChatId}`,
        error,
      );
    }
  }

  private formatTopicName(user: User) {
    const fullName = [user.firstName, user.lastName].filter(Boolean).join(" ");
    const fallback = user.username
      ? `@${user.username}`
      : user.telegramId || user.id;

    return (fullName || fallback).slice(0, 128);
  }

  private shouldShowUsdtWallet(exchange: Exchange) {
    return ![
      exchange.fromCurrency,
      exchange.toCurrency,
    ].some((currency) => currency.trim().toUpperCase() === "RUB");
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
