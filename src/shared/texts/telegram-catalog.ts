import { DEFAULT_TELEGRAM_BUTTONS } from "src/shared/constants/telegram-buttons";
import { DEFAULT_TELEGRAM_MESSAGE_TEMPLATES } from "src/shared/constants/telegram-messages";

export type TextLanguage = "ru" | "en" | "th" | "zh";

export type TelegramTextRecord = {
  key: string;
  label?: string;
  text: string;
  textEn?: string;
  textTh?: string;
  textZh?: string;
};

export type TelegramButtonRecord = TelegramTextRecord & {
  url: string;
};

export const TELEGRAM_TEXT_LANGUAGES: TextLanguage[] = [
  "ru",
  "en",
  "th",
  "zh",
];

const withLanguageSkeleton = <T extends TelegramTextRecord>(record: T): T => ({
  ...record,
  textEn: record.textEn || record.text,
  textTh: record.textTh || record.text,
  textZh: record.textZh || record.text,
});

export const TELEGRAM_MESSAGE_CATALOG: TelegramTextRecord[] = Object.entries(
  DEFAULT_TELEGRAM_MESSAGE_TEMPLATES,
).map(([key, value]) =>
  withLanguageSkeleton({
    key,
    label: value.label,
    text: value.text,
    textEn: value.textEn,
    textTh: value.textTh,
    textZh: value.textZh,
  }),
);

export const TELEGRAM_BUTTON_CATALOG: TelegramButtonRecord[] = Object.entries(
  DEFAULT_TELEGRAM_BUTTONS,
).map(([key, value]) =>
  withLanguageSkeleton({
    key,
    label: value.label,
    text: value.text,
    textEn: value.textEn,
    textTh: value.textTh,
    textZh: value.textZh,
    url: value.url,
  }),
);

export const BACKEND_TEXTS = {
  AUTH: {
    BOT_USERNAME_NOT_DEFINED: "BOT_USERNAME is not defined.",
    BOT_TOKEN_NOT_DEFINED: "BOT_TOKEN is not defined.",
    ONLY_SUPER_ADMIN: "Only super admin can access admin app",
    ONLY_ADMINS: "Only admins can access admin app",
    LOGIN_FAILED: "Login failed. Please try again.",
    USER_DATA_MISSING: "User data is missing in initData.",
    PHONE_REQUIRED: "Phone required",
    CODE_REQUIRED: "Code required",
    INVALID_PHONE_CODE: "Invalid phone auth code",
  },
  EXCHANGE: {
    AMOUNT_MUST_BE_POSITIVE:
      "Сумма обмена должна быть больше нуля",
    RATE_NOT_FOUND:
      "Курс для выбранной валютной пары не найден",
    RANGE_NOT_FOUND:
      "Для указанной суммы не задан диапазон курса",
    INVALID_RATE:
      "Для выбранного диапазона задан некорректный курс",
    INVALID_REVERSE_RATE: "Invalid reverse rate",
    EXCHANGE_NOT_FOUND: "Exchange was not found",
    USER_NOT_FOUND: "User not found",
    QR_ONLY_RUB: "QR can be sent only for RUB exchanges",
    QR_ONLY_IN_PROGRESS: "QR can be sent only for exchanges in progress",
    PAYMENT_NOT_FOUND: "Exchange payment was not found",
    QR_ALREADY_CREATED: "QR has already been created for this exchange",
  },
  TRANSACTION: {
    TRANSFERS_UNAVAILABLE:
      "Transfers are not available in exchange mode",
    EXCHANGE_UNAVAILABLE:
      "Exchange is not available in transfers mode",
  },
  COMMON: {
    UNKNOWN_ERROR: "Произошла неизвестная ошибка",
  },
} as const;
