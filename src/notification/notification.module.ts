import { Global, Module } from "@nestjs/common";
import { NotificationService } from "./notification.service";
import { TelegramService } from "src/telegram/telegram.service";
import { TelegramMessageService } from "src/shared/services/telegram-message.service";
import { TelegramButtonService } from "src/shared/services/telegram-button.service";

@Global()
@Module({
  providers: [
    NotificationService,
    TelegramService,
    TelegramMessageService,
    TelegramButtonService,
  ],
  exports: [NotificationService],
})
export class NotificationModule {}
