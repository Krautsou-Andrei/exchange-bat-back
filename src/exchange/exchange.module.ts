import { Module } from "@nestjs/common";
import { PrismaModule } from "src/prisma/prisma.module";
import { ReferralModule } from "src/referral/referral.module";
import { RatesModule } from "src/rates/rates.module";
import { ExchangeController } from "./exchange.controller";
import { ExchangePaymentAutoCancelService } from "./exchange-payment-auto-cancel.service";
import { ExchangeService } from "./exchange.service";
import { RubPaymentProviderService } from "./rub-payment-provider.service";

@Module({
  controllers: [ExchangeController],
  imports: [PrismaModule, RatesModule, ReferralModule],
  providers: [
    ExchangeService,
    RubPaymentProviderService,
    ExchangePaymentAutoCancelService,
  ],
  exports: [ExchangeService],
})
export class ExchangeModule {}
