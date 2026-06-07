import { IsNumber, IsOptional, IsString } from "class-validator";

export class CreatePayoutRubDto {
  @IsString()
  userId: string;

  @IsNumber()
  amount: number;

  @IsString()
  bankId: string;

  @IsString()
  phone: string;

  //Это костыль, они нигде не испольщуются
  @IsString()
  @IsOptional()
  id?: string;
  @IsString()
  @IsOptional()
  url?: string;
}
