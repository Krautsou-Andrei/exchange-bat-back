import { Type } from "class-transformer";
import { IsNumber, IsNumberString, IsOptional, IsString } from "class-validator";

export class GetRatesDto {
  @IsOptional()
  @IsNumberString()
  page?: string;

  @IsOptional()
  @IsNumberString()
  limit?: string;

  @IsOptional()
  @IsString()
  fromCurrency?: string;

  @IsOptional()
  @IsString()
  toCurrency?: string;

  @IsOptional()
  @IsNumberString()
  amount?: string;
}

export class UpsertRateDto {
  @IsString()
  fromCountry!: string;

  @IsString()
  fromCurrency!: string;

  @IsString()
  toCountry!: string;

  @IsString()
  toCurrency!: string;

  @IsString()
  fromRate!: string;

  @IsString()
  toRate!: string;

  @Type(() => Number)
  @IsNumber()
  minAmount!: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  maxAmount?: number;
}
