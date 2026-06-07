import {
  IsString,
  IsNotEmpty,
  IsOptional,
  IsDecimal,
  IsDefined,
  ValidateIf,
} from "class-validator";

export class CurrencyDto {
  @IsString()
  @IsNotEmpty()
  @IsDefined()
  currency_from: string;

  @IsString()
  @IsNotEmpty()
  @IsDefined()
  currency_to: string;

  @IsOptional()
  @IsString()
  amount_from?: string;

  @IsOptional()
  @IsString()
  amount_to?: string;
}
