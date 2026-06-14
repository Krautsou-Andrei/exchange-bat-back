import { existsSync, readFileSync } from "fs";
import { resolve } from "path";
import {
  TELEGRAM_BUTTON_CATALOG,
  TELEGRAM_MESSAGE_CATALOG,
  TelegramButtonRecord,
  TelegramTextRecord,
} from "./telegram-catalog";

export const TELEGRAM_MESSAGES_FILE = resolve(
  process.cwd(),
  "src/shared/texts/telegram-messages.json",
);

export const TELEGRAM_BUTTONS_FILE = resolve(
  process.cwd(),
  "src/shared/texts/telegram-buttons.json",
);

const readJsonFile = <T>(filePath: string, fallback: T): T => {
  if (!existsSync(filePath)) {
    return fallback;
  }

  return JSON.parse(readFileSync(filePath, "utf8")) as T;
};

export const readTelegramMessageFile = (): TelegramTextRecord[] =>
  readJsonFile(TELEGRAM_MESSAGES_FILE, TELEGRAM_MESSAGE_CATALOG);

export const readTelegramButtonFile = (): TelegramButtonRecord[] =>
  readJsonFile(TELEGRAM_BUTTONS_FILE, TELEGRAM_BUTTON_CATALOG);
