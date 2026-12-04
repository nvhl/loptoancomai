import { describe, expect, it } from "vitest";
import {
  TUITION_PAGE_SIZE,
  getDefaultVnDueDate,
  getDefaultVnPeriodMonth,
  getTodayVnDateStr,
  paginateTuitionItems,
  validateBillingCycleDueDateInput,
} from "@/app/(admin)/admin/tuition/_components/types";
import {
  TRIAL_LEADS_PAGE_SIZE,
  buildReportExcelExportUrl,
  buildTrialLeadsCsvUrl,
  extractDownloadFilename,
  paginateLeadItems,
} from "@/app/(admin)/admin/reports/_components/helpers";

describe("admin tuition & reports pure helpers (M4)", () => {
  describe("VN date defaults and BillingCycle dueDate validation", () => {
    it("computes today VN date & default periodMonth in Asia/Ho_Chi_Minh across UTC midnight boundary", () => {
      const ictDec1Early = new Date("2026-11-30T17:30:00.000Z");
      expect(getTodayVnDateStr(ictDec1Early)).toBe("2026-12-01");
      expect(getDefaultVnPeriodMonth(ictDec1Early)).toBe("2026-12");
      expect(getDefaultVnDueDate("2026-12")).toBe("2026-12-10");
    });

    it("rejects empty, malformed, non-calendar, and pre-periodMonth due dates", () => {
      const now = new Date("2026-12-01T03:00:00.000Z");

      expect(
        validateBillingCycleDueDateInput({
          dueDate: "",
          periodMonth: "2026-12",
          requireNotPast: true,
          now,
        }).ok
      ).toBe(false);

      expect(
        validateBillingCycleDueDateInput({
          dueDate: "2026-02-30",
          periodMonth: "2026-02",
          requireNotPast: false,
          now,
        }).ok
      ).toBe(false);

      const prePeriod = validateBillingCycleDueDateInput({
        dueDate: "2025-01-01",
        periodMonth: "2026-12",
        requireNotPast: true,
        now,
      });
      expect(prePeriod.ok).toBe(false);

      const pastToday = validateBillingCycleDueDateInput({
        dueDate: "2026-12-01",
        periodMonth: "2026-12",
        requireNotPast: true,
        now: new Date("2026-12-05T03:00:00.000Z"),
      });
      expect(pastToday.ok).toBe(false);

      const valid = validateBillingCycleDueDateInput({
        dueDate: "2026-12-15",
        periodMonth: "2026-12",
        requireNotPast: true,
        now,
      });
      expect(valid).toEqual({
        ok: true,
        iso: new Date("2026-12-15T23:59:59+07:00").toISOString(),
      });
    });
  });

  describe("pagination helpers (20 items per page)", () => {
    it("paginates tuition invoices and trial leads cleanly and clamps out-of-range pages", () => {
      expect(TUITION_PAGE_SIZE).toBe(20);
      expect(TRIAL_LEADS_PAGE_SIZE).toBe(20);

      const items = Array.from({ length: 45 }, (_, idx) => `item-${idx + 1}`);
      const p1 = paginateTuitionItems(items, 1);
      expect(p1.totalPages).toBe(3);
      expect(p1.currentPage).toBe(1);
      expect(p1.items).toHaveLength(20);
      expect(p1.items[0]).toBe("item-1");

      const p3 = paginateLeadItems(items, 99);
      expect(p3.currentPage).toBe(3);
      expect(p3.items).toHaveLength(5);
      expect(p3.items[0]).toBe("item-41");
    });
  });

  describe("report export URL & filename helpers", () => {
    it("builds filtered CSV & Excel URLs and extracts filenames safely", () => {
      expect(buildTrialLeadsCsvUrl("ALL", "")).toBe(
        "/api/admin/trial-leads?format=csv"
      );
      expect(buildTrialLeadsCsvUrl("NEW", "0988")).toBe(
        "/api/admin/trial-leads?format=csv&status=NEW&search=0988"
      );

      expect(
        buildReportExcelExportUrl({
          scope: "EXAM",
          targetId: "exam-1",
          classGroupId: "cg-1",
          includeAttendance: true,
          attendanceMonth: "2026-12",
        })
      ).toBe(
        "/api/admin/reports/export-excel?scope=EXAM&targetId=exam-1&includeAttendance=true&classGroupId=cg-1&attendanceMonth=2026-12"
      );

      expect(
        extractDownloadFilename(
          'attachment; filename="bang-diem-lop.xlsx"',
          "fallback.xlsx"
        )
      ).toBe("bang-diem-lop.xlsx");
      expect(extractDownloadFilename(null, "fallback.csv")).toBe("fallback.csv");
    });
  });
});
