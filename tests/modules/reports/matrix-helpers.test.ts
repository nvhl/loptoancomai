import { describe, expect, it } from "vitest";
import {
  buildBrandMonogram,
  extractShortExamLabel,
  formatMatrixScoreVi,
  formatShortDayMonthVn,
  formatUpdatedAtVn,
  formatZeroAttemptZaloReminder,
  getScoreHeatmapTier,
} from "@/modules/reports/matrix-helpers";

describe("reports/matrix-helpers", () => {
  it("derives compact column labels cleanly from Vietnamese and coded exam titles", () => {
    expect(extractShortExamLabel("T1 - Ôn tập phân số", 0)).toBe("T1");
    expect(extractShortExamLabel("V05: Đọc hiểu văn bản", 4)).toBe("V5");
    expect(extractShortExamLabel("Đề số 03 - Hình học", 2)).toBe("Đ3");
    expect(extractShortExamLabel("Bài 12 - Tích phân", 1)).toBe("B12");
    expect(extractShortExamLabel("Kiểm tra giữa kì", 6)).toBe("Đ7");
  });

  it("maps scores and essay waiting state to correct heatmap tiers", () => {
    expect(getScoreHeatmapTier(10, false)).toBe("HIGH");
    expect(getScoreHeatmapTier(9, false)).toBe("HIGH");
    expect(getScoreHeatmapTier(8.5, false)).toBe("MEDIUM");
    expect(getScoreHeatmapTier(5, false)).toBe("MEDIUM");
    expect(getScoreHeatmapTier(4.9, false)).toBe("LOW");
    expect(getScoreHeatmapTier(null, false)).toBe("EMPTY");
    expect(getScoreHeatmapTier(7.5, true)).toBe("WAITING_ESSAY");
  });

  it("formats Vietnamese decimal scores, dates, monograms, and zero-attempt Zalo reminders", () => {
    expect(formatMatrixScoreVi(10)).toBe("10");
    expect(formatMatrixScoreVi(9.5)).toBe("9,5");
    expect(formatMatrixScoreVi(6, { fixedOneDecimal: true })).toBe("6,0");
    expect(formatMatrixScoreVi(null)).toBe("–");

    // 2026-11-30T17:30:00Z == 2026-12-01 00:30 Asia/Ho_Chi_Minh
    expect(formatShortDayMonthVn("2026-11-30T17:30:00Z")).toBe("01/12");
    expect(formatUpdatedAtVn("2026-11-30T15:17:00Z")).toBe("22:17 · 30/11/2026");

    expect(buildBrandMonogram("Lớp Toán Cô Mai")).toBe("LM");
    expect(buildBrandMonogram("Toán")).toBe("TO");

    const reminder = formatZeroAttemptZaloReminder({
      headerTitle: "Toán 9 – HK1",
      brandName: "Lớp Toán Cô Mai",
      zeroStudents: [
        { fullName: "Nguyễn Văn A", classGroupName: "9A1" },
        { fullName: "Trần Thị B", classGroupName: "9A2" },
      ],
    });
    expect(reminder).toContain("[Lớp Toán Cô Mai]");
    expect(reminder).toContain("Hiện còn 2 bạn chưa hoàn thành đề nào:");
    expect(reminder).toContain("9A1 (1 bạn)");
    expect(reminder).toContain("Nguyễn Văn A");
    expect(reminder).toContain("Trần Thị B");
  });
});
