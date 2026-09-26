import { Module } from "@nestjs/common";

import { QrImageService } from "./services/qr-image.service";

@Module({
  providers: [QrImageService],
  exports: [QrImageService],
})
export class SharedModule {}
