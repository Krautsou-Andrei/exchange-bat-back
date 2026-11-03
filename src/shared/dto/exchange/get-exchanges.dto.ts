import { STATUS_EXCHANGE, TYPE_EXCHANGE } from "@prisma/client";
import { IsEnum, IsOptional } from "class-validator";

export class GetExchangesDto {
  @IsOptional()
  page: number = 1;

  @IsOptional()
  limit: number = 10;

  @IsOptional()
  id?: string;

  @IsOptional()
  userId?: string;

  @IsOptional()
  telegramId?: string;

  @IsOptional()
  username?: string;

  @IsOptional()
  phone?: string;

  @IsOptional()
  type?: TYPE_EXCHANGE;

  @IsOptional()
  @IsEnum(STATUS_EXCHANGE)
  statusExchange?: STATUS_EXCHANGE;
}
