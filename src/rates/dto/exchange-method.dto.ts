import { Type } from "class-transformer";
import { IsBoolean, IsIn, IsInt, IsOptional, IsString } from "class-validator";

export const EXCHANGE_METHOD_TYPES = ["PAYMENT", "RECEIVE"] as const;
export const EXCHANGE_METHOD_ICONS = [
  "bank",
  "cash",
  "delivery",
  "atm",
  "qr_payment",
  "qr",
] as const;

export class UpsertExchangeMethodDto {
  @IsString()
  id!: string;

  @IsIn(EXCHANGE_METHOD_TYPES)
  type!: (typeof EXCHANGE_METHOD_TYPES)[number];

  @IsString()
  title!: string;

  @IsOptional()
  @IsString()
  titleEn?: string;

  @IsOptional()
  @IsString()
  titleTh?: string;

  @IsOptional()
  @IsString()
  titleZh?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsString()
  descriptionEn?: string;

  @IsOptional()
  @IsString()
  descriptionTh?: string;

  @IsOptional()
  @IsString()
  descriptionZh?: string;

  @IsOptional()
  @IsString()
  time?: string;

  @IsOptional()
  @IsString()
  timeEn?: string;

  @IsOptional()
  @IsString()
  timeTh?: string;

  @IsOptional()
  @IsString()
  timeZh?: string;

  @IsIn(EXCHANGE_METHOD_ICONS)
  icon!: (typeof EXCHANGE_METHOD_ICONS)[number];

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  order?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsBoolean()
  rounded?: boolean;
}
