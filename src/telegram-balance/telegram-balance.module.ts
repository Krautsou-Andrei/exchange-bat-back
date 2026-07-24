import { Module } from "@nestjs/common";
import { ExchangeApiAccountsModule } from "src/exchange-api-accounts/exchange-api-accounts.module";
import { TelegramButtonService } from "src/shared/services/telegram-button.service";
import { TelegramMessageService } from "src/shared/services/telegram-message.service";
import { TelegramBalancesBotService } from "./telegram-balances-bot.service";

@Module({
  imports: [ExchangeApiAccountsModule],
  providers: [
    TelegramBalancesBotService,
    TelegramButtonService,
    TelegramMessageService,
  ],
  exports: [TelegramBalancesBotService],
})
export class TelegramBalanceModule {}
