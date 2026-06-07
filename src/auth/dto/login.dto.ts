import { ApiProperty } from "@nestjs/swagger";
import { IsNotEmpty, IsOptional, IsString } from "class-validator";
export class LoginDto {
  @IsNotEmpty()
  @IsString()
  @ApiProperty()
  initData: string;

  @IsString()
  @ApiProperty()
  @IsOptional()
  refCode?: string;
}
