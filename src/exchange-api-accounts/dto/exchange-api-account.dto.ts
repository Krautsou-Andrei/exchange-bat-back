import { EXCHANGE_API_PROVIDER } from "@prisma/client";
import {
  IsBoolean,
  IsEnum,
  IsNumber,
  IsOptional,
  IsString,
  IsUrl,
  MinLength,
} from "class-validator";

export class CreateExchangeApiAccountDto {
  @IsString() @MinLength(1) title!: string;
  @IsEnum(EXCHANGE_API_PROVIDER) exchangeId!: EXCHANGE_API_PROVIDER;
  @IsUrl({ require_tld: false }) apiBaseUrl!: string;
  @IsOptional() @IsString() p2pOpenOrdersPath?: string;
  @IsString() @MinLength(1) apiKey!: string;
  @IsString() @MinLength(1) apiSecret!: string;
  @IsOptional() @IsString() apiPassphrase?: string;
  @IsOptional() @IsNumber() balanceHoldUsd?: number;
  @IsOptional() @IsBoolean() balanceBotEnabled?: boolean;
  @IsOptional() @IsBoolean() p2pBotEnabled?: boolean;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

export class UpdateExchangeApiAccountDto {
  @IsOptional() @IsString() title?: string;
  @IsOptional()
  @IsEnum(EXCHANGE_API_PROVIDER)
  exchangeId?: EXCHANGE_API_PROVIDER;
  @IsOptional() @IsUrl({ require_tld: false }) apiBaseUrl?: string;
  @IsOptional() @IsString() p2pOpenOrdersPath?: string;
  @IsOptional() @IsString() apiKey?: string;
  @IsOptional() @IsString() apiSecret?: string;
  @IsOptional() @IsString() apiPassphrase?: string;
  @IsOptional() @IsNumber() balanceHoldUsd?: number;
  @IsOptional() @IsBoolean() balanceBotEnabled?: boolean;
  @IsOptional() @IsBoolean() p2pBotEnabled?: boolean;
  @IsOptional() @IsBoolean() isActive?: boolean;
}
