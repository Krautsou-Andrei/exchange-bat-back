import { Module } from "@nestjs/common";
import { ExchangeApiAccountsModule } from "src/exchange-api-accounts/exchange-api-accounts.module";
import { PrismaModule } from "src/prisma/prisma.module";
import { TelegramP2pOrdersBotService } from "./telegram-p2p-orders-bot.service";

@Module({
  imports: [PrismaModule, ExchangeApiAccountsModule],
  providers: [TelegramP2pOrdersBotService],
  exports: [TelegramP2pOrdersBotService],
})
export class TelegramP2pOrdersModule {}
