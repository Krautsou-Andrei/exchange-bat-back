import { ApiProperty } from "@nestjs/swagger";

export class CommonResponseDto {
  @ApiProperty({ example: 400 })
  statusCode: number;

  @ApiProperty()
  success: boolean;

  @ApiProperty()
  message: string;
}
