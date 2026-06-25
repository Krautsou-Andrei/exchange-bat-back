import { Injectable, Logger } from "@nestjs/common";
import axios from "axios";

import { generateApiHeadersCommon } from "src/shared/api/generate-headers";

import { PresignedUrlRequestDto } from "./dto/presigne-url.dto";
import { DownloadResponseDto, UploadResponseDto } from "./dto/response.dto";
import { requestAltun } from "src/shared/api/request-altun";

@Injectable()
export class UploadService {
  private readonly logger = new Logger(UploadService.name);
  private apiUrlAltun = process.env.APP_URL_ALTUN || "";

  async getPresignedUrl(
    requestDto: PresignedUrlRequestDto,
  ): Promise<UploadResponseDto> {
    const url = `${this.apiUrlAltun}/upload/`;

    const response = await requestAltun<UploadResponseDto>(
      url,
      "POST",
      JSON.stringify(requestDto),
    );

    return response.data;
  }

  async uploadFile(uploadUrl: string, fileBuffer: Buffer, contentType: string) {
    const headers = {
      ...generateApiHeadersCommon(uploadUrl, fileBuffer),
      "Content-Type": contentType,
    };

    const response = await axios.put<UploadResponseDto>(uploadUrl, fileBuffer, {
      headers,
    });

    return response.data;
  }

  async getUpload(file_key: string) {
    const url = `${this.apiUrlAltun}/upload/?file_key=${file_key}`;

    const response = await requestAltun<DownloadResponseDto>(url);

    return response.data;
  }
}
