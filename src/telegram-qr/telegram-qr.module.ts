import { Module } from "@nestjs/common";
import { PrismaService } from "src/prisma/prisma.service";
import { SecretCryptoService } from "src/shared/services/secret-crypto.service";
import { TelegramQrStaffService } from "./telegram-qr-staff.service";

@Module({
  providers: [PrismaService, SecretCryptoService, TelegramQrStaffService],
  exports: [TelegramQrStaffService],
})
export class TelegramQrModule {}
