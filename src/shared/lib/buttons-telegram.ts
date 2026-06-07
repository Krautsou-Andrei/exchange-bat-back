import { Markup } from "telegraf";

export const BUTTONS_TELEGRAM = {
  BUTTON_REQUEST_CONTACT: () =>
    Markup.keyboard([
      [Markup.button.contactRequest("Поделиться номером телефона")],
    ])
      .resize()
      .oneTime().reply_markup,
  BUTTON_REMOVE_KEYBOARD: () => Markup.removeKeyboard().reply_markup,
};
