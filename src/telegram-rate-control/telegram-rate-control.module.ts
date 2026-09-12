import { Module } from "@nestjs/common";

import { AuthModule } from "src/auth/auth.module";
import { ExternalPaymentsModule } from "src/external-payments/external-payments.module";
import { PrismaService } from "src/prisma/prisma.service";
import { RatesModule } from "src/rates/rates.module";
import { TelegramButtonService } from "src/shared/services/telegram-button.service";
import { TelegramMessageService } from "src/shared/services/telegram-message.service";
import { TelegramRateControlService } from "./telegram-rate-control.service";

@Module({
  imports: [AuthModule, RatesModule, ExternalPaymentsModule],
  providers: [
    PrismaService,
    TelegramButtonService,
    TelegramMessageService,
    TelegramRateControlService,
  ],
  exports: [TelegramRateControlService],
})
export class TelegramRateControlModule {}
