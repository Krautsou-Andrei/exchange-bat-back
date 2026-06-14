import { Injectable, Logger } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { Exchange, User } from "@prisma/client";

import { NotificationService } from "src/notification/notification.service";
import { CURRENCIES } from "src/shared/constants/currencies";

@Injectable()
export class ReferralService {
  private readonly logger = new Logger(ReferralService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notification: NotificationService,
  ) {}

  async processReferralPayment(exchange: Exchange) {
    const existingPayments = await this.prisma.referral_Payment.count({
      where: { exchangeId: exchange.id },
    });

    if (existingPayments > 0) {
      this.logger.log(`Referral payment for exchange ${exchange.id} already exists`);
      return;
    }

    const user = await this.prisma.user.findUnique({
      where: { id: exchange.userId },
    });

    if (!user || !user.inviterCode) {
      this.logger.warn(`No referrals found for user ${exchange.userId}`);
      return;
    }

    const chain: { referral: User; level: number }[] = [];
    let currentUser = user;

    let level = 1;

    while (level <= 2) {
      const referral = await this.prisma.user.findUnique({
        where: { referralCode: currentUser.inviterCode || "" },
      });

      if (!referral) {
        this.logger.log(
          `Referral chain broken at level ${level} for user  ${currentUser.id}`,
        );
        break;
      }

      chain.push({
        referral,
        level,
      });

      currentUser = referral;

      level++;
    }

    for await (const { referral, level } of chain) {
      const amountExchange =
        exchange.fromCurrency === CURRENCIES.USDT
          ? exchange.fromAmount
          : exchange.toAmount;
      const rate = level === 1 ? referral.refLevel1 : referral.refLevel2;

      const amount = Number((amountExchange * (rate / 100)).toFixed(5));

      const [payments, user] = await this.prisma.$transaction([
        this.prisma.referral_Payment.create({
          data: {
            exchangeId: exchange.id,
            amount: amount,
            level,
            userId: referral.id,
          },
        }),

        this.prisma.user.update({
          where: { id: referral.id },
          data: {
            balance: {
              increment: amount,
            },
          },
        }),
      ]);

      this.notification.referralPayment(amount, user);

      this.logger.log(
        `Реферальная выплата ${referral.id} - level ${level} - ${amount}`,
      );
    }
  }
}
