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

@Module({
  imports: [
    ConfigModule,
    AuthModule,
    UploadModule,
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
    TelegramUpdate,
    PrismaService,
    TelegramService,
    TelegramMessageService,
    TelegramButtonService,
  ],
  exports: [TelegramService],
})
export class TelegramModule {}
