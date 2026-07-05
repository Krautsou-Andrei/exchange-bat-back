import { Module } from "@nestjs/common";
import { AdminService } from "./admin.service";
import { AdminController } from "./admin.controller";
import { CryptoModule } from "src/crypto/crypto.module";
import { PrismaService } from "src/prisma/prisma.service";
import { RatesService } from "src/rates/rates.service";
import { TelegramMessageService } from "src/shared/services/telegram-message.service";
import { TelegramButtonService } from "src/shared/services/telegram-button.service";
import { TransactionService } from "src/transaction/transaction.service";
import { ExchangeModule } from "src/exchange/exchange.module";
import { ReferralModule } from "src/referral/referral.module";
import { SupportChatModule } from "src/support-chat/support-chat.module";
import { TelegramModule } from "src/telegram/telegram.module";

@Module({
  imports: [
    CryptoModule,
    ExchangeModule,
    ReferralModule,
    SupportChatModule,
    TelegramModule,
  ],
  controllers: [AdminController],
  providers: [
    AdminService,
    PrismaService,
    RatesService,
    TransactionService,
    TelegramMessageService,
    TelegramButtonService,
  ],
})
export class AdminModule {}
