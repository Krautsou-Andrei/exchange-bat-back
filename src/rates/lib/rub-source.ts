// Источники курса RUB за 1 USDT: ЦБ, Rapira, ABCEX.
// У каждого свои проценты себестоимости и маржи (поля DiditConfig с префиксом cbr/rapira/abcex).

export const RUB_USDT_RATE_SOURCES = ["CBR", "RAPIRA", "ABCEX"] as const;
export type RubUsdtRateSource = (typeof RUB_USDT_RATE_SOURCES)[number];

/** Префикс полей настроек источника: cbrCostMarkupPercent, rapiraMarginPercent, abcexPairCostMarkupPercent… */
export const RUB_SOURCE_PREFIX = { CBR: "cbr", RAPIRA: "rapira", ABCEX: "abcex" } as const;

/** Название источника для людей. */
export const RUB_SOURCE_TITLE: Record<RubUsdtRateSource, string> = { CBR: "ЦБ", RAPIRA: "Rapira", ABCEX: "ABCEX" };

/** Неизвестное значение — ЦБ (как раньше). */
export function normalizeRubUsdtRateSource(value: unknown): RubUsdtRateSource {
  const v = String(value ?? "").trim().toUpperCase();
  return (RUB_USDT_RATE_SOURCES as readonly string[]).includes(v) ? (v as RubUsdtRateSource) : "CBR";
}

type Prefix = (typeof RUB_SOURCE_PREFIX)[RubUsdtRateSource];
export type RubSourceCostKey = `${Prefix}CostMarkupPercent` | `${Prefix}PairCostMarkupPercent`;
export type RubSourceMarginKey = `${Prefix}MarginPercent` | `${Prefix}PairMarginPercent`;

/** Поля процентов источника: для формул через рубль (pair=false) или для пары RUB↔USDT (pair=true). */
export function rubSourceKeys(source: RubUsdtRateSource, pair: boolean) {
  const p = RUB_SOURCE_PREFIX[source];
  return {
    cost: `${p}${pair ? "Pair" : ""}CostMarkupPercent` as RubSourceCostKey,
    margin: `${p}${pair ? "Pair" : ""}MarginPercent` as RubSourceMarginKey,
  };
}
