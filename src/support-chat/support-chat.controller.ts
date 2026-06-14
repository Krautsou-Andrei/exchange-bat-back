import { Body, Controller, Get, Post, Req } from "@nestjs/common";

import { RequestWithCurrentUser } from "src/shared/types/requestWithUser";

import { SendSupportMessageDto } from "./dto/send-support-message.dto";
import { SupportChatService } from "./support-chat.service";

@Controller("support-chat")
export class SupportChatController {
  constructor(private readonly supportChatService: SupportChatService) {}

  @Get("messages")
  getMessages(@Req() req: RequestWithCurrentUser) {
    return this.supportChatService.getMessages(req.currentUser.id);
  }

  @Post("messages")
  sendMessage(
    @Req() req: RequestWithCurrentUser,
    @Body() dto: SendSupportMessageDto,
  ) {
    return this.supportChatService.sendMessage(req.currentUser.id, dto);
  }
}
