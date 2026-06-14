import { IsOptional, IsString, MaxLength, MinLength } from "class-validator";

import { SUPPORT_CHAT_LIMITS } from "../support-chat.constants";

export class SendSupportMessageDto {
  @IsString()
  @MinLength(1)
  @MaxLength(SUPPORT_CHAT_LIMITS.MESSAGE_MAX_LENGTH)
  text!: string;

  @IsOptional()
  @IsString()
  transactionId?: string;
}
