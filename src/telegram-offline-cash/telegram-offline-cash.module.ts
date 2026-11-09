import { Module } from "@nestjs/common";
import { AuthModule } from "src/auth/auth.module";
import { PrismaService } from "src/prisma/prisma.service";
import { RatesModule } from "src/rates/rates.module";
import { SecretCryptoService } from "src/shared/services/secret-crypto.service";
import { TelegramButtonService } from "src/shared/services/telegram-button.service";
import { TelegramMessageService } from "src/shared/services/telegram-message.service";
import {
  OfflineCashAdminController,
  OfflineCashDiditController,
} from "./offline-cash-admin.controller";
import { OfflineCashService } from "./offline-cash.service";
import { OfflineCashStorageService } from "./offline-cash-storage.service";
import { TelegramOfflineCashBotService } from "./telegram-offline-cash-bot.service";

@Module({
  imports: [AuthModule, RatesModule],
  controllers: [OfflineCashAdminController, OfflineCashDiditController],
  providers: [
    PrismaService,
    SecretCryptoService,
    TelegramMessageService,
    TelegramButtonService,
    OfflineCashStorageService,
    OfflineCashService,
    TelegramOfflineCashBotService,
  ],
  exports: [OfflineCashService, TelegramOfflineCashBotService],
})
export class TelegramOfflineCashModule {}
