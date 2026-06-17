import { Prisma } from "@prisma/client";
import { UpdateExchangeDto } from "../dto/update-exchange.dto";

export const getParamsEditPayment = (dto: UpdateExchangeDto) => {
  const dataToUpdate: Prisma.PaymentUncheckedUpdateInput = {};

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

  if (dto.statusPayment !== undefined) {
    dataToUpdate.statusPayment = dto.statusPayment;
  }

  if (dto.paymentMethod !== undefined) {
    dataToUpdate.paymentMethod = dto.paymentMethod;
  }

  return dataToUpdate;
};
