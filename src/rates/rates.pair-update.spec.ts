// Режим обновления пары (AUTO / MANUAL / DAILY) и максимум курса при автоматическом пересчёте.
import { clampToMaxRate, normalizePairUpdateTime } from "./lib/pair-update";
import { RateAutoUpdateService } from "./rate-auto-update.service";
import { RatesService } from "./rates.service";

const row = (id: string, minAmount: number, fromRate: string, toRate: string, extra: Record<string, unknown> = {}) =>
  ({
    id,
    fromCurrency: "RUB",
    toCurrency: "THB",
    fromRate,
    toRate,
    rateFromAmount: fromRate,
    rateToAmount: toRate,
    minAmount,
    receiveMethodId: null,
    rangeUpdateMode: "PERCENT",
    autoUpdateMode: "AUTO",
    autoUpdateTime: null,
    maxRate: null,
    ...extra,
  }) as never;

const build = (rows: unknown[]) => {
  const update = jest.fn((input) => Promise.resolve(input));
  const prisma = {
    currencyRate: { findMany: jest.fn().mockResolvedValue(rows), update },
    $transaction: jest.fn((ops: Promise<unknown>[]) => Promise.all(ops)),
  };
  return { service: new RatesService(prisma as never), update };
};

const dataOf = (update: jest.Mock, id: string) => update.mock.calls.find(([a]) => a.where.id === id)?.[0].data;

describe("clampToMaxRate", () => {
  it("RUB за 1 THB (from ≥ to): выше максимума — ровно максимум", () => {
    expect(clampToMaxRate(2.95, 1, 2.9)).toEqual({ fromAmount: 2.9, toAmount: 1, clamped: true });
    expect(clampToMaxRate(2.8, 1, 2.9).clamped).toBe(false);
  });

  it("THB за 1 USDT (to > from): выше максимума — ровно максимум", () => {
    expect(clampToMaxRate(1, 33.1, 32.5)).toEqual({ fromAmount: 1, toAmount: 32.5, clamped: true });
    expect(clampToMaxRate(1, 31.9, 32.5).clamped).toBe(false);
  });

  it("без максимума ничего не меняет", () => {
    expect(clampToMaxRate(3, 1, null).clamped).toBe(false);
  });
});

describe("время ежедневного обновления", () => {
  it("приводит к ЧЧ:ММ, неверное — null", () => {
    expect(normalizePairUpdateTime("9:05")).toBe("09:05");
    expect(normalizePairUpdateTime("25:00")).toBeNull();
    expect(normalizePairUpdateTime("")).toBeNull();
  });
});

describe("автоматический пересчёт пары", () => {
  it("максимум: ни один диапазон, включая со способом получения, не выше; диапазоны могут сравняться", async () => {
    const { service, update } = build([
      row("base", 0, "2.8", "1", { maxRate: 2.9 }),
      row("big", 100000, "2.75", "1", { maxRate: 2.9 }),
      row("atm", 0, "2.83", "1", { maxRate: 2.9, receiveMethodId: "receive-atm" }),
    ]);

    // база 2.8 → 3.0 (+7.14%): «big» 2.75 → 2.946, банкомат 3.0 + 0.03
    await service.applyExternalRateAmountsUpdate("RUB", "THB", 3, 1, 0.03);

    expect(dataOf(update, "base").fromRate).toBe("2.9");
    expect(dataOf(update, "big").fromRate).toBe("2.9");
    expect(dataOf(update, "atm").fromRate).toBe("2.9");
  });

  it("ниже максимума курс не трогается", async () => {
    const { service, update } = build([row("base", 0, "2.8", "1", { maxRate: 2.9 })]);

    await service.applyExternalRateAmountsUpdate("RUB", "THB", 2.85, 1);

    expect(dataOf(update, "base").fromRate).toBe("2.85");
  });

  it("пару «только вручную» обычный пересчёт не трогает", async () => {
    const { service, update } = build([row("base", 0, "2.8", "1", { autoUpdateMode: "MANUAL" })]);

    const result = await service.applyExternalRateAmountsUpdate("RUB", "THB", 3, 1);

    expect(update).not.toHaveBeenCalled();
    expect(result).toEqual(expect.objectContaining({ updated: 0, skipped: "MANUAL" }));
  });

  it("пару «раз в день» обычный пересчёт не трогает, а пересчёт по её времени — обновляет", async () => {
    const rows = [row("base", 0, "2.8", "1", { autoUpdateMode: "DAILY", autoUpdateTime: "09:00" })];
    const auto = build(rows);
    await auto.service.applyExternalRateAmountsUpdate("RUB", "THB", 3, 1);
    expect(auto.update).not.toHaveBeenCalled();

    const daily = build(rows);
    await daily.service.applyExternalRateAmountsUpdate("RUB", "THB", 3, 1, 0, { modes: ["DAILY"], onlyPairs: new Set(["RUB>THB"]) });
    expect(dataOf(daily.update, "base").fromRate).toBe("3");

    const other = build(rows);
    await other.service.applyExternalRateAmountsUpdate("RUB", "THB", 3, 1, 0, { modes: ["DAILY"], onlyPairs: new Set(["USD ONLINE>THB"]) });
    expect(other.update).not.toHaveBeenCalled();
  });
});

describe("пары «раз в день» по расписанию", () => {
  const make = () => {
    const prisma = {
      currencyRate: {
        findMany: jest.fn().mockResolvedValue([
          { fromCurrency: "RUB", toCurrency: "THB", autoUpdateTime: "09:00" },
          { fromCurrency: "RUB", toCurrency: "THB", autoUpdateTime: "09:00" },
          { fromCurrency: "USD ONLINE", toCurrency: "THB", autoUpdateTime: "10:00" },
        ]),
      },
    };
    const service = new RateAutoUpdateService(prisma as never, {} as never);
    const recalc = jest.spyOn(service, "recalculateFromStoredRates").mockResolvedValue({} as never);
    return { service, recalc };
  };

  it("в своё время по Бангкоку — только наступившие пары и один раз за минуту", async () => {
    const { service, recalc } = make();
    const at0900Bangkok = new Date("2026-12-20T02:00:20Z"); // 09:00 UTC+7

    await service.updateDuePairs(at0900Bangkok);
    await service.updateDuePairs(at0900Bangkok);

    expect(recalc).toHaveBeenCalledTimes(1);
    expect(recalc).toHaveBeenCalledWith({ modes: ["DAILY"], onlyPairs: new Set(["RUB>THB"]) });
  });

  it("не в своё время — ничего не пересчитывает", async () => {
    const { service, recalc } = make();

    await service.updateDuePairs(new Date("2026-12-20T02:01:00Z")); // 09:01 по Бангкоку

    expect(recalc).not.toHaveBeenCalled();
  });
});
