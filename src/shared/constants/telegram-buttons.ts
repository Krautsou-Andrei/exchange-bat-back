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
  PAYMENT_MANUAL_REVIEW_CONFIRM: {
    label: "Платёж: подтвердить после проверки ФИО",
    text: "Подтвердить платёж",
    url: "",
  },
  PAYMENT_MANUAL_REVIEW_SEND_TO_ADMIN: {
    label: "Платёж: отправить администратору для проверки",
    text: "Отправить админу для проверки",
    url: "",
  },
  PAYMENT_MANUAL_REVIEW_FETCH_BANK_DATA: {
    label: "Платёж: проверить данные клиента у банка",
    text: "Проверить данные клиента",
    url: "",
  },
  PAYMENT_MANUAL_REVIEW_CANCEL: {
    label: "Платёж: отменить и вернуть",
    text: "Отменить платёж",
    url: "",
  },
  EXTERNAL_PAYMENT_KYC_REVIEW_APPROVE: {
    label: "Внешний платёж: подтвердить после проверки KYC",
    text: "Подтвердить платёж",
    url: "",
  },
  EXTERNAL_PAYMENT_KYC_REVIEW_CANCEL: {
    label: "Внешний платёж: отменить после проверки KYC",
    text: "Отменить платёж",
    url: "",
  },
  OFFLINE_CASH_ADMIN_ADD_CASHIER: {
    label: "Офлайн-касса: добавить кассира",
    text: "Добавить кассира",
    url: "",
  },
  OFFLINE_CASH_ADMIN_REMOVE_CASHIER: {
    label: "Офлайн-касса: удалить кассира",
    text: "Удалить кассира",
    url: "",
  },
  OFFLINE_CASH_ADMIN_USE_EMPTY_DESK: {
    label: "Офлайн-касса: добавить кассира в пустую кассу",
    text: "Добавить в пустую кассу",
    url: "",
  },
  OFFLINE_CASH_ADMIN_CREATE_NEW_DESK: {
    label: "Офлайн-касса: создать новую кассу для кассира",
    text: "Создать новую кассу",
    url: "",
  },
  OFFLINE_CASH_ADMIN_ENTER_CASHIER_TELEGRAM_ID: {
    label: "Офлайн-касса: ввести Telegram ID кассира вручную",
    text: "Ввести Telegram ID",
    url: "",
  },
  OFFLINE_CASH_ADMIN_PREVIOUS_CASHIER_PAGE: {
    label: "Офлайн-касса: предыдущая страница выбора кассира",
    text: "← Назад",
    url: "",
  },
  OFFLINE_CASH_ADMIN_NEXT_CASHIER_PAGE: {
    label: "Офлайн-касса: следующая страница выбора кассира",
    text: "Далее →",
    url: "",
  },
  OFFLINE_CASH_ADMIN_DEPOSIT: {
    label: "Офлайн-касса: пополнить кассу",
    text: "Пополнить кассу",
    url: "",
  },
  OFFLINE_CASH_ADMIN_WITHDRAWAL: {
    label: "Офлайн-касса: снять кассу",
    text: "Снять кассу",
    url: "",
  },
  OFFLINE_CASH_ADMIN_CONFIRM_MOVEMENT: {
    label: "Офлайн-касса: подтвердить движение",
    text: "Подтвердить",
    url: "",
  },
  OFFLINE_CASH_ADMIN_CANCEL_MOVEMENT: {
    label: "Офлайн-касса: отменить движение",
    text: "Отменить",
    url: "",
  },
  OFFLINE_CASH_ADD_MOVEMENT_CURRENCY: {
    label: "Офлайн-касса: добавить валюту в пополнение или вывод",
    text: "Внести другую валюту",
    url: "",
  },
  OFFLINE_CASH_CASHIER_CONFIRM_MOVEMENT: {
    label: "Офлайн-касса: подтвердить движение кассиром",
    text: "Подтвердить",
    url: "",
  },
  OFFLINE_CASH_ADMIN_CONFIRM_RECEIPT: {
    label: "Офлайн-касса: подтвердить получение вывода",
    text: "Подтвердить получение",
    url: "",
  },
  OFFLINE_CASH_ADMIN_EDIT_PAIRS: {
    label: "Офлайн-касса: изменить пары",
    text: "Изменить пары",
    url: "",
  },
  OFFLINE_CASH_ADMIN_REPORTS: {
    label: "Офлайн-касса: выгрузить отчётность",
    text: "Выгрузить отчётность",
    url: "",
  },
  OFFLINE_CASH_ADMIN_RECOUNT: {
    label: "Офлайн-касса: запросить пересчёт",
    text: "Запросить пересчёт",
    url: "",
  },
  OFFLINE_CASH_ADMIN_STOP_DESK: {
    label: "Офлайн-касса: остановить работу кассы",
    text: "Остановить кассу",
    url: "",
  },
  OFFLINE_CASH_ADMIN_CONFIRM_STOP_DESK: {
    label: "Офлайн-касса: подтвердить остановку кассы",
    text: "Подтвердить остановку",
    url: "",
  },
  OFFLINE_CASH_ADMIN_CANCEL_STOP_DESK: {
    label: "Офлайн-касса: отменить остановку кассы",
    text: "Отменить",
    url: "",
  },
  OFFLINE_CASH_ADMIN_CONFIRM_CREATE_DESK: {
    label: "Офлайн-касса: подтвердить создание кассы",
    text: "Создать кассу",
    url: "",
  },
  OFFLINE_CASH_ADMIN_CONFIRM_ASSIGN_CASHIER: {
    label: "Офлайн-касса: подтвердить назначение кассира в пустую кассу",
    text: "Назначить кассира",
    url: "",
  },
  OFFLINE_CASH_ADMIN_CANCEL_CREATE_DESK: {
    label: "Офлайн-касса: отменить создание кассы",
    text: "Отменить",
    url: "",
  },
  OFFLINE_CASH_OPEN_SHIFT: {
    label: "Офлайн-касса: открыть смену",
    text: "Открыть смену",
    url: "",
  },
  OFFLINE_CASH_CONFIRM_OPEN_SHIFT: {
    label: "Офлайн-касса: подтвердить открытие смены",
    text: "Подтвердить сумму",
    url: "",
  },
  OFFLINE_CASH_EDIT_OPENING_BALANCE: {
    label: "Офлайн-касса: изменить остатки перед открытием смены",
    text: "Изменить сумму",
    url: "",
  },
  OFFLINE_CASH_ADD_OPENING_CURRENCY: {
    label: "Офлайн-касса: изменить другую валюту перед открытием смены",
    text: "Внести другую валюту",
    url: "",
  },
  OFFLINE_CASH_SEND_OPENING_TO_ADMIN: {
    label: "Офлайн-касса: отправить остатки администратору",
    text: "Отправить админу",
    url: "",
  },
  OFFLINE_CASH_SEND_OPENING_TO_CASHIER: {
    label: "Офлайн-касса: отправить изменённые остатки кассиру",
    text: "Отправить кассиру",
    url: "",
  },
  OFFLINE_CASH_CANCEL_OPENING_EDIT: {
    label: "Офлайн-касса: отменить изменение остатков перед открытием смены",
    text: "Отменить",
    url: "",
  },
  OFFLINE_CASH_ADMIN_CONFIRM_OPENING: {
    label: "Офлайн-касса: подтвердить остатки кассиру",
    text: "Подтвердить суммы",
    url: "",
  },
  OFFLINE_CASH_CLOSE_SHIFT: {
    label: "Офлайн-касса: закрыть смену",
    text: "Закрыть смену",
    url: "",
  },
  OFFLINE_CASH_CREATE_EXCHANGE: {
    label: "Офлайн-касса: совершить обмен",
    text: "Совершить обмен",
    url: "",
  },
  OFFLINE_CASH_CONFIRM_EXCHANGE: {
    label: "Офлайн-касса: создать черновик обмена",
    text: "Произвести обмен",
    url: "",
  },
  OFFLINE_CASH_REVERSE_EXCHANGE: {
    label: "Офлайн-касса: ввести сумму получения",
    text: "Обратный обмен",
    url: "",
  },
  OFFLINE_CASH_EDIT_EXCHANGE_FROM: {
    label: "Офлайн-касса: изменить сумму отдачи",
    text: "Изменить сумму отдачи",
    url: "",
  },
  OFFLINE_CASH_EDIT_EXCHANGE_TO: {
    label: "Офлайн-касса: изменить сумму получения",
    text: "Изменить сумму получения",
    url: "",
  },
  OFFLINE_CASH_REQUEST_ADMIN_EXCHANGE: {
    label: "Офлайн-касса: запросить обмен у администратора",
    text: "Запросить обмен у админа",
    url: "",
  },
  OFFLINE_CASH_SEND_EXCHANGE_TO_ADMIN: {
    label: "Офлайн-касса: отправить клиента администратору",
    text: "Отправить",
    url: "",
  },
  OFFLINE_CASH_ADMIN_APPROVE_EXCHANGE: {
    label: "Офлайн-касса: разрешить обмен администратором",
    text: "Разрешить",
    url: "",
  },
  OFFLINE_CASH_ADMIN_REJECT_EXCHANGE: {
    label: "Офлайн-касса: отменить обмен администратором",
    text: "Отменить",
    url: "",
  },
  OFFLINE_CASH_RETRY_KYC: {
    label: "Офлайн-касса: повторить KYC сделки",
    text: "Повторить верификацию",
    url: "",
  },
  OFFLINE_CASH_START_KYC: {
    label: "Офлайн-касса: начать KYC сделки",
    text: "Начать верификацию клиента",
    url: "",
  },
  OFFLINE_CASH_COMPLETE_EXCHANGE: {
    label: "Офлайн-касса: завершить сделку",
    text: "Завершить сделку",
    url: "",
  },
  OFFLINE_CASH_CANCEL_CREATED_EXCHANGE: {
    label: "Офлайн-касса: отменить созданную сделку",
    text: "Отменить сделку",
    url: "",
  },
  OFFLINE_CASH_CANCEL_EXCHANGE: {
    label: "Офлайн-касса: отменить черновик обмена",
    text: "Отменить обмен",
    url: "",
  },
  OFFLINE_CASH_CONFIRM_CLOSE_SHIFT: {
    label: "Офлайн-касса: подтвердить закрытие смены",
    text: "Подтвердить закрытие смены",
    url: "",
  },
  OFFLINE_CASH_CANCEL_CLOSE_SHIFT: {
    label: "Офлайн-касса: отменить закрытие смены",
    text: "Отменить закрытие",
    url: "",
  },
  OFFLINE_CASH_ADMIN_REPEAT_CLOSE: {
    label: "Офлайн-касса: разрешить повторное закрытие смены",
    text: "Повторить закрытие",
    url: "",
  },
  OFFLINE_CASH_EDIT_CLOSE_BALANCE: {
    label: "Офлайн-касса: изменить остатки при закрытии смены",
    text: "Изменить сумму",
    url: "",
  },
  OFFLINE_CASH_ADD_CLOSE_CURRENCY: {
    label: "Офлайн-касса: добавить валюту при согласовании закрытия",
    text: "Внести другую валюту",
    url: "",
  },
  OFFLINE_CASH_SEND_CLOSE_TO_CASHIER: {
    label: "Офлайн-касса: отправить остатки закрытия кассиру",
    text: "Отправить кассиру",
    url: "",
  },
  OFFLINE_CASH_SEND_CLOSE_TO_ADMIN: {
    label: "Офлайн-касса: отправить остатки закрытия администратору",
    text: "Отправить админу",
    url: "",
  },
  OFFLINE_CASH_CANCEL_CLOSE_EDIT: {
    label: "Офлайн-касса: отменить изменение остатков при закрытии",
    text: "Отменить",
    url: "",
  },
  OFFLINE_CASH_ADMIN_CONFIRM_CLOSE_BALANCE: {
    label: "Офлайн-касса: подтвердить остатки закрытия кассиру",
    text: "Подтвердить сумму",
    url: "",
  },
  OFFLINE_CASH_CASHIER_CONFIRM_CLOSE_BALANCE: {
    label: "Офлайн-касса: подтвердить закрытие с согласованными остатками",
    text: "Подтвердить закрытие смены",
    url: "",
  },
  QR_USDT_CREATE: {
    label: "QR-бот USDT: создать обмен",
    text: "Создать USDT",
    url: "",
  },
  QR_USDT_CANCEL: {
    label: "QR-бот USDT: отменить создание",
    text: "Отменить USDT",
    url: "",
  },
  QR_USDT_REVERSE: {
    label: "QR-бот USDT: обратный обмен",
    text: "Обратный обмен",
    url: "",
  },
  QR_USDT_CONFIRM: {
    label: "QR-бот USDT: подтвердить создание",
    text: "Создать обмен",
    url: "",
  },
  QR_USDT_EDIT_FROM: {
    label: "QR-бот USDT: изменить сумму отдачи",
    text: "Изменить сумму отдачи",
    url: "",
  },
  QR_USDT_EDIT_TO: {
    label: "QR-бот USDT: изменить сумму получения",
    text: "Изменить сумму получения",
    url: "",
  },
  QR_USDT_CLOSE: {
    label: "QR-бот USDT: закрыть сделку",
    text: "Закрыть сделку",
    url: "",
  },
  QR_USDT_CANCEL_DEAL: {
    label: "QR-бот USDT: отменить сделку",
    text: "Отменить сделку",
    url: "",
  },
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
  ADMIN_CHANGE_RATE: {
    label: "Админ: изменить курс",
    text: "Изменить курс",
    textEn: "Change rate",
    url: "",
  },
  ADMIN_SYNC_RATES: {
    label: "Админ: обновить курсы",
    text: "Обновить курсы",
    textEn: "Update rates",
    url: "",
  },
  ADMIN_RATE_FORMULA_SETTINGS: {
    label: "Курсы: изменить проценты",
    text: "Изменить проценты",
    textEn: "Change percentages",
    url: "",
  },
  ADMIN_RATE_QR_PROVIDER_SETTINGS: {
    label: "Курсы: изменить провайдера QR",
    text: "Изменить провайдера",
    textEn: "Change QR provider",
    url: "",
  },
  ADMIN_RATE_SET_PAIR: {
    label: "Курсы: установить курс пары",
    text: "Установить курс пары",
    textEn: "Set pair rate",
    url: "",
  },
  ADMIN_RATE_CBR_COST: {
    label: "Курсы: ЦБ себестоимость",
    text: "ЦБ себестоимость",
    textEn: "CBR cost",
    url: "",
  },
  ADMIN_RATE_RAPIRA_COST: {
    label: "Курсы: Rapira себестоимость",
    text: "Rapira себестоимость",
    textEn: "Rapira cost",
    url: "",
  },
  ADMIN_RATE_CBR_MARGIN: {
    label: "Курсы: ЦБ маржа",
    text: "ЦБ маржа",
    textEn: "CBR margin",
    url: "",
  },
  ADMIN_RATE_RAPIRA_MARGIN: {
    label: "Курсы: Rapira маржа",
    text: "Rapira маржа",
    textEn: "Rapira margin",
    url: "",
  },
  ADMIN_RATE_BINANCE_COST: {
    label: "Курсы: Binance TH себестоимость",
    text: "Binance себестоимость",
    textEn: "Binance cost",
    url: "",
  },
  ADMIN_RATE_BINANCE_MARGIN: {
    label: "Курсы: Binance TH маржа",
    text: "Binance маржа",
    textEn: "Binance margin",
    url: "",
  },
  ADMIN_RATE_VEXO_MARGIN: {
    label: "Курсы: Vexo VND маржа",
    text: "VND маржа",
    textEn: "VND margin",
    url: "",
  },
  ADMIN_RATE_REVERSE_DISCOUNT: {
    label: "Курсы: скидка обратных направлений",
    text: "Минус обратных курсов",
    textEn: "Reverse discount",
    url: "",
  },
  ADMIN_RATE_RUB_THB_METHOD_DELTA: {
    label: "Курсы: RUB → THB корректировка банкомат",
    text: "RUB→THB банкомат +/−",
    textEn: "RUB→THB method delta",
    url: "",
  },
  ADMIN_RATE_USD_THB_METHOD_DELTA: {
    label: "Курсы: USD ONLINE → THB корректировка банкомат",
    text: "USD→THB банкомат +/−",
    textEn: "USD→THB method delta",
    url: "",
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
  MENU_LANGUAGE: {
    label: "Главное меню: язык",
    text: "RUS/EN/TH",
    textEn: "RUS/EN/TH",
    textTh: "RUS/EN/TH",
    url: "",
  },
  LANGUAGE_RU: {
    label: "Выбор языка: русский",
    text: "Русский",
    textEn: "Русский",
    textTh: "Русский",
    url: "",
  },
  LANGUAGE_EN: {
    label: "Выбор языка: английский",
    text: "English",
    textEn: "English",
    textTh: "English",
    url: "",
  },
  LANGUAGE_TH: {
    label: "Выбор языка: тайский",
    text: "ไทย",
    textEn: "ไทย",
    textTh: "ไทย",
    url: "",
  },
  MENU_EXCHANGE_RATE: {
    label: "Главное меню: курс валют",
    text: "Курс валют",
    textEn: "Exchange rate",
    textTh: "อัตราแลกเปลี่ยน",
    url: "",
  },
  MENU_REQUESTS: {
    label: "Главное меню: оператор",
    text: "Оператор",
    textEn: "Operator",
    textTh: "โอเปอเรเตอร์",
    textZh: "客服",
    url: "",
  },
  START_EXCHANGE_OPERATOR: {
    label: "Deep-link обмена: отправить оператору",
    text: "Отправить оператору",
    textEn: "Send to operator",
    textTh: "ส่งให้เจ้าหน้าที่",
    textZh: "发送给客服",
    url: "",
  },
  MENU_ABOUT: {
    label: "Главное меню: о нас",
    text: "О нас",
    textEn: "About us",
    textTh: "เกี่ยวกับเรา",
    textZh: "关于我们",
    url: "",
  },
  AUTH_SHARE_CONTACT: {
    label: "Авторизация: поделиться номером телефона",
    text: "Поделиться номером телефона",
    textEn: "Share phone number",
    url: "",
  },
  SUPPORT_KYC_LINK: {
    label: "KYC: открыть верификацию",
    text: "Пройти KYC",
    textEn: "Complete KYC",
    textTh: "ยืนยันตัวตน KYC",
    textZh: "完成 KYC",
    url: DEFAULT_APP_URL + "/verification",
  },
  ADMIN_STATS_DAY: {
    label: "Статистика: за сутки",
    text: "Статистика за сутки",
    textEn: "Daily statistics",
    url: "",
  },
  ADMIN_STATS_PERIOD: {
    label: "Статистика: выбрать период",
    text: "Статистика за период",
    textEn: "Statistics by period",
    url: "",
  },
  ADMIN_STATS_WEEK: {
    label: "Статистика: неделя",
    text: "Неделя",
    textEn: "Week",
    url: "",
  },
  ADMIN_STATS_MONTH: {
    label: "Статистика: месяц",
    text: "Месяц",
    textEn: "Month",
    url: "",
  },
  ADMIN_STATS_QUARTER: {
    label: "Статистика: квартал",
    text: "Квартал",
    textEn: "Quarter",
    url: "",
  },
  ADMIN_STATS_YEAR: {
    label: "Статистика: год",
    text: "Год",
    textEn: "Year",
    url: "",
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
  SUPPORT_REPLY_CANCEL: {
    label: "Быстрый ответ: отменить обмен",
    text: "Отменить обмен",
    textEn: "Cancel exchange",
    url: "",
  },
  SUPPORT_REPLY_COMPLETE_SILENTLY: {
    label: "Быстрый ответ: завершить обмен без уведомления",
    text: "Завершить без уведомления",
    textEn: "Complete without notification",
    url: "",
  },
  SUPPORT_REPLY_FAREWELL_1: {
    label: "Быстрый ответ: прощание 1",
    text: "Прощание 1",
    textEn: "Farewell 1",
    url: "",
  },
  SUPPORT_REPLY_FAREWELL_2: {
    label: "Быстрый ответ: прощание 2",
    text: "Прощание 2",
    textEn: "Farewell 2",
    url: "",
  },
  SUPPORT_REPLY_FAREWELL_3: {
    label: "Быстрый ответ: прощание 3",
    text: "Прощание 3",
    textEn: "Farewell 3",
    url: "",
  },
  EXCHANGE_BALANCES_CHECK: {
    label: "Бот балансов: проверить балансы",
    text: "Проверить балансы",
    textEn: "Check balances",
    url: "",
  },
  THAI_NAMES_GENERATE: {
    label: "Бот тайских имен: сгенерировать список",
    text: "Сгенерировать список имён",
    textEn: "Generate names list",
    url: "",
  },
  THAI_NAMES_DOWNLOAD: {
    label: "Бот тайских имен: скачать Excel",
    text: "Скачать Excel",
    textEn: "Download Excel",
    url: "",
  },
};
