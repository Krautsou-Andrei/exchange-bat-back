import { IsString } from "class-validator";

import { CreateExchangeDto } from "src/exchange/dto/exchange.dto";

export class CreateAdminExchangeDto extends CreateExchangeDto {
  @IsString()
  userId!: string;
}
