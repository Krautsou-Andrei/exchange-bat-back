import { ReferralService } from "./referral.service";

describe("ReferralService currency conversion", () => {
  const createService = (rates: unknown[]) =>
    new ReferralService(
      {
        currencyRate: { findMany: jest.fn().mockResolvedValue(rates) },
      } as never,
      {} as never,
    );

  it("keeps USDT source volume unchanged", async () => {
    const service = createService([]);

    await expect(
      (service as any).convertToUsdt("USDT online", 100),
    ).resolves.toEqual({ usdtAmount: 100, rate: 1 });
  });

  it("converts a direct RUB to USDT rate", async () => {
    const service = createService([
      {
        fromCurrency: "RUB",
        toCurrency: "USDT online",
        fromRate: "90",
        toRate: "1",
        minAmount: 0,
        maxAmount: null,
      },
    ]);

    await expect((service as any).convertToUsdt("RUB", 900)).resolves.toEqual(
      { usdtAmount: 10, rate: 1 / 90 },
    );
  });

  it("converts through a reverse USDT to THB rate", async () => {
    const service = createService([
      {
        fromCurrency: "USDT online",
        toCurrency: "THB",
        fromRate: "1",
        toRate: "35",
        minAmount: 0,
        maxAmount: null,
      },
    ]);

    await expect((service as any).convertToUsdt("THB", 350)).resolves.toEqual(
      { usdtAmount: 10, rate: 1 / 35 },
    );
  });
});
