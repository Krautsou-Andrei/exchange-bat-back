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
import { TelegramBalanceModule } from "src/telegram-balance/telegram-balance.module";
import { TelegramPostModule } from "src/telegram-post/telegram-post.module";
import { TelegramThaiNameModule } from "src/telegram-thai-name/telegram-thai-name.module";
import { TelegramQrModule } from "src/telegram-qr/telegram-qr.module";
import { TelegramRateControlModule } from "src/telegram-rate-control/telegram-rate-control.module";
import { TelegramP2pOrdersModule } from "src/telegram-p2p-orders/telegram-p2p-orders.module";
import { ExchangeApiAccountsModule } from "src/exchange-api-accounts/exchange-api-accounts.module";
import { ExchangeApiAccountsService } from "src/exchange-api-accounts/exchange-api-accounts.service";
import { SecretCryptoService } from "src/shared/services/secret-crypto.service";
import { TelegramOfflineCashModule } from "src/telegram-offline-cash/telegram-offline-cash.module";
import { TelegramErrorLogService } from "./telegram-error-log.service";

@Module({
  imports: [
    ReferralModule,
    ConfigModule,
    AuthModule,
    UploadModule,
    ExchangeModule,
    RatesModule,
    ExchangeApiAccountsModule,
    TelegramBalanceModule,
    TelegramQrModule,
    TelegramRateControlModule,
    TelegramP2pOrdersModule,
    TelegramThaiNameModule,
    TelegramPostModule,
    TelegramOfflineCashModule,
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
    TelegramBotRegistryService,
    TelegramErrorLogService,
    ExchangeApiAccountsService,
    SecretCryptoService,
  ],
  exports: [
    TelegramService,
    TelegramBotRegistryService,
    TelegramErrorLogService,
    TelegramPostModule,
  ],
})
export class TelegramModule {}
