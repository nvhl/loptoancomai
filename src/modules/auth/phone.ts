const STRIP_CHARS_REGEX = /[\s.\-()\u200B-\u200F\u202A-\u202E\uFEFF]/g;
const VN_PHONE_REGEX = /^0[35789]\d{8}$/;

export class InvalidPhoneError extends Error {
  constructor(message = "Số điện thoại Việt Nam không hợp lệ.") {
    super(message);
    this.name = "InvalidPhoneError";
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/**
 * Normalizes a Vietnamese phone number to a canonical 10-digit `0xxxxxxxxx` string.
 * Throws `InvalidPhoneError` if the input cannot be normalized to a valid VN mobile number.
 */
export function normalizeVnPhone(raw: string): string {
  if (typeof raw !== "string") {
    throw new InvalidPhoneError("Số điện thoại phải là chuỗi ký tự.");
  }

  let cleaned = raw.replace(STRIP_CHARS_REGEX, "");

  if (cleaned.startsWith("+84")) {
    cleaned = `0${cleaned.slice(3)}`;
  } else if (/^84\d{9}$/.test(cleaned)) {
    cleaned = `0${cleaned.slice(2)}`;
  }

  if (!VN_PHONE_REGEX.test(cleaned)) {
    throw new InvalidPhoneError(
      "Số điện thoại không hợp lệ (cần đúng 10 chữ số Việt Nam bắt đầu bằng 03, 05, 07, 08 hoặc 09)."
    );
  }

  return cleaned;
}
