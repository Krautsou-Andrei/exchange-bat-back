import { RatesService } from "./rates.service";

const createRate = (
  id: string,
  minAmount: number,
  fromRate: string,
  toRate: string,
  rangeUpdateMode: "PERCENT" | "ABSOLUTE",
) =>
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
    rangeUpdateMode,
  }) as never;

const createService = (rates: ReturnType<typeof createRate>[]) => {
  const update = jest.fn((input) => Promise.resolve(input));
  const prisma = {
    currencyRate: {
      findMany: jest.fn().mockResolvedValue(rates),
      update,
    },
    $transaction: jest.fn((operations: Promise<unknown>[]) =>
      Promise.all(operations),
    ),
  };

  return {
    service: new RatesService(prisma as never),
    update,
  };
};

describe("RatesService external updates", () => {
  it("moves amount ranges by the base rate percent or absolute value", async () => {
    const { service, update } = createService([
      createRate("base", 0, "1", "2.5", "PERCENT"),
      createRate("percent", 1000, "1", "2.6", "PERCENT"),
      createRate("absolute", 2001, "1", "2.7", "ABSOLUTE"),
    ]);

    await service.applyExternalRateUpdate("RUB", "THB", 2.75);

    expect(update).toHaveBeenCalledTimes(3);
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "base" },
        data: expect.objectContaining({ toRate: "2.75" }),
      }),
    );
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "percent" },
        data: expect.objectContaining({ toRate: "2.86" }),
      }),
    );
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "absolute" },
        data: expect.objectContaining({ toRate: "2.95" }),
      }),
    );
  });

  it("applies the selected mode when the source changes the first rate amount", async () => {
    const { service, update } = createService([
      createRate("base", 0, "2.5", "1", "PERCENT"),
      createRate("percent", 1000, "2.6", "1", "PERCENT"),
      createRate("absolute", 2001, "2.7", "1", "ABSOLUTE"),
    ]);

    await service.applyExternalRateAmountsUpdate("RUB", "THB", 2.7, 1);

    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "percent" },
        data: expect.objectContaining({ fromRate: "2.808" }),
      }),
    );
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "absolute" },
        data: expect.objectContaining({ fromRate: "2.9" }),
      }),
    );
  });
});
