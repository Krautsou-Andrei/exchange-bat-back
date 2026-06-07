import {
  Exchange,
  Payment,
  STATUS_EXCHANGE,
  TYPE_EXCHANGE,
  User,
} from "@prisma/client";
import { v4 as uuidv4 } from "uuid";

import { STATUS_EXCHANGE_DTO } from "src/shared/status/exchange.status";
import { ResponseCreateExchangePayout } from "src/shared/dto/exchange";

export const getCreateBodyPayout = (
  user: User,
  body: Partial<Payment & { exchange: Exchange | null }>,
  response: ResponseCreateExchangePayout,
  amount?: number,
) => {
  const externalId = uuidv4();

  return {
    userId: user.id,

    type: body?.type ? body.type : TYPE_EXCHANGE.SELL,
    fromCurrency: body?.fromCurrency ? body.fromCurrency : "",
    toCurrency: body?.toCurrency ? body.toCurrency : "",
    fromAmount: body?.fromAmount ? Number(body.fromAmount) : 0,
    toAmount: amount ? amount : body?.toAmount ? Number(body.toAmount) : 0,
    rate: body?.rate ? body.rate : "",

    externalId: response?.external_id || externalId,
    statusPayout: response?.status
      ? STATUS_EXCHANGE_DTO[response.status]
      : STATUS_EXCHANGE.IN_PROGRESS,
    payoutId: response?.id || "",
  };
};
