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
3. Выберите провайдер QR: `RAPIRA` для NSPK/Rapira, `CBR` для SBP Business,
   `ARBIPAY` для SBP в RUB или `DOVERKAPAY` для DoverkaPay. Это определяет, через какого внутреннего провайдера
   EX88 будет создавать QR для всех партнёров данного сервиса. Для `ARBIPAY`
   курс, себестоимость и маржа остаются по существующей логике EX88; endpoint
   `/api/rates` провайдера не используется. DoverkaPay получает только уже
   рассчитанную EX88 сумму в RUB.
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
`ARBIPAY_CLIENT_ID`, `ARBIPAY_PRIVATE_KEY_BASE64`
и `ARBIPAY_WEBHOOK_SECRET`. Webhook ARBIPAY должен быть
настроен на `ARBIPAY_CALLBACK_URL` (по умолчанию
`/api/exchange/payment/arbipay/callback`). Это секреты backend: они не вносятся
в карточку партнёра и ему не передаются.

Для `DOVERKAPAY` требуются `DOVERKAPAY_API_URL`, `DOVERKAPAY_API_KEY` и
`DOVERKAPAY_CALLBACK_URL` (по умолчанию
`/api/exchange/payment/doverkapay/callback`). На ключе DoverkaPay должна быть
выключена их KYC-верификация: EX88 использует собственную проверку. Курс
DoverkaPay не используется. Перед созданием QR EX88 сам получает доступные
валюты через `GET /v1/currencies` и выбирает активный `USD` как валюту
получения DoverkaPay; сумма QR всё равно передаётся в RUB.

## Заголовки

Все запросы должны иметь `Content-Type: application/json`, `X-API-Key`,
`X-Timestamp` и `X-Signature`. `X-Idempotency-Key` обязателен при создании
платежа и при передаче решения по платежу:

| Заголовок           | Значение                                                                  |
| ------------------- | ------------------------------------------------------------------------- |
| `X-API-Key`         | выданный ключ партнёра                                                    |
| `X-Timestamp`       | Unix-время в секундах; разница с сервером не более 5 минут                |
| `X-Signature`       | HMAC-SHA-256 в hex                                                        |
| `X-Idempotency-Key` | обязателен для создания QR и решения по платежу; участвует в HMAC-подписи |

Подпись вычисляется от UTF-8 строки:

```text
METHOD\nPATH\nQUERY\nRAW_BODY\nTIMESTAMP\nIDEMPOTENCY_KEY
```

Где `RAW_BODY` — точная строка JSON, отправленная в HTTP body, без повторной
сериализации. Для `GET` это пустая строка. `QUERY` — часть URL после `?`, без
самого символа `?`; для примеров ниже она пуста. Завершающий перевод строки не
добавляется.

Для создания QR идемпотентность обеспечивает `X-Idempotency-Key`. Для решения
по платежу её обеспечивает поле тела `decision_id`: один партнёр не может применить
один `decision_id` к разным платежам.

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

## Рассчитать курс обмена

```http
POST /api/partner/payments/calculate
```

Endpoint не создаёт платёж или QR. Он возвращает тот же расчёт, который EX88
применяет в боте и мини-приложении: диапазон по сумме, комиссии и округление.
Используйте результат для показа пользователю перед созданием оплаты.

Тело:

```json
{
  "fromCurrency": "RUB",
  "toCurrency": "THB",
  "amount": 15000,
  "amountCurrency": "RUB",
  "receiveMethodId": "receive-atm",
  "paymentMethod": "payment-bank-transfer"
}
```

Обязательны `fromCurrency`, `toCurrency`, `amount` и `amountCurrency`.
`amountCurrency` определяет, в какой валюте задана `amount`. `receiveMethodId`
выбирает диапазон конкретного способа получения, а `paymentMethod` участвует в
правилах округления. Для запроса не нужен `X-Idempotency-Key`; при вычислении
подписи его последняя строка должна быть пустой.

### Методы обмена

Методы могут быть включены, отключены или дополнены администратором EX88. API
возвращает настроенные методы выбранного типа; ориентируйтесь на `isActive` и
используйте для нового расчёта только методы со значением `true`:

```http
GET /api/partner/payments/exchange-methods?type=PAYMENT
GET /api/partner/payments/exchange-methods?type=RECEIVE
```

Передайте `X-API-Key`, `X-Timestamp` и `X-Signature`. Для GET тело и
`X-Idempotency-Key` пустые, а `QUERY` в HMAC должна содержать точную строку
после `?`. Например, для метода получения строка подписи:

```text
GET
/api/partner/payments/exchange-methods
type=RECEIVE

<X-Timestamp>

```

Ответ имеет вид:

```json
{
  "data": [
    {
      "id": "receive-atm",
      "type": "RECEIVE",
      "title": "Банкомат (Без карты)",
      "description": "",
      "time": "до 30 мин",
      "icon": "atm",
      "order": 20,
      "isActive": true,
      "rounded": false
    }
  ]
}
```

Стартовые методы:

| Назначение | ID                      | Название                           |
| ---------- | ----------------------- | ---------------------------------- |
| Оплата     | `payment-bank-transfer` | Банковский перевод (СБП / перевод) |
| Оплата     | `payment-cash-office`   | Наличные (Россия - офис)           |
| Получение  | `receive-bank-qr`       | Банковский перевод (QR)            |
| Получение  | `receive-atm`           | Банкомат (без карты)               |
| Получение  | `receive-delivery`      | Доставка (Таиланд)                 |

Передавайте ID оплаты в `paymentMethod`, а ID получения — в
`receiveMethodId`. Если для направления и суммы не найден диапазон курса, API
вернёт `400`.

Для показанного JSON путь для подписи —
`/api/partner/payments/calculate`, а строка для HMAC:

```text
POST
/api/partner/payments/calculate

{"fromCurrency":"RUB","toCurrency":"THB","amount":15000,"amountCurrency":"RUB","receiveMethodId":"receive-atm","paymentMethod":"payment-bank-transfer"}
<X-Timestamp>

```

Ответ:

```json
{
  "data": {
    "fromCurrency": "RUB",
    "toCurrency": "THB",
    "fromAmount": 14934,
    "toAmount": 5700,
    "rate": "2.62/1",
    "rateFromAmount": "2.62",
    "rateToAmount": "1",
    "rateId": "rate-range-id",
    "receiveMethodId": "receive-atm",
    "exchangeMinAmount": 1000,
    "rounded": true,
    "roundingStep": 100
  }
}
```

Сохраняйте возвращённые значения рядом со своей заявкой. Курс может обновиться между двумя запросами,
поэтому перед созданием собственной заявки при необходимости выполняйте новый
расчёт.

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

Обязательны `external_id`, `amount` и заголовок `X-Idempotency-Key`.
`external_id` должен быть уникальным идентификатором заказа у партнёра. Поле
`currency` необязательно и по умолчанию равно `RUB`; другие валюты не
поддерживаются. Повторный запрос с тем же ключом идемпотентности не создаёт
второй платёж.

Ответ:

```json
{
  "data": {
    "id": "<internal-payment-id>",
    "idempotencyKey": "order-1042",
    "externalId": "order-1042",
    "amount": "1500.00",
    "currency": "RUB",
    "status": "in_progress",
    "rate": "1",
    "from_currency": "RUB",
    "to_currency": "RUB",
    "from_amount": "1500.00",
    "to_amount": "1500.00",
    "declared_name": null,
    "response_amount": null,
    "response_currency": null,
    "providerPaymentId": "<provider-payment-id>",
    "description": "Оплата заказа 1042",
    "paymentUrl": "https://...",
    "qrUrl": "https://...",
    "returnUrl": "https://partner.example/payments/order-1042",
    "error": "",
    "createdAt": "2026-11-14T12:00:00.000Z",
    "updatedAt": "2026-11-14T12:00:00.000Z"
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

Ответ имеет такой же объект `data`.

| `status`                                                 | Значение                                                                                       |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `in_progress`, `wait_bank`                               | Платёж создан или ожидает подтверждения банка.                                                 |
| `payment_received_no_payer_data`                         | Деньги получены, но банк ещё не передал ФИО плательщика.                                       |
| `payment_received_with_payer_data`                       | Деньги и данные плательщика получены; платёж ожидает решения партнёра или администратора EX88. |
| `ok`                                                     | Платёж подтверждён и завершён.                                                                 |
| `hold`                                                   | Платёж удержан для дополнительной проверки.                                                    |
| `refund_requested`                                       | Возврат запрошен у провайдера; это не конечный статус.                                         |
| `canceled`, `refunded`                                   | Платёж отменён либо возвращён.                                                                 |
| `error_antifraud`, `error_bank`, `error_init`, `timeout` | Платёж завершился ошибкой или истёк срок ожидания.                                             |

Поля `rate`, `from_currency`, `to_currency`, `from_amount` и `to_amount`
фиксируют расчёт обмена. Суммы передаются строками, чтобы не терять точность.
`declared_name` — нормализованное имя плательщика от банка: EX88 берёт
`payer.declared_name`, затем запасное `payer.provider_name` у ArbiPay, а у
DoverkaPay — `payer_name`. Пока провайдер не передал данные, поле равно `null`.
`response_amount` и `response_currency` — необязательные значения из ответа
провайдера. Для DoverkaPay EX88 сохраняет `amount_to` и `currency_symbol`
(обычно сумму в USDT и `USDT`); для других провайдеров они могут быть `null`.

Партнёр должен читать статус polling-запросом, пока не получит конечный статус:
`ok`, `canceled`, `refunded`, `error_bank` или `error_init`. После каждого запроса EX88 сверяет
ожидающий платёж со своим внутренним состоянием; для QR через RAPIRA дополнительно
запрашивается актуальный статус у Rapira. Поэтому polling является резервным
механизмом, если webhook от платёжной системы задержался или не дошёл.

Для QR через CBR/SBP Business основным источником остаётся webhook: в текущей
интеграции у этого провайдера не настроен отдельный подтверждённый endpoint
проверки статуса. Чтобы полностью восстановиться после потери такого webhook,
нужно подключить его официальный endpoint статуса либо повторную доставку webhook
по документации провайдера.

## Передать решение по платежу

```http
POST /api/partner/payments/{external_id}/verification-decision
```

Маршрут доступен только владельцу платежа. Он использует тот же HMAC-алгоритм,
но `PATH` в строке подписи должен содержать фактический `external_id`, а
`X-Idempotency-Key` обязателен.

Тело:

```json
{
  "decision": "approve",
  "decision_id": "payment-review-1042",
  "external_user_id": "customer-78421"
}
```

| Поле               | Описание                                                                                 |
| ------------------ | ---------------------------------------------------------------------------------------- |
| `decision`         | `approve` или `reject`.                                                                  |
| `decision_id`      | Неизменяемый уникальный ID решения во внешней системе. Повтор того же решения безопасен. |
| `external_user_id` | Постоянный ID клиента в системе партнёра. Обязателен для `approve` и `reject`.           |

Не передавайте в EX88 сессию Didit, паспорт, ФИО, фотографии документа или сырой
ответ KYC. Для внешних платежей EX88 не запрашивает Didit и не создаёт
верифицированного пользователя по решению партнёра. Вместо этого EX88 находит
или создаёт неверифицированного пользователя по паре API-партнёр +
`external_user_id`, затем привязывает к нему платёж и обмен.

При `approve` EX88 фиксирует решение партнёра и устанавливает конечный статус
платежа. Партнёр считается доверенным источником этого решения.

При `reject` платёж не отменяется автоматически. EX88 отправляет администраторам
QR-бота данные платежа и ФИО от банка для ручного решения. Администратор может
подтвердить платёж либо запросить возврат, если такой возврат поддерживает
провайдер. Партнёр должен продолжать polling
`GET /api/partner/payments/{external_id}` до конечного `status`.

## Ошибки

| HTTP  | Причина                                                                        |
| ----- | ------------------------------------------------------------------------------ |
| `400` | нет обязательного поля, невалидная сумма, не `RUB` или нет `X-Idempotency-Key` |
| `403` | неверный ключ, HMAC или устаревшая метка времени                               |
| `404` | платёж не принадлежит партнёру или не найден                                   |
| `409` | по платежу уже принято другое решение партнёра                                 |
| `503` | временно недоступен платёжный провайдер                                        |

Ключ и HMAC хранятся только на сервере партнёра. Их нельзя помещать в
JavaScript браузера, URL, логи, тикеты или клиентские приложения.
