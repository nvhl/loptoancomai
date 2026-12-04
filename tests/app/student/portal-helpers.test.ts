import { AttemptStatus } from "@prisma/client";
import { describe, expect, it } from "vitest";
import {
  DOC_SIGNED_URL_REFRESH_MS,
  buildLessonSyncUrl,
  buildStudentProgressExamHref,
  clampDocumentZoomPct,
  computeOpenExamSummaryForClasses,
  computePresignedRefreshDelayMs,
  getProgressChartLabelVisibility,
  isSafeHttpUrl,
  reconcileAttendancePropSync,
  reconcileCourseViewerLessonSelection,
  resolveAttendancePanelBodyState,
  resolveTuitionInvoicesBodyState,
  shouldDismissPaymentModalOnEscape,
} from "@/app/(student)/student/_lib/portal-helpers";

describe("student portal pure helpers", () => {
  it("clamps image document zoom percentage strictly between 60% and 200%", () => {
    expect(clampDocumentZoomPct(20)).toBe(60);
    expect(clampDocumentZoomPct(120)).toBe(120);
    expect(clampDocumentZoomPct(300)).toBe(200);
    expect(clampDocumentZoomPct(Number.NaN)).toBe(100);
  });

  it("syncs selected lessonId in course viewer URL while preserving other search params", () => {
    expect(
      buildLessonSyncUrl("/student/classes/cg_1", "?tab=notes", "les_2")
    ).toBe("/student/classes/cg_1?tab=notes&lessonId=les_2");
    expect(
      buildLessonSyncUrl("/student/classes/cg_1", "?lessonId=les_1", "les_2")
    ).toBe("/student/classes/cg_1?lessonId=les_2");
    expect(
      buildLessonSyncUrl("/student/classes/cg_1", "?lessonId=les_1", null)
    ).toBe("/student/classes/cg_1");
  });

  it("dismisses VietQR modal on Escape only when upload/submit is idle", () => {
    expect(
      shouldDismissPaymentModalOnEscape({
        key: "Escape",
        uploadStep: null,
        isSubmitting: false,
      })
    ).toBe(true);
    expect(
      shouldDismissPaymentModalOnEscape({
        key: "Escape",
        uploadStep: "Đang tải ảnh...",
        isSubmitting: true,
      })
    ).toBe(false);
    expect(
      shouldDismissPaymentModalOnEscape({
        key: "Escape",
        uploadStep: null,
        isSubmitting: true,
      })
    ).toBe(false);
    expect(
      shouldDismissPaymentModalOnEscape({
        key: "Enter",
        uploadStep: null,
        isSubmitting: false,
      })
    ).toBe(false);
  });

  it("validates http/https URLs strictly for Zalo group shortcuts", () => {
    expect(isSafeHttpUrl("https://zalo.me/g/abc123")).toBe(
      "https://zalo.me/g/abc123"
    );
    expect(isSafeHttpUrl("  http://zalo.me/g/abc123  ")).toBe(
      "http://zalo.me/g/abc123"
    );
    expect(isSafeHttpUrl("javascript:alert(1)")).toBeNull();
    expect(isSafeHttpUrl("  ")).toBeNull();
    expect(isSafeHttpUrl(null)).toBeNull();
  });

  it("computes openExamCount and firstOpenExamHref respecting overrides, paywall, and maxAttempts", () => {
    const now = new Date("2026-12-01T10:00:00Z");
    const past = new Date("2026-12-01T08:00:00Z");
    const future = new Date("2026-12-01T12:00:00Z");

    const result = computeOpenExamSummaryForClasses({
      now,
      classes: [
        { classGroupId: "cg_open", courseId: "c1", paywallUnlocked: true },
        { classGroupId: "cg_paywall", courseId: "c1", paywallUnlocked: false },
      ],
      exams: [
        {
          id: "ex_open",
          courseId: "c1",
          lessonId: "les_1",
          openAt: past,
          closeAt: future,
          maxAttempts: 1,
          isFreePreview: false,
          overrides: [],
          attempts: [],
        },
        {
          id: "ex_free_preview",
          courseId: "c1",
          lessonId: "les_2",
          openAt: past,
          closeAt: future,
          maxAttempts: 2,
          isFreePreview: true,
          overrides: [
            {
              classGroupId: "cg_open",
              openAt: null,
              closeAt: null,
              isHidden: true,
            },
          ],
          attempts: [],
        },
        {
          id: "ex_exhausted",
          courseId: "c1",
          lessonId: "les_3",
          openAt: past,
          closeAt: future,
          maxAttempts: 1,
          isFreePreview: true,
          overrides: [],
          attempts: [{ status: AttemptStatus.GRADED }],
        },
      ],
    });

    expect(result.get("cg_open")).toEqual({
      openExamCount: 1,
      firstOpenExamHref: "/student/exams/ex_open?classGroupId=cg_open",
    });
    expect(result.get("cg_paywall")).toEqual({
      openExamCount: 1,
      firstOpenExamHref:
        "/student/exams/ex_free_preview?classGroupId=cg_paywall",
    });
  });

  it("resolves StudentAttendancePanel body state without leaking stale empty/records UI on error", () => {
    expect(
      resolveAttendancePanelBodyState({
        loading: true,
        error: "err",
        recordCount: 0,
      })
    ).toBe("loading");
    expect(
      resolveAttendancePanelBodyState({
        loading: false,
        error: "Lỗi tải dữ liệu chuyên cần",
        recordCount: 0,
      })
    ).toBe("error");
    expect(
      resolveAttendancePanelBodyState({
        loading: false,
        error: "Lỗi tải dữ liệu chuyên cần",
        recordCount: 3,
      })
    ).toBe("error");
    expect(
      resolveAttendancePanelBodyState({
        loading: false,
        error: "   ",
        recordCount: 0,
      })
    ).toBe("empty");
    expect(
      resolveAttendancePanelBodyState({
        loading: false,
        error: null,
        recordCount: 0,
      })
    ).toBe("empty");
    expect(
      resolveAttendancePanelBodyState({
        loading: false,
        error: null,
        recordCount: 2,
      })
    ).toBe("records");
  });

  it("resolves StudentTuitionWorkspace body state without showing empty placeholder on error", () => {
    expect(
      resolveTuitionInvoicesBodyState({
        error: "Không thể tải danh sách học phí lúc này.",
        invoiceCount: 0,
      })
    ).toBe("error");
    expect(
      resolveTuitionInvoicesBodyState({
        error: "   ",
        invoiceCount: 0,
      })
    ).toBe("empty");
    expect(
      resolveTuitionInvoicesBodyState({
        error: null,
        invoiceCount: 0,
      })
    ).toBe("empty");
    expect(
      resolveTuitionInvoicesBodyState({
        error: "Không thể tải danh sách học phí lúc này.",
        invoiceCount: 2,
      })
    ).toBe("invoices");
    expect(
      resolveTuitionInvoicesBodyState({
        error: null,
        invoiceCount: 2,
      })
    ).toBe("invoices");
  });

  it("builds StudentProgressPanel exam hrefs with attemptId and classGroupId when present", () => {
    expect(
      buildStudentProgressExamHref({
        examId: "ex_1",
        attemptId: "att_1",
        classGroupId: "cg_1",
      })
    ).toBe("/student/exams/ex_1?attemptId=att_1&classGroupId=cg_1");
    expect(
      buildStudentProgressExamHref({
        examId: "ex_1",
        attemptId: "att_1",
        classGroupId: null,
      })
    ).toBe("/student/exams/ex_1?attemptId=att_1");
    expect(
      buildStudentProgressExamHref({
        examId: "ex_1",
        attemptId: null,
        classGroupId: undefined,
      })
    ).toBe("/student/exams/ex_1");
  });

  it("reconciles StudentCourseViewer selected lesson across RSC refreshes and initialLessonId updates", () => {
    const lessons = [
      { id: "les_1", chapterLocked: false, paywallLocked: false },
      { id: "les_2", chapterLocked: false, paywallLocked: false },
      { id: "les_3", chapterLocked: false, paywallLocked: true },
    ];

    // initialLessonId updated via same-route navigation
    expect(
      reconcileCourseViewerLessonSelection({
        currentSelectedLessonId: "les_1",
        previousInitialLessonId: "les_1",
        nextInitialLessonId: "les_2",
        fallbackSelection: "les_2",
        lessons,
      })
    ).toBe("les_2");

    // RSC refresh preserves current valid unlocked selection when initialLessonId is unchanged
    expect(
      reconcileCourseViewerLessonSelection({
        currentSelectedLessonId: "les_2",
        previousInitialLessonId: null,
        nextInitialLessonId: null,
        fallbackSelection: "les_1",
        lessons,
      })
    ).toBe("les_2");

    // Selected lesson deleted/unpublished on RSC refresh -> falls back
    expect(
      reconcileCourseViewerLessonSelection({
        currentSelectedLessonId: "les_deleted",
        previousInitialLessonId: null,
        nextInitialLessonId: null,
        fallbackSelection: "les_1",
        lessons,
      })
    ).toBe("les_1");

    // Selected lesson became paywall-locked on RSC refresh while unlocked fallback exists -> falls back
    expect(
      reconcileCourseViewerLessonSelection({
        currentSelectedLessonId: "les_3",
        previousInitialLessonId: null,
        nextInitialLessonId: null,
        fallbackSelection: "les_1",
        lessons,
      })
    ).toBe("les_1");
  });

  it("reconciles StudentAttendancePanel initialHistory on RSC refresh without clobbering user-selected month", () => {
    const janV1 = { month: "2026-01", records: ["a"] };
    const janV2 = { month: "2026-01", records: ["a", "b"] };
    const decUser = { month: "2025-12", records: ["old"] };

    // Same initial month -> syncs updated RSC history
    expect(
      reconcileAttendancePropSync({
        currentMonth: "2026-01",
        currentHistory: janV1,
        previousInitialMonth: "2026-01",
        nextInitialHistory: janV2,
      })
    ).toEqual({
      nextMonth: "2026-01",
      nextHistory: janV2,
      shouldSync: true,
    });

    // User selected a different month -> preserves user selection and avoids clobbering
    expect(
      reconcileAttendancePropSync({
        currentMonth: "2025-12",
        currentHistory: decUser,
        previousInitialMonth: "2026-01",
        nextInitialHistory: janV2,
      })
    ).toEqual({
      nextMonth: "2025-12",
      nextHistory: decUser,
      shouldSync: false,
    });
  });

  it("computes presigned URL refresh delay around the 90-minute threshold", () => {
    expect(DOC_SIGNED_URL_REFRESH_MS).toBe(90 * 60 * 1000);
    expect(computePresignedRefreshDelayMs(1_000, 1_000)).toBe(90 * 60 * 1000);
    expect(computePresignedRefreshDelayMs(1_000, 1_000 + 30 * 60 * 1000)).toBe(
      60 * 60 * 1000
    );
    expect(computePresignedRefreshDelayMs(1_000, 1_000 + 95 * 60 * 1000)).toBe(
      0
    );
  });

  it("thins StudentProgressPanel SVG labels cleanly when point count is large", () => {
    // Small count (<= 8): all labels shown
    const small = Array.from({ length: 6 }, (_, index) =>
      getProgressChartLabelVisibility({ index, totalCount: 6 })
    );
    expect(small.every((d) => d.showIndexLabel && d.showScoreLabel)).toBe(true);

    // Large count (e.g. 25): first & last always shown, intermediate labels thinned to prevent overlap
    const large = Array.from({ length: 25 }, (_, index) =>
      getProgressChartLabelVisibility({ index, totalCount: 25 })
    );
    expect(large[0]).toEqual({ showIndexLabel: true, showScoreLabel: true });
    expect(large[24]).toEqual({ showIndexLabel: true, showScoreLabel: true });

    const shownIndices = large
      .map((d, idx) => (d.showIndexLabel ? idx : -1))
      .filter((idx) => idx !== -1);
    expect(shownIndices.length).toBeLessThanOrEqual(8);
    for (let i = 1; i < shownIndices.length; i += 1) {
      expect(shownIndices[i]! - shownIndices[i - 1]!).toBeGreaterThanOrEqual(2);
    }
  });
});
