type RateRangeLike = {
  receiveMethodId?: string | null;
  fromRate?: string | number | null;
  toRate?: string | number | null;
  rateFromAmount?: string | number | null;
  rateToAmount?: string | number | null;
};

type RatePairLike = {
  fromCurrency?: string | null;
  toCurrency?: string | null;
  ranges?: RateRangeLike[];
};

export type ExchangeRatePostValues = {
  date: string;
  rubThbPaymentsRate: string;
  rubThbAtmRate: string;
  usdtThbPaymentsRate: string;
  usdtThbAtmRate: string;
};

export const EX88_DAILY_RATES_POST_TEMPLATE_KEY = "EX88_DAILY_RATES";

export const EX88_DAILY_RATES_POST_DEFAULT_TEXT = `Саватди кап🙏

Курсы EX88ru на сегодня ({{date}}):

RUB - THB
Оплаты/переводы: {{rubThbPaymentsRate}}
Банкомат (Без карты): {{rubThbAtmRate}}

USDT - THB
Оплаты/переводы: {{usdtThbPaymentsRate}}
Банкомат (Без карты): {{usdtThbAtmRate}}

Курсы могут изменяться в течение дня, актуальные всегда в нашем приложении @ex88ru_bot

Наши обьявления на криптобиржах HTX и BINGX на прежних позициях - ищите по нику USDBKK.

Нужны баты - пиши @usdbkk`;

export function buildExchangeRatePostValues(
  rates: RatePairLike[],
  date = new Date(),
): ExchangeRatePostValues {
  const rubThb = getRatePair(rates, "RUB", "THB");
  const usdtThb = getRatePair(rates, "USD ONLINE", "THB");

  return {
    date: formatBangkokDate(date),
    rubThbPaymentsRate: formatRubThbRate(selectPlainRange(rubThb)),
    rubThbAtmRate: formatRubThbRate(selectMethodRange(rubThb)),
    usdtThbPaymentsRate: formatUsdtThbRate(selectPlainRange(usdtThb)),
    usdtThbAtmRate: formatUsdtThbRate(selectMethodRange(usdtThb)),
  };
}

export function renderExchangeRatePostTemplate(
  template: string,
  values: ExchangeRatePostValues,
) {
  return template.replace(/\{\{\s*(\w+)\s*\}\}/g, (match, key) => {
    const value = values[key as keyof ExchangeRatePostValues];
    return value === undefined ? match : value;
  });
}

function getRatePair(
  rates: RatePairLike[],
  fromCurrency: string,
  toCurrency: string,
) {
  return rates.find(
    (rate) =>
      normalizeCurrency(rate.fromCurrency) === normalizeCurrency(fromCurrency) &&
      normalizeCurrency(rate.toCurrency) === normalizeCurrency(toCurrency),
  );
}

function selectPlainRange(rate?: RatePairLike) {
  const ranges = Array.isArray(rate?.ranges) ? rate.ranges : [];
  return ranges.find((range) => !range.receiveMethodId) || ranges[0];
}

function selectMethodRange(rate?: RatePairLike) {
  const ranges = Array.isArray(rate?.ranges) ? rate.ranges : [];
  return (
    ranges.find((range) => range.receiveMethodId) ||
    selectPlainRange(rate)
  );
}

function formatRubThbRate(range?: RateRangeLike) {
  return formatRate(getFromRate(range) / getToRate(range));
}

function formatUsdtThbRate(range?: RateRangeLike) {
  return formatRate(getToRate(range) / getFromRate(range));
}

function getFromRate(range?: RateRangeLike) {
  return toPositiveNumber(range?.rateFromAmount ?? range?.fromRate, 1);
}

function getToRate(range?: RateRangeLike) {
  return toPositiveNumber(range?.rateToAmount ?? range?.toRate, 1);
}

function toPositiveNumber(value: unknown, fallback: number) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : fallback;
}

function formatRate(value: number) {
  if (!Number.isFinite(value) || value <= 0) return "";
  return new Intl.NumberFormat("ru-RU", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(value);
}

function formatBangkokDate(date: Date) {
  return new Intl.DateTimeFormat("ru-RU", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "Asia/Bangkok",
  }).format(date).replace(/\s*г\.$/, "");
}

function normalizeCurrency(value?: string | null) {
  return String(value || "")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, " ");
}
