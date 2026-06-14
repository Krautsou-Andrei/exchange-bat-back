import { Type } from "class-transformer";
import {
  ArrayMinSize,
  IsArray,
  IsNumber,
  IsNumberString,
  IsOptional,
  IsString,
  ValidateNested,
} from "class-validator";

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

export class RateRangeDto {
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  minAmount?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  maxAmount?: number;

  @IsString()
  fromRate!: string;

  @IsString()
  toRate!: string;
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

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  exchangeMinAmount?: number;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => RateRangeDto)
  ranges!: RateRangeDto[];
}
