import { User } from "@prisma/client";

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
        acc[userId] = { USDT: 0, RUB: 0 };
      }

      acc[userId][currency] = (acc[userId][currency] || 0) + amount;
      return acc;
    },
    {} as Record<string, { USDT: number; RUB: number }>,
  );

  const payoutSumsByUser = payoutSums.reduce(
    (acc, sum) => {
      const userId = sum.userId;
      const currency = sum.toCurrency;
      const amount = sum._sum.toAmount || 0;

      if (!acc[userId]) {
        acc[userId] = { USDT: 0, RUB: 0 };
      }

      acc[userId][currency] = (acc[userId][currency] || 0) + amount;
      return acc;
    },
    {} as Record<string, { USDT: number; RUB: number }>,
  );

  const usersWithTotals = users.map((user) => {
    const userPayments = paymentSumsByUser[user.id] || { USDT: 0, RUB: 0 };
    const userPayouts = payoutSumsByUser[user.id] || { USDT: 0, RUB: 0 };

    return {
      ...user,
      balanceUSDT: userPayments.USDT - userPayouts.USDT,
      balanceRUB: userPayments.RUB - userPayouts.RUB,
    };
  });

  return usersWithTotals;
};
