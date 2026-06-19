import { Prisma } from "@prisma/client";

import { UpdateUserDto } from "../dto/update-user-dto";

export const getParamsEditUser = (dto: UpdateUserDto) => {
  const dataToUpdate: Prisma.UserUpdateInput = {};

  const setNullableString = (
    field: keyof Prisma.UserUpdateInput,
    value: string | undefined,
  ) => {
    if (value !== undefined) {
      (dataToUpdate as Record<string, unknown>)[field] = value || null;
    }
  };

  const setString = (field: keyof Prisma.UserUpdateInput, value: string | undefined) => {
    if (value !== undefined && value !== "") {
      (dataToUpdate as Record<string, unknown>)[field] = value;
    }
  };

  setNullableString("telegramId", dto.telegramId);
  setString("telegramLanguage", dto.telegramLanguage);
  setNullableString("username", dto.username);
  setNullableString("email", dto.email);
  setNullableString("firstName", dto.firstName);
  setNullableString("lastName", dto.lastName);
  if (dto.role !== undefined) {
    dataToUpdate.role = dto.role;
  }
  setNullableString("phone", dto.phone);
  setNullableString("accountId", dto.accountId);
  setNullableString("address", dto.address);
  setNullableString("wallet", dto.wallet);
  setNullableString("altunWallet", dto.altunWallet);
  setNullableString("passport", dto.passport);
  setNullableString("addressPhoto", dto.addressPhoto);
  setNullableString("selfiePhoto", dto.selfiePhoto);
  setNullableString("passportPhoto", dto.passportPhoto);
  if (dto.verifyPhones !== undefined) {
    dataToUpdate.verifyPhones = dto.verifyPhones;
  }
  setNullableString("diditSessionId", dto.diditSessionId);
  setNullableString("diditSessionUrl", dto.diditSessionUrl);
  setNullableString("diditStatus", dto.diditStatus);
  setNullableString("error", dto.error);
  setNullableString("inviterCode", dto.inviterCode);
  setNullableString("referralCode", dto.referralCode);

  if (dto.refLevel1 !== undefined) {
    dataToUpdate.refLevel1 = dto.refLevel1;
  }

  if (dto.refLevel2 !== undefined) {
    dataToUpdate.refLevel2 = dto.refLevel2;
  }

  if (dto.refTransaction !== undefined) {
    dataToUpdate.refTransaction = dto.refTransaction;
  }

  if (dto.balance !== undefined) {
    dataToUpdate.balance = dto.balance;
  }

  if (dto.isExamplePassport !== undefined) {
    dataToUpdate.isExamplePassport = dto.isExamplePassport;
  }

  if (dto.isExampleRegister !== undefined) {
    dataToUpdate.isExampleRegister = dto.isExampleRegister;
  }

  if (dto.isExampleSelfy !== undefined) {
    dataToUpdate.isExampleSelfy = dto.isExampleSelfy;
  }

  if (dto.status !== undefined) {
    dataToUpdate.status = dto.status;
  }

  if (dto.verify !== undefined) {
    dataToUpdate.verify = dto.verify;
  }

  if (dto.startVerify !== undefined) {
    dataToUpdate.startVerify = dto.startVerify;
  }

  if (dto.verifyAddress !== undefined) {
    dataToUpdate.verifyAddress = dto.verifyAddress;
  }

  if (dto.verifyPassport !== undefined) {
    dataToUpdate.verifyPassport = dto.verifyPassport;
  }

  return dataToUpdate;
};
