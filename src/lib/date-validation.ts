const STRICT_ISO_DATE_REGEX =
  /^(\d{4})-(\d{2})-(\d{2})(?:T([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d)(?:\.\d{1,3})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)?)?$/;

/**
 * Validate an ISO-8601 date or timestamp string strictly, rejecting non-ISO
 * formats and V8 calendar rollover dates such as "2026-02-30" or "2026-04-31".
 */
export function isValidIsoDateString(raw: string): boolean {
  if (typeof raw !== "string") {
    return false;
  }
  const trimmed = raw.trim();
  const match = STRICT_ISO_DATE_REGEX.exec(trimmed);
  if (!match) {
    return false;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }

  const utcCalendarCheck = new Date(Date.UTC(year, month - 1, day));
  if (
    Number.isNaN(utcCalendarCheck.getTime()) ||
    utcCalendarCheck.getUTCFullYear() !== year ||
    utcCalendarCheck.getUTCMonth() + 1 !== month ||
    utcCalendarCheck.getUTCDate() !== day
  ) {
    return false;
  }

  return !Number.isNaN(Date.parse(trimmed));
}
