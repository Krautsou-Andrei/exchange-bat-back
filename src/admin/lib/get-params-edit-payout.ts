import { Payout } from "@prisma/client";
import { UpdateExchangeDto } from "../dto/update-exchange.dto";

export const getParamsEditPayout = (dto: UpdateExchangeDto) => {
  const dataToUpdate: Partial<Payout> = {};

  if (dto.fromAmount !== undefined) {
    dataToUpdate.fromAmount = Number(dto.fromAmount);
  }

  if (dto.toAmount !== undefined) {
    dataToUpdate.toAmount = Number(dto.toAmount);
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

  if (dto.statusPayout !== undefined) {
    dataToUpdate.statusPayout = dto.statusPayout;
  }

  return dataToUpdate;
};
