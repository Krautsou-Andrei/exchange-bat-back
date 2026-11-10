# DoverkaPay как провайдер RUB QR

DoverkaPay подходит как очередной провайдер для QR-платежей в боте, mini app и
внешних платежах. Он создаёт ссылку СБП через Partner API. Интеграция использует
только собственную верификацию EX88: KYC DoverkaPay выключен и не участвует ни в
одном пользовательском сценарии.

Первичный источник: [DoverkaPay Partner API, RU](https://api.doverkapay.com/partner-api-docs/docs?lang=ru),
[OpenAPI 3.1](https://api.doverkapay.com/partner-api-docs/ru/openapi.json) (получено 2026-11-10).

## Настройки backend

```text
DOVERKAPAY_API_URL=https://api.doverkapay.com
DOVERKAPAY_API_KEY=dpk_<partner-api-key>
DOVERKAPAY_RUB_CURRENCY_ID=<ID валюты расчёта из GET /v1/currencies>
DOVERKAPAY_CALLBACK_URL=https://<api-domain>/api/exchange/payment/doverkapay/callback
```

`DOVERKAPAY_API_KEY` передаётся в каждом запросе в заголовке
`Authorization: Bearer dpk_...`. Ключ выпускается в кабинете DoverkaPay;
администратор заведения может отключить API, тогда поставщик отвечает `403`
с кодом `API_DISABLED`. Ключ имеет собственный срок действия.

URL callback должен быть публичным HTTPS endpoint. В конфигурации API-ключа
DoverkaPay можно включить шифрование callbacks; для первой реализации его лучше
не включать, чтобы callback поступал обычным JSON. Если шифрование включено,
провайдер отправляет AES-256-GCM-конверт и `X-Signature` с HMAC-SHA256 от
`<unix-time>.<raw request body>`; старше пяти минут документация рекомендует
отклонять.

## Создание QR

```http
POST /v1/payments
Authorization: Bearer dpk_...
Content-Type: application/json
```

Для обычного СБП QR передаются следующие поля:

```json
{
  "currency_id": 1,
  "amount_rub": "1500.00",
  "order_title": "Оплата заявки 1042",
  "order_transaction_id": "our-payment-id",
  "callback_url": "https://<api-domain>/api/exchange/payment/doverkapay/callback",
  "approve_url": "https://<our-domain>/payment/success",
  "require_verification": false,
  "payment_method": "SBP"
}
```

- `currency_id` обязателен. В `DOVERKAPAY_RUB_CURRENCY_ID` хранится ID валюты
  расчёта, полученный через `GET /v1/currencies` именно для используемого
  API-ключа. Несмотря на историческое имя переменной, это не обязательно RUB:
  например, значение `1` может означать USDT и быть корректным, если эта
  валюта доступна заведению DoverkaPay. ID нельзя угадывать или переносить от
  другого ключа. После настройки он фиксируется и не требует чтения списка
  валют при каждом создании QR. `amount` (в валюте) или `amount_rub` (в рублях)
  передаётся для суммы. Для RUB QR используется `amount_rub`.
- Не следует включать KYC на ключе DoverkaPay и нельзя передавать
  `require_verification: true`: при KYC поле `link` будет `null` до внешней
  идентификации.
- `order_transaction_id` надо задавать уникальным внутренним ID платежа: по нему
  выполняются callback, polling и возврат.
- `payment_method` не передавать или передавать `SBP`. `ERIP` и `CHOICE` в эту
  задачу не входят.
- Не передавать `merchant_markup_percent`, если надбавка DoverkaPay не является
  отдельным согласованным правилом.

Ключевые поля ответа `200`:

```json
{
  "id": 12345,
  "order_transaction_id": "our-payment-id",
  "public_link": "https://doverkapay.com/pay/abc123",
  "link": "https://qr.nspk.ru/...",
  "status": "PENDING",
  "amount_to": "...",
  "amount_from": "1500.00",
  "currency_symbol": "...",
  "expires_at": "2026-...Z",
  "requires_verification": false
}
```

`link` — банковская ссылка СБП для QR и должна использоваться в привычной
цепочке отображения QR. `public_link` — страница оплаты DoverkaPay. `id` хранить
как ID провайдера; `order_transaction_id` остаётся ключом сопоставления с
локальным платежом. Суммы от провайдера полезны для аудита ответа, но не должны
заменять расчёт EX88.

## Курс и расчёт суммы

`GET /v1/currencies` возвращает валюты и `rate_to_rub`, но этот endpoint не
используется для курса, себестоимости, маржи или расчёта отображаемой суммы.
Для DoverkaPay сохраняется текущая логика Rapira/ЦБ: провайдер только выставляет
QR на уже рассчитанную RUB-сумму. `currency_id` для RUB необходимо получить и
зафиксировать при настройке интеграции; не обновлять курс по ответу DoverkaPay.

## Подтверждение оплаты и polling

DoverkaPay отправляет `POST` на `callback_url` при каждой смене статуса. Успех
приёма — любой HTTP `2xx`; при иной реакции выполняется до пяти попыток с
интервалами 0, 10, 20, 30 и 40 секунд.

Обычный callback статуса содержит:

```json
{
  "order_transaction_id": "our-payment-id",
  "status": "PAID",
  "amount_to": 100.5,
  "amount_from": 1500.0,
  "currency_symbol": "...",
  "date": "2025-10-26T12:00:00",
  "expires_at": "2025-10-26T12:15:00",
  "payer_name": "...",
  "payer_phone": "+7******1599"
}
```

Поддерживаемые статусы платежа: `PENDING`, `PAID`, `EXPIRED`, `CANCELLED` и
`UNDER_REVIEW`. В работе без KYC последний не должен возникать; его появление
нужно трактовать как интеграционную ошибку настройки, а не как успешный платёж.
После `PAID` EX88 не завершает обмен автоматически: платёж получает статус
`HOLD`, в рабочий Telegram-канал приходит полная информация о плательщике и
предупреждение о сверке ФИО. Создатель QR может подтвердить платёж под свою
ответственность либо направить его администратору. Только явное подтверждение
переводит локальный платёж в финальный `OK`; все тексты и кнопки этого сценария
редактируются в разделе Telegram-текстов админки. Следует сохранять
идемпотентность по локальному платежу и статусу, поскольку callback может
доставляться повторно.

Как запасной путь и для восстановления после сбоя webhook использовать:

```http
GET /v1/payments/{order_transaction_id}
Authorization: Bearer dpk_...
```

Ответ содержит статус, даты, суммы и маскированные данные плательщика. История
`GET /v1/payments` позволяет фильтрацию по статусу и датам, pagination
`offset`/`limit`; максимум `limit` — 1000.

`approve_url` не является доказательством оплаты: это только URL для редиректа
клиента после `PAID`. Изменять внутренний платёж разрешено исключительно после
подписанного callback (если включено шифрование) либо результатом polling API.

## Возвраты

Для возврата используется:

```http
POST /v1/refunds
Authorization: Bearer dpk_...
Content-Type: application/json
```

```json
{
  "order_transaction_id": "our-payment-id",
  "amount_rub": "500.00"
}
```

Можно передать `payment_id` DoverkaPay вместо `order_transaction_id`. Без
`amount_rub` создаётся запрос на полный возврат. Новый возврат имеет статус
`PENDING` и требует одобрения администратора DoverkaPay, поэтому он не является
мгновенным. Статусы: `PENDING`, `PROCESSING`, `COMPLETED`, `FAILED`,
`CANCELLED`, `REJECTED`.

Проверка: `GET /v1/refunds/{refund_id}`; последний возврат по локальному заказу:
`GET /v1/refunds/by-order/{order_transaction_id}`; история: `GET /v1/refunds`
(максимум 1000 записей). При принятом полном/частичном возврате callback платежа
приходит со статусом `CANCELLED`; для частичного присутствует
`amount_from_refund`. Если возврат отклонён, приходит специальный callback
`callback_type: "refund_rejected"`, а исходный платёж остаётся `PAID`.

EX88 запрашивает полный возврат только после ручной проверки платежа: запрос
`POST /v1/refunds` содержит `order_transaction_id` без `amount_rub`. До
callback `CANCELLED` платёж остаётся на `HOLD`, чтобы не заявлять об отмене до
подтверждения DoverkaPay.

## Тестовый контур

Для тестового API-ключа (`is_test=true`) создание QR возвращает фиктивную ссылку
и не зачисляет баланс. Тестовый платёж можно перевести из `PENDING` в `PAID` через
`POST /v1/test/payments/{order_transaction_id}/confirm`, либо в `EXPIRED` через
`POST /v1/test/payments/{order_transaction_id}/expire`. Эти endpoints отвечают
`403` для ключа без test mode. Это пригодно для тестов callback/статусов, но не
для проверки реального QR СБП.

## Не используем

- KYC-эндпоинты `/verification`, `/approve`, `/reject` и `kyc_url`.
- Курсы `rate_to_rub` / `rate_to_usd` из `/v1/currencies`.
- ERIP/CHOICE, payout/withdrawal и загрузку receipt: они не требуются для
  выставления QR в поставленной задаче.
