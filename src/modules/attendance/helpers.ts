import { AttendanceStatus } from "@prisma/client";
import { formatVnDisplayDate } from "./dates";

export const MAX_ATTENDANCE_NOTE_LENGTH = 200;
export const MAX_SESSION_NOTE_LENGTH = 500;
export const MAX_SCHEDULE_TEXT_LENGTH = 200;
export const CONSECUTIVE_ABSENCE_WARNING_THRESHOLD = 2;

/**
 * Single source of truth controlling whether EXCUSED (vắng có phép) breaks a
 * consecutive unexcused absence (`ABSENT`) streak.
 * - `true`: EXCUSED resets the streak (default policy).
 * - `false`: EXCUSED is skipped without resetting or incrementing the streak.
 */
export const EXCUSED_BREAKS_ABSENCE_STREAK = true;

/**
 * Statuses that count toward monthly "attended sessions" (`buổi đi học`) for
 * monthly tuition reconciliation (read-only).
 */
export const ATTENDED_STATUSES: ReadonlySet<AttendanceStatus> = new Set([
  AttendanceStatus.PRESENT,
  AttendanceStatus.LATE,
  AttendanceStatus.MAKEUP,
]);

export function isAttendedStatus(status: AttendanceStatus): boolean {
  return ATTENDED_STATUSES.has(status);
}

/**
 * Determine whether an attendance status breaks a consecutive unexcused
 * (`ABSENT`) streak. Centralizes the `EXCUSED_BREAKS_ABSENCE_STREAK` policy.
 */
export function doesStatusBreakUnexcusedStreak(
  status: AttendanceStatus,
  options?: { excusedBreaksStreak?: boolean }
): boolean {
  if (status === AttendanceStatus.ABSENT) {
    return false;
  }
  if (status === AttendanceStatus.EXCUSED) {
    return options?.excusedBreaksStreak ?? EXCUSED_BREAKS_ABSENCE_STREAK;
  }
  // PRESENT, LATE, MAKEUP always break the unexcused absence streak
  return true;
}

export interface ConsecutiveAbsenceResult {
  currentStreak: number;
  maxStreak: number;
  hasWarning: boolean;
}

/**
 * Compute current (trailing) and maximum consecutive unexcused (`ABSENT`) streaks
 * ordered chronologically by `sessionDate` (`YYYY-MM-DD`).
 */
export function computeConsecutiveAbsences(
  records: ReadonlyArray<{ sessionDate: string; status: AttendanceStatus }>,
  options?: { excusedBreaksStreak?: boolean }
): ConsecutiveAbsenceResult {
  if (records.length === 0) {
    return { currentStreak: 0, maxStreak: 0, hasWarning: false };
  }

  const ordered = [...records].sort((a, b) =>
    a.sessionDate.localeCompare(b.sessionDate)
  );

  let running = 0;
  let maxStreak = 0;

  for (const entry of ordered) {
    if (entry.status === AttendanceStatus.ABSENT) {
      running += 1;
      if (running > maxStreak) {
        maxStreak = running;
      }
    } else if (doesStatusBreakUnexcusedStreak(entry.status, options)) {
      running = 0;
    }
  }

  return {
    currentStreak: running,
    maxStreak,
    hasWarning: running >= CONSECUTIVE_ABSENCE_WARNING_THRESHOLD,
  };
}

export interface MonthlyAttendanceCounts {
  totalSessions: number;
  attendedCount: number;
  presentCount: number;
  lateCount: number;
  makeupCount: number;
  excusedCount: number;
  absentCount: number;
}

/**
 * Summarize a student's attendance records for a month.
 * `attendedCount = PRESENT + LATE + MAKEUP`.
 */
export function summarizeMonthlyAttendance(
  records: ReadonlyArray<{ status: AttendanceStatus }>
): MonthlyAttendanceCounts {
  let presentCount = 0;
  let lateCount = 0;
  let makeupCount = 0;
  let excusedCount = 0;
  let absentCount = 0;

  for (const record of records) {
    switch (record.status) {
      case AttendanceStatus.PRESENT:
        presentCount += 1;
        break;
      case AttendanceStatus.LATE:
        lateCount += 1;
        break;
      case AttendanceStatus.MAKEUP:
        makeupCount += 1;
        break;
      case AttendanceStatus.EXCUSED:
        excusedCount += 1;
        break;
      case AttendanceStatus.ABSENT:
        absentCount += 1;
        break;
    }
  }

  return {
    totalSessions: records.length,
    attendedCount: presentCount + lateCount + makeupCount,
    presentCount,
    lateCount,
    makeupCount,
    excusedCount,
    absentCount,
  };
}

export interface ZaloReportRecordItem {
  studentName: string;
  status: AttendanceStatus;
  note: string | null;
}

/**
 * Pure generator for a concise Vietnamese Zalo roll-call report listing
 * unexcused absences, excused absences, and late arrivals (with optional notes).
 */
export function formatZaloAttendanceReport(input: {
  classGroupName: string;
  courseTitle?: string;
  sessionDate: string;
  lessonTitle?: string | null;
  sessionNote?: string | null;
  records: ReadonlyArray<ZaloReportRecordItem>;
}): string {
  const displayDate = formatVnDisplayDate(input.sessionDate);
  const headerClass = input.courseTitle
    ? `${input.courseTitle} — ${input.classGroupName}`
    : input.classGroupName;

  const summary = summarizeMonthlyAttendance(input.records);

  const absent = input.records.filter(
    (r) => r.status === AttendanceStatus.ABSENT
  );
  const excused = input.records.filter(
    (r) => r.status === AttendanceStatus.EXCUSED
  );
  const late = input.records.filter((r) => r.status === AttendanceStatus.LATE);
  const makeup = input.records.filter(
    (r) => r.status === AttendanceStatus.MAKEUP
  );

  const lines: string[] = [
    `BÁO CÁO ĐIỂM DANH — ${headerClass}`,
    `Ngày: ${displayDate}`,
  ];

  if (input.lessonTitle && input.lessonTitle.trim()) {
    lines.push(`Bài học: ${input.lessonTitle.trim()}`);
  }
  if (input.sessionNote && input.sessionNote.trim()) {
    lines.push(`Nội dung: ${input.sessionNote.trim()}`);
  }

  lines.push(
    `Sĩ số: ${summary.totalSessions} | Có mặt: ${summary.presentCount} · Đi muộn: ${summary.lateCount} · Học bù: ${summary.makeupCount} · Vắng CP: ${summary.excusedCount} · Vắng KP: ${summary.absentCount}`
  );

  const formatEntry = (item: ZaloReportRecordItem, index: number) => {
    const noteText = item.note?.trim();
    return noteText
      ? `${index + 1}. ${item.studentName} (${noteText})`
      : `${index + 1}. ${item.studentName}`;
  };

  if (absent.length === 0 && excused.length === 0 && late.length === 0) {
    lines.push("", "Cả lớp đi học đầy đủ, đúng giờ.");
  } else {
    if (absent.length > 0) {
      lines.push("", `Vắng không phép (${absent.length}):`);
      absent.forEach((item, idx) => lines.push(formatEntry(item, idx)));
    }
    if (excused.length > 0) {
      lines.push("", `Vắng có phép (${excused.length}):`);
      excused.forEach((item, idx) => lines.push(formatEntry(item, idx)));
    }
    if (late.length > 0) {
      lines.push("", `Đi muộn (${late.length}):`);
      late.forEach((item, idx) => lines.push(formatEntry(item, idx)));
    }
  }

  if (makeup.length > 0) {
    lines.push("", `Học bù ca khác (${makeup.length}):`);
    makeup.forEach((item, idx) => lines.push(formatEntry(item, idx)));
  }

  return lines.join("\n");
}

/**
 * Pick parent Zalo contact phone (`parentPhone` first, falling back to `studentPhone`).
 */
export function resolveParentZaloPhone(
  studentPhone: string | null | undefined,
  parentPhone: string | null | undefined
): string | null {
  const cleanedParent = parentPhone?.replace(/[^0-9]/g, "") ?? "";
  if (cleanedParent.length >= 9) {
    return cleanedParent;
  }
  const cleanedStudent = studentPhone?.replace(/[^0-9]/g, "") ?? "";
  return cleanedStudent.length >= 9 ? cleanedStudent : null;
}

/**
 * Build a safe `https://zalo.me/<digits>` deep link for a phone number.
 */
export function buildZaloDirectLink(phone: string | null | undefined): string | null {
  const digits = phone?.replace(/[^0-9]/g, "") ?? "";
  if (digits.length < 9) {
    return null;
  }
  return `https://zalo.me/${digits}`;
}

/**
 * Generate a polite, personalized Vietnamese Zalo message for an individual
 * student's parent when the student is ABSENT, EXCUSED, or LATE.
 */
export function formatIndividualParentZaloMessage(input: {
  studentName: string;
  classGroupName: string;
  courseTitle?: string;
  sessionDate: string;
  status: AttendanceStatus;
  lessonTitle?: string | null;
  sessionNote?: string | null;
  studentNote?: string | null;
}): string {
  const displayDate = formatVnDisplayDate(input.sessionDate);
  const classLabel = input.courseTitle
    ? `${input.courseTitle} (${input.classGroupName})`
    : input.classGroupName;

  const statusPhrase =
    input.status === AttendanceStatus.ABSENT
      ? `vắng mặt không phép`
      : input.status === AttendanceStatus.EXCUSED
        ? `vắng mặt (có xin phép)`
        : input.status === AttendanceStatus.LATE
          ? `đi học muộn`
          : `tham gia buổi học`;

  const lines: string[] = [
    `Kính gửi Quý phụ huynh em ${input.studentName},`,
    `Cô xin thông báo buổi học ngày ${displayDate} lớp ${classLabel}, em ${input.studentName} ${statusPhrase}.`,
  ];

  if (input.lessonTitle && input.lessonTitle.trim()) {
    lines.push(
      `Bài học hôm nay: ${input.lessonTitle.trim()} (phụ huynh nhắc em đăng nhập website để xem lại bài giảng/tài liệu bù).`
    );
  }
  if (input.sessionNote && input.sessionNote.trim()) {
    lines.push(`Nội dung buổi dạy: ${input.sessionNote.trim()}.`);
  }
  if (input.studentNote && input.studentNote.trim()) {
    lines.push(`Ghi chú thêm của cô: ${input.studentNote.trim()}.`);
  }

  lines.push("Trân trọng cảm ơn Quý phụ huynh đã phối hợp cùng cô!");
  return lines.join("\n");
}
