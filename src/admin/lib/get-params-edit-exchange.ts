import { Exchange } from "@prisma/client";
import { UpdateExchangeDto } from "../dto/update-exchange.dto";

export const getParamsEditExchange = (dto: UpdateExchangeDto) => {
  const dataToUpdate: Partial<Exchange> = {};

  if (dto.fromAmount !== undefined) {
    dataToUpdate.fromAmount = Number(dto.fromAmount);
  }

  if (dto.toAmount !== undefined) {
    dataToUpdate.toAmount = Number(dto.toAmount);
  }

  if (dto.bank !== undefined) {
    dataToUpdate.bank = dto.bank;
  }

  if (dto.bankId !== undefined) {
    dataToUpdate.bankId = dto.bankId;
  }

  if (dto.phone !== undefined) {
    dataToUpdate.phone = dto.phone;
  }

  if (dto.card !== undefined) {
    dataToUpdate.card = dto.card;
  }

  if (dto.fromCurrency !== undefined) {
    dataToUpdate.fromCurrency = dto.fromCurrency;
  }

  if (dto.rate !== undefined) {
    dataToUpdate.rate = dto.rate;
  }

  if (dto.toCurrency !== undefined) {
    dataToUpdate.toCurrency = dto.toCurrency;
  }

  if (dto.type !== undefined) {
    dataToUpdate.type = dto.type;
  }

  if (dto.wallet !== undefined) {
    dataToUpdate.wallet = dto.wallet;
  }

  if (dto.txHash !== undefined) {
    dataToUpdate.txHash = dto.txHash;
  }

  if (dto.commission !== undefined) {
    dataToUpdate.commission = dto.commission;
  }

  if (dto.commissionBlockChein !== undefined) {
    dataToUpdate.commissionBlockChein = dto.commissionBlockChein;
  }

  if (dto.statusExchange !== undefined || dto.statusPayment !== undefined) {
    dataToUpdate.statusExchange = dto.statusExchange || dto.statusPayment;
  }

  return dataToUpdate;
};
