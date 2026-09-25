# ARBIPAY как провайдер RUB QR

ARBIPAY подключён как третий провайдер RUB/SBP наряду с SBP Business и Rapira/NSPK.
Он создаёт платёж с `payment_method: 1`, `input_currency_code: RUB` и возвращает
`qr_link`/`payment_link`. Курс через ARBIPAY `/api/rates` не запрашивается: для
расчёта суммы и маржи используется существующая логика Rapira. Это означает, что
выбор ARBIPAY переключает только транспорт выставления QR; источник курса,
себестоимость и маржа остаются теми же, что уже настроены для Rapira.

## Backend env

```text
ARBIPAY_API_URL=https://arbipay.online
ARBIPAY_CLIENT_ID=<client_id>
ARBIPAY_PRIVATE_KEY=<PEM с \\n или ARBIPAY_PRIVATE_KEY_BASE64>
ARBIPAY_STORE_CODE=<store_code>
ARBIPAY_WEBHOOK_SECRET=<Webhook Token из ARBIPAY>
# В кабинете ARBIPAY это поле называется Webhook URL.
ARBIPAY_CALLBACK_URL=https://<api-domain>/api/exchange/payment/arbipay/callback
ARBIPAY_RETURN_URL=<страница возврата, опционально>
```

`ARBIPAY_STORE_CODE` — код (slug) точки из раздела Stores в ARBIPAY. В ссылке
магазина он выглядит как значение параметра `store=...`; UUID из параметра
`customer=...` в публичной ссылке магазина не является `STORE_CODE`.

`ARBIPAY_CLIENT_ID` — отдельный идентификатор клиента API из кабинета ARBIPAY.
Его нельзя надёжно определить по UUID из ссылки `customer=...`: используйте
значение, показанное в настройках API/документации аккаунта.

Приватный RSA-ключ и Webhook Token не выдаются партнёрам и не попадают в админку.
Публичный ключ регистрируется в кабинете ARBIPAY. Поле ARBIPAY `Webhook URL`
должно указывать на значение `ARBIPAY_CALLBACK_URL`. Это один и тот же HTTP
endpoint: ARBIPAY отправляет туда webhook, а backend называет его callback в
общем интерфейсе платёжных провайдеров. Это не URL возврата пользователя;
`ARBIPAY_RETURN_URL` используется для браузерного перенаправления после оплаты.

## Создание и статус

Backend формирует JWT RS256 с `client_id`, `exp` на 5 минут и `data` платежа:

```json
{
  "input_amount": 1000,
  "payment_method": 1,
  "input_currency_code": "RUB",
  "store_code": "...",
  "metadata": {"order_id": "..."}
}
```

Далее выполняется `POST /api/payments/`. QR берётся из `qr_link`, ссылка для
перехода — из `arbipay_link` или `payment_link`. Если webhook потерян, polling
внешнего API вызывает `GET /api/payments/{id}` и синхронизирует внутренний платёж
и счёт партнёра.

Webhook проверяется по `X-Signature` HMAC-SHA256 от полного JSON тела с ключами,
отсортированными рекурсивно. Статусы `SUCCESS` и `FAILED` преобразуются в
внутренние финальные статусы. Если webhook не дошёл, запрос статуса партнёра
запускает `GET /api/payments/{id}` и обновляет локальный платёж; фоновая задача
также перепроверяет ожидающие ARBIPAY-платежи и завершает их по таймауту 30 минут.
