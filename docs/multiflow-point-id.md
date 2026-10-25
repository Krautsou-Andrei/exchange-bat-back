# MULTIFLOW_POINT_ID

`MULTIFLOW_POINT_ID` — числовой идентификатор кассы (point) в MultiFlow. Это не API-ключ, не ID клиента и не ID платежа.

Касса определяет настройки, через которые MultiFlow создаёт платеж: валюту кассы, комиссию и доступные платёжные функции. ID должен принадлежать тому же merchant, что и API-ключ.

## Как получить

Запросите список касс с тем же ключом, который будет использовать backend:

```bash
curl https://multiflow.cc/api/v1/points \
  -H "Authorization: Bearer mf_live_..."
```

В ответе найдите активную кассу и её `id`:

```json
{
  "points": [
    { "id": 3, "name": "Основная", "account": "USDT", "is_active": true }
  ]
}
```

Значение `3` указывается на сервере:

```env
MULTIFLOW_POINT_ID=3
```

Для тестовой среды список касс нужно получать тестовым ключом и использовать соответствующий тестовый ID:

```env
MULTIFLOW_TEST_API_KEY=mf_test_...
MULTIFLOW_TEST_POINT_ID=<id тестовой кассы>
```

Переключатель **«MultiFlow: тестовый режим»** в админке выбирает тестовые ключ и кассу для новых платежей. `MULTIFLOW_TEST_MODE` остаётся резервом, если конфигурация из базы недоступна.

## Как используется в backend

`RubPaymentProviderService.getMultiflowEnv()` читает переменную, преобразует её в положительное целое число и отклоняет запрос, если не задан API-ключ или ID кассы. При создании заказа `createMultiflowPayment()` передаёт его в multipart-поле `point_id` запроса `POST /api/v1/orders`.

Внешняя документация: <https://multiflow.cc/docs/api#/> (методы `GET /v1/points` и `POST /v1/orders`).

## Важное ограничение текущей реализации

Сейчас backend создаёт MultiFlow-заказы с `kyc_type=verified` и передаёт документы/селфи для нового клиента. Поэтому одного `MULTIFLOW_POINT_ID` недостаточно: для выбранного пользователя должна быть доступна подтверждённая KYC-информация в Didit.
