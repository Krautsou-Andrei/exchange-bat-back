import { IsBoolean, IsOptional } from "class-validator";
import { Transform } from "class-transformer";

export class GetListSbpDto {
  @Transform(({ value }) => value === "true")
  @IsBoolean()
  @IsOptional()
  isDrActive?: boolean;
}
