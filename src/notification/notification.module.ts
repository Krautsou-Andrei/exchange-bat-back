import { Global, Module } from "@nestjs/common";
import { NotificationService } from "./notification.service";
import { TelegramService } from "src/telegram/telegram.service";
import { TelegramMessageService } from "src/shared/services/telegram-message.service";
import { TelegramButtonService } from "src/shared/services/telegram-button.service";
import { SupportChatModule } from "src/support-chat/support-chat.module";
import { SecretCryptoService } from "src/shared/services/secret-crypto.service";
import { SharedModule } from "src/shared/shared.module";

@Global()
@Module({
  imports: [SupportChatModule, SharedModule],
  providers: [
    NotificationService,
    TelegramService,
    TelegramMessageService,
    TelegramButtonService,
    SecretCryptoService,
  ],
  exports: [NotificationService],
})
export class NotificationModule {}
