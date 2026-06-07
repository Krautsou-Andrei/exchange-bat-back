import { InlineKeyboardButton } from "telegraf/types";

export class SendMessagesDto {
  messageAdmin?: string;
  messageUser?: string;
  buttonAdmin?: InlineKeyboardButton[][];
  buttonUser?: InlineKeyboardButton[][];
  telegramIds?: string[];
  userIds?: string[];
}
