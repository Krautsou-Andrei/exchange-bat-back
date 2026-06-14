import { Exchange } from "@prisma/client";
import { UpdateExchangeDto } from "../dto/update-exchange.dto";

export const getParamsEditExchange = (dto: UpdateExchangeDto) => {
  const dataToUpdate: Partial<Exchange> = {};

  if (dto.fromAmount) {
    dataToUpdate.fromAmount = Number(dto.fromAmount);
  }

  if (dto.toAmount) {
    dataToUpdate.toAmount = Number(dto.toAmount);
  }

  if (dto.bank) {
    dataToUpdate.bank = dto.bank;
  }

  if (dto.card) {
    dataToUpdate.card = dto.card.toString();
  }

  if (dto.fromCurrency) {
    dataToUpdate.fromCurrency = dto.fromCurrency;
  }

  if (dto.rate) {
    dataToUpdate.rate = dto.rate.toString();
  }

  if (dto.toCurrency) {
    dataToUpdate.toCurrency = dto.toCurrency;
  }

  if (dto.type) {
    dataToUpdate.type = dto.type;
  }

  if (dto.wallet) {
    dataToUpdate.wallet = dto.wallet;
  }

  if (dto.statusExchange || dto.statusPayment) {
    dataToUpdate.statusExchange = dto.statusExchange || dto.statusPayment;
  }

  return dataToUpdate;
};
