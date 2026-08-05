import { Type } from "class-transformer";
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  MinLength,
} from "class-validator";

export class CreateExternalPaymentServiceDto {
  @IsString()
  title!: string;

  @IsOptional()
  @IsIn(["DIGISELLER"])
  type?: "DIGISELLER";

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
  @Type(() => Boolean)
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateExternalPaymentServiceDto {
  @IsOptional()
  @IsString()
  title?: string;

  @IsOptional()
  @IsIn(["DIGISELLER"])
  type?: "DIGISELLER";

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
  @Type(() => Boolean)
  @IsBoolean()
  isActive?: boolean;
}
