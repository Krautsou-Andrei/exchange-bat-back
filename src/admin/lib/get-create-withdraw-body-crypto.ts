import { BadRequestException } from "@nestjs/common";
import { User } from "@prisma/client";
import { DEFAULT } from "src/shared/constants/default";
import { CURRENCIES } from "src/shared/constants/currencies";
import { v4 as uuidv4 } from "uuid";

export const getCreateWithdrawBodyCrypto = (
  user: User,
  wallet: string,
  amount: number,
) => {
  const externalId = uuidv4();

  if (user.balance < DEFAULT.MIN_WITHDRAW_USDT || user.balance < amount) {
    throw new BadRequestException({
      success: false,
      message: `Минимальный вывод ${DEFAULT.MIN_WITHDRAW_USDT} USDT или запрашиваемая сумма больше баланса`,
    });
  }

  return JSON.stringify({
    account_number: user.accountId,
    address_dst: wallet,
    amount: amount.toFixed(2),
    currency: CURRENCIES.USDT,
    external_id: externalId,
  });
};
