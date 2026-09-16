import { Module } from "@nestjs/common";

import { ExchangeModule } from "src/exchange/exchange.module";
import { PrismaModule } from "src/prisma/prisma.module";
import { SecretCryptoService } from "src/shared/services/secret-crypto.service";
import { ExternalPaymentsController } from "./external-payments.controller";
import { ExternalPaymentsService } from "./external-payments.service";
import { PartnerPaymentsController } from "./partner-payments.controller";

@Module({
  imports: [PrismaModule, ExchangeModule],
  controllers: [ExternalPaymentsController, PartnerPaymentsController],
  providers: [ExternalPaymentsService, SecretCryptoService],
  exports: [ExternalPaymentsService],
})
export class ExternalPaymentsModule {}
