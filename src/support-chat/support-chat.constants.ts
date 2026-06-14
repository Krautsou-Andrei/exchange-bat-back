export const SUPPORT_MESSAGE_SOURCE = {
  USER: "USER",
  ADMIN: "ADMIN",
} as const;

export const SUPPORT_CHAT_SOCKET = {
  NAMESPACE: "/support-chat",
  EVENTS: {
    MESSAGE: "support-message",
  },
  USER_ROOM_PREFIX: "support-user",
} as const;

export const SUPPORT_CHAT_LIMITS = {
  MESSAGE_MAX_LENGTH: 4000,
  HISTORY_LIMIT: 100,
} as const;

export const SUPPORT_CHAT_TEXT = {
  ERRORS: {
    EMPTY_MESSAGE: "Message is empty",
    NO_TELEGRAM_ID: "User has no Telegram ID",
    NO_ADMIN_CHAT_ID: "TELEGRAM_ADMIN_CHAT_ID is not configured",
    USER_NOT_FOUND: "User was not found",
    WS_UNAUTHORIZED: "Unauthorized",
  },
  TELEGRAM: {
    MINI_APP_MESSAGE_TITLE: "Сообщение из мини-аппа",
    TRANSACTION_LABEL: "Транзакция",
    USER_ECHO_TITLE: "Вы написали:",
    TOPIC_NAME_PREFIX: "User",
    ATTACHMENT_FALLBACK: "Вложение",
  },
} as const;
