import { Module } from "@nestjs/common";
import { PrismaModule } from "src/prisma/prisma.module";
import { RatesModule } from "src/rates/rates.module";
import { ExchangeController } from "./exchange.controller";
import { ExchangeService } from "./exchange.service";
import { RubPaymentProviderService } from "./rub-payment-provider.service";

@Module({
  controllers: [ExchangeController],
  imports: [PrismaModule, RatesModule],
  providers: [ExchangeService, RubPaymentProviderService],
  exports: [ExchangeService],
})
export class ExchangeModule {}
