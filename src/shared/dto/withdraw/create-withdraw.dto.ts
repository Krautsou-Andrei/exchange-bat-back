import { IsString, IsNumber } from "class-validator";

export class CreateWithdrawRequestDto {
  @IsString()
  wallet: string;

  @IsNumber()
  amount: number;
}
