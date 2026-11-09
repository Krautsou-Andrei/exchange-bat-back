import { Type } from "class-transformer";
import {
  IsArray,
  IsBoolean,
  IsEnum,
  IsOptional,
  IsString,
  IsNumber,
  MaxLength,
  MinLength,
} from "class-validator";
import { OFFLINE_MOVEMENT_TYPE } from "@prisma/client";

export class CreateOfflineCashierDto {
  @IsString()
  @MinLength(1)
  botId!: string;

  @IsString()
  @MinLength(1)
  telegramId!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(120)
  displayName!: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  username?: string;
}

export class CreateOfflineCashDeskDto {
  @IsString()
  @MinLength(1)
  botId!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(120)
  title!: string;

  @IsOptional()
  @IsString()
  assignedCashierId?: string | null;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  currencies?: string[];
}

export class UpdateOfflineCashDeskDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  title?: string;

  @IsOptional()
  @IsString()
  assignedCashierId?: string | null;

  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  isStopped?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  stoppedReason?: string | null;
}

export class CreateOfflineMovementDto {
  @IsString()
  @MinLength(1)
  deskId!: string;

  @IsEnum(OFFLINE_MOVEMENT_TYPE)
  type!: OFFLINE_MOVEMENT_TYPE;

  @IsString()
  @MinLength(1)
  currency!: string;

  @IsString()
  amount!: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  reason?: string;
}

export class CloseOfflineShiftDto {
  @IsArray()
  balances!: Array<{ currency: string; amount: number }>;
}

export class UpdateOfflineBotSettingsDto {
  @IsOptional()
  @IsString()
  adminChatId?: string | null;

  @IsOptional()
  @IsString()
  documentChatId?: string | null;

  @IsOptional()
  @IsString()
  diditApiKey?: string;

  @IsOptional()
  @IsString()
  diditWebhookSecret?: string;

  @IsOptional()
  @IsString()
  diditWorkflowId?: string | null;

  @IsOptional()
  @IsString()
  diditApplicationId?: string | null;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  diditKycValidityDays?: number;

  @IsOptional()
  @IsString()
  driveCredentials?: string;

  @IsOptional()
  @IsString()
  driveSharedDriveId?: string | null;

  @IsOptional()
  @IsString()
  driveFolderId?: string | null;

  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  driveExportEnabled?: boolean;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  taxPercent?: number;

  @IsOptional()
  @IsString()
  reportCurrency?: string | null;
}
