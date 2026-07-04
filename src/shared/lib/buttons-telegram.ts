import { Markup } from "telegraf";

export const BUTTONS_TELEGRAM = {
  BUTTON_REMOVE_KEYBOARD: () => Markup.removeKeyboard().reply_markup,
};
