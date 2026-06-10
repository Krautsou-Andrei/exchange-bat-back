import { v4 as uuidv4 } from "uuid";
import { User } from "@prisma/client";
import { ResponseRateDto } from "src/crypto/dto/response.dto";
import { CURRENCIES } from "src/shared/constants/currencies";

export const getCreateBodyPayoutRub = (
  user: User,
  rate: ResponseRateDto,
  bankId: string,
  phone: string,
) => {
  const externalId = uuidv4();

  return JSON.stringify({
    external_id: externalId,
    account_number: user.accountId,

    amount: rate.amount_to ? rate.amount_to.toString() : "",
    rate_id: rate.id,

    bank_id: bankId,
    phone: phone,
    currency: CURRENCIES.RUB,
  });
};
