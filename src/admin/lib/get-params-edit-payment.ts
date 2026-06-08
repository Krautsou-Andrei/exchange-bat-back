import { Prisma } from "@prisma/client";
import { UpdateExchangeDto } from "../dto/update-exchange.dto";

export const getParamsEditPayment = (dto: UpdateExchangeDto) => {
  const dataToUpdate: Prisma.PaymentUncheckedUpdateInput = {};

  if (dto.fromAmount) {
    dataToUpdate.fromAmount = Number(dto.fromAmount);
  }

  if (dto.toAmount) {
    dataToUpdate.toAmount = Number(dto.toAmount);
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

  if (dto.statusPayment) {
    dataToUpdate.statusPayment = dto.statusPayment;
  }

  return dataToUpdate;
};
