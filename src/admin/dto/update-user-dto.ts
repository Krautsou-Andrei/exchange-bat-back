import { IsString, IsNumber, IsOptional } from "class-validator";

export class UpdateUserDto {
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

  @IsNumber()
  @IsOptional()
  refLevel1?: number;

  @IsNumber()
  @IsOptional()
  refLevel2?: number;

  @IsNumber()
  @IsOptional()
  balance?: number;
}
