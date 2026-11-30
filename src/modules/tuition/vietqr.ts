import { randomInt } from "node:crypto";
import QRCode from "qrcode";
import { TuitionValidationError } from "./domain-errors";

export interface VietnamBankInfo {
  readonly bin: string;
  readonly shortName: string;
  readonly name: string;
}

export const VIETNAM_BANKS: ReadonlyArray<VietnamBankInfo> = [
  { bin: "970436", shortName: "VCB", name: "Ngân hàng TMCP Ngoại thương Việt Nam (Vietcombank)" },
  { bin: "970415", shortName: "VietinBank", name: "Ngân hàng TMCP Công thương Việt Nam (VietinBank)" },
  { bin: "970418", shortName: "BIDV", name: "Ngân hàng TMCP Đầu tư và Phát triển Việt Nam (BIDV)" },
  { bin: "970405", shortName: "Agribank", name: "Ngân hàng Nông nghiệp và Phát triển Nông thôn Việt Nam (Agribank)" },
  { bin: "970407", shortName: "Techcombank", name: "Ngân hàng TMCP Kỹ thương Việt Nam (Techcombank)" },
  { bin: "970422", shortName: "MB", name: "Ngân hàng TMCP Quân đội (MB Bank)" },
  { bin: "970416", shortName: "ACB", name: "Ngân hàng TMCP Á Châu (ACB)" },
  { bin: "970432", shortName: "VPBank", name: "Ngân hàng TMCP Việt Nam Thịnh Vượng (VPBank)" },
  { bin: "970423", shortName: "TPBank", name: "Ngân hàng TMCP Tiên Phong (TPBank)" },
  { bin: "970403", shortName: "Sacombank", name: "Ngân hàng TMCP Sài Gòn Thương Tín (Sacombank)" },
  { bin: "970441", shortName: "VIB", name: "Ngân hàng TMCP Quốc tế Việt Nam (VIB)" },
  { bin: "970437", shortName: "HDBank", name: "Ngân hàng TMCP Phát triển TP.HCM (HDBank)" },
  { bin: "970448", shortName: "OCB", name: "Ngân hàng TMCP Phương Đông (OCB)" },
  { bin: "970426", shortName: "MSB", name: "Ngân hàng TMCP Hàng Hải Việt Nam (MSB)" },
  { bin: "970443", shortName: "SHB", name: "Ngân hàng TMCP Sài Gòn - Hà Nội (SHB)" },
] as const;

const BANK_BIN_REGEX = /^\d{6}$/;
const ACCOUNT_NUMBER_REGEX = /^[A-Za-z0-9]{1,32}$/;
const MAX_AMOUNT_VND = 999_999_999_999;
const MAX_PURPOSE_LENGTH = 25;
const TRANSFER_CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const TRANSFER_CODE_LENGTH = 6;

const NAPAS_GUID = "A000000727";
const NAPAS_ACCOUNT_SERVICE = "QRIBFTTA";

function formatTlv(tag: string, value: string): string {
  const length = Buffer.byteLength(value, "utf8");
  if (length > 99) {
    throw new TuitionValidationError(
      `Trường dữ liệu VietQR (${tag}) vượt quá giới hạn 99 ký tự.`,
      "VIETQR_FIELD_TOO_LONG"
    );
  }
  return `${tag}${String(length).padStart(2, "0")}${value}`;
}

/**
 * Strip Vietnamese diacritics, remove non-ASCII characters, collapse spaces,
 * and cap the transfer purpose to 25 characters for banking app compatibility.
 */
export function normalizeTransferPurpose(raw: string): string {
  if (typeof raw !== "string") {
    return "";
  }

  const ascii = raw
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9/._ -]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  return ascii.slice(0, MAX_PURPOSE_LENGTH).trim();
}

/**
 * Compute CRC-16/CCITT-FALSE (polynomial 0x1021, initial value 0xFFFF)
 * returning a 4-character uppercase hexadecimal checksum.
 */
export function computeCrc16Ccitt(payloadWithoutCrc: string): string {
  const bytes = Buffer.from(payloadWithoutCrc, "utf8");
  let crc = 0xffff;

  for (const byte of bytes) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit++) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }

  return crc.toString(16).toUpperCase().padStart(4, "0");
}

/**
 * Build a dynamic Napas EMVCo VietQR payload string for instant IBFT account transfers.
 */
export function buildVietQrPayload(input: {
  bankBin: string;
  accountNumber: string;
  amount: number;
  purpose: string;
}): string {
  const bankBin = typeof input.bankBin === "string" ? input.bankBin.trim() : "";
  if (!BANK_BIN_REGEX.test(bankBin)) {
    throw new TuitionValidationError(
      "Mã BIN ngân hàng (Napas) phải gồm đúng 6 chữ số.",
      "INVALID_BANK_BIN"
    );
  }

  const accountNumber =
    typeof input.accountNumber === "string" ? input.accountNumber.trim() : "";
  if (!ACCOUNT_NUMBER_REGEX.test(accountNumber)) {
    throw new TuitionValidationError(
      "Số tài khoản ngân hàng chỉ được gồm chữ và số (tối đa 32 ký tự).",
      "INVALID_ACCOUNT_NUMBER"
    );
  }

  if (
    typeof input.amount !== "number" ||
    !Number.isFinite(input.amount) ||
    !Number.isInteger(input.amount) ||
    input.amount <= 0 ||
    input.amount > MAX_AMOUNT_VND
  ) {
    throw new TuitionValidationError(
      "Số tiền VietQR phải là số nguyên dương (VND).",
      "INVALID_AMOUNT"
    );
  }

  const normalizedPurpose = normalizeTransferPurpose(input.purpose);

  const beneficiaryOrg =
    formatTlv("00", bankBin) + formatTlv("01", accountNumber);
  const merchantAccountInfo =
    formatTlv("00", NAPAS_GUID) +
    formatTlv("01", beneficiaryOrg) +
    formatTlv("02", NAPAS_ACCOUNT_SERVICE);

  const additionalDataField =
    normalizedPurpose.length > 0
      ? formatTlv("62", formatTlv("08", normalizedPurpose))
      : "";

  const payloadWithoutCrc =
    formatTlv("00", "01") +
    formatTlv("01", "12") +
    formatTlv("38", merchantAccountInfo) +
    formatTlv("53", "704") +
    formatTlv("54", String(input.amount)) +
    formatTlv("58", "VN") +
    additionalDataField +
    "6304";

  const crc = computeCrc16Ccitt(payloadWithoutCrc);
  return `${payloadWithoutCrc}${crc}`;
}

/**
 * Render an EMVCo VietQR payload string to a crisp PNG data URL offline.
 */
export async function renderVietQrDataUrl(payload: string): Promise<string> {
  if (typeof payload !== "string" || payload.trim().length === 0) {
    throw new TuitionValidationError(
      "Dữ liệu mã VietQR không hợp lệ.",
      "INVALID_VIETQR_PAYLOAD"
    );
  }

  return QRCode.toDataURL(payload, {
    errorCorrectionLevel: "M",
    margin: 2,
    width: 320,
    color: {
      dark: "#18181B",
      light: "#FFFFFF",
    },
  });
}

/**
 * Generate a human-readable transfer code candidate (`HP XXXXXX`) avoiding
 * ambiguous characters (`0`, `O`, `1`, `I`).
 */
export function generateTransferCodeCandidate(): string {
  let suffix = "";
  for (let i = 0; i < TRANSFER_CODE_LENGTH; i++) {
    suffix += TRANSFER_CODE_ALPHABET[randomInt(0, TRANSFER_CODE_ALPHABET.length)];
  }
  return `HP ${suffix}`;
}
