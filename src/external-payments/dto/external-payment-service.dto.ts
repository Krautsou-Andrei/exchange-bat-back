import { Type } from "class-transformer";
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  MinLength,
} from "class-validator";

export class CreateExternalPaymentServiceDto {
  @IsString()
  title!: string;

  @IsOptional()
  @IsIn(["DIGISELLER", "API"])
  type?: "DIGISELLER" | "API";

  @IsOptional()
  @IsString()
  apiKey?: string;

  @IsOptional()
  @IsString()
  sellerId?: string;

  @IsOptional()
  @IsString()
  paymentMethodId?: string;

  @IsString()
  @MinLength(1)
  secret!: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  allowedIps?: string[];

  @IsOptional()
  @IsString()
  rubPaymentApiUrl?: string;

  @IsOptional()
  @IsString()
  rubPaymentApiKeyAuth?: string;

  @IsOptional()
  @IsString()
  rubPaymentTerminalName?: string;

  @IsOptional()
  @IsString()
  rubPaymentTerminalKey?: string;

  @IsOptional()
  @IsIn(["CBR", "RAPIRA", "ARBIPAY", "TWO_CAN", "MULTIFLOW", "DOVERKAPAY"])
  rubPaymentRateSource?:
    | "CBR"
    | "RAPIRA"
    | "ARBIPAY"
    | "TWO_CAN"
    | "MULTIFLOW"
    | "DOVERKAPAY";

  @IsOptional()
  @IsIn(["CBR", "RAPIRA", "ARBIPAY", "TWO_CAN", "MULTIFLOW", "DOVERKAPAY"])
  rubPaymentProvider?:
    | "CBR"
    | "RAPIRA"
    | "ARBIPAY"
    | "TWO_CAN"
    | "MULTIFLOW"
    | "DOVERKAPAY";
  @IsOptional() @IsString() multiflowKycUserId?: string | null;

  @IsOptional()
  @IsString()
  telegramStatusChatId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  rubPaymentCostPercent?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  rubPaymentMarginPercent?: number;

  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateExternalPaymentServiceDto {
  @IsOptional()
  @IsString()
  title?: string;

  @IsOptional()
  @IsIn(["DIGISELLER", "API"])
  type?: "DIGISELLER" | "API";

  @IsOptional()
  @IsString()
  apiKey?: string | null;

  @IsOptional()
  @IsString()
  sellerId?: string | null;

  @IsOptional()
  @IsString()
  paymentMethodId?: string | null;

  @IsOptional()
  @IsString()
  secret?: string | null;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  allowedIps?: string[];

  @IsOptional()
  @IsString()
  rubPaymentApiUrl?: string | null;

  @IsOptional()
  @IsString()
  rubPaymentApiKeyAuth?: string | null;

  @IsOptional()
  @IsString()
  rubPaymentTerminalName?: string | null;

  @IsOptional()
  @IsString()
  rubPaymentTerminalKey?: string | null;

  @IsOptional()
  @IsIn(["CBR", "RAPIRA", "ARBIPAY", "TWO_CAN", "MULTIFLOW", "DOVERKAPAY"])
  rubPaymentRateSource?:
    | "CBR"
    | "RAPIRA"
    | "ARBIPAY"
    | "TWO_CAN"
    | "MULTIFLOW"
    | "DOVERKAPAY"
    | null;

  @IsOptional()
  @IsIn(["CBR", "RAPIRA", "ARBIPAY", "TWO_CAN", "MULTIFLOW", "DOVERKAPAY"])
  rubPaymentProvider?:
    | "CBR"
    | "RAPIRA"
    | "ARBIPAY"
    | "TWO_CAN"
    | "MULTIFLOW"
    | "DOVERKAPAY"
    | null;
  @IsOptional() @IsString() multiflowKycUserId?: string | null;

  @IsOptional()
  @IsString()
  telegramStatusChatId?: string | null;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  rubPaymentCostPercent?: number | null;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  rubPaymentMarginPercent?: number | null;

  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  isActive?: boolean;
}

export class CreateExternalPaymentPartnerDto {
  @IsString()
  serviceId!: string;

  @IsString()
  title!: string;

  @IsString()
  @MinLength(1)
  apiKey!: string;

  @IsString()
  @MinLength(1)
  secret!: string;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  allowedIps?: string[];

  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateExternalPaymentPartnerDto {
  @IsOptional()
  @IsString()
  serviceId?: string;

  @IsOptional()
  @IsString()
  title?: string;

  @IsOptional()
  @IsString()
  apiKey?: string;

  @IsOptional()
  @IsString()
  secret?: string | null;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  allowedIps?: string[];

  @IsOptional()
  @Type(() => Boolean)
  @IsBoolean()
  isActive?: boolean;
}
