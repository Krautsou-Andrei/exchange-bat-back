import {
  Body,
  Controller,
  Get,
  Query,
  Post,
  Patch,
  Req,
  Res,
  UploadedFile,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import type { Response } from "express";

import { PublicRoute } from "src/auth/decorators/public-route.decorator";
import { RequestWithCurrentUser } from "src/shared/types/requestWithUser";

import { SendSupportMessageDto } from "./dto/send-support-message.dto";
import { SupportChatService } from "./support-chat.service";

@Controller("support-chat")
export class SupportChatController {
  constructor(private readonly supportChatService: SupportChatService) {}

  @Get("messages")
  getMessages(
    @Req() req: RequestWithCurrentUser,
    @Query("before") before?: string,
  ) {
    return this.supportChatService.getMessages(req.currentUser.id, before);
  }

  @Get("unread")
  getUnreadSummary(@Req() req: RequestWithCurrentUser) {
    return this.supportChatService.getUnreadSummary(req.currentUser.id);
  }

  @Patch("messages/read")
  markMessagesRead(@Req() req: RequestWithCurrentUser) {
    return this.supportChatService.markAdminMessagesRead(req.currentUser.id);
  }

  @Post("start")
  startSupport(@Req() req: RequestWithCurrentUser) {
    return this.supportChatService.startSupport(req.currentUser.id);
  }

  @Post("messages")
  @UseInterceptors(FileInterceptor("file"))
  sendMessage(
    @Req() req: RequestWithCurrentUser,
    @Body() dto: SendSupportMessageDto,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    return this.supportChatService.sendMessage(req.currentUser.id, dto, file);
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

  @Get("telegram-file")
  @PublicRoute()
  async telegramFile(
    @Query("fileId") fileId: string,
    @Res() response: Response,
    @Query("filename") filename?: string,
  ) {
    const image = await this.supportChatService.proxyTelegramFile(fileId);

    response.setHeader("Content-Type", image.contentType);
    response.setHeader(
      "Content-Disposition",
      `inline; filename="${this.supportChatService.getSafeImageFilename(filename, image.filename)}"`,
    );
    response.setHeader("Cache-Control", "private, max-age=300");
    response.send(image.buffer);
  }
}
