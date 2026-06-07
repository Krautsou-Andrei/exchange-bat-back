import { Injectable, Logger } from "@nestjs/common";
import axios from "axios";
// import * as fs from "fs";
// import * as path from "path";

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

  // async getFiles(): Promise<Array<Express.Multer.File>> {
  //   const directoryPath = path.join(__dirname);

  //   const files = fs.readdirSync(directoryPath);

  //   const multerFiles: Array<Express.Multer.File> = files
  //     .filter((file) => this.isImageFile(file))
  //     .map((file) => {
  //       const filePath = path.join(directoryPath, file);
  //       const stats = fs.statSync(filePath);

  //       return {
  //         fieldname: "files",
  //         originalname: file,
  //         encoding: "7bit",
  //         mimetype: this.getMimeType(file),
  //         buffer: fs.readFileSync(filePath),
  //         size: stats.size,
  //         stream: null,
  //         destination: directoryPath,
  //         filename: file,
  //         path: filePath,
  //       } as unknown as Express.Multer.File;
  //     });

  //   return multerFiles;
  // }

  // private getMimeType(filename: string): string {
  //   const ext = path.extname(filename).toLowerCase();
  //   switch (ext) {
  //     case ".jpg":
  //     case ".jpeg":
  //       return "image/jpeg";
  //     case ".png":
  //       return "image/png";
  //     case ".gif":
  //       return "image/gif";
  //     default:
  //       return "application/octet-stream";
  //   }
  // }

  // private isImageFile(filename: string): boolean {
  //   const validExtensions = [".jpg", ".jpeg", ".png", ".gif"];
  //   return validExtensions.includes(path.extname(filename).toLowerCase());
  // }

  // async test() {
  //   const files = await this.getFiles();

  //   if (!files.length) {
  //     console.error("No image files found.");
  //     return;
  //   }

  //   console.log("First file mime type:::", files[0].mimetype);

  //   for (const file of files) {
  //     const uploadUrl = await this.getPresignedUrl({
  //       content_type: file.mimetype,
  //     });

  //     console.log("Upload URL:::", uploadUrl.upload_url);
  //     console.log("Upload URL file_key:::", uploadUrl.file_key);
  //     const response = await this.uploadFile(
  //       uploadUrl.upload_url,
  //       file.buffer,
  //       file.mimetype,
  //     );

  //     console.log("Response uploadFile:::", response);
  //   }
  // }

  async getUpload(file_key: string) {
    const url = `${this.apiUrlAltun}/upload/?file_key=${file_key}`;

    const response = await requestAltun<DownloadResponseDto>(url);

    return response.data;
  }
}
