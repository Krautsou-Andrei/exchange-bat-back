# API платежей для партнёров

Партнёр подключается к публичному HTTPS API на домене EX88. Каждый запрос защищён индивидуальными `API key` и HMAC-подписью.

Базовый URL production:

```text
https://ex-88.pro/api/partner/payments
```

## Что выдаёт EX88

Для каждого партнёра EX88 создаёт активный сервис с типом `API` и выдаёт по
защищённому каналу:

- `API key`;
- `HMAC secret`;
- базовый URL API.

## Настройка в админ-панели EX88

1. Откройте раздел `Внешние платежи` и создайте сервис.
2. Выберите тип `API для стороннего сервиса`, включите `Сервис подключен` и
   задайте понятное название, например `QR API партнёров`.
3. Выберите провайдер QR: `RAPIRA` для NSPK/Rapira, `CBR` для SBP Business либо
   `ARBIPAY` для SBP в RUB. Это определяет, через какого внутреннего провайдера
   EX88 будет создавать QR для всех партнёров данного сервиса. Для `ARBIPAY`
   курс, себестоимость и маржа остаются по существующей логике Rapira; endpoint
   `/api/rates` ARBIPAY не используется.
4. Для сервиса типа API поля `Seller ID`, `ID способа оплаты в Digiseller` и
   разрешённые IP не заполняйте. Внутренний секрет сервиса должен быть случайной
   строкой и остаётся только в EX88: партнёру его не передают.
5. Откройте раздел `Партнёры платежей` и создайте партнёра. Выберите созданный
   API-сервис, укажите название, новый уникальный `API key` и новый случайный
   `HMAC secret`, затем включите партнёра.
6. Передайте партнёру только URL API, его `API key`, его `HMAC secret`

Один API-сервис можно использовать для нескольких партнёров, если им подходят
одинаковые источник QR и финансовые настройки. Если источник QR, комиссия или
маржа должны отличаться, создайте отдельный API-сервис и привяжите партнёра к
нему.

До подключения партнёра проверьте настройку выбранного провайдера на сервере
EX88. Для `CBR` требуются `EXTERNAL_RUB_PAYMENT_API_URL`,
`EXTERNAL_RUB_PAYMENT_API_KEY_AUTH`, `EXTERNAL_RUB_PAYMENT_TERMINAL_NAME` и
`EXTERNAL_RUB_PAYMENT_TERMINAL_KEY`; для `RAPIRA` - `NSPK_PAYMENT_NAME`,
`NSPK_PAYMENT_MERCHANT` и `NSPK_PAYMENT_SECRET` (при необходимости также
`NSPK_PAYMENT_API_URL`). Для `ARBIPAY` требуются `ARBIPAY_API_URL`,
`ARBIPAY_CLIENT_ID`, `ARBIPAY_PRIVATE_KEY` (или `ARBIPAY_PRIVATE_KEY_BASE64`),
`ARBIPAY_STORE_CODE` и `ARBIPAY_WEBHOOK_SECRET`. Webhook ARBIPAY должен быть
настроен на `ARBIPAY_CALLBACK_URL` (по умолчанию
`/api/exchange/payment/arbipay/callback`). Это секреты backend: они не вносятся
в карточку партнёра и ему не передаются.

## Заголовки

Все запросы должны иметь `Content-Type: application/json` и следующие
заголовки:

| Заголовок           | Значение                                                      |
| ------------------- | ------------------------------------------------------------- |
| `X-API-Key`         | выданный ключ партнёра                                        |
| `X-Timestamp`       | Unix-время в секундах; разница с сервером не более 5 минут    |
| `X-Signature`       | HMAC-SHA-256 в hex                                            |
| `X-Idempotency-Key` | обязателен для создания; уникальный ключ платёжного намерения |

Подпись вычисляется от UTF-8 строки:

```text
METHOD\nPATH\nQUERY\nRAW_BODY\nTIMESTAMP\nIDEMPOTENCY_KEY
```

Где `RAW_BODY` — точная строка JSON, отправленная в HTTP body, без повторной
сериализации. Для `GET` это пустая строка. `QUERY` — часть URL после `?`, без
самого символа `?`; для примеров ниже она пуста. Завершающий перевод строки не
добавляется.

Пример на Node.js:

```js
import { createHmac } from "node:crypto";

const path = "/api/partner/payments";
const timestamp = Math.floor(Date.now() / 1000).toString();
const idempotencyKey = "order-1042";
const body = JSON.stringify({
  external_id: "order-1042",
  amount: "1500.00",
  currency: "RUB",
  description: "Оплата заказа 1042",
});
const stringToSign = ["POST", path, "", body, timestamp, idempotencyKey].join(
  "\n",
);
const signature = createHmac("sha256", process.env.EX88_HMAC_SECRET)
  .update(stringToSign)
  .digest("hex");
```

## Создать платёж и получить QR

```http
POST /api/partner/payments
```

Тело:

```json
{
  "external_id": "order-1042",
  "amount": "1500.00",
  "currency": "RUB",
  "description": "Оплата заказа 1042",
  "return_url": "https://partner.example/payments/order-1042"
}
```

Обязательны `external_id`, `amount` и заголовок `X-Idempotency-Key`. Валюта
только `RUB`. Повторный запрос с тем же ключом идемпотентности не создаёт второй
платёж.

Ответ:

```json
{
  "data": {
    "id": "<internal-payment-id>",
    "idempotencyKey": "order-1042",
    "externalId": "order-1042",
    "amount": "1500.00",
    "currency": "RUB",
    "status": "wait",
    "providerPaymentId": "<provider-payment-id>",
    "paymentUrl": "https://...",
    "qrUrl": "https://...",
    "returnUrl": "https://partner.example/payments/order-1042",
    "error": ""
  }
}
```

`qrUrl` содержит QR для оплаты. Одно создание платежа сразу создаёт QR у
платёжного провайдера; второй запрос от партнёра не нужен.

## Получить статус

```http
GET /api/partner/payments/{external_id}
```

Для `GET` подпись строится с `METHOD=GET`, `PATH` равным фактическому пути,
пустыми `QUERY` и `RAW_BODY`, а `IDEMPOTENCY_KEY` может быть пустым. Передайте
`X-API-Key`, `X-Timestamp` и `X-Signature`.

Ответ имеет такой же объект `data`. Возможные статусы: `wait`, `paid`,
`canceled`, `refunded`, `error`.

Партнёр должен читать статус polling-запросом, пока не получит конечный статус:
`paid`, `canceled`, `refunded` или `error`. После каждого запроса EX88 сверяет
ожидающий платёж со своим внутренним состоянием; для QR через RAPIRA дополнительно
запрашивается актуальный статус у Rapira. Поэтому polling является резервным
механизмом, если webhook от платёжной системы задержался или не дошёл.

Для QR через CBR/SBP Business основным источником остаётся webhook: в текущей
интеграции у этого провайдера не настроен отдельный подтверждённый endpoint
проверки статуса. Чтобы полностью восстановиться после потери такого webhook,
нужно подключить его официальный endpoint статуса либо повторную доставку webhook
по документации провайдера.

## Ошибки

| HTTP  | Причина                                                                        |
| ----- | ------------------------------------------------------------------------------ |
| `400` | нет обязательного поля, невалидная сумма, не `RUB` или нет `X-Idempotency-Key` |
| `403` | неверный ключ, HMAC или устаревшая метка времени                               |
| `404` | платёж не принадлежит партнёру или не найден                                   |
| `503` | временно недоступен платёжный провайдер                                        |

Ключ и HMAC хранятся только на сервере партнёра. Их нельзя помещать в
JavaScript браузера, URL, логи, тикеты или клиентские приложения.
