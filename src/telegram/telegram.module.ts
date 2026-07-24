import { forwardRef, Module } from "@nestjs/common";
import { Agent } from "https";

import { PrismaService } from "src/prisma/prisma.service";

import { ConfigModule, ConfigService } from "@nestjs/config";
import { TelegrafModule } from "nestjs-telegraf";
import { session } from "telegraf";
import { AuthModule } from "src/auth/auth.module";
import { TelegramService } from "./telegram.service";
import { TelegramUpdate } from "./telegram.update";
import { UploadModule } from "src/upload/upload.module";
import { TelegramMessageService } from "src/shared/services/telegram-message.service";
import { TelegramButtonService } from "src/shared/services/telegram-button.service";
import { SupportChatModule } from "src/support-chat/support-chat.module";
import { ExchangeService } from "src/exchange/exchange.service";
import { ExchangeModule } from "src/exchange/exchange.module";
import { RatesService } from "src/rates/rates.service";
import { RatesModule } from "src/rates/rates.module";
import { RubPaymentProviderService } from "src/exchange/rub-payment-provider.service";
import { ReferralModule } from "src/referral/referral.module";
import { TelegramBotRegistryService } from "./telegram-bot-registry.service";
import { TelegramBalancesBotService } from "./telegram-balances-bot.service";
import { TelegramPostSchedulerService } from "./telegram-post-scheduler.service";
import { TelegramThaiNamesService } from "./telegram-thai-names.service";
import { TelegramQrModule } from "src/telegram-qr/telegram-qr.module";
import { ExchangeApiAccountsModule } from "src/exchange-api-accounts/exchange-api-accounts.module";
import { ExchangeApiAccountsService } from "src/exchange-api-accounts/exchange-api-accounts.service";
import { SecretCryptoService } from "src/shared/services/secret-crypto.service";

@Module({
  imports: [
    ReferralModule,
    ConfigModule,
    AuthModule,
    UploadModule,
    ExchangeModule,
    RatesModule,
    ExchangeApiAccountsModule,
    TelegramQrModule,
    forwardRef(() => SupportChatModule),
    TelegrafModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => ({
        token: configService.get<string>("BOT_TOKEN")!,
        launchOptions: false,
        middlewares: [session()],
        options: {
          telegram: {
            agent: new Agent({ keepAlive: false }),
          },
        },
      }),
    }),
  ],
  providers: [
    RubPaymentProviderService,
    RatesService,
    ExchangeService,
    TelegramUpdate,
    PrismaService,
    TelegramService,
    TelegramMessageService,
    TelegramButtonService,
    TelegramBalancesBotService,
    TelegramBotRegistryService,
    TelegramPostSchedulerService,
    TelegramThaiNamesService,
    ExchangeApiAccountsService,
    SecretCryptoService,
  ],
  exports: [
    TelegramService,
    TelegramBalancesBotService,
    TelegramBotRegistryService,
    TelegramPostSchedulerService,
    TelegramThaiNamesService,
  ],
})
export class TelegramModule {}
