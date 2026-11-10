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
ARBIPAY_PRIVATE_KEY_BASE64=<base64 от PKCS#8 PEM или DER>
ARBIPAY_WEBHOOK_SECRET=<Webhook Token из ARBIPAY>
# В кабинете ARBIPAY это поле называется Webhook URL.
ARBIPAY_CALLBACK_URL=https://<api-domain>/api/exchange/payment/arbipay/callback
ARBIPAY_RETURN_URL=<страница возврата, опционально>
```

`ARBIPAY_CLIENT_ID` — отдельный идентификатор клиента API из кабинета ARBIPAY.
Его нельзя надёжно определить по UUID из ссылки `customer=...`: используйте
значение, показанное в настройках API/документации аккаунта.

`ARBIPAY_PRIVATE_KEY_BASE64` — единственный приватный ключ, который читает
backend. Передавайте base64 от PKCS#8 PEM или от PKCS#8 DER. Публичный ключ,
зарегистрированный в ARBIPAY, должен соответствовать этому приватному ключу.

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
  "metadata": { "order_id": "..." }
}
```

Далее выполняется `POST /api/payments/`. QR берётся из `qr_link`, ссылка для
перехода — `payment_link`. Если webhook потерян, polling
внешнего API вызывает `GET /api/payments/{id}` и синхронизирует внутренний платёж
и счёт партнёра.

Webhook проверяется по `X-Signature` HMAC-SHA256 от полного JSON тела с ключами,
отсортированными рекурсивно. При `SUCCESS` EX88 сохраняет полные данные
плательщика, переводит платёж в `HOLD` и требует ручной сверки ФИО с данными,
для которых создавался QR. Окончательный `OK` выставляется только явным
подтверждением создателя QR или администратора; кнопку отмены для ArbiPay EX88
не показывает, потому что документированный API не предоставляет возврат.
Если webhook не дошёл, запрос статуса партнёра запускает
`GET /api/payments/{id}` и запускает тот же сценарий ручной проверки; фоновая
задача также перепроверяет ожидающие ARBIPAY-платежи примерно через минуту после
создания и завершает их по таймауту 30 минут. Если статус меняется только через
12–15 минут, быстрый webhook не дошёл или был отклонён. Проверьте в логах строки
`[arbipay:webhook] received`, `accepted` и `rejected`, а в кабинете ARBIPAY —
Webhook URL и Webhook Token. URL должен быть публичным HTTPS:
`https://<api-domain>/api/exchange/payment/arbipay/callback`.
