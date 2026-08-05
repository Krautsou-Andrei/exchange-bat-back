import { Module } from "@nestjs/common";
import { AdminService } from "./admin.service";
import { AdminController } from "./admin.controller";
import { CryptoModule } from "src/crypto/crypto.module";
import { PrismaService } from "src/prisma/prisma.service";
import { RatesModule } from "src/rates/rates.module";
import { TelegramMessageService } from "src/shared/services/telegram-message.service";
import { TelegramButtonService } from "src/shared/services/telegram-button.service";
import { TransactionService } from "src/transaction/transaction.service";
import { ExchangeModule } from "src/exchange/exchange.module";
import { ReferralModule } from "src/referral/referral.module";
import { SupportChatModule } from "src/support-chat/support-chat.module";
import { TelegramModule } from "src/telegram/telegram.module";
import { ExchangeApiAccountsModule } from "src/exchange-api-accounts/exchange-api-accounts.module";
import { ExchangeApiAccountsService } from "src/exchange-api-accounts/exchange-api-accounts.service";
import { SecretCryptoService } from "src/shared/services/secret-crypto.service";
import { UserModule } from "src/user/user.module";
import { ExternalPaymentsModule } from "src/external-payments/external-payments.module";

@Module({
  imports: [
    CryptoModule,
    ExchangeModule,
    ReferralModule,
    SupportChatModule,
    TelegramModule,
    ExchangeApiAccountsModule,
    RatesModule,
    UserModule,
    ExternalPaymentsModule,
  ],
  controllers: [AdminController],
  providers: [
    AdminService,
    PrismaService,
    TransactionService,
    TelegramMessageService,
    TelegramButtonService,
    ExchangeApiAccountsService,
    SecretCryptoService,
  ],
})
export class AdminModule {}
