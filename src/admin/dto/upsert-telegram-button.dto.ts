import { IsOptional, IsString } from "class-validator";

export class UpsertTelegramButtonDto {
  @IsString()
  key!: string;

  @IsString()
  text!: string;

  @IsOptional()
  @IsString()
  textEn?: string;

  @IsString()
  @IsOptional()
  textTh?: string;

  @IsString()
  @IsOptional()
  textZh?: string;

  @IsString()
  url!: string;

  @IsOptional()
  @IsString()
  label?: string;
}
