import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsNotEmpty, IsOptional, IsString } from "class-validator";

export class VerifyPhoneAuthDto {
  @IsString()
  @IsNotEmpty()
  @ApiProperty()
  phone!: string;

  @IsString()
  @IsNotEmpty()
  @ApiProperty()
  code?: string;

  @IsString()
  @IsOptional()
  @ApiPropertyOptional()
  refCode?: string;
}
