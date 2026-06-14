import { STATUS_EXCHANGE } from "@prisma/client";
import { IsEnum, IsOptional, IsString } from "class-validator";

export class UpdateWithdrawDto {
  @IsEnum(STATUS_EXCHANGE)
  @IsOptional()
  status?: STATUS_EXCHANGE;

  @IsString()
  @IsOptional()
  txHash?: string;
}
