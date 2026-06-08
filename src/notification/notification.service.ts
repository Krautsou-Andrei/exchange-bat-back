import { Injectable } from "@nestjs/common";
import { TelegramService } from "src/telegram/telegram.service";
import {
  Exchange,
  Payment,
  Payout,
  START_VERIFY,
  STATUS_EXCHANGE,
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
    const messageAdmin = await this.telegramMessageService.updateUserMessagePayment(
      `${payment?.exchange?.fromAmount} ${payment?.exchange?.fromCurrency}`,
      STATUS_EXCHANGE_DTO[status],
    );
    this.sendMessages({
      messageAdmin,
      messageUser: messageAdmin,
      buttonAdmin: await this.telegramButtonService.goToAdmin(),
      buttonUser: await this.telegramButtonService.goToAppHistory(),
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
      messageUser: message,
      buttonAdmin: await this.telegramButtonService.goToAdmin(),
      buttonUser: await this.telegramButtonService.goToAppHistory(),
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
      messageUser: message,
      buttonAdmin: await this.telegramButtonService.goToAdmin(),
      buttonUser: await this.telegramButtonService.goToAppHistory(),
      userIds: [exchange.userId],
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
      messageUser: message,
      buttonAdmin: await this.telegramButtonService.goToAdmin(),
      buttonUser: await this.telegramButtonService.goToAppHistory(),
      telegramIds: options?.telegramIds,
      userIds: options?.userIds,
    });
  }

  async referralPayment(amount: number, user: User) {
    this.sendMessages({
      messageUser: await this.telegramMessageService.messageReferralPayment(
        amount,
        user.balance,
      ),
      buttonUser: await this.telegramButtonService.goToAppReferral(),
      userIds: [user.id],
    });
  }

  async verifyStatus(
    status: START_VERIFY,
    user: User,
    options?: { telegramIds?: string[]; userIds?: string[] },
  ) {
    this.sendMessages({
      messageAdmin: await this.telegramMessageService.updateAdminMessageVerification(
        status,
        user,
      ),
      messageUser:
        await this.telegramMessageService.updateUserMessageVerification(status),
      buttonAdmin: await this.telegramButtonService.goToAdmin(),
      buttonUser: await this.telegramButtonService.goToAppProfile(),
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
      messageUser: await this.telegramMessageService.createWithdrawUser(amount),
      buttonAdmin: await this.telegramButtonService.goToAdmin(),
      buttonUser: await this.telegramButtonService.goToApp(),
      telegramIds: options?.telegramIds,
      userIds: options?.userIds,
    });
  }

  async withdrawalCanceled(
    amount: number,
    options?: { telegramIds?: string[]; userIds?: string[] },
  ) {
    this.sendMessages({
      messageUser: await this.telegramMessageService.canceledWithdraw(amount),
      buttonUser: await this.telegramButtonService.goToApp(),
      telegramIds: options?.telegramIds,
      userIds: options?.userIds,
    });
  }

  async inviteReferral(options?: { telegramIds?: string[]; userIds?: string[] }) {
    this.sendMessages({
      messageUser: await this.telegramMessageService.inviter(),
      buttonUser: await this.telegramButtonService.goToApp(),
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

    for (const telegramId of telegramRecipients) {
      const message =
        telegramId === this.superAdminTelegramID ? messageAdmin : messageUser;
      const button =
        telegramId === this.superAdminTelegramID ? buttonAdmin : buttonUser;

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
}
