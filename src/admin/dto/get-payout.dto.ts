import { IsOptional } from "class-validator";

export class GetPayoutDto {
  @IsOptional()
  page: number = 1;

  @IsOptional()
  limit: number = 10;

  @IsOptional()
  id?: string;

  @IsOptional()
  userId?: string;

  @IsOptional()
  currency?: string;
}
