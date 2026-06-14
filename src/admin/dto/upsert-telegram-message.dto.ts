import { IsOptional, IsString } from "class-validator";

export class UpsertTelegramMessageDto {
  @IsString()
  key!: string;

  @IsString()
  text!: string;

  @IsOptional()
  @IsString()
  textEn?: string;

  @IsOptional()
  @IsString()
  textTh?: string;

  @IsOptional()
  @IsString()
  textZh?: string;

  @IsOptional()
  @IsString()
  label?: string;
}
