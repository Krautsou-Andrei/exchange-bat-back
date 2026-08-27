import { TYPE_EXCHANGE } from "@prisma/client";
import { Type } from "class-transformer";
import { IsEnum, IsNumber, IsOptional, IsString } from "class-validator";

export class GetExchangeHistoryDto {
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  limit?: number;
}

export class CalculateExchangeDto {
  @IsString()
  fromCurrency!: string;

  @IsString()
  toCurrency!: string;

  @Type(() => Number)
  @IsNumber()
  amount!: number;

  @IsString()
  amountCurrency!: string;

  @IsOptional()
  @IsString()
  calculationFromCurrency?: string;

  @IsOptional()
  @IsString()
  calculationToCurrency?: string;

  @IsOptional()
  @IsString()
  receiveMethodId?: string;
}

export class CreateExchangeDto {
  @IsOptional()
  @IsEnum(TYPE_EXCHANGE)
  type?: TYPE_EXCHANGE;

  @IsString()
  fromCurrency!: string;

  @IsString()
  toCurrency!: string;

  @Type(() => Number)
  @IsNumber()
  fromAmount!: number;

  @Type(() => Number)
  @IsNumber()
  toAmount!: number;

  @IsString()
  rate!: string;

  @IsOptional()
  @IsString()
  rateId?: string;

  @IsOptional()
  @IsString()
  receiveMethodId?: string;

  @IsOptional()
  @IsString()
  bank?: string;

  @IsOptional()
  @IsString()
  bankId?: string;

  @IsOptional()
  @IsString()
  phone?: string;

  @IsOptional()
  @IsString()
  wallet?: string;

  @IsOptional()
  @IsString()
  card?: string;

  @IsOptional()
  @IsString()
  paymentMethod?: string;

  @IsOptional()
  @IsString()
  commission?: string;

  @IsOptional()
  @IsString()
  commissionBlockChein?: string;
}
