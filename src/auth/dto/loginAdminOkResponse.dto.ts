import { ApiProperty } from "@nestjs/swagger";
import { AdminOkResponseDto } from "src/shared/dto/adminOkResponseDto";

export class LoginAdminOkResponseDto {
  @ApiProperty()
  user: AdminOkResponseDto;

  @ApiProperty()
  token: string;
}
