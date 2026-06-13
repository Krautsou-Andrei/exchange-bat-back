import { STATUS_EXCHANGE, TRANSACTIONS_TYPE } from "@prisma/client";
import { Type } from "class-transformer";
import { IsEnum, IsNumber, IsOptional, IsString } from "class-validator";

export class GetTransactionHistoryDto {
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  limit?: number;
}

export class CreateTransactionDto {
  @IsOptional()
  @IsEnum(TRANSACTIONS_TYPE)
  type?: TRANSACTIONS_TYPE;

  @IsString()
  fromCurrency!: string;

  @IsString()
  toCurrency!: string;

  @Type(() => Number)
  @IsNumber()
  amount!: number;

  @Type(() => Number)
  @IsNumber()
  commission!: number;

  @IsString()
  walletFrom!: string;

  @IsString()
  walletTo!: string;

  @IsString()
  addressFrom!: string;

  @IsString()
  addressTo!: string;
}

export class UpdateTransactionDto {
  @IsOptional()
  @IsEnum(TRANSACTIONS_TYPE)
  type?: TRANSACTIONS_TYPE;

  @IsOptional()
  @IsString()
  currency_from?: string;

  @IsOptional()
  @IsString()
  currency_to?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  amount?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  commission?: number;

  @IsOptional()
  @IsString()
  wallet_from?: string;

  @IsOptional()
  @IsString()
  wallet_to?: string;

  @IsOptional()
  @IsString()
  address_from?: string;

  @IsOptional()
  @IsString()
  address_to?: string;

  @IsOptional()
  @IsEnum(STATUS_EXCHANGE)
  status?: STATUS_EXCHANGE;
}

export class GetTransactionsDto {
  @IsOptional()
  page?: number;
  @IsOptional()
  limit?: number;
  @IsOptional()
  id?: string;
  @IsOptional()
  userId?: string;
  @IsOptional()
  type?: string;
}
