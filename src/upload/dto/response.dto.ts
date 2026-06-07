import { IsBoolean, IsString } from "class-validator";

export class UploadResponseDto {
  @IsString()
  upload_url: string;

  @IsString()
  file_key: string;
}

export class DownloadResponseDto {
  @IsString()
  download_url: string;

  @IsString()
  file_key: string;

  @IsBoolean()
  exists: boolean;
}
