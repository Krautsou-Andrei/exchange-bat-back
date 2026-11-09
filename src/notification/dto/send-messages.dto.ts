import { InlineKeyboardButton } from "telegraf/types";

export class SendMessagesDto {
  messageAdmin?: string;
  messageUser?: string | ((language?: string) => string | Promise<string>);
  buttonAdmin?: InlineKeyboardButton[][];
  buttonUser?:
    | InlineKeyboardButton[][]
    | ((
        language?: string,
      ) => InlineKeyboardButton[][] | Promise<InlineKeyboardButton[][]>);
  telegramIds?: string[];
  userIds?: string[];
  adminTelegramIds?: string[];
}
