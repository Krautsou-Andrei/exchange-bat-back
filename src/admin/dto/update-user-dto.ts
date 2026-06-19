import {
  START_VERIFY,
  ROLE,
  STATUS_USER,
  STATUS_VERIFY,
  STATUS_VERIFY_ADDRESS,
  STATUS_VERIFY_PASSPORT,
} from "@prisma/client";
import {
  IsArray,
  IsBoolean,
  IsEnum,
  IsNumber,
  IsOptional,
  IsString,
} from "class-validator";

export class UpdateUserDto {
  @IsString()
  @IsOptional()
  telegramId?: string;

  @IsString()
  @IsOptional()
  telegramLanguage?: string;

  @IsString()
  @IsOptional()
  username?: string;

  @IsString()
  @IsOptional()
  email?: string;

  @IsString()
  @IsOptional()
  firstName?: string;

  @IsString()
  @IsOptional()
  lastName?: string;

  @IsEnum(ROLE)
  @IsOptional()
  role?: ROLE;

  @IsString()
  @IsOptional()
  phone?: string;

  @IsString()
  @IsOptional()
  accountId?: string;

  @IsString()
  @IsOptional()
  address?: string;

  @IsString()
  @IsOptional()
  wallet?: string;

  @IsString()
  @IsOptional()
  altunWallet?: string;

  @IsString()
  @IsOptional()
  passport?: string;

  @IsString()
  @IsOptional()
  addressPhoto?: string;

  @IsString()
  @IsOptional()
  selfiePhoto?: string;

  @IsString()
  @IsOptional()
  passportPhoto?: string;

  @IsArray()
  @IsString({ each: true })
  @IsOptional()
  verifyPhones?: string[];

  @IsString()
  @IsOptional()
  diditSessionId?: string;

  @IsString()
  @IsOptional()
  diditSessionUrl?: string;

  @IsString()
  @IsOptional()
  diditStatus?: string;

  @IsString()
  @IsOptional()
  error?: string;

  @IsString()
  @IsOptional()
  inviterCode?: string;

  @IsString()
  @IsOptional()
  referralCode?: string;

  @IsNumber()
  @IsOptional()
  refLevel1?: number;

  @IsNumber()
  @IsOptional()
  refLevel2?: number;

  @IsNumber()
  @IsOptional()
  refTransaction?: number;

  @IsNumber()
  @IsOptional()
  balance?: number;

  @IsBoolean()
  @IsOptional()
  isExamplePassport?: boolean;

  @IsBoolean()
  @IsOptional()
  isExampleRegister?: boolean;

  @IsBoolean()
  @IsOptional()
  isExampleSelfy?: boolean;

  @IsEnum(STATUS_USER)
  @IsOptional()
  status?: STATUS_USER;

  @IsEnum(STATUS_VERIFY)
  @IsOptional()
  verify?: STATUS_VERIFY;

  @IsEnum(START_VERIFY)
  @IsOptional()
  startVerify?: START_VERIFY;

  @IsEnum(STATUS_VERIFY_PASSPORT)
  @IsOptional()
  verifyAddress?: STATUS_VERIFY_PASSPORT;

  @IsEnum(STATUS_VERIFY_ADDRESS)
  @IsOptional()
  verifyPassport?: STATUS_VERIFY_ADDRESS;
}
