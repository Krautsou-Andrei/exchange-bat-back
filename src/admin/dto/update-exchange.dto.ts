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

  @IsString()
  @IsOptional()
  rate?: string;

  @IsString()
  @IsOptional()
  bank?: string;

  @IsString()
  @IsOptional()
  bankId?: string;

  @IsString()
  @IsOptional()
  phone?: string;

  @IsString()
  @IsOptional()
  wallet?: string;

  @IsString()
  @IsOptional()
  card?: string;

  @IsString()
  @IsOptional()
  txHash?: string;

  @IsString()
  @IsOptional()
  commission?: string;

  @IsString()
  @IsOptional()
  commissionBlockChein?: string;

  @IsString()
  @IsOptional()
  paymentMethod?: string;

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
