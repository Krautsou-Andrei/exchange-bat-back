import { IsString, IsIn } from "class-validator";

export class PresignedUrlRequestDto {
  @IsString()
  @IsIn(["image/jpeg", "image/png", "image/webp", "application/pdf"])
  content_type: string;
}
