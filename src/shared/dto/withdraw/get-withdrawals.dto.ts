import { IsOptional } from "class-validator";

export class GetWithdrawDto {
  @IsOptional()
  page: number = 1;

  @IsOptional()
  limit: number = 10;

  @IsOptional()
  id?: string;

  @IsOptional()
  userId?: string;
}
