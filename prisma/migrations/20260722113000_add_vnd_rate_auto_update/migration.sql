ALTER TABLE "DiditConfig"
ADD COLUMN IF NOT EXISTS "vexoMarginPercent" DOUBLE PRECISION NOT NULL DEFAULT 4,
ADD COLUMN IF NOT EXISTS "lastVexoUsdtVndRate" DOUBLE PRECISION;

INSERT INTO "CurrencyRate" (
  "id",
  "fromCountry",
  "fromCurrency",
  "toCountry",
  "toCurrency",
  "fromRate",
  "toRate",
  "rateFromAmount",
  "rateToAmount",
  "order",
  "exchangeMinAmount",
  "minAmount",
  "maxAmount",
  "rounded",
  "roundingStep",
  "showInQrBot",
  "createdAt",
  "updatedAt"
)
SELECT
  "id",
  "fromCountry",
  "fromCurrency",
  "toCountry",
  "toCurrency",
  "fromRate",
  "toRate",
  "rateFromAmount",
  "rateToAmount",
  "order",
  0,
  0,
  NULL,
  false,
  100,
  false,
  NOW(),
  NOW()
FROM (
  VALUES
    ('rate-usd online-vnd-0-any-0', 'USDT', 'USD ONLINE', 'Vietnam', 'VND', '1', '1', '1', '1', 70),
    ('rate-vnd-usd online-0-any-0', 'Vietnam', 'VND', 'USDT', 'USD ONLINE', '1', '1', '1', '1', 71),
    ('rate-rub-vnd-0-any-0', 'Russia', 'RUB', 'Vietnam', 'VND', '1', '1', '1', '1', 72),
    ('rate-vnd-rub-0-any-0', 'Vietnam', 'VND', 'Russia', 'RUB', '1', '1', '1', '1', 73)
) AS rows(
  "id",
  "fromCountry",
  "fromCurrency",
  "toCountry",
  "toCurrency",
  "fromRate",
  "toRate",
  "rateFromAmount",
  "rateToAmount",
  "order"
)
WHERE NOT EXISTS (
  SELECT 1
  FROM "CurrencyRate" existing
  WHERE UPPER(REPLACE(existing."fromCurrency", ' ', '')) = UPPER(REPLACE(rows."fromCurrency", ' ', ''))
    AND UPPER(REPLACE(existing."toCurrency", ' ', '')) = UPPER(REPLACE(rows."toCurrency", ' ', ''))
);
