import {
  roundCalculatedAmount,
  roundCalculatedFromAmount,
} from "./qr-bot.helpers";

describe("QR bot calculation rounding", () => {
  it("keeps two decimal places for reverse QR input when direction rounding is disabled", () => {
    expect(roundCalculatedAmount(152.3456, false, 100)).toBe(152.35);
    expect(
      roundCalculatedFromAmount(152.3456, false, 100, 1, 152.3456).result,
    ).toBe(152.35);
  });

  it("uses the configured direction step when direction rounding is enabled", () => {
    expect(roundCalculatedAmount(152.3456, true, 10)).toBe(150);
  });
});
