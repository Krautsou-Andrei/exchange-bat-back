const DEFAULT_APP_URL =
  process.env.APP_URL || "https://seriously-calm-rockfish.cloudpub.ru";

const DEFAULT_ADMIN_URL =
  process.env.APP_URL_ADMIN_PANEL ||
  "https://seriously-calm-rockfish.cloudpub.ru";

export const DEFAULT_TELEGRAM_BUTTONS: Record<
  string,
  {
    label: string;
    text: string;
    textEn?: string;
    textTh?: string;
    textZh?: string;
    url: string;
  }
> = {
  OPEN_MINI_APP: {
    label: "Главное меню: открыть mini app",
    text: "ex88",
    textEn: "ex88",
    url: DEFAULT_APP_URL,
  },
  OPEN_APP: {
    label: "Открыть приложение после входа",
    text: "ex88",
    textEn: "ex88",
    url: DEFAULT_APP_URL,
  },
  OPEN_ADMIN: {
    label: "Открыть админку",
    text: "Перейти в админку",
    textEn: "Open admin panel",
    url: DEFAULT_ADMIN_URL,
  },
  OPEN_APP_HISTORY: {
    label: "Открыть историю",
    text: "Открыть историю",
    textEn: "Open history",
    url: `${DEFAULT_APP_URL}/history`,
  },
  OPEN_APP_TRANSACTIONS: {
    label: "Открыть переводы между биржами",
    text: "Переводы между биржами",
    textEn: "Exchange transfers",
    url: `${DEFAULT_APP_URL}/transactions`,
  },
  OPEN_APP_PROFILE: {
    label: "Открыть профиль",
    text: "Открыть профиль",
    textEn: "Open profile",
    url: `${DEFAULT_APP_URL}/profile`,
  },
  OPEN_APP_REFERRAL: {
    label: "Открыть рефералку",
    text: "Открыть рефералку",
    textEn: "Open referral",
    url: `${DEFAULT_APP_URL}/referral`,
  },
  SUPPORT_REPLY_HELLO: {
    label: "Быстрый ответ: оператор в пути",
    text: "Здравствуйте",
    textEn: "Hello",
    textTh: "สวัสดี",
    textZh: "您好",
    url: "",
  },
  SUPPORT_REPLY_QR: {
    label: "Быстрый ответ: отправить QR",
    text: "Отправить QR",
    textEn: "Send QR",
    textTh: "สวัสดี",
    textZh: "您好",
    url: "",
  },
  SUPPORT_REPLY_KYC: {
    label: "Быстрый ответ: ссылка KYC",
    text: "Отправить ссылку на KYC",
    textEn: "Send KYC link",
    textTh: "ส่งลิงก์ KYC",
    textZh: "发送 KYC 链接",
    url: "",
  },
  SUPPORT_REPLY_WAIT_RECEIPT: {
    label: "Быстрый ответ: ожидаем квитанцию",
    text: "Ожидаем квитанцию",
    textEn: "Waiting for receipt",
    textTh: "รอใบเสร็จ",
    textZh: "等待凭证",
    url: "",
  },
  SUPPORT_REPLY_THANKS: {
    label: "Быстрый ответ: спасибо за обмен",
    text: "Спасибо за обмен",
    textEn: "Thanks for exchange",
    textTh: "ขอบคุณ",
    textZh: "感谢兑换",
    url: "",
  },
};
