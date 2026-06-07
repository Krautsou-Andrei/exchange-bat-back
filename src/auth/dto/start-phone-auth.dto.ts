import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsNotEmpty, IsOptional, IsString } from "class-validator";

export class StartPhoneAuthDto {
  @IsString()
  @IsNotEmpty()
  @ApiProperty()
  phone?: string;

  @IsString()
  @IsOptional()
  @ApiPropertyOptional()
  refCode?: string;
}
