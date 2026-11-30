import { describe, expect, it } from "vitest";
import { TuitionValidationError } from "@/modules/tuition/errors";
import {
  VIETNAM_BANKS,
  buildVietQrPayload,
  computeCrc16Ccitt,
  generateTransferCodeCandidate,
  normalizeTransferPurpose,
  renderVietQrDataUrl,
} from "@/modules/tuition/vietqr";

describe("tuition/vietqr (EMVCo Napas VietQR & CRC-16)", () => {
  it("computes standard CRC-16/CCITT-FALSE vectors accurately", () => {
    expect(computeCrc16Ccitt("123456789")).toBe("29B1");

    // Standard VietQR EMVCo payload without the final 4-char CRC
    const sampleBody =
      "00020101021238540010A00000072701240006970422011001234567890208QRIBFTTA530370454066000005802VN62130809HP 9482106304";
    const crc = computeCrc16Ccitt(sampleBody);
    expect(crc).toMatch(/^[0-9A-F]{4}$/);
    expect(crc).toBe(computeCrc16Ccitt(sampleBody));
  });

  it("includes popular Vietnamese Napas bank BINs", () => {
    const bins = new Map(VIETNAM_BANKS.map((bank) => [bank.bin, bank]));
    expect(bins.get("970436")?.shortName).toBe("VCB");
    expect(bins.get("970422")?.shortName).toBe("MB");
    expect(bins.get("970407")?.shortName).toBe("Techcombank");
    expect(bins.get("970418")?.shortName).toBe("BIDV");
    expect(bins.get("970415")?.shortName).toBe("VietinBank");
    expect(VIETNAM_BANKS.length).toBeGreaterThanOrEqual(15);
  });

  it("normalizes Vietnamese diacritics and caps transfer purpose at 25 ASCII chars", () => {
    expect(normalizeTransferPurpose("  Học phí Đợt 12/2026 — Nguyễn Văn A  ")).toBe(
      "Hoc phi Dot 12/2026 Nguye"
    );
    expect(normalizeTransferPurpose("HP   948210")).toBe("HP 948210");
    expect(normalizeTransferPurpose("đĐ")).toBe("dD");
    expect(normalizeTransferPurpose("   ").length).toBe(0);
  });

  it("builds a spec-compliant EMVCo Napas VietQR payload with valid CRC-16", () => {
    const payload = buildVietQrPayload({
      bankBin: "970422",
      accountNumber: "0123456789",
      amount: 600000,
      purpose: "HP 948210",
    });

    expect(payload.startsWith("000201010212")).toBe(true);
    expect(payload).toContain(
      "38540010A00000072701240006970422011001234567890208QRIBFTTA"
    );
    expect(payload).toContain("5303704");
    expect(payload).toContain("5406600000");
    expect(payload).toContain("5802VN");
    expect(payload).toContain("62130809HP 948210");

    const prefixWithCrcTag = payload.slice(0, -4);
    const crc = payload.slice(-4);
    expect(prefixWithCrcTag.endsWith("6304")).toBe(true);
    expect(crc).toMatch(/^[0-9A-F]{4}$/);
    expect(crc).toBe(computeCrc16Ccitt(prefixWithCrcTag));
  });

  it("omits tag 62 cleanly when normalized purpose is empty", () => {
    const payload = buildVietQrPayload({
      bankBin: "970436",
      accountNumber: "1029384756",
      amount: 500000,
      purpose: "   ",
    });

    expect(payload).not.toContain("6204");
    const prefixWithCrcTag = payload.slice(0, -4);
    expect(payload.slice(-4)).toBe(computeCrc16Ccitt(prefixWithCrcTag));
  });

  it("rejects invalid bankBin, accountNumber, or non-positive amount", () => {
    expect(() =>
      buildVietQrPayload({
        bankBin: "97042",
        accountNumber: "0123456789",
        amount: 600000,
        purpose: "HP 948210",
      })
    ).toThrow(TuitionValidationError);

    expect(() =>
      buildVietQrPayload({
        bankBin: "97042A",
        accountNumber: "0123456789",
        amount: 600000,
        purpose: "HP 948210",
      })
    ).toThrow(TuitionValidationError);

    expect(() =>
      buildVietQrPayload({
        bankBin: "970422",
        accountNumber: "",
        amount: 600000,
        purpose: "HP 948210",
      })
    ).toThrow(TuitionValidationError);

    expect(() =>
      buildVietQrPayload({
        bankBin: "970422",
        accountNumber: "0123-4567!",
        amount: 600000,
        purpose: "HP 948210",
      })
    ).toThrow(TuitionValidationError);

    expect(() =>
      buildVietQrPayload({
        bankBin: "970422",
        accountNumber: "0123456789",
        amount: 0,
        purpose: "HP 948210",
      })
    ).toThrow(TuitionValidationError);

    expect(() =>
      buildVietQrPayload({
        bankBin: "970422",
        accountNumber: "0123456789",
        amount: -100000,
        purpose: "HP 948210",
      })
    ).toThrow(TuitionValidationError);

    expect(() =>
      buildVietQrPayload({
        bankBin: "970422",
        accountNumber: "0123456789",
        amount: 100.5,
        purpose: "HP 948210",
      })
    ).toThrow(TuitionValidationError);
  });

  it("renders a PNG data URL from a VietQR payload", async () => {
    const payload = buildVietQrPayload({
      bankBin: "970422",
      accountNumber: "0123456789",
      amount: 600000,
      purpose: "HP 948210",
    });

    const dataUrl = await renderVietQrDataUrl(payload);
    expect(dataUrl.startsWith("data:image/png;base64,")).toBe(true);
    expect(dataUrl.length).toBeGreaterThan(200);
  });

  it("generates unambiguous transfer code candidates in HP XXXXXX format", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 40; i++) {
      const code = generateTransferCodeCandidate();
      expect(code).toMatch(/^HP [23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}$/);
      expect(code).not.toMatch(/[01OI]/);
      seen.add(code);
    }
    expect(seen.size).toBeGreaterThan(30);
  });
});
