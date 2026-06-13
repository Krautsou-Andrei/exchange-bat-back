const DEFAULT_APP_URL =
  process.env.APP_URL || "https://seriously-calm-rockfish.cloudpub.ru";

const DEFAULT_ADMIN_URL =
  process.env.APP_URL_ADMIN_PANEL ||
  "https://seriously-calm-rockfish.cloudpub.ru";

export const DEFAULT_TELEGRAM_BUTTONS: Record<
  string,
  { label: string; text: string; url: string }
> = {
  OPEN_MINI_APP: {
    label: "Главное меню: открыть mini app",
    text: "Открыть mini app",
    url: DEFAULT_APP_URL,
  },
  OPEN_APP: {
    label: "Открыть приложение после входа",
    text: "Открыть mini app",
    url: DEFAULT_APP_URL,
  },
  OPEN_ADMIN: {
    label: "Открыть админку",
    text: "Перейти в админку",
    url: DEFAULT_ADMIN_URL,
  },
  OPEN_APP_HISTORY: {
    label: "Открыть историю",
    text: "Открыть историю",
    url: `${DEFAULT_APP_URL}/history`,
  },
  OPEN_APP_TRANSACTIONS: {
    label: "Открыть переводы между биржами",
    text: "Переводы между биржами",
    url: `${DEFAULT_APP_URL}/transactions`,
  },
  OPEN_APP_PROFILE: {
    label: "Открыть профиль",
    text: "Открыть профиль",
    url: `${DEFAULT_APP_URL}/profile`,
  },
  OPEN_APP_REFERRAL: {
    label: "Открыть рефералку",
    text: "Открыть рефералку",
    url: `${DEFAULT_APP_URL}/referral`,
  },
};
