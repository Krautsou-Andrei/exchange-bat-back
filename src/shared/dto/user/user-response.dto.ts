import { ApiProperty } from "@nestjs/swagger";

export class UserResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  username!: string;

  @ApiProperty({ required: false, nullable: true })
  telegramId?: string | null;

  @ApiProperty({ required: false, nullable: true })
  email?: string | null;

  @ApiProperty()
  accountId!: string;

  @ApiProperty({ required: false, nullable: true })
  phone?: string | null;

  @ApiProperty()
  address!: string;

  @ApiProperty()
  passport!: string;

  @ApiProperty({ type: String, format: "date-time" })
  createdAt!: string;

  @ApiProperty({ type: String, format: "date-time" })
  updatedAt!: string;
}
