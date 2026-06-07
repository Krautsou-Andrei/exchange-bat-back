import { STATE_WITHDRAW } from "@prisma/client";
import { IsEnum, IsOptional, IsString } from "class-validator";

export class ApplyWithdrawCryptoDto {
  @IsString()
  userId: string;

  @IsString()
  withdrawId: string;

  @IsEnum(STATE_WITHDRAW)
  @IsOptional()
  state: STATE_WITHDRAW;
}
