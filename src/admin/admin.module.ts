import { Module } from "@nestjs/common";
import { AdminService } from "./admin.service";
import { AdminController } from "./admin.controller";
import { CryptoModule } from "src/crypto/crypto.module";
import { PrismaService } from "src/prisma/prisma.service";
import { RatesService } from "src/rates/rates.service";
import { TelegramMessageService } from "src/shared/services/telegram-message.service";
import { TelegramButtonService } from "src/shared/services/telegram-button.service";

@Module({
  imports: [CryptoModule],
  controllers: [AdminController],
  providers: [
    AdminService,
    PrismaService,
    RatesService,
    TelegramMessageService,
    TelegramButtonService,
  ],
})
export class AdminModule {}
