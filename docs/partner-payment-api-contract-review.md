# Сверка контракта Partner QR API

Дата сверки: 2026-11-14.

## Источники

- исходник для партнёра: [`Partner QR API EX88.docx`](</home/andrei/Downloads/Telegram Desktop/Partner QR API EX88.docx>), с. 1–12;
- опубликованная в репозитории инструкция: [partner-payment-api.md](partner-payment-api.md);
- фактические HTTP-маршруты: [partner-payments.controller.ts](../src/external-payments/partner-payments.controller.ts#L38);
- фактическая аутентификация, создание, чтение статуса и ответ: [external-payments.service.ts](../src/external-payments/external-payments.service.ts#L944), [external-payments.service.ts](../src/external-payments/external-payments.service.ts#L2312), [external-payments.service.ts](../src/external-payments/external-payments.service.ts#L2832);
- публичные Swagger DTO: [partner-payment-api.dto.ts](../src/external-payments/dto/partner-payment-api.dto.ts#L5).

DOCX — первичный источник требований, а исходный код — источник фактически
доступного контракта. Эта заметка не меняет ни один из них.

## Вывод

В DOCX по ошибке склеены две несовместимые версии API. Канонической следует
считать первую, новую редакцию на с. 1–7: в ней есть расчёт курса, методы
обмена, общие с QR-ботом статусы, поля расчёта и маршрут решения партнёра. Блоки
на с. 7–12 являются устаревшими повторами и не должны попасть в итоговый DOCX:
они снова описывают заголовки, создание платежа, получение статуса, расчёт и
методы, но возвращают старые статусы `wait`, `paid`, `error` и не знают решения
по платежу.

Текущий `docs/partner-payment-api.md` уже оставляет только новую редакцию,
поэтому дубли из приложенного файла в Markdown не переносить. Его нужно
сверить с фактическим ответом, перечисленным ниже.

## Единый требуемый контракт

Все маршруты имеют базовый префикс
`https://ex-88.pro/api/partner/payments` (DOCX, с. 1). Подпись всех запросов:

```text
METHOD\nPATH\nQUERY\nRAW_BODY\nTIMESTAMP\nIDEMPOTENCY_KEY
```

Это точные байты отправленного JSON, без завершающего перевода строки (DOCX,
с. 1). `X-API-Key`, `X-Timestamp` и `X-Signature` обязательны; допустимое
отклонение времени — пять минут. `X-Idempotency-Key` обязателен только для
создания QR и решения по платежу. Для `GET` body и idempotency key пусты; при query
передаётся исходная строка после `?` (DOCX, с. 1, 3, 5–6; реализация —
`authenticatePartnerRequest`).

| Маршрут                                   | Тело / результат                                                                                                                                              | Источник                                     |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- | ----------------------------------------- |
| `POST /calculate`                         | Обязательны `fromCurrency`, `toCurrency`, `amount`, `amountCurrency`; `receiveMethodId` и `paymentMethod` влияют на диапазон и округление. Возвращает расчёт. | DOCX, с. 2–4; `calculatePartnerExchange`     |
| `GET /exchange-methods?type=PAYMENT       | RECEIVE`                                                                                                                                                      | Возвращает методы и их текущую конфигурацию. | DOCX, с. 2–3; `getPartnerExchangeMethods` |
| `POST /`                                  | Создаёт RUB QR. Обязательны `external_id`, `amount`, idempotency header; `currency` только `RUB`.                                                             | DOCX, с. 4–5; `createPartnerPayment`         |
| `GET /:externalId`                        | Возвращает тот же объект платежа и синхронизирует ожидающий счёт с провайдером.                                                                               | DOCX, с. 5–6; `getPartnerPayment`            |
| `POST /:externalId/verification-decision` | Принимает `decision`, `decision_id` и `external_user_id`; `approve` завершает платёж, `reject` передаёт запрос администраторам QR-бота.                       | `submitPartnerPaymentDecision`               |

Статус должен быть одним полем `status`, с именами `STATUS_EXCHANGE` в нижнем
регистре, а не парой `status`/`payment_status`: `in_progress`, `wait_bank`,
`payment_received_no_payer_data`, `payment_received_with_payer_data`, `ok`,
`canceled`, `refund_requested`, `refunded`, `error_bank`, `error_init`.
Именно эту новую шкалу требует DOCX (с. 6), а сервис отдаёт статус через
`toPartnerPaymentStatus`.

Платёжный объект новой редакции обязательно содержит `rate`,
`from_currency`, `to_currency`, `from_amount`, `to_amount` и
`declared_name`; суммы передаются строками. `declared_name` — имя плательщика
от банка: ArbiPay `payer.declared_name`, DoverkaPay `payer_name`, пока имени
нет — `null` (DOCX, с. 5–6).

## Расхождения, которые надо устранить

### В приложенном DOCX

1. **Удалить старую копию контракта.** На с. 7–9 повторены заголовки,
   `POST /`, `GET /:external_id` и ошибки; на с. 9–12 ещё раз повторены
   `/calculate` и `/exchange-methods`. Это прямо конфликтует с первой частью:
   в старом блоке `status` равен `wait`/`paid`/`error`, а `409` и маршрут решения
   отсутствуют.
2. **Убрать незавершённый комментарий из внешнего документа.** В конце
   раздела `reject` на с. 7 оставлено «это обсуждаемо…». Это решение уже
   реализовано: `reject` отправляет админам QR-бота кнопки подтверждения и
   отмены; отмена доступна только для DoverkaPay
   (`sendExternalPaymentReview`, `resolveExternalPaymentReview`).

### Между Markdown/Swagger и кодом

1. **Ответ расчёта в Markdown и DOCX неполный.** `ExchangeService.calculate`
   фактически дополнительно отдаёт `reverseRate`, `rateFromCurrency`,
   `rateToCurrency`, `paymentMethod` и `range`; Swagger описывает их в
   `PartnerExchangeCalculationDataDto` (строки 43–77), но
   `partner-payment-api.md` и новая часть DOCX не показывают. В итоговом
   контракте их нужно либо документировать как поля ответа, либо удалить из
   публичного ответа/Swagger. Предпочтительно документировать, поскольку
   удаление — breaking change.
2. **Ответ платежа также шире DTO и Markdown.** Фактический
   `toApiInvoiceResponse` добавляет `description`, `createdAt`, `updatedAt`,
   однако `PartnerPaymentDataDto` и пример в Markdown/DOCX их не содержат.
   Нужно выбрать единый контракт: добавить эти поля в DTO и документ, либо
   перестать выдавать их. Для уже работающих партнёров безопаснее первое.
3. **Описание `declared_name` неполное.** Реализация берёт ArbiPay
   `payer.declared_name`, затем `payer.provider_name`, затем DoverkaPay
   `payer_name` (`getDeclaredPayerName`). В документации сейчас нет fallback
   `payer.provider_name`; его следует указать как запасной источник, иначе
   значение выглядит необъяснимым.
4. **Таблица статусов неполна относительно заявленного «общего набора».**
   `toPartnerPaymentStatus` без фильтра возвращает любой `STATUS_EXCHANGE` в
   нижнем регистре. Значит возможны также `hold`, `error_antifraud`, `timeout`.
   Либо перечислить их как допустимые промежуточные статусы, либо сузить
   преобразование на сервере до документированного списка.
5. **`GET /exchange-methods` не фильтрует активные записи.** Markdown и DOCX
   говорят об «актуальном списке активных методов», но
   `RatesService.getExchangeMethods` фильтрует только `type`, не `isActive`.
   Здесь документацию не следует подгонять под баг: сервис должен выбирать
   `isActive: true`, либо текст должен честно сказать, что возвращаются и
   выключенные методы.
6. **Обязательность `currency` различается.** Swagger помечает `currency` как
   обязательный, а `createPartnerPayment` при его отсутствии подставляет
   `RUB`; Markdown и новая часть DOCX перечисляют обязательными только
   `external_id`, `amount` и idempotency header. Следует сохранить удобное
   поведение сервера и отметить `currency` как необязательное со значением
   `RUB`, или сделать проверку строгой и синхронно изменить все три источника.
7. **Swagger не объявляет реально возможные ответы `409` и `503` у маршрута решения.**
   `submitPartnerPaymentDecision` выбрасывает `ConflictException`, а QR
   провайдеры используют `ServiceUnavailableException`; DOCX/Markdown уже
   описывают эти HTTP-коды. Добавить Swagger-декораторы — отдельная работа,
   чтобы `/api/docs` не расходился с внешним документом.

## Что оставить в окончательной инструкции партнёру

- Только один раздел «Заголовки и HMAC», один пример подписи и один раздел на
  каждый маршрут.
- Только новую шкалу `status`; старые invoice-статусы `WAIT`, `PAID`,
  `CANCELED`, `REFUNDED`, `ERROR` — внутренние и не являются контрактом
  партнёра.
- Пояснение, что `refund_requested` не финален: polling завершается на
  `ok`, `canceled`, `refunded`, `error_bank`, `error_init` (DOCX, с. 6).
- Для `reject` — действующее правило: это не автоматический возврат; финальное
  решение администратора меняет тот же `status`, который партнёр читает
  polling-ом.
- Никаких сессий Didit, паспортных данных, фотографий или raw KYC payload в
  запросе: партнёр передаёт решение, уникальный `decision_id` и постоянный
  `external_user_id` своего клиента.
