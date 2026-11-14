import { Module } from "@nestjs/common";
import { AuthModule } from "src/auth/auth.module";
import { ExchangeModule } from "src/exchange/exchange.module";
import { ExternalPaymentsModule } from "src/external-payments/external-payments.module";
import { PrismaService } from "src/prisma/prisma.service";
import { SecretCryptoService } from "src/shared/services/secret-crypto.service";
import { TelegramMessageService } from "src/shared/services/telegram-message.service";
import { TelegramButtonService } from "src/shared/services/telegram-button.service";
import { SharedModule } from "src/shared/shared.module";
import { TelegramPostModule } from "src/telegram-post/telegram-post.module";
import { TelegramRateControlModule } from "src/telegram-rate-control/telegram-rate-control.module";
import { UserModule } from "src/user/user.module";
import { TelegramQrBotService } from "./telegram-qr-bot.service";
import { TelegramQrStaffService } from "./telegram-qr-staff.service";

@Module({
  imports: [
    AuthModule,
    ExchangeModule,
    ExternalPaymentsModule,
    TelegramPostModule,
    TelegramRateControlModule,
    SharedModule,
    UserModule,
  ],
  providers: [
    PrismaService,
    SecretCryptoService,
    TelegramMessageService,
    TelegramButtonService,
    TelegramQrBotService,
    TelegramQrStaffService,
  ],
  exports: [TelegramQrBotService, TelegramQrStaffService],
})
export class TelegramQrModule {}
