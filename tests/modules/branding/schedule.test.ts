import { describe, expect, it } from "vitest";
import {
  buildScheduleClassCtaHref,
  groupClassesForScheduleTable,
  parseClassScheduleSlots,
} from "@/modules/branding/schedule";

describe("branding/schedule (parseClassScheduleSlots & groupClassesForScheduleTable)", () => {
  it("parses pipe, semicolon, newline, shared-day '&', single slot, extra slots, and blank values", () => {
    expect(parseClassScheduleSlots("Thứ 2 · 18:00 | Thứ 5 · 18:00")).toEqual({
      session1: "Thứ 2 · 18:00",
      session2: "Thứ 5 · 18:00",
      extra: [],
    });

    expect(parseClassScheduleSlots("Thứ 3 & Thứ 6 19:00")).toEqual({
      session1: "Thứ 3 · 19:00",
      session2: "Thứ 6 · 19:00",
      extra: [],
    });

    expect(parseClassScheduleSlots("Chủ nhật 08:30")).toEqual({
      session1: "Chủ nhật 08:30",
      session2: null,
      extra: [],
    });

    expect(
      parseClassScheduleSlots("Thứ 2 18:00; Thứ 4 18:00; Thứ 6 18:00")
    ).toEqual({
      session1: "Thứ 2 18:00",
      session2: "Thứ 4 18:00",
      extra: ["Thứ 6 18:00"],
    });

    expect(parseClassScheduleSlots(null)).toEqual({
      session1: null,
      session2: null,
      extra: [],
    });
    expect(parseClassScheduleSlots("   ")).toEqual({
      session1: null,
      session2: null,
      extra: [],
    });
  });

  it("groups classes by natural Vietnamese grade order and falls back to courseTitle", () => {
    const sections = groupClassesForScheduleTable([
      {
        id: "c10",
        name: "10A",
        courseTitle: "Toán 10",
        gradeLevel: "Lớp 10",
        scheduleText: "Thứ 3 · 19:00 | Thứ 6 · 19:00",
        joinCode: "T10A",
      },
      {
        id: "c6",
        name: "6A",
        courseTitle: "Toán 6",
        gradeLevel: "Lớp 6",
        scheduleText: "Thứ 2 · 18:00 | Thứ 5 · 18:00",
        joinCode: "T6A",
      },
      {
        id: "ccap",
        name: "Ôn thi vào 10",
        courseTitle: "Luyện đề Chuyên",
        gradeLevel: null,
        scheduleText: "Chủ nhật 14:00",
        joinCode: "CHUYEN",
      },
    ]);

    expect(sections.map((s) => s.groupLabel)).toEqual([
      "Lớp 6",
      "Lớp 10",
      "Luyện đề Chuyên",
    ]);
    expect(sections[0]?.items[0]?.slots).toEqual({
      session1: "Thứ 2 · 18:00",
      session2: "Thứ 5 · 18:00",
      extra: [],
    });
    expect(sections[2]?.items[0]?.slots.session2).toBeNull();
  });

  it("buildScheduleClassCtaHref propagates ?joinCode= ONLY when isEnrolling is true", () => {
    expect(
      buildScheduleClassCtaHref("/register", {
        isEnrolling: true,
        joinCode: "toan12a",
      })
    ).toBe("/register?joinCode=TOAN12A");

    expect(
      buildScheduleClassCtaHref("/student", {
        isEnrolling: true,
        joinCode: "TOAN12A",
      })
    ).toBe("/student?joinCode=TOAN12A");

    expect(
      buildScheduleClassCtaHref("/complete-profile", {
        isEnrolling: true,
        joinCode: "TOAN12A",
      })
    ).toBe("/complete-profile?next=%2Fstudent%3FjoinCode%3DTOAN12A");

    expect(
      buildScheduleClassCtaHref("/register", {
        isEnrolling: false,
        joinCode: null,
      })
    ).toBe("/register");

    expect(
      buildScheduleClassCtaHref("/register", {
        isEnrolling: false,
        joinCode: "SECRET",
      })
    ).toBe("/register");

    // Teacher view baseHref (/admin) must NOT receive student ?joinCode=
    expect(
      buildScheduleClassCtaHref("/admin", {
        isEnrolling: true,
        joinCode: "TOAN12A",
      })
    ).toBe("/admin");

    // Multiple enrolling classes preserve distinct joinCodes for per-card CTAs
    expect(
      buildScheduleClassCtaHref("/register", {
        isEnrolling: true,
        joinCode: "CA1",
      })
    ).toBe("/register?joinCode=CA1");
    expect(
      buildScheduleClassCtaHref("/register", {
        isEnrolling: true,
        joinCode: "CA2",
      })
    ).toBe("/register?joinCode=CA2");
  });
});
