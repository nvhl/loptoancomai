import { describe, expect, it } from "vitest";
import {
  formatIsoToVnDateInput,
  getVnDateInputValue,
  paginateItems,
  parseVnDateInputToEndOfDayIso,
} from "@/app/(admin)/admin/courses/_components/types";

describe("admin courses VN date & roster pagination helpers", () => {
  it("formats VN local date (+7) correctly across UTC midnight boundary (00:30 VN)", () => {
    // 2026-12-03T17:30:00.000Z == 2026-12-04 00:30 Asia/Ho_Chi_Minh
    const vnAfterMidnight = new Date("2026-12-03T17:30:00.000Z");
    expect(getVnDateInputValue(0, vnAfterMidnight)).toBe("2026-12-04");
    expect(getVnDateInputValue(7, vnAfterMidnight)).toBe("2026-12-11");
    expect(formatIsoToVnDateInput("2026-12-03T17:30:00.000Z", 7)).toBe(
      "2026-12-04"
    );
  });

  it("validates calendar dates and rejects invalid/malformed inputs before .toISOString()", () => {
    expect(parseVnDateInputToEndOfDayIso("2026-12-11")).toBe(
      "2026-12-11T16:59:59.000Z"
    );
    expect(parseVnDateInputToEndOfDayIso("2026-02-31")).toBeNull();
    expect(parseVnDateInputToEndOfDayIso("2026-13-01")).toBeNull();
    expect(parseVnDateInputToEndOfDayIso("invalid-date")).toBeNull();
    expect(parseVnDateInputToEndOfDayIso("")).toBeNull();
  });

  it("paginates roster enrollments safely and clamps out-of-range page numbers", () => {
    const rows = Array.from({ length: 23 }, (_, i) => ({ id: `row-${i + 1}` }));
    const p1 = paginateItems(rows, 1, 20);
    expect(p1.totalPages).toBe(2);
    expect(p1.startIndex).toBe(0);
    expect(p1.endIndex).toBe(20);
    expect(p1.items).toHaveLength(20);

    const p2 = paginateItems(rows, 5, 20);
    expect(p2.currentPage).toBe(2);
    expect(p2.startIndex).toBe(20);
    expect(p2.endIndex).toBe(23);
    expect(p2.items).toHaveLength(3);
  });
});
