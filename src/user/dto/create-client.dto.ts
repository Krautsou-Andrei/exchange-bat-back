import { Transform } from "class-transformer";
import { IsString, IsOptional, IsBoolean } from "class-validator";

export class CreateClientRequestDto {
  @IsString()
  phone: string;

  @IsString()
  @IsOptional()
  passport_type: string;

  @IsOptional()
  @IsString()
  address?: string;

  @Transform(({ value }) => value === "true")
  @IsOptional()
  @IsBoolean()
  isExamplePassport?: boolean;

  @Transform(({ value }) => value === "true")
  @IsOptional()
  @IsBoolean()
  isExampleRegister?: boolean;

  @Transform(({ value }) => value === "true")
  @IsOptional()
  @IsBoolean()
  isExampleSelfy?: boolean;
}
