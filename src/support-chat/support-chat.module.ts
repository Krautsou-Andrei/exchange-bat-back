import { forwardRef, Module } from "@nestjs/common";

import { PrismaModule } from "src/prisma/prisma.module";
import { TelegramModule } from "src/telegram/telegram.module";

import { SupportChatController } from "./support-chat.controller";
import { SupportChatGateway } from "./support-chat.gateway";
import { SupportChatService } from "./support-chat.service";

@Module({
  controllers: [SupportChatController],
  imports: [PrismaModule, forwardRef(() => TelegramModule)],
  providers: [SupportChatService, SupportChatGateway],
  exports: [SupportChatService, SupportChatGateway],
})
export class SupportChatModule {}
