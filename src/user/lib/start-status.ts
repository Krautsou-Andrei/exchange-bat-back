import {
  START_VERIFY,
  STATUS_VERIFY,
  STATUS_VERIFY_ADDRESS,
  STATUS_VERIFY_PASSPORT,
} from "@prisma/client";
import { verificationLevelDto } from "../dto/response.dto";

export const startStatus = (
  statusPassport: STATUS_VERIFY_PASSPORT,
  statusAddress: STATUS_VERIFY_ADDRESS,
  verificationLevel: number,
): START_VERIFY => {
  if (verificationLevelDto[verificationLevel] === STATUS_VERIFY.FULL) {
    return START_VERIFY.SUCCESS;
  }

  if (
    statusAddress === STATUS_VERIFY_ADDRESS.FAILED ||
    statusPassport === STATUS_VERIFY_PASSPORT.FAILED
  ) {
    return START_VERIFY.FAILED;
  }

  if (
    statusPassport === STATUS_VERIFY_PASSPORT.PROCESSING ||
    statusAddress === STATUS_VERIFY_ADDRESS.PROCESSING
  ) {
    return START_VERIFY.PROCESSING;
  }

  if (
    statusAddress === STATUS_VERIFY_ADDRESS.SUCCESS &&
    statusPassport === STATUS_VERIFY_PASSPORT.SUCCESS
  ) {
    return START_VERIFY.SUCCESS;
  }

  if (
    statusAddress === STATUS_VERIFY_ADDRESS.NOT_UPLOADED ||
    statusPassport === STATUS_VERIFY_PASSPORT.NOT_UPLOADED
  ) {
    return START_VERIFY.NOT_VERIFY;
  }

  return START_VERIFY.START;
};
