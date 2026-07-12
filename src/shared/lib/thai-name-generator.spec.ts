import { ThaiNameGenerator } from "./thai-name-generator";

describe("ThaiNameGenerator", () => {
  it("generates Thai regional landline phones and consistent addresses", () => {
    const generator = new ThaiNameGenerator();
    const rows = generator.generate(200);
    const phonePattern =
      /^(02-\d{3}-\d{4}|0(?:3[2-9]|4[2-5]|5[2-6]|7[3-7])-\d{3}-\d{3})$/;

    expect(rows).toHaveLength(200);
    expect(rows.every((row) => phonePattern.test(row.phone))).toBe(true);
    expect(rows.every((row) => /\b\d{5}$/.test(row.address))).toBe(true);
    expect(rows.some((row) => row.phone.startsWith("02-"))).toBe(true);
    expect(
      rows.some((row) => /^0(?:3[2-9]|4[2-5]|5[2-6]|7[3-7])-/.test(row.phone)),
    ).toBe(true);
  });
});
