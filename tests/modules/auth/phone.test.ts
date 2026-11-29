import { describe, it, expect } from "vitest";
import { InvalidPhoneError, normalizeVnPhone } from "@/modules/auth/phone";

describe("normalizeVnPhone", () => {
  it("strips whitespace, separators, parentheses, and unicode zero-width/directional characters", () => {
    expect(normalizeVnPhone("\u200b+84 912.345-678\ufeff")).toBe("0912345678");
    expect(normalizeVnPhone("84388112233")).toBe("0388112233");
    expect(normalizeVnPhone("(+84) 987 654 321")).toBe("0987654321");
  });

  it("normalizes valid local 10-digit VN numbers with formatting", () => {
    expect(normalizeVnPhone("090 123 4567")).toBe("0901234567");
    expect(normalizeVnPhone("058-123-4567")).toBe("0581234567");
    expect(normalizeVnPhone("070.123.4567")).toBe("0701234567");
    expect(normalizeVnPhone("\u202A0812345678\u202C")).toBe("0812345678");
    expect(normalizeVnPhone("(+84)912345678")).toBe("0912345678");
  });

  it("rejects invalid prefixes, wrong lengths, empty strings, and non-numeric strings with InvalidPhoneError", () => {
    const invalidInputs = [
      "0123456789",
      "091234567",
      "09123456789",
      "",
      "   ",
      "abc",
      "091234567a",
      "+84abc123456",
      "+84123456789",
      "8491234567", // only 10 digits starting with 84 (not 11)
    ];

    for (const input of invalidInputs) {
      expect(() => normalizeVnPhone(input)).toThrow(InvalidPhoneError);
      try {
        normalizeVnPhone(input);
      } catch (err) {
        expect(err).toBeInstanceOf(Error);
        expect((err as Error).message.length).toBeGreaterThan(0);
      }
    }
  });
});
