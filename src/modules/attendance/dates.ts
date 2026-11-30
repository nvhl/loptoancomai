import { AttendanceValidationError } from "./domain-errors";

export const VN_TIMEZONE = "Asia/Ho_Chi_Minh";
const VN_UTC_OFFSET_MS = 7 * 60 * 60 * 1000;
const DATE_STRING_REGEX = /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const MONTH_STRING_REGEX = /^(\d{4})-(0[1-9]|1[0-2])$/;

/**
 * Return today's date string (`YYYY-MM-DD`) in `Asia/Ho_Chi_Minh` (+07:00),
 * preventing off-by-one UTC date shifts around midnight Vietnam time.
 */
export function getTodayVnDateString(now: Date = new Date()): string {
  const vnShifted = new Date(now.getTime() + VN_UTC_OFFSET_MS);
  const year = vnShifted.getUTCFullYear();
  const month = String(vnShifted.getUTCMonth() + 1).padStart(2, "0");
  const day = String(vnShifted.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/**
 * Return current calendar month string (`YYYY-MM`) in `Asia/Ho_Chi_Minh`.
 */
export function getCurrentVnMonthString(now: Date = new Date()): string {
  return getTodayVnDateString(now).slice(0, 7);
}

/**
 * Validate a strict calendar `YYYY-MM-DD` string and convert it to a UTC midnight
 * Date suitable for PostgreSQL `@db.Date` without any timezone drift.
 */
export function parseVnDateStringToDbDate(raw: string): Date {
  const trimmed = typeof raw === "string" ? raw.trim() : "";
  const match = DATE_STRING_REGEX.exec(trimmed);
  if (!match) {
    throw new AttendanceValidationError(
      "Ngày học phải đúng định dạng YYYY-MM-DD (VD: 2026-12-01).",
      "INVALID_SESSION_DATE"
    );
  }

  const year = Number.parseInt(match[1], 10);
  const month = Number.parseInt(match[2], 10);
  const day = Number.parseInt(match[3], 10);

  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    throw new AttendanceValidationError(
      `Ngày "${trimmed}" không tồn tại trong lịch.`,
      "INVALID_SESSION_DATE"
    );
  }

  return date;
}

/**
 * Format a PostgreSQL `@db.Date` returned by Prisma back to `YYYY-MM-DD`.
 */
export function formatDbDateToVnString(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/**
 * Format `YYYY-MM-DD` to Vietnamese display date `DD/MM/YYYY`.
 */
export function formatVnDisplayDate(dateStr: string): string {
  const match = DATE_STRING_REGEX.exec(dateStr.trim());
  if (!match) {
    return dateStr;
  }
  return `${match[3]}/${match[2]}/${match[1]}`;
}

/**
 * Validate `YYYY-MM` and return inclusive start (`>=`) and exclusive end (`<`)
 * UTC-midnight Date bounds for querying PostgreSQL `@db.Date` columns.
 */
export function getMonthDateBounds(rawMonth: string): {
  month: string;
  startDate: Date;
  endDate: Date;
} {
  const trimmed = typeof rawMonth === "string" ? rawMonth.trim() : "";
  const match = MONTH_STRING_REGEX.exec(trimmed);
  if (!match) {
    throw new AttendanceValidationError(
      "Tháng tổng hợp phải đúng định dạng YYYY-MM (VD: 2026-12).",
      "INVALID_MONTH"
    );
  }

  const year = Number.parseInt(match[1], 10);
  const monthNum = Number.parseInt(match[2], 10);

  const startDate = new Date(Date.UTC(year, monthNum - 1, 1));
  const endDate = new Date(Date.UTC(year, monthNum, 1));

  return {
    month: trimmed,
    startDate,
    endDate,
  };
}
