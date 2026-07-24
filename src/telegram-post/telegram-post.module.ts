import { Module } from "@nestjs/common";

import { PrismaService } from "src/prisma/prisma.service";
import { RatesModule } from "src/rates/rates.module";
import { SecretCryptoService } from "src/shared/services/secret-crypto.service";
import { TelegramPostBotService } from "./telegram-post-bot.service";
import { TelegramPostSchedulerService } from "./telegram-post-scheduler.service";

@Module({
  imports: [RatesModule],
  providers: [
    PrismaService,
    SecretCryptoService,
    TelegramPostBotService,
    TelegramPostSchedulerService,
  ],
  exports: [TelegramPostBotService, TelegramPostSchedulerService],
})
export class TelegramPostModule {}
