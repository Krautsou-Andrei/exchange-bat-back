import { IsOptional } from "class-validator";

export class GetUsersDto {
  @IsOptional()
  page: number = 1;

  @IsOptional()
  limit: number = 10;

  @IsOptional()
  sortField?: string;

  @IsOptional()
  sortOrder?: string;

  @IsOptional()
  id?: string;

  @IsOptional()
  search?: string;

  @IsOptional()
  telegramId?: string;

  @IsOptional()
  username?: string;

  @IsOptional()
  firstName?: string;

  @IsOptional()
  lastName?: string;

  @IsOptional()
  email?: string;

  @IsOptional()
  phone?: string;

  @IsOptional()
  accountId?: string;

  @IsOptional()
  address?: string;

  @IsOptional()
  wallet?: string;

  @IsOptional()
  altunWallet?: string;

  @IsOptional()
  referralCode?: string;

  @IsOptional()
  inviterCode?: string;

  @IsOptional()
  diditStatus?: string;

  @IsOptional()
  role?: string;

  @IsOptional()
  status?: string;

  @IsOptional()
  verify?: string;

  @IsOptional()
  startVerify?: string;

  @IsOptional()
  verifyAddress?: string;

  @IsOptional()
  verifyPassport?: string;
}
