import { IsString } from "class-validator";

import { CreateTransactionDto } from "src/transaction/dto/transaction.dto";

export class CreateAdminTransactionDto extends CreateTransactionDto {
  @IsString()
  userId!: string;
}
