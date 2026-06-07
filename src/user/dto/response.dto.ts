import { STATUS_VERIFY, STATUS_VERIFY_PASSPORT, User } from "@prisma/client";

export enum VerificationState {
  NOT_UPLOADED = "not_uploaded",
  PROCESSING = "processing",
  SUCCESS = "success",
  FAILED = "failed",
}

export class ClientResponseDto {
  phone: string;
  account_number?: string | null;
  is_blocked: boolean;
  identification_level?: number;
  passport_state?: VerificationState | null;
  address_state?: VerificationState | null;
  identification_error?: string | null;
  verified_phones?: string[] | null;
}

export const VerificationStateDto = {
  [VerificationState.FAILED]: STATUS_VERIFY_PASSPORT.FAILED,
  [VerificationState.NOT_UPLOADED]: STATUS_VERIFY_PASSPORT.NOT_UPLOADED,
  [VerificationState.PROCESSING]: STATUS_VERIFY_PASSPORT.PROCESSING,
  [VerificationState.SUCCESS]: STATUS_VERIFY_PASSPORT.SUCCESS,
};

export const verificationLevelDto = {
  0: STATUS_VERIFY.NOT,
  1: STATUS_VERIFY.BASE,
  2: STATUS_VERIFY.FULL,
};

export class ResponseUsers {
  data: (User & { balanceUSDT?: number | null } & {
    balanceRUB?: number | null;
  })[];
  total: number;
  page: number;
  limit: number;
}
