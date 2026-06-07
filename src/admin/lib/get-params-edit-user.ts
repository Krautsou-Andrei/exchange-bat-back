import { User } from "@prisma/client";

import { UpdateUserDto } from "../dto/update-user-dto";

export const getParamsEditUser = (dto: UpdateUserDto) => {
  const dataToUpdate: Partial<User> = {};

  if (dto.accountId) {
    dataToUpdate.accountId = dto.accountId;
  }

  if (dto.phone) {
    dataToUpdate.phone = dto.phone;
  }

  if (dto.address) {
    dataToUpdate.address = dto.address;
  }

  if (dto.wallet) {
    dataToUpdate.wallet = dto.wallet;
  }

  if (dto.refLevel1) {
    dataToUpdate.refLevel1 = dto.refLevel1;
  }

  if (dto.refLevel2) {
    dataToUpdate.refLevel2 = dto.refLevel2;
  }

  if (dto.balance) {
    dataToUpdate.balance = dto.balance;
  }

  return dataToUpdate;
};
