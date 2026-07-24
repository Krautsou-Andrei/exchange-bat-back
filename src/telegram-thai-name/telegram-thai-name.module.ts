import { Module } from "@nestjs/common";
import { TelegramButtonService } from "src/shared/services/telegram-button.service";
import { TelegramMessageService } from "src/shared/services/telegram-message.service";
import { TelegramThaiNamesService } from "./telegram-thai-names.service";

@Module({
  providers: [
    TelegramThaiNamesService,
    TelegramButtonService,
    TelegramMessageService,
  ],
  exports: [TelegramThaiNamesService],
})
export class TelegramThaiNameModule {}
