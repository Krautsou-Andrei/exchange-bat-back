import {
  IsBoolean,
  IsEnum,
  IsArray,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUrl,
  MinLength,
} from "class-validator";
import { Type } from "class-transformer";
import { TELEGRAM_BOT_FUNCTIONALITY } from "@prisma/client";

export class CreateTelegramBotDto {
  @IsString() @MinLength(1) title!: string;
  @IsString() @MinLength(20) botToken!: string;
  @IsString() @MinLength(3) botUsername!: string;
  @IsOptional() @IsString() adminChatId?: string;
  @IsOptional() @IsString() multiflowKycUserId?: string | null;
  @IsOptional() @IsString() diditWorkflowId?: string | null;
  @IsOptional() @IsUrl({ require_tld: false }) appUrl?: string;
  @IsOptional() @IsString() telegramChannelApp?: string;
  @IsOptional() @IsBoolean() isActive?: boolean;
  @IsEnum(TELEGRAM_BOT_FUNCTIONALITY)
  functionality!: TELEGRAM_BOT_FUNCTIONALITY;
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  allowedAdminIds?: string[];
  @IsOptional()
  @IsArray()
  @IsObject({ each: true })
  channelConfigs?: Array<{ title?: string; chatId?: string }>;
  @IsOptional()
  @IsArray()
  @IsObject({ each: true })
  p2pNotificationSettings?: Array<{
    telegramId?: string;
    chatId?: string;
    pollingEnabled?: boolean;
    pollingIntervalMinutes?: number;
    orderTtlMinutes?: number;
  }>;
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  p2pExchangeAccountIds?: string[];
  @IsOptional() @IsBoolean() p2pPollingEnabled?: boolean;
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  p2pPollingIntervalMinutes?: number;
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  p2pOrderTtlMinutes?: number;
}

export class UpdateTelegramBotDto {
  @IsOptional() @IsString() title?: string;
  @IsOptional() @IsString() @MinLength(20) botToken?: string;
  @IsOptional() @IsString() @MinLength(3) botUsername?: string;
  @IsOptional() @IsString() adminChatId?: string;
  @IsOptional() @IsString() multiflowKycUserId?: string | null;
  @IsOptional() @IsString() diditWorkflowId?: string | null;
  @IsOptional() @IsUrl({ require_tld: false }) appUrl?: string;
  @IsOptional() @IsString() telegramChannelApp?: string;
  @IsOptional() @IsBoolean() isActive?: boolean;
  @IsOptional()
  @IsEnum(TELEGRAM_BOT_FUNCTIONALITY)
  functionality?: TELEGRAM_BOT_FUNCTIONALITY;
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  allowedAdminIds?: string[];
  @IsOptional()
  @IsArray()
  @IsObject({ each: true })
  channelConfigs?: Array<{ title?: string; chatId?: string }>;
  @IsOptional()
  @IsArray()
  @IsObject({ each: true })
  p2pNotificationSettings?: Array<{
    telegramId?: string;
    chatId?: string;
    pollingEnabled?: boolean;
    pollingIntervalMinutes?: number;
    orderTtlMinutes?: number;
  }>;
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  p2pExchangeAccountIds?: string[];
  @IsOptional() @IsBoolean() p2pPollingEnabled?: boolean;
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  p2pPollingIntervalMinutes?: number;
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  p2pOrderTtlMinutes?: number;
}
