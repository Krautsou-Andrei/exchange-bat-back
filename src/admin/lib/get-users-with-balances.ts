import { User } from "@prisma/client";
import { CURRENCIES } from "src/shared/constants/currencies";

type PaymentBalance = {
  userId: string;
  toCurrency: string;
  _sum: {
    toAmount: number | null;
  };
};

type PayoutBalance = {
  userId: string;
  toCurrency: string;
  _sum: {
    toAmount: number | null;
  };
};

type CurrencyBalance = Record<string, number>;

const createEmptyBalance = (): CurrencyBalance =>
  Object.values(CURRENCIES).reduce((balance, currency) => {
    balance[currency] = 0;

    return balance;
  }, {} as CurrencyBalance);

export const getUsersWithBalances = (
  users: User[],
  paymentSums: PaymentBalance[],
  payoutSums: PayoutBalance[],
) => {
  const paymentSumsByUser = paymentSums.reduce(
    (acc, sum) => {
      const userId = sum.userId;
      const currency = sum.toCurrency;
      const amount = sum._sum.toAmount || 0;

      if (!acc[userId]) {
        acc[userId] = createEmptyBalance();
      }

      acc[userId][currency] = (acc[userId][currency] || 0) + amount;
      return acc;
    },
    {} as Record<string, CurrencyBalance>,
  );

  const payoutSumsByUser = payoutSums.reduce(
    (acc, sum) => {
      const userId = sum.userId;
      const currency = sum.toCurrency;
      const amount = sum._sum.toAmount || 0;

      if (!acc[userId]) {
        acc[userId] = createEmptyBalance();
      }

      acc[userId][currency] = (acc[userId][currency] || 0) + amount;
      return acc;
    },
    {} as Record<string, CurrencyBalance>,
  );

  const usersWithTotals = users.map((user) => {
    const userPayments = paymentSumsByUser[user.id] || createEmptyBalance();
    const userPayouts = payoutSumsByUser[user.id] || createEmptyBalance();

    return {
      ...user,
      balanceUSDT:
        userPayments[CURRENCIES.USDT] - userPayouts[CURRENCIES.USDT],
      balanceRUB: userPayments[CURRENCIES.RUB] - userPayouts[CURRENCIES.RUB],
    };
  });

  return usersWithTotals;
};
