import { ADMIN_ROLES } from "@prisma/client";
import {
  IsBoolean,
  IsEnum,
  IsOptional,
  IsString,
  MinLength,
} from "class-validator";

export class CreateAdminDto {
  @IsString()
  username!: string;

  @IsString()
  @MinLength(6)
  password!: string;

  @IsString()
  @MinLength(6)
  repeatedPassword!: string;

  @IsString()
  telegramId!: string;

  @IsOptional()
  @IsString()
  phone?: string;

  @IsOptional()
  @IsEnum(ADMIN_ROLES)
  role?: ADMIN_ROLES;

  @IsOptional()
  @IsBoolean()
  hasSuperAdminAccess?: boolean;
}

export class UpdateAdminDto {
  @IsOptional()
  @IsString()
  username?: string;

  @IsOptional()
  @IsString()
  @MinLength(6)
  password?: string;

  @IsOptional()
  @IsString()
  telegramId?: string;

  @IsOptional()
  @IsString()
  phone?: string;

  @IsOptional()
  @IsEnum(ADMIN_ROLES)
  role?: ADMIN_ROLES;

  @IsOptional()
  @IsBoolean()
  hasSuperAdminAccess?: boolean;
}
