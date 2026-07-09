import { Module } from "@nestjs/common";
import { PrismaModule } from "src/prisma/prisma.module";
import { ExchangeApiAccountsService } from "./exchange-api-accounts.service";
import { SecretCryptoService } from "src/shared/services/secret-crypto.service";

@Module({
  imports: [PrismaModule],
  providers: [ExchangeApiAccountsService, SecretCryptoService],
  exports: [ExchangeApiAccountsService],
})
export class ExchangeApiAccountsModule {}
