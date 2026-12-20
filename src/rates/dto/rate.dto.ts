import { Type } from "class-transformer";
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsIn,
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

  @IsOptional()
  @IsString()
  receiveMethodId?: string;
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

  @IsOptional()
  @IsString()
  fromRate?: string;

  @IsOptional()
  @IsString()
  toRate?: string;

  @IsOptional()
  @IsString()
  rateFromAmount?: string;

  @IsOptional()
  @IsString()
  rateToAmount?: string;

  @IsOptional()
  @IsString()
  receiveMethodId?: string;

  @IsOptional()
  @IsIn(["PERCENT", "ABSOLUTE"])
  updateMode?: "PERCENT" | "ABSOLUTE";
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

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  order?: number;

  @IsOptional()
  @IsString()
  rateFromAmount?: string;

  @IsOptional()
  @IsString()
  rateToAmount?: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  paymentMethodIds?: string[];

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  receiveMethodIds?: string[];

  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  rounded?: boolean;

  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  showInQrBot?: boolean;

  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  hiddenInMiniApp?: boolean;

  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  offlineCashEnabled?: boolean;

  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  offlineCashSuspended?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  offlineRoundingFromStep?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  offlineRoundingToStep?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  offlineCostRate?: number | null;

  // режим обновления пары, время DAILY (HH:MM по Бангкоку), максимум курса
  @IsOptional()
  @IsIn(["AUTO", "MANUAL", "DAILY"])
  autoUpdateMode?: "AUTO" | "MANUAL" | "DAILY";

  @IsOptional()
  @IsString()
  autoUpdateTime?: string | null;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  maxRate?: number | null;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  roundingStep?: number;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => RateRangeDto)
  ranges!: RateRangeDto[];
}
