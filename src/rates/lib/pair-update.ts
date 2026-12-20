// Режим обновления пары курсов и максимум курса.
//
// Режим (CurrencyRate.autoUpdateMode, одинаков у всех диапазонов пары):
//  - AUTO:   пара пересчитывается при каждом обновлении источников и изменении процентов;
//  - MANUAL: автоматические пересчёты пару не трогают, курс ставят вручную;
//  - DAILY:  пара пересчитывается раз в день в autoUpdateTime (по Бангкоку) от последних курсов источников.
//
// Максимум (CurrencyRate.maxRate) — курс в том виде, как его видят люди (число не меньше 1):
// «2.88 RUB = 1 THB» → 2.88, «1 USDT = 31.93 THB» → 31.93. После автоматического пересчёта
// ни один диапазон пары не поднимается выше него.

export const PAIR_UPDATE_MODES = ["AUTO", "MANUAL", "DAILY"] as const;
export type PairUpdateMode = (typeof PAIR_UPDATE_MODES)[number];

/** Время ежедневного обновления пары — по Бангкоку. */
export const PAIR_DAILY_TIME_ZONE = "UTC+7";

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export function normalizePairUpdateMode(value: unknown): PairUpdateMode {
  const v = String(value ?? "").trim().toUpperCase();
  return (PAIR_UPDATE_MODES as readonly string[]).includes(v) ? (v as PairUpdateMode) : "AUTO";
}

/** «9:05» → «09:05»; пусто или неверно — null. */
export function normalizePairUpdateTime(value: unknown): string | null {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  const [h, m] = raw.split(":");
  const time = `${(h ?? "").padStart(2, "0")}:${(m ?? "").padStart(2, "0")}`;
  return TIME_RE.test(time) ? time : null;
}

/** Ключ пары без учёта регистра и лишних пробелов: «USD ONLINE>THB». */
export function pairKey(fromCurrency: string, toCurrency: string) {
  const code = (v: string) => String(v || "").trim().toUpperCase().replace(/\s+/g, " ");
  return `${code(fromCurrency)}>${code(toCurrency)}`;
}

/**
 * Диапазон не выше максимума. Курс хранится суммами: fromAmount «откуда» = toAmount «куда».
 * Люди видят ту сторону, где число больше: from ≥ to — «from за 1 to», иначе — «to за 1 from».
 */
export function clampToMaxRate(
  fromAmount: number,
  toAmount: number,
  maxRate: number | null | undefined,
): { fromAmount: number; toAmount: number; clamped: boolean } {
  const same = { fromAmount, toAmount, clamped: false };
  if (!maxRate || !(maxRate > 0) || !Number.isFinite(maxRate)) return same;
  if (!(fromAmount > 0) || !(toAmount > 0)) return same;
  if (fromAmount >= toAmount) {
    return fromAmount / toAmount > maxRate ? { fromAmount: maxRate * toAmount, toAmount, clamped: true } : same;
  }
  return toAmount / fromAmount > maxRate ? { fromAmount, toAmount: maxRate * fromAmount, clamped: true } : same;
}
