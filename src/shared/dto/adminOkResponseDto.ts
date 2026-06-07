import { ApiProperty } from "@nestjs/swagger";
import { ADMIN_ROLES } from "@prisma/client";

export class AdminOkResponseDto {
  @ApiProperty()
  id: string;

  @ApiProperty()
  username: string;

  @ApiProperty({ enum: ADMIN_ROLES, enumName: "ADMIN_ROLES" })
  role: ADMIN_ROLES;

  @ApiProperty({ type: String, format: "date-time" })
  createdAt: string;

  @ApiProperty({ type: String, format: "date-time" })
  updatedAt: string;
}
