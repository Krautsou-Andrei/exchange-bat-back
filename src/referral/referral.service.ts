import { Injectable, Logger } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { Exchange, STATUS_EXCHANGE, Transaction, User } from "@prisma/client";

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
      this.logger.log(
        `Referral payment for exchange ${exchange.id} already exists`,
      );
      return;
    }

    if (exchange.statusExchange !== STATUS_EXCHANGE.OK) {
      this.logger.warn(
        `Referral payment skipped for unfinished exchange ${exchange.id}`,
      );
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
    const maxLevel = (await this.isSecondLevelEnabled()) ? 2 : 1;

    let level = 1;

    while (level <= maxLevel) {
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

    const conversion = await this.convertToUsdt(
      exchange.fromCurrency,
      exchange.fromAmount,
    );
    if (!conversion) {
      this.logger.error(
        `Referral payment skipped for exchange ${exchange.id}: no ${exchange.fromCurrency}/USDT rate`,
      );
      return;
    }

    for await (const { referral, level } of chain) {
      const rate = level === 1 ? referral.refLevel1 : referral.refLevel2;
      const amount = Number((conversion.usdtAmount * (rate / 100)).toFixed(5));

      const [payments, user] = await this.prisma.$transaction([
        this.prisma.referral_Payment.create({
          data: {
            exchangeId: exchange.id,
            amount: amount,
            currency: CURRENCIES.USDT,
            baseAmount: exchange.fromAmount,
            baseCurrency: exchange.fromCurrency,
            conversionRate: conversion.rate,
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

  async recalculateExchangeReferralPayments() {
    const exchanges = await this.prisma.exchange.findMany({
      where: { statusExchange: STATUS_EXCHANGE.OK },
      orderBy: { createdAt: "asc" },
    });
    const existingPayments = await this.prisma.referral_Payment.findMany({
      where: { exchangeId: { not: null } },
      select: {
        id: true,
        exchangeId: true,
        userId: true,
        amount: true,
        level: true,
        baseAmount: true,
        conversionRate: true,
      },
    });
    const previousTotals = this.sumByUser(existingPayments);
    const paymentsByExchange = new Map<string, typeof existingPayments>();
    for (const payment of existingPayments) {
      if (!payment.exchangeId) continue;
      const payments = paymentsByExchange.get(payment.exchangeId) || [];
      payments.push(payment);
      paymentsByExchange.set(payment.exchangeId, payments);
    }
    const nextPayments: Array<{
      exchangeId: string;
      amount: number;
      currency: string;
      baseAmount: number;
      baseCurrency: string;
      conversionRate: number;
      level: number;
      userId: string;
    }> = [];
    const skipped: Array<{ exchangeId: string; reason: string }> = [];

    for (const exchange of exchanges) {
      const conversion = await this.convertToUsdt(
        exchange.fromCurrency,
        exchange.fromAmount,
      );
      if (!conversion) {
        skipped.push({
          exchangeId: exchange.id,
          reason: `Не найден курс ${exchange.fromCurrency} -> ${CURRENCIES.USDT}`,
        });
        continue;
      }
      const existingForExchange = paymentsByExchange.get(exchange.id) || [];
      const recipients = existingForExchange.length
        ? existingForExchange.map((payment) => ({
            userId: payment.userId,
            level: payment.level,
            percentage: this.getStoredPaymentPercentage(payment, exchange),
          }))
        : (await this.getReferralChain(exchange.userId)).map(
            ({ referral, level }) => ({
              userId: referral.id,
              level,
              percentage: level === 1 ? referral.refLevel1 : referral.refLevel2,
            }),
          );
      for (const recipient of recipients) {
        nextPayments.push({
          exchangeId: exchange.id,
          amount: Number(
            (conversion.usdtAmount * (recipient.percentage / 100)).toFixed(5),
          ),
          currency: CURRENCIES.USDT,
          baseAmount: exchange.fromAmount,
          baseCurrency: exchange.fromCurrency,
          conversionRate: conversion.rate,
          level: recipient.level,
          userId: recipient.userId,
        });
      }
    }

    const nextTotals = this.sumByUser(nextPayments);
    await this.prisma.$transaction(async (tx) => {
      await tx.referral_Payment.deleteMany({
        where: { exchangeId: { not: null } },
      });
      if (nextPayments.length) {
        await tx.referral_Payment.createMany({ data: nextPayments });
      }
      const affectedUserIds = new Set([
        ...previousTotals.keys(),
        ...nextTotals.keys(),
      ]);
      for (const userId of affectedUserIds) {
        const delta =
          (nextTotals.get(userId) || 0) - (previousTotals.get(userId) || 0);
        if (Math.abs(delta) < 0.0000001) continue;
        await tx.user.update({
          where: { id: userId },
          data: { balance: { increment: delta } },
        });
      }
    });

    return {
      processedExchanges: exchanges.length,
      recalculatedPayments: nextPayments.length,
      skipped,
    };
  }

  private async getReferralChain(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user?.inviterCode) return [];

    const chain: { referral: User; level: number }[] = [];
    let currentUser = user;
    const maxLevel = (await this.isSecondLevelEnabled()) ? 2 : 1;
    for (let level = 1; level <= maxLevel; level += 1) {
      const referral = await this.prisma.user.findUnique({
        where: { referralCode: currentUser.inviterCode || "" },
      });
      if (!referral) break;
      chain.push({ referral, level });
      currentUser = referral;
    }
    return chain;
  }

  private async convertToUsdt(currency: string, amount: number) {
    const sourceAmount = Number(amount);
    if (!Number.isFinite(sourceAmount) || sourceAmount <= 0) return null;
    if (this.normalizeCurrency(currency) === "USDT") {
      return { usdtAmount: sourceAmount, rate: 1 };
    }

    const rates = await this.prisma.currencyRate.findMany({
      where: {
        OR: [{ fromCurrency: currency }, { toCurrency: currency }],
      },
      orderBy: { minAmount: "asc" },
    });
    const direct = rates.filter(
      (rate) =>
        this.normalizeCurrency(rate.fromCurrency) ===
          this.normalizeCurrency(currency) &&
        this.normalizeCurrency(rate.toCurrency) === "USDT",
    );
    const directRate = this.selectRateRange(direct, sourceAmount);
    if (directRate) {
      const rate = this.rateValue(directRate);
      if (rate) return { usdtAmount: sourceAmount * rate, rate };
    }

    const reverse = rates.filter(
      (rate) =>
        this.normalizeCurrency(rate.fromCurrency) === "USDT" &&
        this.normalizeCurrency(rate.toCurrency) ===
          this.normalizeCurrency(currency),
    );
    const reverseRate = this.selectReverseRateRange(reverse, sourceAmount);
    if (!reverseRate) return null;
    const reverseValue = this.rateValue(reverseRate);
    if (!reverseValue) return null;
    const rate = 1 / reverseValue;
    return { usdtAmount: sourceAmount * rate, rate };
  }

  private selectRateRange<
    T extends { minAmount: number | null; maxAmount: number | null },
  >(ranges: T[], amount: number) {
    return (
      ranges.find(
        (range) =>
          (range.minAmount === null || range.minAmount <= amount) &&
          (range.maxAmount === null || range.maxAmount >= amount),
      ) || ranges[0]
    );
  }

  private selectReverseRateRange<
    T extends {
      minAmount: number | null;
      maxAmount: number | null;
      fromRate: string;
      toRate: string;
    },
  >(ranges: T[], sourceAmount: number) {
    return (
      ranges.find((range) => {
        const rate = this.rateValue(range);
        if (!rate) return false;
        const usdtAmount = sourceAmount / rate;
        return (
          (range.minAmount === null || range.minAmount <= usdtAmount) &&
          (range.maxAmount === null || range.maxAmount >= usdtAmount)
        );
      }) || ranges[0]
    );
  }

  private rateValue(range: { fromRate: string; toRate: string }) {
    const from = Number(range.fromRate);
    const to = Number(range.toRate);
    const rate = to / from;
    return Number.isFinite(rate) && rate > 0 ? rate : null;
  }

  private normalizeCurrency(currency: string) {
    return currency
      .replace(/\s*online\s*/gi, "")
      .trim()
      .toUpperCase();
  }

  private sumByUser(payments: Array<{ userId: string; amount: number }>) {
    return payments.reduce((totals, payment) => {
      totals.set(
        payment.userId,
        (totals.get(payment.userId) || 0) + payment.amount,
      );
      return totals;
    }, new Map<string, number>());
  }

  private getStoredPaymentPercentage(
    payment: {
      amount: number;
      baseAmount: number | null;
      conversionRate: number | null;
    },
    exchange: Exchange,
  ) {
    const previousBase =
      payment.baseAmount && payment.conversionRate
        ? payment.baseAmount * payment.conversionRate
        : this.normalizeCurrency(exchange.fromCurrency) === "USDT"
          ? exchange.fromAmount
          : exchange.toAmount;
    if (!Number.isFinite(previousBase) || previousBase <= 0) return 0;
    return (payment.amount / previousBase) * 100;
  }

  private async getReferralDefaultRates() {
    const config = await this.prisma.diditConfig.findUnique({
      where: { id: "default" },
      select: { defaultReferralTransferPercent: true },
    });

    return {
      refTransaction: config?.defaultReferralTransferPercent ?? 20,
    };
  }

  private async isSecondLevelEnabled() {
    const config = await this.prisma.diditConfig.findUnique({
      where: { id: "default" },
      select: { referralSecondLevelEnabled: true },
    });

    return config?.referralSecondLevelEnabled ?? true;
  }

  async processTransactionReferralPayment(transaction: Transaction) {
    const existingPayments = await this.prisma.referral_Payment.count({
      where: { transactionId: transaction.id },
    });

    if (existingPayments > 0) {
      this.logger.log(
        `Referral payment for transaction ${transaction.id} already exists`,
      );
      return;
    }

    const user = await this.prisma.user.findUnique({
      where: { id: transaction.userId },
    });

    if (!user?.inviterCode) {
      this.logger.warn(
        `No transaction referral found for user ${transaction.userId}`,
      );
      return;
    }

    const referral = await this.prisma.user.findUnique({
      where: { referralCode: user.inviterCode },
    });

    if (!referral) {
      this.logger.log(
        `Transaction referral chain broken for user ${transaction.userId}`,
      );
      return;
    }

    const referralDefaults = await this.getReferralDefaultRates();
    const rate = Number(
      referral.refTransaction ?? referralDefaults.refTransaction,
    );
    const baseAmount = Math.max(transaction.commission, 0);
    const amount = Number((baseAmount * (rate / 100)).toFixed(5));

    if (amount <= 0) {
      this.logger.log(
        `Transaction referral amount is zero for transaction ${transaction.id}`,
      );
      return;
    }

    const [, updatedReferral] = await this.prisma.$transaction([
      this.prisma.referral_Payment.create({
        data: {
          transactionId: transaction.id,
          amount,
          level: 1,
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

    this.notification.referralPayment(amount, updatedReferral);

    this.logger.log(
      `Transaction referral payment ${referral.id} - level 1 - ${amount}`,
    );
  }
}
