import { describe, expect, it } from "vitest";
import { AttendanceStatus } from "@prisma/client";
import {
  formatDbDateToVnString,
  formatVnDisplayDate,
  getCurrentVnMonthString,
  getMonthDateBounds,
  getTodayVnDateString,
  parseVnDateStringToDbDate,
} from "@/modules/attendance/dates";
import { AttendanceValidationError } from "@/modules/attendance/errors";
import {
  CONSECUTIVE_ABSENCE_WARNING_THRESHOLD,
  EXCUSED_BREAKS_ABSENCE_STREAK,
  buildZaloDirectLink,
  computeConsecutiveAbsences,
  doesStatusBreakUnexcusedStreak,
  formatIndividualParentZaloMessage,
  formatZaloAttendanceReport,
  isAttendedStatus,
  resolveParentZaloPhone,
  summarizeMonthlyAttendance,
} from "@/modules/attendance/helpers";

describe("attendance/dates (Asia/Ho_Chi_Minh timezone safety)", () => {
  it("computes Vietnam date and month accurately around UTC midnight", () => {
    // 2026-11-30T17:30:00Z == 2026-12-01 00:30:00 Asia/Ho_Chi_Minh
    const vnEarlyDec = new Date("2026-11-30T17:30:00.000Z");
    expect(getTodayVnDateString(vnEarlyDec)).toBe("2026-12-01");
    expect(getCurrentVnMonthString(vnEarlyDec)).toBe("2026-12");

    // 2026-11-30T16:59:59Z == 2026-11-30 23:59:59 Asia/Ho_Chi_Minh
    const vnLateNov = new Date("2026-11-30T16:59:59.000Z");
    expect(getTodayVnDateString(vnLateNov)).toBe("2026-11-30");
    expect(getCurrentVnMonthString(vnLateNov)).toBe("2026-11");
  });

  it("parses and round-trips PostgreSQL DATE values without UTC shift and rejects invalid dates", () => {
    const parsed = parseVnDateStringToDbDate("2026-12-01");
    expect(formatDbDateToVnString(parsed)).toBe("2026-12-01");
    expect(formatVnDisplayDate("2026-12-01")).toBe("01/12/2026");

    expect(() => parseVnDateStringToDbDate("2026-02-30")).toThrow(
      AttendanceValidationError
    );
    expect(() => parseVnDateStringToDbDate("2026-13-01")).toThrow(
      AttendanceValidationError
    );
    expect(() => parseVnDateStringToDbDate("01/12/2026")).toThrow(
      AttendanceValidationError
    );

    const bounds = getMonthDateBounds("2026-12");
    expect(formatDbDateToVnString(bounds.startDate)).toBe("2026-12-01");
    expect(formatDbDateToVnString(bounds.endDate)).toBe("2027-01-01");
  });
});

describe("attendance/helpers (streaks, EXCUSED rule, monthly counts, Zalo formatter)", () => {
  it("centralizes EXCUSED_BREAKS_ABSENCE_STREAK rule cleanly so policy changes stay isolated", () => {
    expect(EXCUSED_BREAKS_ABSENCE_STREAK).toBe(true);
    expect(CONSECUTIVE_ABSENCE_WARNING_THRESHOLD).toBe(2);

    expect(doesStatusBreakUnexcusedStreak(AttendanceStatus.ABSENT)).toBe(false);
    expect(doesStatusBreakUnexcusedStreak(AttendanceStatus.PRESENT)).toBe(true);
    expect(doesStatusBreakUnexcusedStreak(AttendanceStatus.LATE)).toBe(true);
    expect(doesStatusBreakUnexcusedStreak(AttendanceStatus.MAKEUP)).toBe(true);
    // Default policy: EXCUSED breaks the unexcused streak
    expect(doesStatusBreakUnexcusedStreak(AttendanceStatus.EXCUSED)).toBe(true);
    // Overridable in one place if policy changes later
    expect(
      doesStatusBreakUnexcusedStreak(AttendanceStatus.EXCUSED, {
        excusedBreaksStreak: false,
      })
    ).toBe(false);
  });

  it("computes consecutive unexcused absences across edge cases (1, exact 2, PRESENT/LATE/MAKEUP/EXCUSED)", () => {
    // 1 absence -> no warning
    expect(
      computeConsecutiveAbsences([
        { sessionDate: "2026-12-01", status: AttendanceStatus.PRESENT },
        { sessionDate: "2026-12-03", status: AttendanceStatus.ABSENT },
      ])
    ).toEqual({ currentStreak: 1, maxStreak: 1, hasWarning: false });

    // Exact 2 consecutive absences (even when input is unsorted) -> warning = true
    expect(
      computeConsecutiveAbsences([
        { sessionDate: "2026-12-05", status: AttendanceStatus.ABSENT },
        { sessionDate: "2026-12-01", status: AttendanceStatus.PRESENT },
        { sessionDate: "2026-12-03", status: AttendanceStatus.ABSENT },
      ])
    ).toEqual({ currentStreak: 2, maxStreak: 2, hasWarning: true });

    // Interrupted by PRESENT / LATE / MAKEUP -> currentStreak resets to 0
    expect(
      computeConsecutiveAbsences([
        { sessionDate: "2026-12-01", status: AttendanceStatus.ABSENT },
        { sessionDate: "2026-12-03", status: AttendanceStatus.ABSENT },
        { sessionDate: "2026-12-05", status: AttendanceStatus.LATE },
      ])
    ).toEqual({ currentStreak: 0, maxStreak: 2, hasWarning: false });

    // EXCUSED breaks unexcused streak under default policy
    const recordsWithExcused = [
      { sessionDate: "2026-12-01", status: AttendanceStatus.ABSENT },
      { sessionDate: "2026-12-03", status: AttendanceStatus.EXCUSED },
      { sessionDate: "2026-12-05", status: AttendanceStatus.ABSENT },
    ];
    expect(computeConsecutiveAbsences(recordsWithExcused)).toEqual({
      currentStreak: 1,
      maxStreak: 1,
      hasWarning: false,
    });
    // And when policy option is toggled to false, EXCUSED does not break the streak
    expect(
      computeConsecutiveAbsences(recordsWithExcused, {
        excusedBreaksStreak: false,
      })
    ).toEqual({
      currentStreak: 2,
      maxStreak: 2,
      hasWarning: true,
    });
  });

  it("counts monthly attended sessions as PRESENT + LATE + MAKEUP separately from EXCUSED and ABSENT", () => {
    expect(isAttendedStatus(AttendanceStatus.PRESENT)).toBe(true);
    expect(isAttendedStatus(AttendanceStatus.LATE)).toBe(true);
    expect(isAttendedStatus(AttendanceStatus.MAKEUP)).toBe(true);
    expect(isAttendedStatus(AttendanceStatus.EXCUSED)).toBe(false);
    expect(isAttendedStatus(AttendanceStatus.ABSENT)).toBe(false);

    const summary = summarizeMonthlyAttendance([
      { status: AttendanceStatus.PRESENT },
      { status: AttendanceStatus.PRESENT },
      { status: AttendanceStatus.LATE },
      { status: AttendanceStatus.MAKEUP },
      { status: AttendanceStatus.EXCUSED },
      { status: AttendanceStatus.ABSENT },
    ]);

    expect(summary).toEqual({
      totalSessions: 6,
      attendedCount: 4,
      presentCount: 2,
      lateCount: 1,
      makeupCount: 1,
      excusedCount: 1,
      absentCount: 1,
    });
  });

  it("formats Zalo attendance reports cleanly for both full attendance and absences/late with notes", () => {
    const fullText = formatZaloAttendanceReport({
      classGroupName: "Toán 12 - Ca A",
      courseTitle: "Toán 12",
      sessionDate: "2026-12-01",
      records: [
        { studentName: "Nguyễn Văn An", status: AttendanceStatus.PRESENT, note: null },
        { studentName: "Trần Thị Bình", status: AttendanceStatus.PRESENT, note: null },
      ],
    });
    expect(fullText).toContain("Toán 12 — Toán 12 - Ca A");
    expect(fullText).toContain("01/12/2026");
    expect(fullText).toContain("Cả lớp đi học đầy đủ, đúng giờ.");

    const mixedText = formatZaloAttendanceReport({
      classGroupName: "Ca T2-T5",
      sessionDate: "2026-12-03",
      lessonTitle: "Bài 3: Tích phân từng phần",
      records: [
        { studentName: "Nguyễn Văn An", status: AttendanceStatus.PRESENT, note: null },
        { studentName: "Lê Minh Cường", status: AttendanceStatus.ABSENT, note: "Không liên lạc được" },
        { studentName: "Phạm Thị Dung", status: AttendanceStatus.EXCUSED, note: "Ốm có phép" },
        { studentName: "Hoàng Văn Em", status: AttendanceStatus.LATE, note: "Muộn 15 phút" },
        { studentName: "Vũ Thị Hoa", status: AttendanceStatus.MAKEUP, note: "Học bù Ca B" },
      ],
    });
    expect(mixedText).toContain("Bài học: Bài 3: Tích phân từng phần");
    expect(mixedText).toContain("Vắng không phép (1):");
    expect(mixedText).toContain("1. Lê Minh Cường (Không liên lạc được)");
    expect(mixedText).toContain("Vắng có phép (1):");
    expect(mixedText).toContain("1. Phạm Thị Dung (Ốm có phép)");
    expect(mixedText).toContain("Đi muộn (1):");
    expect(mixedText).toContain("1. Hoàng Văn Em (Muộn 15 phút)");
    expect(mixedText).toContain("Học bù ca khác (1):");
    expect(mixedText).toContain("1. Vũ Thị Hoa (Học bù Ca B)");
  });

  it("includes trimmed sessionNote as 'Nội dung: ...' in Zalo report when present and omits when blank", () => {
    const withNote = formatZaloAttendanceReport({
      classGroupName: "Toán 12 - Ca A",
      sessionDate: "2026-12-05",
      sessionNote: "  Ôn tập chương 1 & chữa đề số 2  ",
      records: [
        { studentName: "Nguyễn Văn An", status: AttendanceStatus.PRESENT, note: null },
      ],
    });
    expect(withNote).toContain("Nội dung: Ôn tập chương 1 & chữa đề số 2");

    const blankNote = formatZaloAttendanceReport({
      classGroupName: "Toán 12 - Ca A",
      sessionDate: "2026-12-05",
      sessionNote: "   ",
      records: [
        { studentName: "Nguyễn Văn An", status: AttendanceStatus.PRESENT, note: null },
      ],
    });
    expect(blankNote).not.toContain("Nội dung:");
  });

  it("resolves parent Zalo phone (parentPhone preferred, studentPhone fallback), builds zalo link, and formats individual parent message", () => {
    expect(resolveParentZaloPhone("0911111111", "0988777666")).toBe("0988777666");
    expect(resolveParentZaloPhone("0911111111", null)).toBe("0911111111");
    expect(resolveParentZaloPhone("  ", "   ")).toBeNull();

    expect(buildZaloDirectLink("0988 777 666")).toBe("https://zalo.me/0988777666");
    expect(buildZaloDirectLink("123")).toBeNull();

    const absentMsg = formatIndividualParentZaloMessage({
      studentName: "Nguyễn Minh Khang",
      classGroupName: "9A1",
      courseTitle: "Toán 9",
      sessionDate: "2026-12-01",
      status: AttendanceStatus.ABSENT,
      lessonTitle: "Hệ thức Vi-ét",
      sessionNote: "Luyện đề cuối chương",
      studentNote: "Chưa thấy xin phép trước giờ học",
    });
    expect(absentMsg).toContain("Nguyễn Minh Khang");
    expect(absentMsg).toContain("Toán 9 (9A1)");
    expect(absentMsg).toContain("01/12/2026");
    expect(absentMsg).toContain("vắng mặt không phép");
    expect(absentMsg).toContain("Hệ thức Vi-ét");
    expect(absentMsg).toContain("Luyện đề cuối chương");
    expect(absentMsg).toContain("Chưa thấy xin phép trước giờ học");

    const lateMsg = formatIndividualParentZaloMessage({
      studentName: "Lê Bảo Ngọc",
      classGroupName: "8A2",
      sessionDate: "2026-12-02",
      status: AttendanceStatus.LATE,
    });
    expect(lateMsg).toContain("đi học muộn");
  });
});
