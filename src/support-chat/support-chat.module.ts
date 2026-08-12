import { forwardRef, Module } from "@nestjs/common";

import { PrismaModule } from "src/prisma/prisma.module";
import { TelegramModule } from "src/telegram/telegram.module";
import { TelegramMessageService } from "src/shared/services/telegram-message.service";

import { SupportChatController } from "./support-chat.controller";
import { SupportChatGateway } from "./support-chat.gateway";
import { SupportChatService } from "./support-chat.service";

@Module({
  controllers: [SupportChatController],
  imports: [PrismaModule, forwardRef(() => TelegramModule)],
  providers: [
    SupportChatService,
    SupportChatGateway,
    TelegramMessageService,
  ],
  exports: [SupportChatService, SupportChatGateway],
})
export class SupportChatModule {}
