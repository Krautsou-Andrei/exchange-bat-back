import { IsOptional } from "class-validator";

export class GetUsersDto {
  @IsOptional()
  page: number = 1;

  @IsOptional()
  limit: number = 10;

  @IsOptional()
  id?: string;

  @IsOptional()
  telegramId?: string;

  @IsOptional()
  username?: string;

  @IsOptional()
  phone?: string;
}
