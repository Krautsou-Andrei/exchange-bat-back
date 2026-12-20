// Источник ABCEX: курс из стакана (лучшая продажа), запасной — тикер; формулы от выбранного источника.
import axios from "axios";
import { RATE_PERCENT_DEFAULTS, RateAutoUpdateService, type RateCalculationSettings } from "./rate-auto-update.service";

jest.mock("axios");
const mockedGet = axios.get as jest.Mock;

type Internals = {
  fetchAbcexUsdtRub(): Promise<number>;
  calculateExchangeRates(rub: Record<string, number>, binance: number, vexo: number, settings: RateCalculationSettings): {
    rubUsdOnline: number;
    rubThb: number;
    costRates: Record<string, number>;
  };
};

const service = () => new RateAutoUpdateService({} as never, {} as never) as unknown as Internals;

describe("ABCEX", () => {
  beforeEach(() => mockedGet.mockReset());

  it("берёт лучшую цену продажи USDT из стакана", async () => {
    mockedGet.mockResolvedValueOnce({ data: { ask: [{ price: "87.75" }, { price: "87.7" }, { price: "abc" }], bid: [{ price: "87.69" }] } });

    await expect(service().fetchAbcexUsdtRub()).resolves.toBe(87.7);
    expect(mockedGet.mock.calls[0][1].params).toEqual({ instrumentCode: "USDTRUB" });
  });

  it("стакан недоступен — цена продажи из тикера USDTRUB", async () => {
    mockedGet.mockRejectedValueOnce(new Error("timeout"));
    mockedGet.mockResolvedValueOnce({ data: { tickers: [{ symbol: "USDTRUBN", askPrice: "83" }, { symbol: "USDTRUB", askPrice: "87.69", lastPrice: "87.6" }] } });

    await expect(service().fetchAbcexUsdtRub()).resolves.toBe(87.69);
  });

  it("нет курса — ошибка, а не ноль", async () => {
    mockedGet.mockResolvedValueOnce({ data: { ask: [] } });
    mockedGet.mockResolvedValueOnce({ data: { tickers: [] } });

    await expect(service().fetchAbcexUsdtRub()).rejects.toThrow("ABCEX");
  });

  it("формулы и пара RUB↔USDT — от ABCEX со своими процентами", () => {
    const settings: RateCalculationSettings = {
      ...RATE_PERCENT_DEFAULTS,
      abcexCostMarkupPercent: 3,
      abcexMarginPercent: 2,
      abcexPairCostMarkupPercent: 1,
      abcexPairMarginPercent: 1,
      rubUsdtRateSource: "ABCEX",
      rubUsdtPairRateSource: "ABCEX",
    };
    const r = service().calculateExchangeRates({ CBR: 80, RAPIRA: 82, ABCEX: 100 }, 32, 25000, settings);

    // пара: 100 × (1 + 2%) = 102
    expect(r.rubUsdOnline).toBe(102);
    // формулы: 100 × (1 + 5%) = 105; RUB→THB без маржи Binance: делим на себестоимость бата 32 × (1 + 0.25%) = 32.08
    expect(r.rubThb).toBe(Math.round((105 / 32.08) * 100) / 100);
    expect(r.costRates.abcexCost).toBe(103);
    expect(r.costRates.cbrCost).toBe(84);
  });
});
