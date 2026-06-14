import { STATUS_EXCHANGE, TYPE_EXCHANGE } from "@prisma/client";
import { IsEnum, IsString, IsNumber, IsOptional } from "class-validator";

export class UpdateExchangeDto {
  @IsEnum(TYPE_EXCHANGE)
  @IsOptional()
  type?: TYPE_EXCHANGE;

  @IsString()
  @IsOptional()
  fromCurrency?: string;

  @IsString()
  @IsOptional()
  toCurrency?: string;

  @IsString()
  @IsOptional()
  amount?: string;

  @IsNumber()
  @IsOptional()
  fromAmount?: number;

  @IsNumber()
  @IsOptional()
  toAmount?: number;

  @IsNumber()
  @IsOptional()
  rate?: number;

  @IsString()
  @IsOptional()
  bank?: string;

  @IsString()
  @IsOptional()
  wallet?: string;

  @IsNumber()
  @IsOptional()
  card?: number;

  @IsEnum(STATUS_EXCHANGE)
  @IsOptional()
  statusExchange?: STATUS_EXCHANGE;

  @IsEnum(STATUS_EXCHANGE)
  @IsOptional()
  statusPayment?: STATUS_EXCHANGE;

  @IsEnum(STATUS_EXCHANGE)
  @IsOptional()
  statusPayout?: STATUS_EXCHANGE;
}
