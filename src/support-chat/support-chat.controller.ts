import { Body, Controller, Get, Post, Query, Req, Res } from "@nestjs/common";
import type { Response } from "express";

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

  @Get("image-proxy")
  async proxyImage(
    @Req() req: RequestWithCurrentUser,
    @Query("url") url: string,
    @Res() response: Response,
  ) {
    const image = await this.supportChatService.proxyImage(
      req.currentUser.id,
      url,
    );

    response.setHeader("Content-Type", image.contentType);
    response.setHeader("Cache-Control", "private, max-age=300");
    response.send(image.buffer);
  }
}
