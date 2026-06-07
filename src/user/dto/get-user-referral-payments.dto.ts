import { IsOptional } from "class-validator";

export class GetUserReferralPaymentsDto {
  @IsOptional()
  page: number = 1;

  @IsOptional()
  limit: number = 10;
}
