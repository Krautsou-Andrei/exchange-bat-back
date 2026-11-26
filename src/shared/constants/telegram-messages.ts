import { START_VERIFY, STATUS_EXCHANGE } from "@prisma/client";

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
  PAYMENT_MANUAL_REVIEW_REQUIRED: {
    label: "Платёж: ручная проверка ФИО плательщика",
    text: "<b>Требуется проверка платежа</b>\n\nПровайдер: <b>{{provider}}</b>\nПлатёж: <code>{{paymentId}}</code>\nСумма отдачи: <b>{{amount}}</b>\nСумма получения: <b>{{toAmount}} {{toCurrency}}</b>\nФИО, для которого создан QR: <b>{{expectedPayerName}}</b>\nФИО плательщика: <b>{{payerName}}</b>\nТелефон плательщика: <b>{{payerPhone}}</b>\n\nПроверьте, что ФИО, для которого создан QR, совпадает с ФИО плательщика. Самостоятельно подтверждая платёж, вы берёте ответственность на себя.",
  },
  PAYMENT_MANUAL_REVIEW_BANK_DATA_PENDING: {
    label: "Платёж: получен, ожидаются данные плательщика от банка",
    text: "<b>Платёж получен</b>\n\nПровайдер: <b>{{provider}}</b>\nID платежа: <code>{{paymentId}}</code>\nID сделки: <code>{{exchangeId}}</code>\nОтдаёт: <b>{{amount}}</b>\nПолучает: <b>{{toAmount}} {{toCurrency}}</b>\nФИО, для которого создан QR: <b>{{expectedPayerName}}</b>\nФИО плательщика: <b>{{payerName}}</b>\nТелефон плательщика: <b>{{payerPhone}}</b>\n\nОплата находится в стадии обработки на стороне банка.\n\nНе завершайте сделку сейчас, подождите обновления информации о плательщике из банка и проверьте через 30-60 секунд.\n\nНесовпадение данных плательщика и верифицированного пользователя ведёт к возврату платежа отправителю и штрафу.",
  },
  PAYMENT_MANUAL_REVIEW_BANK_DATA_NOT_READY: {
    label: "Платёж: данные банка ещё не готовы для действия",
    text: "Данные плательщика от банка ещё не получены.",
  },
  PAYMENT_MANUAL_REVIEW_BANK_DATA_UPDATED: {
    label: "Платёж: данные банка обновлены",
    text: "Данные клиента от банка обновлены.",
  },
  PAYMENT_MANUAL_REVIEW_SENT_TO_ADMIN: {
    label: "Платёж: отправлен администратору на проверку",
    text: "Платёж отправлен администратору для проверки ФИО.",
  },
  PAYMENT_MANUAL_REVIEW_ADMIN_UNAVAILABLE: {
    label: "Платёж: администратор недоступен в QR-боте",
    text: "Не удалось отправить запрос администраторам QR-бота. Администратор должен начать диалог с ботом.",
  },
  PAYMENT_MANUAL_REVIEW_CONFIRMED: {
    label: "Платёж: подтверждён после ручной проверки",
    text: "Платёж подтверждён.",
  },
  PAYMENT_MANUAL_REVIEW_CONFIRMED_IN_CHAT: {
    label: "Платёж: получен после подтверждения, карточка в чате",
    text: "<b>Платёж получен</b>\n\nПровайдер: <b>{{provider}}</b>\nПлатёж: <code>{{paymentId}}</code>\nСумма отдачи: <b>{{amount}}</b>\nСумма получения: <b>{{toAmount}} {{toCurrency}}</b>\nФИО, для которого создан QR: <b>{{expectedPayerName}}</b>\nФИО плательщика: <b>{{payerName}}</b>\nТелефон плательщика: <b>{{payerPhone}}</b>",
  },
  PAYMENT_MANUAL_REVIEW_ADMIN_CONFIRMED_IN_CHAT: {
    label: "Платёж: администратор подтвердил в чате сделки",
    text: "Администратор подтвердил платёж <code>{{paymentId}}</code>.",
  },
  PAYMENT_MANUAL_REVIEW_REFUND_REQUESTED: {
    label: "Платёж: возврат запрошен",
    text: "Возврат платежа запрошен у провайдера. Итоговый статус будет обновлён после callback.",
  },
  PAYMENT_MANUAL_REVIEW_ADMIN_REFUND_REQUESTED_IN_CHAT: {
    label: "Платёж: администратор запросил возврат в чате сделки",
    text: "Администратор отменил платёж <code>{{paymentId}}</code>. Возврат запрошен у провайдера; итоговый статус будет обновлён после callback.",
  },
  EXTERNAL_PAYMENT_KYC_REVIEW_REQUIRED: {
    label: "Внешний платёж: требуется решение администратора",
    text: "<b>Требуется проверка внешнего платежа</b>\n\nПлатёж: <code>{{paymentId}}</code>\nСумма: <b>{{amount}}</b>\nФИО плательщика: <b>{{payerName}}</b>\n\nПартнёр отклонил подтверждение платежа. Примите решение по платежу вручную.",
  },
  EXTERNAL_PAYMENT_KYC_REVIEW_APPROVED: {
    label: "Внешний платёж: подтверждён администратором",
    text: "Платёж <code>{{paymentId}}</code> подтверждён администратором.",
  },
  EXTERNAL_PAYMENT_KYC_REVIEW_REFUND_REQUESTED: {
    label: "Внешний платёж: возврат запрошен администратором",
    text: "По платежу <code>{{paymentId}}</code> запрошен возврат. Итоговый статус будет обновлён после callback.",
  },
  EXTERNAL_PAYMENT_CHANNEL_STATUS: {
    label: "Внешний платёж: статус для Telegram-канала API-сервиса",
    text: `<b>Статус внешнего платежа: {{status}}</b>

Сервис: <b>{{serviceTitle}}</b>
Партнёр: <b>{{partnerTitle}}</b>
Внешний ID: <code>{{externalId}}</code>
ID платежа EX88: <code>{{paymentId}}</code>
ID платежа провайдера: <code>{{providerPaymentId}}</code>
Провайдер: <b>{{provider}}</b>
Оплата: <b>{{paymentAmount}} {{paymentCurrency}}</b>
Отдаёт: <b>{{fromAmount}} {{fromCurrency}}</b>
Получает: <b>{{toAmount}} {{toCurrency}}</b>
Курс: <b>{{rate}}</b>
ФИО плательщика: <b>{{declaredName}}</b>
Описание: {{description}}
Ошибка: {{error}}`,
    textEn: `<b>External payment status: {{status}}</b>

Service: <b>{{serviceTitle}}</b>
Partner: <b>{{partnerTitle}}</b>
External ID: <code>{{externalId}}</code>
EX88 payment ID: <code>{{paymentId}}</code>
Provider payment ID: <code>{{providerPaymentId}}</code>
Provider: <b>{{provider}}</b>
Payment: <b>{{paymentAmount}} {{paymentCurrency}}</b>
Sends: <b>{{fromAmount}} {{fromCurrency}}</b>
Receives: <b>{{toAmount}} {{toCurrency}}</b>
Rate: <b>{{rate}}</b>
Payer name: <b>{{declaredName}}</b>
Description: {{description}}
Error: {{error}}`,
    textTh: `<b>สถานะการชำระเงินภายนอก: {{status}}</b>

บริการ: <b>{{serviceTitle}}</b>
พาร์ทเนอร์: <b>{{partnerTitle}}</b>
รหัสภายนอก: <code>{{externalId}}</code>
รหัสชำระเงิน EX88: <code>{{paymentId}}</code>
รหัสชำระเงินผู้ให้บริการ: <code>{{providerPaymentId}}</code>
ผู้ให้บริการ: <b>{{provider}}</b>
ชำระเงิน: <b>{{paymentAmount}} {{paymentCurrency}}</b>
จ่าย: <b>{{fromAmount}} {{fromCurrency}}</b>
ได้รับ: <b>{{toAmount}} {{toCurrency}}</b>
อัตรา: <b>{{rate}}</b>
ชื่อผู้ชำระ: <b>{{declaredName}}</b>
คำอธิบาย: {{description}}
ข้อผิดพลาด: {{error}}`,
    textZh: `<b>外部支付状态：{{status}}</b>

服务：<b>{{serviceTitle}}</b>
合作伙伴：<b>{{partnerTitle}}</b>
外部 ID：<code>{{externalId}}</code>
EX88 支付 ID：<code>{{paymentId}}</code>
支付服务商 ID：<code>{{providerPaymentId}}</code>
服务商：<b>{{provider}}</b>
支付金额：<b>{{paymentAmount}} {{paymentCurrency}}</b>
支付：<b>{{fromAmount}} {{fromCurrency}}</b>
收款：<b>{{toAmount}} {{toCurrency}}</b>
汇率：<b>{{rate}}</b>
付款人姓名：<b>{{declaredName}}</b>
说明：{{description}}
错误：{{error}}`,
  },
  OFFLINE_CASH_ADMIN_WELCOME: {
    label: "Офлайн-касса: приветствие администратора",
    text: "<b>Управление офлайн-кассами</b>\nВыберите действие в меню.",
  },
  OFFLINE_CASH_ADMIN_STOP_DESK_SELECT: {
    label: "Офлайн-касса: выбор кассы для остановки",
    text: "Выберите кассу, работу которой нужно остановить.",
  },
  OFFLINE_CASH_ADMIN_STOP_DESK_ENTER_REASON: {
    label: "Офлайн-касса: причина остановки кассы",
    text: "Укажите причину остановки кассы {{deskTitle}}.",
  },
  OFFLINE_CASH_ADMIN_STOP_DESK_CONFIRM: {
    label: "Офлайн-касса: подтверждение остановки кассы",
    text: "<b>Остановить кассу {{deskTitle}}?</b>\nПричина: {{reason}}\n\nНовые смены и обмены будут заблокированы. Открытую смену можно только корректно закрыть.",
  },
  OFFLINE_CASH_ADMIN_DESK_STOPPED: {
    label: "Офлайн-касса: касса остановлена",
    text: "Касса <b>{{deskTitle}}</b> остановлена. Причина: {{reason}}",
  },
  OFFLINE_CASH_DESK_STOPPED_CASHIER: {
    label: "Офлайн-касса: уведомление кассиру об остановке",
    text: "Работа кассы <b>{{deskTitle}}</b> остановлена администратором. Причина: {{reason}}. Новые операции недоступны; при открытой смене выполните её закрытие.",
  },
  OFFLINE_CASH_ADMIN_NO_ACTIVE_DESKS: {
    label: "Офлайн-касса: нет активных касс для остановки",
    text: "Нет активных касс, которые можно остановить.",
  },
  OFFLINE_CASH_ADMIN_REMOVE_CASHIER_SELECT_DESK: {
    label: "Офлайн-касса: выбор кассы для удаления кассира",
    text: "Выберите кассу, у которой нужно удалить кассира.",
  },
  OFFLINE_CASH_ADMIN_NO_CASHIERS_TO_REMOVE: {
    label: "Офлайн-касса: нет кассиров для удаления",
    text: "Нет назначенных кассиров, которых можно удалить.",
  },
  OFFLINE_CASH_ADMIN_ADD_CASHIER_CHOOSE_DESK: {
    label: "Офлайн-касса: выбор пустой или новой кассы для кассира",
    text: "Есть свободные кассы. Добавить кассира в существующую пустую кассу или создать новую?",
  },
  OFFLINE_CASH_ADMIN_ADD_CASHIER_SELECT_EMPTY_DESK: {
    label: "Офлайн-касса: выбор пустой кассы для кассира",
    text: "Выберите пустую кассу для назначения кассира.",
  },
  OFFLINE_CASH_ADMIN_REUSE_DESK_ENTER_TITLE: {
    label:
      "Офлайн-касса: ввод названия существующей кассы при назначении кассира",
    text: "Введите название кассы <b>{{deskTitle}}</b>. Отправьте текущее название, чтобы оставить его без изменений.",
  },
  OFFLINE_CASH_ADMIN_ASSIGN_CASHIER_CONFIRM: {
    label:
      "Офлайн-касса: подтверждение назначения кассира в существующую кассу",
    text: "<b>Назначить кассира в кассу?</b>\nНазвание: <b>{{title}}</b>\nTelegram ID кассира: <code>{{telegramId}}</code>",
  },
  OFFLINE_CASH_ADMIN_ASSIGN_CASHIER_SUCCESS: {
    label: "Офлайн-касса: кассир назначен в существующую кассу",
    text: "Кассир <code>{{telegramId}}</code> назначен в кассу <b>{{deskTitle}}</b>. История и остатки кассы сохранены.",
  },
  OFFLINE_CASH_ADMIN_EMPTY_DESK_UNAVAILABLE: {
    label: "Офлайн-касса: свободная касса недоступна для назначения",
    text: "Эта касса больше недоступна для назначения кассира.",
  },
  OFFLINE_CASH_ADMIN_EMPTY_DESK_SELECTION_FAILED: {
    label: "Офлайн-касса: ошибка выбора свободной кассы",
    text: "Не удалось выбрать кассу.",
  },
  OFFLINE_CASH_ADMIN_CASHIER_REMOVED: {
    label: "Офлайн-касса: кассир удалён",
    text: "Кассир кассы <b>{{deskTitle}}</b> удалён. История смен, движений и обменов сохранена.",
  },
  OFFLINE_CASH_ADMIN_CREATE_DESK_ENTER_TITLE: {
    label: "Офлайн-касса: ввод названия кассы",
    text: "Введите название новой кассы.",
  },
  OFFLINE_CASH_ADMIN_CREATE_DESK_ENTER_TELEGRAM_ID: {
    label: "Офлайн-касса: ввод Telegram ID кассира",
    text: "Введите Telegram ID кассира для кассы <b>{{title}}</b>. Пользователь должен предварительно нажать /start в этом боте.",
  },
  OFFLINE_CASH_ADMIN_CREATE_DESK_INVALID_TELEGRAM_ID: {
    label: "Офлайн-касса: неверный Telegram ID кассира",
    text: "Введите Telegram ID только цифрами, без @ и пробелов.",
  },
  OFFLINE_CASH_ADMIN_CREATE_DESK_CASHIER_UNAVAILABLE: {
    label: "Офлайн-касса: кассир по Telegram ID недоступен",
    text: "Пользователь с этим Telegram ID ещё не запускал бота. Попросите его нажать /start и повторите ввод.",
  },
  OFFLINE_CASH_ADMIN_CREATE_DESK_SELECT_CASHIER: {
    label: "Офлайн-касса: выбор кассира при создании кассы",
    text: "Выберите кассира из списка или введите его Telegram ID.\nСтраница {{page}} из {{pages}}.",
  },
  OFFLINE_CASH_ADMIN_CREATE_DESK_NO_CASHIER_CANDIDATES: {
    label: "Офлайн-касса: нет кассиров в списке при создании кассы",
    text: "Нет пользователей для выбора. Введите Telegram ID кассира; пользователь должен сначала нажать /start в этом боте.",
  },
  OFFLINE_CASH_ADMIN_CREATE_DESK_CONFIRM: {
    label: "Офлайн-касса: подтверждение создания кассы",
    text: "<b>Создать кассу?</b>\nНазвание: <b>{{title}}</b>\nTelegram ID кассира: <code>{{telegramId}}</code>",
  },
  OFFLINE_CASH_ADMIN_CREATE_DESK_SUCCESS: {
    label: "Офлайн-касса: касса создана",
    text: "Касса <b>{{deskTitle}}</b> создана и назначена кассиру <code>{{telegramId}}</code>.",
  },
  OFFLINE_CASH_CASHIER_ASSIGNED: {
    label: "Офлайн-касса: уведомление о назначении кассиром",
    text: "Вы назначены кассиром кассы <b>{{deskTitle}}</b>. Нажмите /start, чтобы открыть меню кассы.",
  },
  OFFLINE_CASH_WELCOME: {
    label: "Офлайн-касса: приветствие кассира",
    text: "Вы назначены кассиром {{deskTitle}}. Выберите действие в меню.",
  },
  OFFLINE_CASH_NOT_ASSIGNED: {
    label: "Офлайн-касса: доступ не назначен",
    text: "Вам не назначена активная касса.\n\nВаш Telegram ID: <code>{{telegramId}}</code>\n\nЧтобы администратор назначил вам кассу, отправьте ему этот Telegram ID.",
  },
  OFFLINE_CASH_MOVEMENT_REVIEW: {
    label: "Офлайн-касса: подтверждение движения",
    text: "Подтвердить {{movementType}}: <b>{{amount}} {{currency}}</b>?",
  },
  OFFLINE_CASH_MOVEMENT_OPERATION_REVIEW: {
    label: "Офлайн-касса: подтверждение операции с несколькими валютами",
    text: "<b>{{movementType}}</b>\n\nСуммы операции:\n{{balances}}\n\nОстатки после проведения:\n{{resultingBalances}}",
  },
  OFFLINE_CASH_MOVEMENT_SELECT_DESK: {
    label: "Офлайн-касса: выбор кассы для пополнения или вывода",
    text: "Выберите кассу.",
  },
  OFFLINE_CASH_MOVEMENT_SELECT_CURRENCY: {
    label: "Офлайн-касса: выбор валюты для пополнения или вывода",
    text: "Выберите валюту.",
  },
  OFFLINE_CASH_MOVEMENT_ENTER_AMOUNT: {
    label: "Офлайн-касса: ввод суммы пополнения или вывода",
    text: "Введите сумму в {{currency}}.",
  },
  OFFLINE_CASH_PENDING_MOVEMENT_BLOCKED: {
    label: "Офлайн-касса: блокировка действий до подтверждения движения",
    text: "Сначала подтвердите ожидающее движение кассы. {{action}} временно недоступно.",
  },
  OFFLINE_CASH_MOVEMENT_OPERATION_CASHIER_CONFIRM: {
    label: "Офлайн-касса: подтверждение операции кассиром",
    text: "<b>{{movementType}}</b> подтверждено администратором. Пересчитайте кассу и подтвердите суммы:\n\n{{balances}}",
  },
  OFFLINE_CASH_MOVEMENT_OPERATION_POSTED: {
    label: "Офлайн-касса: завершённая операция и остатки",
    text: "Операция завершена. Текущие остатки кассы:\n\n{{balances}}",
  },
  OFFLINE_CASH_MOVEMENT_COMPLETED_CASHIER: {
    label: "Офлайн-касса: завершённое пополнение или снятие для кассира",
    text: "<b>{{movementType}}</b>\n{{movementBalances}}\n\n<b>Всего в кассе</b>\n{{totalBalances}}",
  },
  OFFLINE_CASH_MOVEMENT_SENT: {
    label: "Офлайн-касса: движение отправлено кассиру",
    text: "Операция отправлена кассиру для подтверждения.",
  },
  OFFLINE_CASH_MOVEMENT_CASHIER_CONFIRM: {
    label: "Офлайн-касса: подтверждение движения кассиром",
    text: "Подтвердите {{movementType}}: <b>{{amount}} {{currency}}</b>.",
  },
  OFFLINE_CASH_DEPOSIT_POSTED: {
    label: "Офлайн-касса: пополнение проведено",
    text: "Пополнение подтверждено и зачислено в остаток кассы.",
  },
  OFFLINE_CASH_WITHDRAWAL_WAITING_RECEIPT: {
    label: "Офлайн-касса: вывод ожидает подтверждения",
    text: "Вывод подтверждён. Ожидается подтверждение получения денег администратором.",
  },
  OFFLINE_CASH_ADMIN_RECEIPT_REVIEW: {
    label: "Офлайн-касса: подтверждение получения вывода",
    text: "Кассир подтвердил выдачу: <b>{{amount}} {{currency}}</b>. Подтвердите получение денег.",
  },
  OFFLINE_CASH_WITHDRAWAL_OPERATION_RECEIPT_REVIEW: {
    label: "Офлайн-касса: подтверждение получения вывода по нескольким валютам",
    text: "Кассир подтвердил выдачу. Получите деньги и подтвердите получение:\n\n{{balances}}",
  },
  OFFLINE_CASH_WITHDRAWAL_POSTED: {
    label: "Офлайн-касса: вывод проведён",
    text: "Получение подтверждено: <b>{{amount}} {{currency}}</b>. Остаток кассы обновлён.",
  },
  OFFLINE_CASH_WITHDRAWAL_COMPLETED_CASHIER: {
    label: "Офлайн-касса: вывод завершён для кассира",
    text: "Администратор подтвердил получение денег. Вывод завершён.",
  },
  OFFLINE_CASH_MOVEMENT_CANCELED: {
    label: "Офлайн-касса: движение отменено",
    text: "Операция отменена.",
  },
  OFFLINE_CASH_OPEN_SHIFT_REVIEW: {
    label: "Офлайн-касса: сверка перед открытием смены",
    text: "<b>Открытие смены</b>\nКасса: <b>{{deskTitle}}</b>\n\nОстатки после предыдущей закрытой смены:\n{{balances}}\n\nПересчитайте наличные и подтвердите сумму.",
  },
  OFFLINE_CASH_OPENING_BALANCES_REVIEW: {
    label: "Офлайн-касса: фактические остатки перед открытием смены",
    text: "<b>Фактические остатки</b>\n\n{{balances}}",
  },
  OFFLINE_CASH_OPENING_SELECT_CURRENCY: {
    label: "Офлайн-касса: выбор валюты для сверки открытия смены",
    text: "Выберите валюту, остаток которой нужно изменить.",
  },
  OFFLINE_CASH_OPENING_ENTER_BALANCE: {
    label: "Офлайн-касса: ввод фактического остатка перед открытием смены",
    text: "Введите фактический остаток в {{currency}}.",
  },
  OFFLINE_CASH_OPENING_ADMIN_REVIEW: {
    label: "Офлайн-касса: остатки на подтверждение администратору",
    text: "<b>Открытие смены: требуется подтверждение</b>\n\nКасса: <b>{{deskTitle}}</b>\n\nОстатки до и после пересчёта кассиром:\n{{balances}}",
  },
  OFFLINE_CASH_OPENING_APPROVED_FOR_CASHIER: {
    label: "Офлайн-касса: подтверждённые остатки перед открытием смены",
    text: "<b>Сумма принята. Можете открыть смену.</b>\n\n{{balances}}\n\nПодтвердите начало смены или продолжите изменения.",
  },
  OFFLINE_CASH_OPENING_SENT_FOR_APPROVAL: {
    label: "Офлайн-касса: остатки отправлены администратору на согласование",
    text: "Отправлено на согласование. Ожидайте подтверждения.",
  },
  OFFLINE_CASH_OPENING_SENT_TO_CASHIER: {
    label: "Офлайн-касса: остатки отправлены кассиру на подтверждение",
    text: "Изменённые остатки отправлены кассиру для подтверждения.",
  },
  OFFLINE_CASH_OPENING_ACCEPTED_BY_CASHIER: {
    label: "Офлайн-касса: кассир подтвердил остатки и открыл смену",
    text: "Кассир подтвердил остатки кассы <b>{{deskTitle}}</b>. Смена открыта.\n\n{{balances}}",
  },
  OFFLINE_CASH_SHIFT_OPENED: {
    label: "Офлайн-касса: смена открыта",
    text: "Смена по кассе <b>{{deskTitle}}</b> открыта.",
  },
  OFFLINE_CASH_ADMIN_SHIFT_OPENED: {
    label: "Офлайн-касса: уведомление администратору об открытии смены",
    text: "<b>Касса открыта</b>\n\nКасса: <b>{{deskTitle}}</b>\n\nОстатки:\n{{balances}}",
  },
  OFFLINE_CASH_SHIFT_ALREADY_OPEN: {
    label: "Офлайн-касса: смена уже открыта",
    text: "Смена уже открыта. Продолжайте работу по кассе {{deskTitle}}.",
  },
  OFFLINE_CASH_UNAVAILABLE: {
    label: "Офлайн-касса: касса недоступна",
    text: "Касса временно недоступна. Обратитесь к администратору.",
  },
  OFFLINE_CASH_SELECT_DIRECTION: {
    label: "Офлайн-касса: выбор направления",
    text: "Выберите направление обмена.",
  },
  OFFLINE_CASH_ENTER_AMOUNT: {
    label: "Офлайн-касса: запрос суммы",
    text: "Введите сумму, которую клиент отдаёт, в {{currency}}.",
  },
  OFFLINE_CASH_ENTER_RECEIVE_AMOUNT: {
    label: "Офлайн-касса: запрос суммы получения",
    text: "Введите сумму, которую клиент должен получить, в {{currency}}.",
  },
  OFFLINE_CASH_QUOTE: {
    label: "Офлайн-касса: расчёт обмена",
    text: "<b>Расчёт обмена</b>\n\nОтдаёт: <b>{{fromAmount}} {{fromCurrency}}</b>\nПолучает: <b>{{toAmount}} {{toCurrency}}</b>\nКурс: <b>{{rate}}</b>",
  },
  OFFLINE_CASH_INVALID_AMOUNT: {
    label: "Офлайн-касса: неверная сумма",
    text: "Введите положительное число.",
  },
  OFFLINE_CASH_EXCHANGE_DRAFT_CREATED: {
    label: "Офлайн-касса: черновик обмена создан",
    text: "Черновик сделки <code>{{exchangeId}}</code> создан. Для продолжения выберите проверку клиента.",
  },
  OFFLINE_CASH_MANUAL_EXCHANGE_ENTER_CUSTOMER: {
    label:
      "Офлайн-касса: ввод ФИО или номера паспорта для ручного согласования",
    text: "Введите точное ФИО клиента или номер паспорта.",
  },
  OFFLINE_CASH_MANUAL_EXCHANGE_CUSTOMER_NOT_FOUND: {
    label: "Офлайн-касса: клиент для ручного согласования не найден",
    text: "Пользователь не найден. Введите другое точное ФИО или номер паспорта.",
  },
  OFFLINE_CASH_MANUAL_EXCHANGE_CUSTOMER_REVIEW: {
    label: "Офлайн-касса: сверка клиента перед отправкой администратору",
    text: "<b>Проверьте данные клиента</b>\n\nФИО: <b>{{fullName}}</b>\nТелефон: <b>{{phone}}</b>\nПаспорт: <code>{{passport}}</code>\n\nЕсли данные верны, отправьте запрос администратору.",
  },
  OFFLINE_CASH_MANUAL_EXCHANGE_ADMIN_REVIEW: {
    label: "Офлайн-касса: запрос администратору на ручное согласование обмена",
    text: "<b>Запрос на обмен</b>\n\nСделка: <code>{{exchangeId}}</code>\nКасса: <b>{{deskTitle}}</b>\nКассир: <b>{{cashierName}}</b>\nОтдаёт: <b>{{fromAmount}} {{fromCurrency}}</b>\nПолучает: <b>{{toAmount}} {{toCurrency}}</b>\n\nФИО: <b>{{fullName}}</b>\nТелефон: <b>{{phone}}</b>\nПаспорт: <code>{{passport}}</code>",
  },
  OFFLINE_CASH_MANUAL_EXCHANGE_SENT: {
    label: "Офлайн-касса: запрос обмена отправлен администратору",
    text: "Запрос на обмен отправлен администратору. Дождитесь решения.",
  },
  OFFLINE_CASH_MANUAL_EXCHANGE_APPROVED: {
    label: "Офлайн-касса: ручной обмен одобрен",
    text: "Администратор разрешил обмен. Теперь его можно завершить.",
  },
  OFFLINE_CASH_MANUAL_EXCHANGE_REJECTED: {
    label: "Офлайн-касса: ручной обмен отклонён",
    text: "Администратор отклонил обмен. Отмените эту сделку и создайте новую.",
  },
  OFFLINE_CASH_KYC_APPROVED: {
    label: "Офлайн-касса: KYC сделки одобрен",
    text: "Верификация клиента успешно пройдена. Теперь можно завершить обмен.",
  },
  OFFLINE_CASH_KYC_FAILED: {
    label: "Офлайн-касса: KYC сделки не пройден",
    text: "Верификация не пройдена. Повторите KYC или отмените обмен.",
  },
  OFFLINE_CASH_KYC_LINK: {
    label: "Офлайн-касса: ссылка Didit для клиента",
    text: "Передайте клиенту ссылку для верификации:\n{{url}}\n\nПосле одобрения Didit нажмите «Завершить сделку».",
  },
  OFFLINE_CASH_EXCHANGE_COMPLETED: {
    label: "Офлайн-касса: сделка завершена",
    text: "Сделка <code>{{exchangeId}}</code> проведена. Остатки кассы обновлены.",
  },
  OFFLINE_CASH_CLOSE_SELECT_CURRENCY: {
    label: "Офлайн-касса: выбор валюты при закрытии",
    text: "Укажите фактические остатки. Внесено валют: {{completed}} из {{total}}.",
  },
  OFFLINE_CASH_CLOSE_ENTER_AMOUNT: {
    label: "Офлайн-касса: ввод остатка валюты",
    text: "Введите фактический остаток в {{currency}}.",
  },
  OFFLINE_CASH_CLOSE_ENTER_NEXT_BALANCE: {
    label: "Офлайн-касса: пошаговый ввод остатков при закрытии",
    text: "Укажите фактические остатки. Внесено остатков {{completed}} из {{total}}.\n\nВнесите остаток в {{currency}}.",
  },
  OFFLINE_CASH_CLOSE_REVIEW: {
    label: "Офлайн-касса: сверка закрытия смены",
    text: "<b>Закрытие смены</b>\n\n{{balances}}\n\nПодтвердите закрытие смены.",
  },
  OFFLINE_CASH_SHIFT_CLOSED: {
    label: "Офлайн-касса: смена закрыта",
    text: "Смена по кассе <b>{{deskTitle}}</b> закрыта.",
  },
  OFFLINE_CASH_ADMIN_SHIFT_CLOSED: {
    label: "Офлайн-касса: уведомление администратору о закрытии смены",
    text: "<b>Касса закрыта</b>\n\nКасса: <b>{{deskTitle}}</b>\n\nОстатки:\n{{balances}}",
  },
  OFFLINE_CASH_SHIFT_DISCREPANCY: {
    label: "Офлайн-касса: кассовый разрыв",
    text: "Остатки не совпали. Смена не закрыта. Информация об остатках кассы отправлена администратору.",
  },
  OFFLINE_CASH_ADMIN_CLOSE_DISCREPANCY: {
    label: "Офлайн-касса: расхождение остатков для администратора",
    text: "<b>Остатки не совпали</b>\n\nКасса: <b>{{deskTitle}}</b>\n\n{{balances}}",
  },
  OFFLINE_CASH_CLOSE_RETRY_AVAILABLE: {
    label: "Офлайн-касса: можно повторить закрытие смены",
    text: "Можете повторить закрытие смены.",
  },
  OFFLINE_CASH_CLOSE_RECONCILIATION_SELECT_CURRENCY: {
    label: "Офлайн-касса: выбор валюты при согласовании закрытия",
    text: "Выберите валюту, остаток которой нужно изменить.",
  },
  OFFLINE_CASH_CLOSE_RECONCILIATION_ENTER_BALANCE: {
    label: "Офлайн-касса: ввод остатка при согласовании закрытия",
    text: "Введите фактический остаток в {{currency}}.",
  },
  OFFLINE_CASH_CLOSE_RECONCILIATION_REVIEW: {
    label: "Офлайн-касса: изменённые остатки при закрытии",
    text: "<b>Закрытие смены: изменённые остатки</b>\n\n{{balances}}",
  },
  OFFLINE_CASH_CLOSE_RECONCILIATION_SENT_TO_CASHIER: {
    label: "Офлайн-касса: остатки закрытия отправлены кассиру",
    text: "Изменённые остатки отправлены кассиру для подтверждения.",
  },
  OFFLINE_CASH_CLOSE_RECONCILIATION_SENT_TO_ADMIN: {
    label: "Офлайн-касса: остатки закрытия отправлены администратору",
    text: "Остатки отправлены администратору для подтверждения.",
  },
  OFFLINE_CASH_CLOSE_RECONCILIATION_CASHIER_REVIEW: {
    label: "Офлайн-касса: согласованные остатки закрытия для кассира",
    text: "<b>Остатки согласованы администратором.</b>\n\n{{balances}}\n\nПодтвердите закрытие смены или продолжите изменения.",
  },
  OFFLINE_CASH_CLOSE_RECONCILIATION_ADMIN_REVIEW: {
    label: "Офлайн-касса: остатки закрытия на подтверждение администратору",
    text: "<b>Закрытие смены: требуется подтверждение</b>\n\n{{balances}}",
  },
  TWO_CAN_PHONE_NEW: {
    label: "2can: телефон без сохраненного номера",
    text: "Укажите номер телефона, с которого будет произведена оплата по QR. Он должен совпадать с номером плательщика.",
  },
  TWO_CAN_PHONE_SAVED: {
    label: "2can: проверка сохраненного телефона",
    text: "Проверьте номер телефона: он должен совпадать с номером, с которого будет произведена оплата по QR.",
  },
  QR_USDT_EXCHANGE_CREATED: {
    label: "QR-бот: сообщение о созданной USDT-сделке",
    text: `<b>Сделка по обмену #{{exchangeId}}</b>
Отдаёте: <b>{{fromAmount}} {{fromCurrency}}</b>
Получаете: <b>{{toAmount}} {{toCurrency}}</b>

Сделки по выдаче наличных и оплате вне P2P-площадок проводятся по полной предоплате внутренним переводом на биржевые кошельки.

{{wallets}}`,
  },
  QR_USDT_NO_PAIRS: {
    label: "QR-бот USDT: нет доступных пар",
    text: "Нет включенных валютных пар USDT.",
  },
  QR_USDT_SELECT_PAIR: {
    label: "QR-бот USDT: выбор пары",
    text: "Выберите пару USDT для создания обмена:",
  },
  QR_USDT_ENTER_FROM_AMOUNT: {
    label: "QR-бот USDT: запрос суммы отдачи",
    text: "Введите сумму в {{currency}}:",
  },
  QR_USDT_ENTER_TO_AMOUNT: {
    label: "QR-бот USDT: запрос суммы получения",
    text: "Введите сумму, которую хотите получить в {{currency}}:",
  },
  QR_USDT_EDIT_FROM_AMOUNT: {
    label: "QR-бот USDT: изменение суммы отдачи",
    text: "Введите новую сумму отдачи в {{currency}}:",
  },
  QR_USDT_EDIT_TO_AMOUNT: {
    label: "QR-бот USDT: изменение суммы получения",
    text: "Введите новую сумму получения в {{currency}}:",
  },
  QR_USDT_CALCULATION: {
    label: "QR-бот USDT: расчёт обмена",
    text: "<b>Расчёт обмена</b>\nОтдаёте: <b>{{fromAmount}} {{fromCurrency}}</b>\nКурс: <b>{{rate}}</b>\nПолучаете: <b>{{toAmount}} {{toCurrency}}</b>{{roleNotice}}",
  },
  QR_USDT_INVALID_AMOUNT: {
    label: "QR-бот USDT: неверная сумма",
    text: "Введите положительное число.",
  },
  QR_USDT_CALCULATION_ERROR: {
    label: "QR-бот USDT: ошибка расчёта",
    text: "Не удалось рассчитать обмен: {{error}}",
  },
  QR_USDT_CALCULATION_REQUIRED: {
    label: "QR-бот USDT: сначала рассчитать обмен",
    text: "Сначала рассчитайте обмен.",
  },
  QR_USDT_ROLE_RATE_LIMIT: {
    label: "QR-бот USDT: ограничение курса сотрудника",
    text: "Сумма изменена автоматически: вы не можете уменьшить сумму так, чтобы курс стал выгоднее разрешённого для вашей роли.",
  },
  QR_USDT_WALLETS_MISSING: {
    label: "QR-бот USDT: кошельки не настроены",
    text: "В админке не настроены кошельки бирж для USDT-обмена.",
  },
  QR_USDT_CREATE_ERROR: {
    label: "QR-бот USDT: ошибка создания сделки",
    text: "Не удалось создать обмен: {{error}}",
  },
  QR_USDT_CREATION_CANCELED: {
    label: "QR-бот USDT: создание отменено",
    text: "Создание обмена отменено.",
  },
  QR_USDT_OPERATION_RESULT: {
    label: "QR-бот USDT: результат действия со сделкой",
    text: "<b>Результат операции по сделке #{{exchangeId}}</b>\nДействие: {{action}}\nСтатус: <b>{{status}}</b>",
  },
  QR_USDT_NOT_FOUND: {
    label: "QR-бот USDT: сделка не найдена",
    text: "Сделка не найдена.",
  },
  QR_USDT_ALREADY_COMPLETED: {
    label: "QR-бот USDT: сделка уже завершена",
    text: "Сделка уже завершена.",
  },
  QR_USDT_COMPLETED: {
    label: "QR-бот USDT: сделка закрыта",
    text: "Сделка закрыта.",
  },
  QR_USDT_CANCELED: {
    label: "QR-бот USDT: сделка отменена",
    text: "Сделка отменена.",
  },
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
    textEn: `Welcome to {{titleApp}}.

Choose the section you need in the menu below.`,
    textTh: `ยินดีต้อนรับสู่ {{titleApp}}.

เลือกส่วนที่ต้องการจากเมนูด้านล่าง`,
    textZh: `欢迎来到 {{titleApp}}。

请在下方菜单中选择需要的部分。`,
  },
  START_EXCHANGE_QUOTE: {
    label: "Deep-link обмена: расчёт",
    text: `<b>Расчёт обмена</b>\n\nОтдаёте: <b>{{fromAmount}} {{fromCurrency}}</b>\nПолучаете: <b>{{toAmount}} {{toCurrency}}</b>\nМетод получения: <b>{{receiveMethod}}</b>\n\nНажмите кнопку ниже, чтобы отправить заявку оператору.`,
    textEn: `<b>Exchange quote</b>\n\nYou send: <b>{{fromAmount}} {{fromCurrency}}</b>\nYou receive: <b>{{toAmount}} {{toCurrency}}</b>\nReceive method: <b>{{receiveMethod}}</b>\n\nPress the button below to send the request to an operator.`,
    textTh: `<b>ใบเสนอราคาแลกเปลี่ยน</b>\n\nคุณส่ง: <b>{{fromAmount}} {{fromCurrency}}</b>\nคุณได้รับ: <b>{{toAmount}} {{toCurrency}}</b>\nวิธีรับเงิน: <b>{{receiveMethod}}</b>\n\nกดปุ่มด้านล่างเพื่อส่งคำขอให้เจ้าหน้าที่`,
    textZh: `<b>兑换报价</b>\n\n您支付: <b>{{fromAmount}} {{fromCurrency}}</b>\n您获得: <b>{{toAmount}} {{toCurrency}}</b>\n收款方式: <b>{{receiveMethod}}</b>\n\n点击下方按钮将请求发送给客服。`,
  },
  START_EXCHANGE_OPERATOR_QUOTE: {
    label: "Deep-link обмена: расчёт для оператора",
    text: `<b>Расчёт обмена</b>\n\nОтдаёте: <b>{{fromAmount}} {{fromCurrency}}</b>\nПолучаете: <b>{{toAmount}} {{toCurrency}}</b>\nМетод получения: <b>{{receiveMethod}}</b>`,
    textEn: `<b>Exchange quote</b>\n\nYou send: <b>{{fromAmount}} {{fromCurrency}}</b>\nYou receive: <b>{{toAmount}} {{toCurrency}}</b>\nReceive method: <b>{{receiveMethod}}</b>`,
    textTh: `<b>ใบเสนอราคาแลกเปลี่ยน</b>\n\nคุณส่ง: <b>{{fromAmount}} {{fromCurrency}}</b>\nคุณได้รับ: <b>{{toAmount}} {{toCurrency}}</b>\nวิธีรับเงิน: <b>{{receiveMethod}}</b>`,
    textZh: `<b>兑换报价</b>\n\n您支付: <b>{{fromAmount}} {{fromCurrency}}</b>\n您获得: <b>{{toAmount}} {{toCurrency}}</b>\n收款方式: <b>{{receiveMethod}}</b>`,
  },
  START_EXCHANGE_SENT_TO_OPERATOR: {
    label: "Deep-link обмена: заявка отправлена оператору",
    text: "✅ Заявка отправлена оператору. Он свяжется с вами здесь.",
    textEn:
      "✅ The request was sent to an operator. They will contact you here.",
    textTh: "✅ ส่งคำขอให้เจ้าหน้าที่แล้ว เจ้าหน้าที่จะติดต่อคุณที่นี่",
    textZh: "✅ 请求已发送给客服，客服会在这里联系您。",
  },
  BOT_SHORT_DESCRIPTION: {
    label: "Короткое описание бота",
    text: "{{titleApp}}: меню, заявки, реферальная программа и мини-приложение.",
  },
  TELEGRAM_MENU_ACTION_COMING_SOON: {
    label: "Заглушка меню",
    text: "Этот раздел скоро появится. Функционал кнопки подключим позже.",
  },
  EXCHANGE_BALANCES_WELCOME: {
    label: "Бот балансов: приветствие",
    text: "Добро пожаловать в {{titleApp}}.\n\nНажмите кнопку ниже, чтобы проверить балансы бирж.",
    textEn:
      "Welcome to {{titleApp}}.\n\nPress the button below to check exchange balances.",
  },
  EXCHANGE_BALANCES_CHECKING: {
    label: "Бот балансов: идет проверка",
    text: "Проверяю балансы...",
    textEn: "Checking balances...",
  },
  EXCHANGE_BALANCES_REPORT_TITLE: {
    label: "Бот балансов: заголовок отчета",
    text: "<b>Балансы бирж</b>",
    textEn: "<b>Exchange balances</b>",
  },
  EXCHANGE_BALANCES_REPORT_ROW: {
    label: "Бот балансов: строка отчета",
    text: "- {{title}}: {{total}}{{wallets}}",
    textEn: "- {{title}}: {{total}}{{wallets}}",
  },
  EXCHANGE_BALANCES_REPORT_EXCHANGE_HEADER: {
    label: "Бот балансов: заголовок биржи",
    text: "- {{title}}:",
    textEn: "- {{title}}:",
  },
  EXCHANGE_BALANCES_REPORT_WALLET_ROW: {
    label: "Бот балансов: строка кошелька",
    text: "  {{wallet}}: {{total}}",
    textEn: "  {{wallet}}: {{total}}",
  },
  EXCHANGE_BALANCES_REPORT_EXCHANGE_TOTAL: {
    label: "Бот балансов: общий баланс биржи",
    text: "  Общий баланс: <b>{{total}}</b>",
    textEn: "  Total balance: <b>{{total}}</b>",
  },
  EXCHANGE_BALANCES_REPORT_ERROR_ROW: {
    label: "Бот балансов: строка ошибки",
    text: "- {{title}}: ошибка — {{error}}",
    textEn: "- {{title}}: error — {{error}}",
  },
  EXCHANGE_BALANCES_REPORT_TOTAL: {
    label: "Бот балансов: итог",
    text: "Итого: <b>{{total}}</b>",
    textEn: "Total: <b>{{total}}</b>",
  },
  THAI_NAMES_WELCOME: {
    label: "Бот тайских имен: приветствие",
    text: "Добро пожаловать в {{titleApp}}.\n\nНажмите кнопку ниже, чтобы сгенерировать Excel со списком тайских имен.",
    textEn:
      "Welcome to {{titleApp}}.\n\nPress the button below to generate an Excel file with Thai names.",
  },
  THAI_NAMES_ENTER_COUNT: {
    label: "Бот тайских имен: запрос количества",
    text: "Введите количество имен для генерации. Можно указать от 1 до 1000.\n/cancel — отмена",
    textEn:
      "Enter the number of names to generate. You can enter from 1 to 1000.\n/cancel — cancel",
  },
  THAI_NAMES_INVALID_COUNT: {
    label: "Бот тайских имен: неверное количество",
    text: "Введите целое число от 1 до 1000.",
    textEn: "Enter an integer from 1 to 1000.",
  },
  THAI_NAMES_READY: {
    label: "Бот тайских имен: файл готов",
    text: "Готово: {{count}} имен. Нажмите кнопку, чтобы скачать Excel.",
    textEn: "Done: {{count}} names. Press the button to download Excel.",
  },
  THAI_NAMES_FILE_EXPIRED: {
    label: "Бот тайских имен: файл устарел",
    text: "Файл больше недоступен. Сгенерируйте список заново.",
    textEn: "The file is no longer available. Generate a new list.",
  },
  THAI_NAMES_CANCELED: {
    label: "Бот тайских имен: отмена",
    text: "Генерация отменена.",
    textEn: "Generation canceled.",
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
Если у вас возникли вопросы и нужна помощь, напишите в службу поддержки {{supportContact}} или проверьте закреп в нашем новостном канале {{telegramChannelApp}}.

А еще не забудьте, что у нас действует самая выгодная пожизненная реферальная программа.
Поделитесь реферальной ссылкой с другом и получайте доход от его обменов. Подробности в разделе «Профиль».`,
  },
  UPDATE_USER_MESSAGE_VERIFICATION_FAILED: {
    label: "Верификация неуспешна",
    text: `Ой! Попробуйте еще раз загрузить паспорт и сделать селфи.
Мы не смогли распознать ваши документы из-за бликов или плохого качества.
Вы можете совершать неограниченное количество попыток.
Если не получается после нескольких попыток, напишите в службу поддержки {{supportContact}} или проверьте закреп в нашем канале {{telegramChannelApp}}.`,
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
{{walletLine}}`,
  },
  UPDATE_ADMIN_MESSAGE_PAYMENT: {
    label: "Админу: статус платежа",
    text: `<b>Платеж {{statusText}}</b>
Сделка: <code>{{exchangeId}}</code>
Сумма: {{amount}}
Получает: {{toAmount}} {{toCurrency}}
Пользователь: {{userName}}
Внутренний ID пользователя: <code>{{userId}}</code>
Telegram ID: {{telegramId}}
ФИО: {{fullName}}`,
    textEn: `<b>Payment {{statusText}}</b>
Exchange: <code>{{exchangeId}}</code>
Amount: {{amount}}
Receives: {{toAmount}} {{toCurrency}}
User: {{userName}}
Internal user ID: <code>{{userId}}</code>
Telegram ID: {{telegramId}}
Full name: {{fullName}}`,
    textTh: `<b>การชำระเงิน {{statusText}}</b>
รายการแลกเปลี่ยน: <code>{{exchangeId}}</code>
จำนวน: {{amount}}
ได้รับ: {{toAmount}} {{toCurrency}}
ผู้ใช้: {{userName}}
รหัสผู้ใช้ภายใน: <code>{{userId}}</code>
Telegram ID: {{telegramId}}
ชื่อเต็ม: {{fullName}}`,
    textZh: `<b>付款{{statusText}}</b>
交易: <code>{{exchangeId}}</code>
金额: {{amount}}
获得: {{toAmount}} {{toCurrency}}
用户: {{userName}}
用户内部 ID: <code>{{userId}}</code>
Telegram ID: {{telegramId}}
姓名: {{fullName}}`,
  },
  MULTIFLOW_PAYMENT_IDENTITY: {
    label: "MultiFlow: данные плательщика",
    text: "KYC ФИО: {{kycFullName}}\nФИО плательщика из MultiFlow: {{payerFullName}}",
    textEn:
      "KYC full name: {{kycFullName}}\nPayer full name from MultiFlow: {{payerFullName}}",
  },
  EXCHANGE_CREATED_ADMIN: {
    label: "Админу: новая заявка на обмен",
    text: `<b>Новый обмен</b>
ID: <code>{{exchangeId}}</code>
External ID: <code>{{externalId}}</code>
Пользователь: {{userName}}
Внутренний ID пользователя: <code>{{userId}}</code>
Telegram ID: {{telegramId}}
ФИО: {{fullName}}{{verificationNotice}}
Отдает: {{fromAmount}} {{fromCurrency}}
Получает: {{toAmount}} {{toCurrency}}
Курс: {{rate}}
Оплата: {{paymentCurrency}}
Метод оплаты: {{paymentMethod}}
Метод выплаты: {{payoutMethod}}
Кошелек: {{wallet}}
Статус: {{status}}`,
    textEn: `<b>New exchange</b>
ID: <code>{{exchangeId}}</code>
External ID: <code>{{externalId}}</code>
User: {{userName}}
Internal user ID: <code>{{userId}}</code>
Telegram ID: {{telegramId}}
Full name: {{fullName}}{{verificationNotice}}
From: {{fromAmount}} {{fromCurrency}}
To: {{toAmount}} {{toCurrency}}
Rate: {{rate}}
Payment: {{paymentCurrency}}
Payment method: {{paymentMethod}}
Payout method: {{payoutMethod}}
Wallet: {{wallet}}
Status: {{status}}`,
    textTh: `<b>รายการแลกเปลี่ยนใหม่</b>
ID: <code>{{exchangeId}}</code>
External ID: <code>{{externalId}}</code>
ผู้ใช้: {{userName}}
รหัสผู้ใช้ภายใน: <code>{{userId}}</code>
Telegram ID: {{telegramId}}
ชื่อเต็ม: {{fullName}}{{verificationNotice}}
จ่าย: {{fromAmount}} {{fromCurrency}}
รับ: {{toAmount}} {{toCurrency}}
อัตรา: {{rate}}
การชำระเงิน: {{paymentCurrency}}
วิธีชำระเงิน: {{paymentMethod}}
วิธีรับเงิน: {{payoutMethod}}
กระเป๋า: {{wallet}}
สถานะ: {{status}}`,
    textZh: `<b>新的兑换申请</b>
ID: <code>{{exchangeId}}</code>
External ID: <code>{{externalId}}</code>
用户: {{userName}}
用户内部 ID: <code>{{userId}}</code>
Telegram ID: {{telegramId}}
姓名: {{fullName}}{{verificationNotice}}
支付: {{fromAmount}} {{fromCurrency}}
获得: {{toAmount}} {{toCurrency}}
汇率: {{rate}}
付款: {{paymentCurrency}}
付款方式: {{paymentMethod}}
收款方式: {{payoutMethod}}
钱包: {{wallet}}
状态: {{status}}`,
  },
  EXCHANGE_CREATED_USER: {
    label: "Пользователю: заявка на обмен создана",
    text: `<b>Ваш обмен создан</b>
ID: <code>{{exchangeId}}</code>

Отдаете: {{fromAmount}} {{fromCurrency}}
Получаете: {{toAmount}} {{toCurrency}}
Курс:  {{rate}}
Статус: {{status}}

Оператор свяжется с вами здесь через бота в течение 5 минут.`,
    textEn: `<b>Your exchange request has been created</b>
ID: <code>{{exchangeId}}</code>

You send: {{fromAmount}} {{fromCurrency}}
You receive: {{toAmount}} {{toCurrency}}
Rate:  {{rate}} 
Status: {{status}}

An operator will contact you here through the bot within 5 minutes.`,
    textTh: `<b>สร้างคำขอแลกเปลี่ยนแล้ว</b>
ID: <code>{{exchangeId}}</code>

คุณส่ง: {{fromAmount}} {{fromCurrency}}
คุณได้รับ: {{toAmount}} {{toCurrency}}
อัตรา:  {{rate}} 
สถานะ: {{status}}

เจ้าหน้าที่จะติดต่อคุณที่นี่ผ่านบอทภายใน 5 นาที`,
    textZh: `<b>您的兑换申请已创建</b>
ID: <code>{{exchangeId}}</code>

您支付: {{fromAmount}} {{fromCurrency}}
您获得: {{toAmount}} {{toCurrency}}
汇率: {{rate}}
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
  TRANSACTION_CREATED_USER_OFF_HOURS: {
    label: "Пользователю: перевод создан вне рабочего времени",
    text: "Сейчас мы оффлайн.🙏 Наши часы работы с {{workStart}} до {{workEnd}} ({{workTimeZone}}).",
    textEn:
      "Hello🙏 We are offline now. Our business hours are {{workStart}} -> {{workEnd}} ({{workTimeZone}}).",
    textTh:
      "ตอนนี้เราออฟไลน์อยู่🙏 เวลาทำการของเราคือ {{workStart}} ถึง {{workEnd}} ({{workTimeZone}})",
    textZh:
      "我们现在不在线🙏 工作时间为 {{workStart}} 至 {{workEnd}} ({{workTimeZone}})。",
  },
  ADMIN_STATS_TITLE: {
    label: "Админу: меню статистики",
    text: "Выберите период статистики:",
    textEn: "Select a statistics period:",
  },
  ADMIN_STATS_REPORT: {
    label: "Админу: отчет статистики",
    text: `<b>Статистика: {{periodLabel}}</b>

<b>Обмены</b>
Всего создано: {{exchangeTotal}}
Успешно: {{exchangeSuccess}}
Неуспешно: {{exchangeFailed}}
Отменено: {{exchangeCanceled}}
Ожидается: {{exchangePending}}

<b>Переводы</b>
Всего создано: {{transactionTotal}}
Успешно: {{transactionSuccess}}
Неуспешно: {{transactionFailed}}
Отменено: {{transactionCanceled}}
Ожидается: {{transactionPending}}`,
    textEn: `<b>Statistics: {{periodLabel}}</b>

<b>Exchanges</b>
Created total: {{exchangeTotal}}
Successful: {{exchangeSuccess}}
Failed: {{exchangeFailed}}
Canceled: {{exchangeCanceled}}
Pending: {{exchangePending}}

<b>Transfers</b>
Created total: {{transactionTotal}}
Successful: {{transactionSuccess}}
Failed: {{transactionFailed}}
Canceled: {{transactionCanceled}}
Pending: {{transactionPending}}`,
  },
  PAYMENT_RECEIVED_ADMIN_ORDER: {
    label: "Админу: короткий номер полученного платежа",
    text: "Номер заказа: <code>{{orderNumber}}</code>",
    textEn: "Order number: <code>{{orderNumber}}</code>",
  },
  QR_PAYMENT_CAPTION: {
    label: "Подпись к QR для оплаты",
    text: "QR для оплаты обмена",
    textEn: "QR code for exchange payment",
    textTh: "QR สำหรับชำระเงินแลกเปลี่ยน",
    textZh: "兑换付款二维码",
  },
  QR_ADMIN_SENT_NOTICE: {
    label: "Админу: QR отправлен клиенту",
    text: "✅ QR отправлен клиенту.",
    textEn: "✅ The QR code was sent to the client.",
  },
  QR_ADMIN_FAILED_NOTICE: {
    label: "Админу: ошибка отправки QR",
    text: "❌ QR не отправлен клиенту. Ошибка: {{error}}",
    textEn: "❌ The QR code was not sent to the client. Error: {{error}}",
  },
  SUPPORT_QUICK_REPLY_HELLO: {
    label: "Быстрый ответ: оператор в пути",
    text: "Здравствуйте, оператор уже в пути.",
    textEn: "Hello, the operator is already on the way.",
    textTh: "สวัสดี เจ้าหน้าที่กำลังติดต่อคุณ",
    textZh: "您好，客服正在处理。",
  },
  SUPPORT_QUICK_REPLY_CUSTOM_1: {
    label: "Быстрый ответ: настраиваемое сообщение 1",
    text: "Сообщение 1.",
    textEn: "Message 1.",
    textTh: "ข้อความ 1",
    textZh: "消息 1。",
  },
  SUPPORT_QUICK_REPLY_CUSTOM_2: {
    label: "Быстрый ответ: настраиваемое сообщение 2",
    text: "Сообщение 2.",
    textEn: "Message 2.",
    textTh: "ข้อความ 2",
    textZh: "消息 2。",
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
  USER_VERIFIED_NOTICE: {
    label: "Админу: клиент верифицирован",
    text: "\n✅ Верификация: пройдена",
    textEn: "\n✅ Verification: completed",
    textTh: "\n✅ การยืนยันตัวตน: สำเร็จ",
    textZh: "\n✅ 验证：已完成",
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
  SUPPORT_QUICK_REPLY_CANCEL: {
    label: "Пользователю: обмен отменён",
    text: "Обмен отменён. Если у вас остались вопросы, напишите оператору.",
    textEn:
      "The exchange has been canceled. If you have any questions, contact the operator.",
  },
  SUPPORT_QUICK_REPLY_FAREWELL_1: {
    label: "Прощальное сообщение 1",
    text: "Спасибо, что выбрали нас! Будем рады помочь снова.",
    textEn: "Thank you for choosing us! We will be happy to help again.",
  },
  SUPPORT_QUICK_REPLY_FAREWELL_2: {
    label: "Прощальное сообщение 2",
    text: "Благодарим за доверие. Хорошего дня!",
    textEn: "Thank you for your trust. Have a great day!",
  },
  SUPPORT_QUICK_REPLY_FAREWELL_3: {
    label: "Прощальное сообщение 3",
    text: "Обращайтесь снова — мы всегда на связи.",
    textEn: "Come back anytime — we are always here to help.",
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
{{supportContact}} (отвечает живой человек)`,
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
  WITHDRAW_STATUS_ADMIN: {
    label: "Админу: изменение статуса вывода",
    text: "Статус вывода по реферальной программе изменен.\nСумма: {{amount}} USDT\nСтатус: {{status}}\nКошелек: {{wallet}}",
  },
  WITHDRAW_STATUS_USER: {
    label: "Пользователю: изменение статуса вывода",
    text: "Статус вывода {{amount}} USDT изменен: {{status}}.\nКошелек: {{wallet}}",
  },
  WITHDRAW_EXPORT_CAPTION: {
    label: "Подпись Excel по рефералам",
    text: "Excel-отчет по рефералам и их обменам пользователя. Вывод: {{amount}} USDT, статус: {{status}}.",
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
    textTh: "ภาษา: รัสเซีย",
  },
  LANGUAGE_CHANGED_EN: {
    label: "Язык переключен на английский",
    text: "Язык: Английский",
    textEn: "Language: English",
    textTh: "ภาษา: อังกฤษ",
  },
  LANGUAGE_CHANGED_TH: {
    label: "Язык переключен на тайский",
    text: "Язык: Тайский",
    textEn: "Language: Thai",
    textTh: "ภาษา: ไทย",
  },
  LANGUAGE_SELECT: {
    label: "Выбор языка",
    text: "Выберите язык:",
    textEn: "Choose language:",
    textTh: "เลือกภาษา:",
  },
  MENU_BUTTON_EXCHANGE_RATE: {
    label: "Меню: курс валют",
    text: "Курс валют",
    textEn: "Exchange rate",
    textTh: "อัตราแลกเปลี่ยน",
  },
  MENU_BUTTON_ABOUT: {
    label: "Меню: о нас",
    text: "О нас",
    textEn: "About us",
    textTh: "เกี่ยวกับเรา",
  },
  MENU_BUTTON_LANGUAGE: {
    label: "Меню: язык",
    text: "RUS/EN/TH",
    textEn: "RUS/EN/TH",
    textTh: "RUS/EN/TH",
  },
  MENU_BUTTON_REFERRAL: {
    label: "Меню: рефералка",
    text: "Рефка",
    textEn: "Referral",
    textTh: "แนะนำเพื่อน",
  },
  MENU_BUTTON_REQUESTS: {
    label: "Меню: оператор",
    text: "Оператор",
    textEn: "Operator",
    textTh: "โอเปอเรเตอร์",
    textZh: "客服",
  },
  ABOUT_MESSAGE: {
    label: "Меню: текст О нас",
    text: `
Саватди кап🙏

Мы - лицензированная компания по обмену валюты в Таиланде.

✅Пополняем банковские аккаунты
✅Пополняем любые электронные кошельки
✅оплачиваем любые счета и покупки в Таиланде
✅Выдаем наличные через банкоматы💲

Для крупных сумм возможна встреча в офисе в Бангкоке🟦

Режим работы с {{workStart}} до {{workEnd}} ({{workTimeZone}})🌴

Актуальные курсы обмена всегда в нашем официальном канале <a href="https://t.me/ex88ru/4">@ex88ru</a>, подпишитесь🌴

Нужны баты? Пиши @usdbkk
`,
    textEn: `Sawatdee khrap 🙏

We are a licensed currency exchange company in Thailand.

✅ We top up bank accounts
✅ We top up any e-wallets
✅ We pay for any bills and purchases in Thailand
✅ We provide cash withdrawals via ATMs 💲

For large amounts, we can meet at our office in Bangkok 🟦

Business hours: {{workStart}} – {{workEnd}} ({{workTimeZone}}) 🌴

Current exchange rates are always available on our official channel <a href="https://t.me/ex88ru/4">@ex88ru</a> — subscribe now 🌴

Need Baht? Message @usdbkk`,
  },
  EXCHANGE_RATES_MESSAGE: {
    label: "Меню: текст курсов валют",
    text: "Актуальный курс на ближайший час\n\n<b>RUB - THB:</b> {{rubThbRate}}\n{{rubThbAmount}}{{rubThbMethodRates}}\n\n<b>USDT - THB:</b> {{usdtThbRate}}\n{{usdtThbAmount}}{{usdtThbMethodRates}}\n\nНапишите в чат и оператор подключится и рассчитает индивидуальный курс для вас.",
    textEn:
      "Current rate for the next hour\n\nLast update time: {{updatedAt}} (UTC +7 Bangkok)\n\n<b>RUB - THB:</b> {{rubThbRate}}\n{{rubThbAmount}}{{rubThbMethodRates}}\n\n<b>USDT - THB:</b> {{usdtThbRate}}\n{{usdtThbAmount}}{{usdtThbMethodRates}}\n\n🌴 The larger the exchange amount, the better the rate\n\nWhat amount should we calculate for you?\n\nWrite in the chat, and an operator will join and calculate it for you.",
    textTh:
      "อัตราปัจจุบันสำหรับชั่วโมงถัดไป\n\nเวลาอัปเดตล่าสุด: {{updatedAt}} (UTC +7 Bangkok)\n\n<b>RUB - THB:</b> {{rubThbRate}}\n{{rubThbAmount}}{{rubThbMethodRates}}\n\n<b>USDT - THB:</b> {{usdtThbRate}}\n{{usdtThbAmount}}{{usdtThbMethodRates}}\n\n🌴 ยิ่งแลกจำนวนมาก อัตรายิ่งดี\n\nต้องการให้คำนวณยอดเท่าไร?\n\nเขียนในแชต แล้วโอเปอเรเตอร์จะเข้ามาคำนวณให้คุณ.",
    textZh:
      "未来一小时的当前汇率\n\n最后更新时间：{{updatedAt}} (UTC +7 Bangkok)\n\n<b>RUB - THB:</b> {{rubThbRate}}\n{{rubThbAmount}}{{rubThbMethodRates}}\n\n<b>USDT - THB:</b> {{usdtThbRate}}\n{{usdtThbAmount}}{{usdtThbMethodRates}}\n\n🌴 兑换金额越大，汇率越优惠\n\n您想计算多少金额？\n\n请在聊天中发送消息，客服会接入并为您计算。",
  },
  SUPPORT_MINI_APP_MESSAGE_TITLE: {
    label: "Поддержка: заголовок сообщения из mini app",
    text: "Сообщение из мини-аппа",
    textEn: "Message from mini app",
    textTh: "ข้อความจาก mini app",
    textZh: "来自 mini app 的消息",
  },
  SUPPORT_MINI_APP_USER_ECHO_TITLE: {
    label: "Поддержка: подпись личного эхо сообщения из mini app",
    text: "Ваше сообщение из мини-аппа",
    textEn: "Your message from the mini app",
    textTh: "ข้อความของคุณจาก mini app",
    textZh: "您来自 mini app 的消息",
  },
  SUPPORT_TRANSACTION_LABEL: {
    label: "Поддержка: метка транзакции",
    text: "Транзакция",
    textEn: "Transaction",
    textTh: "ธุรกรรม",
    textZh: "交易",
  },
  SUPPORT_ATTACHMENT_FALLBACK: {
    label: "Поддержка: подпись вложения",
    text: "Вложение",
    textEn: "Attachment",
    textTh: "ไฟล์แนบ",
    textZh: "附件",
  },
  SUPPORT_TOPIC_REPLY_HINT: {
    label: "Админу: подсказка ответа в топике",
    text: "Ответьте в этом топике, чтобы отправить сообщение пользователю через бота.",
    textEn:
      "Reply in this topic to send a message to the user through the bot.",
    textTh: "ตอบในหัวข้อนี้เพื่อส่งข้อความถึงผู้ใช้ผ่านบอท",
    textZh: "在此话题中回复，即可通过机器人向用户发送消息。",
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
  [STATUS_EXCHANGE.COMPLETED]: "сделка завершена",
  [STATUS_EXCHANGE.IN_PROGRESS]: "ожидают выплаты",
  [STATUS_EXCHANGE.WAIT_BANK]: "ожидают выплаты",
  [STATUS_EXCHANGE.HOLD]: "ожидают выплаты",
  [STATUS_EXCHANGE.PAYMENT_RECEIVED_NO_PAYER_DATA]: "ожидают выплаты",
  [STATUS_EXCHANGE.PAYMENT_RECEIVED_WITH_PAYER_DATA]: "ожидают выплаты",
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
  [STATUS_EXCHANGE.COMPLETED]: "сделка завершена",
  [STATUS_EXCHANGE.IN_PROGRESS]: "обмен создан",
  [STATUS_EXCHANGE.WAIT_BANK]: "ожидаем платеж",
  [STATUS_EXCHANGE.HOLD]: "ожидаем квитанцию",
  [STATUS_EXCHANGE.PAYMENT_RECEIVED_NO_PAYER_DATA]:
    "платёж получен, ожидаем данные плательщика",
  [STATUS_EXCHANGE.PAYMENT_RECEIVED_WITH_PAYER_DATA]:
    "платёж получен, ожидает ручного подтверждения",
  [STATUS_EXCHANGE.CANCELED]: "отклонен",
  [STATUS_EXCHANGE.ERROR_ANTIFRAUD]: "отклонен",
  [STATUS_EXCHANGE.ERROR_BANK]: "отклонен",
  [STATUS_EXCHANGE.REFUND_REQUESTED]: "ожидает возврата",
  [STATUS_EXCHANGE.REFUNDED]: "возвращен",
  [STATUS_EXCHANGE.ERROR_INIT]: "отклонен",
  [STATUS_EXCHANGE.TIMEOUT]: "отклонен",
};
