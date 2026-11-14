import { Module } from "@nestjs/common";

import { ExchangeModule } from "src/exchange/exchange.module";
import { PrismaModule } from "src/prisma/prisma.module";
import { RatesModule } from "src/rates/rates.module";
import { SecretCryptoService } from "src/shared/services/secret-crypto.service";
import { SharedModule } from "src/shared/shared.module";
import { TelegramButtonService } from "src/shared/services/telegram-button.service";
import { TelegramMessageService } from "src/shared/services/telegram-message.service";
import { ExternalPaymentsController } from "./external-payments.controller";
import { ExternalPaymentsService } from "./external-payments.service";
import { PartnerPaymentsController } from "./partner-payments.controller";

@Module({
  imports: [PrismaModule, ExchangeModule, RatesModule, SharedModule],
  controllers: [ExternalPaymentsController, PartnerPaymentsController],
  providers: [
    ExternalPaymentsService,
    SecretCryptoService,
    TelegramMessageService,
    TelegramButtonService,
  ],
  exports: [ExternalPaymentsService],
})
export class ExternalPaymentsModule {}
