import { ApiPropertyOptional } from "@nestjs/swagger";
import { IsOptional, IsString } from "class-validator";

export class StartTelegramAuthDto {
  @IsString()
  @IsOptional()
  @ApiPropertyOptional()
  refCode?: string;
}
