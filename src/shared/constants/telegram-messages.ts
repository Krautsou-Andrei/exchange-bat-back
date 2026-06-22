import { START_VERIFY, STATUS_EXCHANGE, User } from "@prisma/client";

export const DEFAULT_TELEGRAM_MESSAGE_TEMPLATES: Record<
  string,
  {
    label: string;
    text: string;
    textEn?: string;
    textTh?: string;
    textZh?: string;
  }
> = {
  WELCOME_MESSAGE: {
    label: "Описание бота",
    text: `Что умеет этот бот?
Лицензированный сервис обмена валют {{titleApp}} в Таиланде.

⚡️Мы можем обменять рубли и USDT за 5 минут!

❗️Остерегайтесь мошенников - всегда проверяйте контакты на нашем сайте {{telegramChannelApp}}

Знакомьтесь с нами подробнее на канале {{telegramChannelApp}}

👇🏻Узнать курс и обменять валюту 

Нажимая кнопку «Старт» или запуская Telegram mini-приложение, вы подтверждаете согласие с условиями использования сервиса и политикой конфиденциальности, включая правила обработки персональных данных.
`,
  },
  START_MESSAGE: {
    label: "Команда /start",
    text: `Добро пожаловать в {{titleApp}}.

Выберите нужный раздел в меню ниже.`,
  },
  BOT_SHORT_DESCRIPTION: {
    label: "Короткое описание бота",
    text: "{{titleApp}}: меню, заявки, реферальная программа и мини-приложение.",
  },
  TELEGRAM_MENU_ACTION_COMING_SOON: {
    label: "Заглушка меню",
    text: "Этот раздел скоро появится. Функционал кнопки подключим позже.",
  },
  AUTH_MOBILE_REQUEST_CONTACT: {
    label: "Запрос телефона для входа",
    text: "Чтобы войти, нажмите кнопку ниже и поделитесь номером телефона.",
  },
  AUTH_MOBILE_SESSION_EXPIRED: {
    label: "Сессия входа истекла",
    text: "Сессия входа истекла или недоступна. Откройте приложение и начните вход заново.",
  },
  AUTH_MOBILE_PHONE_MISMATCH: {
    label: "Телефон не совпал",
    text: "Пожалуйста, отправьте номер телефона именно вашего Telegram-аккаунта.",
  },
  AUTH_MOBILE_SUCCESS: {
    label: "Телефон подтвержден",
    text: "Номер подтвержден.",
  },
  AUTH_MOBILE_RETURN_TO_APP: {
    label: "Вернуться в приложение",
    text: "Вернитесь в приложение, чтобы завершить вход и нажмите кнопку «Проверить авторизацию», или откройте mini app.",
  },
  AUTH_MOBILE_FAILED: {
    label: "Вход не завершен",
    text: "Не удалось завершить вход. Откройте приложение и попробуйте еще раз.",
  },
  UPDATE_USER_MESSAGE_VERIFICATION_SUCCESS: {
    label: "Верификация успешна",
    text: `Ура! Вы прошли верификацию!
Теперь вы можете легально покупать или продавать USDT TRC20 за рубли по СБП.
Если у вас возникли вопросы и нужна помощь, напишите в службу поддержки @kasha_support_bot или проверьте закреп в нашем новостном канале @kashawallet.

А еще не забудьте, что у нас действует самая выгодная пожизненная реферальная программа.
Поделитесь реферальной ссылкой с другом и получайте доход от его обменов. Подробности в разделе «Профиль».`,
  },
  UPDATE_USER_MESSAGE_VERIFICATION_FAILED: {
    label: "Верификация неуспешна",
    text: `Ой! Попробуйте еще раз загрузить паспорт и сделать селфи.
Мы не смогли распознать ваши документы из-за бликов или плохого качества.
Вы можете совершать неограниченное количество попыток.
Если не получается после нескольких попыток, напишите в службу поддержки @kasha_support_bot или проверьте закреп в нашем канале @kashawallet.`,
  },
  UPDATE_ADMIN_MESSAGE_VERIFICATION_START: {
    label: "Админу: старт верификации",
    text: "Пользователь {{username}} начал верификацию",
  },
  UPDATE_ADMIN_MESSAGE_VERIFICATION_FAILED: {
    label: "Админу: верификация неуспешна",
    text: "Документы пользователя {{username}} не распознаны",
  },
  UPDATE_ADMIN_MESSAGE_VERIFICATION_SUCCESS: {
    label: "Админу: верификация успешна",
    text: "Пользователь {{username}} прошел верификацию",
  },
  UPDATE_USER_MESSAGE_PAYMENT: {
    label: "Статус платежа",
    text: "<b>Платеж на сумму {{amount}} {{statusText}}</b>\n\n",
  },
  EXCHANGE_PAYMENT_CREATED: {
    label: "Создана заявка на оплату",
    text: `<b>Заявка #{{exchangeId}} создана</b>

Отдаете: {{fromAmount}} {{fromCurrency}}
Получаете: {{toAmount}} {{toCurrency}}

Валюта оплаты: {{paymentCurrency}}
Ссылка на оплату: {{paymentUrl}}
QR: {{qrUrl}}
{{walletLine}}`,
  },
  UPDATE_ADMIN_MESSAGE_PAYMENT: {
    label: "Админу: статус платежа",
    text: `<b>Платеж {{statusText}}</b>
Сумма: {{amount}}
Пользователь: {{userName}}
Telegram ID: {{telegramId}}
ФИО: {{fullName}}`,
    textEn: `<b>Payment {{statusText}}</b>
Amount: {{amount}}
User: {{userName}}
Telegram ID: {{telegramId}}
Full name: {{fullName}}`,
    textTh: `<b>การชำระเงิน {{statusText}}</b>
จำนวน: {{amount}}
ผู้ใช้: {{userName}}
Telegram ID: {{telegramId}}
ชื่อเต็ม: {{fullName}}`,
    textZh: `<b>付款{{statusText}}</b>
金额: {{amount}}
用户: {{userName}}
Telegram ID: {{telegramId}}
姓名: {{fullName}}`,
  },
  EXCHANGE_CREATED_ADMIN: {
    label: "Админу: новая заявка на обмен",
    text: `<b>Новый обмен</b>
ID: <code>{{exchangeId}}</code>
External ID: <code>{{externalId}}</code>
Пользователь: {{userName}}
Telegram ID: {{telegramId}}
ФИО: {{fullName}}{{verificationNotice}}
Отдает: {{fromAmount}} {{fromCurrency}}
Получает: {{toAmount}} {{toCurrency}}
Курс: {{rate}}
Оплата: {{paymentCurrency}}
Метод оплаты: {{paymentMethod}}
Кошелек: {{wallet}}
Статус: {{status}}`,
    textEn: `<b>New exchange</b>
ID: <code>{{exchangeId}}</code>
External ID: <code>{{externalId}}</code>
User: {{userName}}
Telegram ID: {{telegramId}}
Full name: {{fullName}}{{verificationNotice}}
From: {{fromAmount}} {{fromCurrency}}
To: {{toAmount}} {{toCurrency}}
Rate: {{rate}}
Payment: {{paymentCurrency}}
Payment method: {{paymentMethod}}
Wallet: {{wallet}}
Status: {{status}}`,
    textTh: `<b>รายการแลกเปลี่ยนใหม่</b>
ID: <code>{{exchangeId}}</code>
External ID: <code>{{externalId}}</code>
ผู้ใช้: {{userName}}
Telegram ID: {{telegramId}}
ชื่อเต็ม: {{fullName}}{{verificationNotice}}
จ่าย: {{fromAmount}} {{fromCurrency}}
รับ: {{toAmount}} {{toCurrency}}
อัตรา: {{rate}}
การชำระเงิน: {{paymentCurrency}}
วิธีชำระเงิน: {{paymentMethod}}
กระเป๋า: {{wallet}}
สถานะ: {{status}}`,
    textZh: `<b>新的兑换申请</b>
ID: <code>{{exchangeId}}</code>
External ID: <code>{{externalId}}</code>
用户: {{userName}}
Telegram ID: {{telegramId}}
姓名: {{fullName}}{{verificationNotice}}
支付: {{fromAmount}} {{fromCurrency}}
获得: {{toAmount}} {{toCurrency}}
汇率: {{rate}}
付款: {{paymentCurrency}}
付款方式: {{paymentMethod}}
钱包: {{wallet}}
状态: {{status}}`,
  },
  EXCHANGE_CREATED_USER: {
    label: "Пользователю: заявка на обмен создана",
    text: `<b>Ваш обмен создан</b>
ID: <code>{{exchangeId}}</code>

Отдаете: {{fromAmount}} {{fromCurrency}}
Получаете: {{toAmount}} {{toCurrency}}
Статус: {{status}}

Оператор свяжется с вами здесь через бота в течение 5 минут.`,
    textEn: `<b>Your exchange request has been created</b>
ID: <code>{{exchangeId}}</code>

You send: {{fromAmount}} {{fromCurrency}}
You receive: {{toAmount}} {{toCurrency}}
Status: {{status}}

An operator will contact you here through the bot within 5 minutes.`,
    textTh: `<b>สร้างคำขอแลกเปลี่ยนแล้ว</b>
ID: <code>{{exchangeId}}</code>

คุณส่ง: {{fromAmount}} {{fromCurrency}}
คุณได้รับ: {{toAmount}} {{toCurrency}}
สถานะ: {{status}}

เจ้าหน้าที่จะติดต่อคุณที่นี่ผ่านบอทภายใน 5 นาที`,
    textZh: `<b>您的兑换申请已创建</b>
ID: <code>{{exchangeId}}</code>

您支付: {{fromAmount}} {{fromCurrency}}
您获得: {{toAmount}} {{toCurrency}}
状态: {{status}}

客服将在 5 分钟内通过此机器人联系您。`,
  },
  TRANSACTION_CREATED_ADMIN: {
    label: "Админу: новый перевод",
    text: `<b>Новый перевод</b>
ID: <code>{{transactionId}}</code>
Пользователь: {{userName}}
Telegram ID: {{telegramId}}
ФИО: {{fullName}}{{verificationNotice}}
Сумма: {{amount}} {{currencyFrom}} -> {{currencyTo}}
Комиссия: {{commission}}
Кошелек отправителя: <code>{{walletFrom}}</code>
Кошелек получателя: <code>{{walletTo}}</code>
Адрес получателя: <code>{{addressTo}}</code>
Статус: {{status}}`,
    textEn: `<b>New transfer</b>
ID: <code>{{transactionId}}</code>
User: {{userName}}
Telegram ID: {{telegramId}}
Full name: {{fullName}}{{verificationNotice}}
Amount: {{amount}} {{currencyFrom}} -> {{currencyTo}}
Commission: {{commission}}
Sender wallet: <code>{{walletFrom}}</code>
Receiver wallet: <code>{{walletTo}}</code>
Receiver address: <code>{{addressTo}}</code>
Status: {{status}}`,
    textTh: `<b>การโอนใหม่</b>
ID: <code>{{transactionId}}</code>
ผู้ใช้: {{userName}}
Telegram ID: {{telegramId}}
ชื่อเต็ม: {{fullName}}{{verificationNotice}}
จำนวน: {{amount}} {{currencyFrom}} -> {{currencyTo}}
ค่าธรรมเนียม: {{commission}}
กระเป๋าผู้ส่ง: <code>{{walletFrom}}</code>
กระเป๋าผู้รับ: <code>{{walletTo}}</code>
ที่อยู่ผู้รับ: <code>{{addressTo}}</code>
สถานะ: {{status}}`,
    textZh: `<b>新的转账</b>
ID: <code>{{transactionId}}</code>
用户: {{userName}}
Telegram ID: {{telegramId}}
姓名: {{fullName}}{{verificationNotice}}
金额: {{amount}} {{currencyFrom}} -> {{currencyTo}}
手续费: {{commission}}
发送方钱包: <code>{{walletFrom}}</code>
接收方钱包: <code>{{walletTo}}</code>
接收地址: <code>{{addressTo}}</code>
状态: {{status}}`,
  },
  TRANSACTION_CREATED_USER: {
    label: "Пользователю: платеж создан",
    text: `<b>Ваш платеж создан</b>
ID: <code>{{transactionId}}</code>

Сумма: {{amount}} {{currencyFrom}} -> {{currencyTo}}
Статус: {{status}}

Оператор свяжется с вами здесь через бота в течение 5 минут.`,
    textEn: `<b>Your payment has been created</b>
ID: <code>{{transactionId}}</code>

Amount: {{amount}} {{currencyFrom}} -> {{currencyTo}}
Status: {{status}}

An operator will contact you here through the bot within 5 minutes.`,
    textTh: `<b>สร้างการชำระเงินแล้ว</b>
ID: <code>{{transactionId}}</code>

จำนวน: {{amount}} {{currencyFrom}} -> {{currencyTo}}
สถานะ: {{status}}

เจ้าหน้าที่จะติดต่อคุณที่นี่ผ่านบอทภายใน 5 นาที`,
    textZh: `<b>您的付款已创建</b>
ID: <code>{{transactionId}}</code>

金额: {{amount}} {{currencyFrom}} -> {{currencyTo}}
状态: {{status}}

客服将在 5 分钟内通过此机器人联系您。`,
  },
  QR_PAYMENT_CAPTION: {
    label: "Подпись к QR для оплаты",
    text: "QR для оплаты обмена",
    textEn: "QR code for exchange payment",
    textTh: "QR สำหรับชำระเงินแลกเปลี่ยน",
    textZh: "兑换付款二维码",
  },
  SUPPORT_QUICK_REPLY_HELLO: {
    label: "Быстрый ответ: оператор в пути",
    text: "Здравствуйте, оператор уже в пути.",
    textEn: "Hello, the operator is already on the way.",
    textTh: "สวัสดี เจ้าหน้าที่กำลังติดต่อคุณ",
    textZh: "您好，客服正在处理。",
  },
  SUPPORT_QUICK_REPLY_QR: {
    label: "Быстрый ответ: отправить QR",
    text: "Отправить QR",
    textEn: "Send QR",
    textTh: "สวัสดี",
    textZh: "您好",
  },
  SUPPORT_QUICK_REPLY_KYC: {
    label: "Быстрый ответ: просьба пройти KYC",
    text: "Пройдите, пожалуйста, KYC.",
    textEn: "Please complete KYC verification.",
    textTh: "กรุณายืนยันตัวตน KYC",
    textZh: "请完成 KYC 验证。",
  },
  SUPPORT_QUICK_REPLY_KYC_BUTTON: {
    label: "Кнопка: пройти KYC",
    text: "Пройти KYC",
    textEn: "Complete KYC",
    textTh: "ยืนยัน KYC",
    textZh: "完成 KYC",
  },
  USER_NOT_VERIFIED_NOTICE: {
    label: "Админу: клиент не прошел верификацию",
    text: "\n⚠️ Клиент не прошел верификацию",
    textEn: "\n⚠️ Client has not completed verification",
    textTh: "\n⚠️ ลูกค้ายังไม่ผ่านการยืนยันตัวตน",
    textZh: "\n⚠️ 客户尚未完成验证",
  },
  SUPPORT_QUICK_REPLY_WAIT_RECEIPT: {
    label: "Быстрый ответ: ожидаем квитанцию",
    text: "Ожидаем квитанцию.",
    textEn: "We are waiting for the receipt.",
    textTh: "เรากำลังรอใบเสร็จ",
    textZh: "我们正在等待付款凭证。",
  },
  SUPPORT_QUICK_REPLY_THANKS: {
    label: "Быстрый ответ: спасибо за обмен",
    text: "Спасибо за обмен.",
    textEn: "Thank you for the exchange.",
    textTh: "ขอบคุณสำหรับการแลกเปลี่ยน",
    textZh: "感谢您的兑换。",
  },
  UPDATE_USER_MESSAGE_PAYOUT: {
    label: "Статус выплаты",
    text: "<b>Деньги в сумме {{amount}} {{statusText}}</b>",
  },
  UPDATE_USER_MESSAGE_PAYOUT_SUCCESS_SUFFIX: {
    label: "Выплата успешна: доп. текст",
    text: `Спасибо, что выбрали KASHA для обмена.

Если вам нравится сервис, советуйте его друзьям и получайте партнерскую комиссию с их платежей.
Подробнее на вкладке «Профиль».`,
  },
  UPDATE_USER_MESSAGE_PAYOUT_ERROR_SUFFIX: {
    label: "Выплата отклонена: доп. текст",
    text: `Свяжитесь с поддержкой:
@kasha_support_bot (отвечает живой человек)`,
  },
  MESSAGE_REFERRAL_PAYMENT: {
    label: "Реферальная выплата",
    text: `<b>Реферальная выплата в сумме {{amount}} USDT начислена.</b>
Ваш баланс {{balance}} USDT`,
  },
  INVITER: {
    label: "Новый реферал",
    text: "По твоей реферальной ссылке зарегистрировался новый пользователь!",
  },
  CREATE_WITHDRAW: {
    label: "Админу: новый вывод",
    text: "Новый запрос на вывод по реферальной программе {{amount}} USDT!",
  },
  CREATE_WITHDRAW_USER: {
    label: "Пользователю: создан вывод",
    text: "Вывод {{amount}} USDT будет произведен на указанный кошелек за вычетом комиссии сети 3 USDT в течение 24 часов",
  },
  CANCELED_WITHDRAW: {
    label: "Вывод отменен",
    text: "В выплате по реферальной программе {{amount}} USDT отказано!",
  },
  ERROR_MESSAGE: {
    label: "Ошибка приложения",
    text: "Ошибка в приложении",
  },
  ADMIN_ACCESS_MESSAGE: {
    label: "Админский доступ в боте",
    text: "Доступ только для админов.",
    textEn: "Access is available only for admins.",
  },
  ADMIN_PANEL_TITLE: {
    label: "Админ-панель",
    text: "Админ-панель",
    textEn: "Admin panel",
  },
  LANGUAGE_CHANGED_RU: {
    label: "Язык переключен на русский",
    text: "Язык: Русский",
    textEn: "Language: Russian",
  },
  LANGUAGE_CHANGED_EN: {
    label: "Язык переключен на английский",
    text: "Язык: Английский",
    textEn: "Language: English",
  },
  MENU_BUTTON_EXCHANGE_RATE: {
    label: "Меню: курс валют",
    text: "Курс валют",
    textEn: "Exchange rate",
  },
  MENU_BUTTON_ABOUT: {
    label: "Меню: о нас",
    text: "О нас",
    textEn: "About us",
  },
  MENU_BUTTON_LANGUAGE: {
    label: "Меню: язык",
    text: "Language",
    textEn: "Язык",
  },
  MENU_BUTTON_REFERRAL: {
    label: "Меню: рефералка",
    text: "Рефка",
    textEn: "Referral",
  },
  MENU_BUTTON_REQUESTS: {
    label: "Меню: оператор",
    text: "Оператор",
    textEn: "Operator",
    textTh: "โอเปอเรเตอร์",
    textZh: "客服",
  },
  STATUS_PAYMENT_OK: {
    label: "Статус платежа: OK",
    text: "деньги получены",
    textEn: "money received",
  },
  STATUS_PAYMENT_IN_PROGRESS: {
    label: "Статус платежа: IN_PROGRESS",
    text: "обмен создан",
    textEn: "exchange created",
  },
  STATUS_PAYMENT_WAIT_BANK: {
    label: "Статус платежа: WAIT_BANK",
    text: "ожидаем платеж",
    textEn: "waiting for payment",
  },
  STATUS_PAYMENT_HOLD: {
    label: "Статус платежа: HOLD",
    text: "ожидаем квитанцию",
    textEn: "waiting for receipt",
  },
  STATUS_PAYMENT_CANCELED: {
    label: "Статус платежа: CANCELED",
    text: "отклонен",
    textEn: "canceled",
  },
  STATUS_PAYMENT_ERROR_ANTIFRAUD: {
    label: "Статус платежа: ERROR_ANTIFRAUD",
    text: "отклонен",
    textEn: "rejected",
  },
  STATUS_PAYMENT_ERROR_BANK: {
    label: "Статус платежа: ERROR_BANK",
    text: "ошибка банка",
    textEn: "bank error",
  },
  STATUS_PAYMENT_REFUND_REQUESTED: {
    label: "Статус платежа: REFUND_REQUESTED",
    text: "ожидает возврата",
    textEn: "refund requested",
  },
  STATUS_PAYMENT_REFUNDED: {
    label: "Статус платежа: REFUNDED",
    text: "возвращен",
    textEn: "refunded",
  },
  STATUS_PAYMENT_ERROR_INIT: {
    label: "Статус платежа: ERROR_INIT",
    text: "отклонен",
    textEn: "failed",
  },
  STATUS_PAYMENT_TIMEOUT: {
    label: "Статус платежа: TIMEOUT",
    text: "отклонен",
    textEn: "timed out",
  },
  STATUS_PAYOUT_OK: {
    label: "Статус выплаты: OK",
    text: "выплачены",
    textEn: "paid",
  },
  STATUS_PAYOUT_IN_PROGRESS: {
    label: "Статус выплаты: IN_PROGRESS",
    text: "ожидают выплаты",
    textEn: "waiting for payout",
  },
  STATUS_PAYOUT_WAIT_BANK: {
    label: "Статус выплаты: WAIT_BANK",
    text: "ожидают выплаты",
    textEn: "waiting for payout",
  },
  STATUS_PAYOUT_HOLD: {
    label: "Статус выплаты: HOLD",
    text: "ожидают выплаты",
    textEn: "on hold",
  },
  STATUS_PAYOUT_CANCELED: {
    label: "Статус выплаты: CANCELED",
    text: "отклонены к выплате",
    textEn: "rejected for payout",
  },
  STATUS_PAYOUT_ERROR_ANTIFRAUD: {
    label: "Статус выплаты: ERROR_ANTIFRAUD",
    text: "отклонены к выплате",
    textEn: "rejected for payout",
  },
  STATUS_PAYOUT_ERROR_BANK: {
    label: "Статус выплаты: ERROR_BANK",
    text: "отклонены к выплате",
    textEn: "rejected for payout",
  },
  STATUS_PAYOUT_REFUND_REQUESTED: {
    label: "Статус выплаты: REFUND_REQUESTED",
    text: "ожидают возврата",
    textEn: "waiting for refund",
  },
  STATUS_PAYOUT_REFUNDED: {
    label: "Статус выплаты: REFUNDED",
    text: "возвращены",
    textEn: "refunded",
  },
  STATUS_PAYOUT_ERROR_INIT: {
    label: "Статус выплаты: ERROR_INIT",
    text: "отклонены к выплате",
    textEn: "rejected for payout",
  },
  STATUS_PAYOUT_TIMEOUT: {
    label: "Статус выплаты: TIMEOUT",
    text: "отклонены к выплате",
    textEn: "rejected for payout",
  },
  // UPDATE_USER_MESSAGE_PAYMENT: (amount: string, status: STATUS_EXCHANGE) =>
  //   renderDefault("UPDATE_USER_MESSAGE_PAYMENT", {
  //     amount,
  //     statusText: TEXT_STATUS_PAYMENT[status],
  //   }),
  // EXCHANGE_PAYMENT_CREATED: () => renderDefault("EXCHANGE_PAYMENT_CREATED"),
  // UPDATE_USER_MESSAGE_PAYOUT: (amount: string, status: STATUS_EXCHANGE) => {
  //   const base = renderDefault("UPDATE_USER_MESSAGE_PAYOUT", {
  //     amount,
  //     statusText: TEXT_STATUS_PAYOUT[status],
  //   });

  //   if (status === STATUS_EXCHANGE.OK) {
  //     return `${base}\n${renderDefault("UPDATE_USER_MESSAGE_PAYOUT_SUCCESS_SUFFIX")}`;
  //   }

  //   if (
  //     status === STATUS_EXCHANGE.CANCELED ||
  //     status === STATUS_EXCHANGE.ERROR_ANTIFRAUD ||
  //     status === STATUS_EXCHANGE.ERROR_BANK ||
  //     status === STATUS_EXCHANGE.ERROR_INIT ||
  //     status === STATUS_EXCHANGE.TIMEOUT
  //   ) {
  //     return `${base}\n${renderDefault("UPDATE_USER_MESSAGE_PAYOUT_ERROR_SUFFIX")}`;
  //   }

  //   return base;
  // },
  // MESSAGE_REFERRAL_PAYMENT: (amount: number, balance: number) =>
  //   renderDefault("MESSAGE_REFERRAL_PAYMENT", { amount, balance }),
  // INVITER: () => renderDefault("INVITER"),
  // CREATE_WITHDRAW: (amount: number) =>
  //   renderDefault("CREATE_WITHDRAW", { amount }),
  // CREATE_WITHDRAW_USER: (amount: number) =>
  //   renderDefault("CREATE_WITHDRAW_USER", { amount }),
  // CANCELED_WITHDRAW: (amount: number) =>
  //   renderDefault("CANCELED_WITHDRAW", { amount }),
  // ERROR_MESSAGE: () => renderDefault("ERROR_MESSAGE"),
  // ADMIN_ACCESS_MESSAGE: () => renderDefault("ADMIN_ACCESS_MESSAGE"),
};

export const TEXT_STATUS_VEIFICTION = {
  [START_VERIFY.FAILED]: "Ошибка верификации",
  [START_VERIFY.SUCCESS]: "Верификация прошла успешно",
  [START_VERIFY.NOT_VERIFY]: "Не верифицирован",
  [START_VERIFY.PROCESSING]: "В процессе",
  [START_VERIFY.START]: "Начало верификации",
};

export const TEXT_STATUS_PAYOUT = {
  [STATUS_EXCHANGE.OK]: "выплачены",
  [STATUS_EXCHANGE.IN_PROGRESS]: "ожидают выплаты",
  [STATUS_EXCHANGE.WAIT_BANK]: "ожидают выплаты",
  [STATUS_EXCHANGE.HOLD]: "ожидают выплаты",
  [STATUS_EXCHANGE.CANCELED]: "отклонены к выплате",
  [STATUS_EXCHANGE.ERROR_ANTIFRAUD]: "отклонены к выплате",
  [STATUS_EXCHANGE.ERROR_BANK]: "отклонены к выплате",
  [STATUS_EXCHANGE.REFUND_REQUESTED]: "ожидают возврата",
  [STATUS_EXCHANGE.REFUNDED]: "возвращены",
  [STATUS_EXCHANGE.ERROR_INIT]: "отклонены к выплате",
  [STATUS_EXCHANGE.TIMEOUT]: "отклонены к выплате",
};

export const TEXT_STATUS_PAYMENT = {
  [STATUS_EXCHANGE.OK]: "деньги получены",
  [STATUS_EXCHANGE.IN_PROGRESS]: "обмен создан",
  [STATUS_EXCHANGE.WAIT_BANK]: "ожидаем платеж",
  [STATUS_EXCHANGE.HOLD]: "ожидаем квитанцию",
  [STATUS_EXCHANGE.CANCELED]: "отклонен",
  [STATUS_EXCHANGE.ERROR_ANTIFRAUD]: "отклонен",
  [STATUS_EXCHANGE.ERROR_BANK]: "отклонен",
  [STATUS_EXCHANGE.REFUND_REQUESTED]: "ожидает возврата",
  [STATUS_EXCHANGE.REFUNDED]: "возвращен",
  [STATUS_EXCHANGE.ERROR_INIT]: "отклонен",
  [STATUS_EXCHANGE.TIMEOUT]: "отклонен",
};
