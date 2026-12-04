import { describe, expect, it } from "vitest";
import {
  evaluateSolutionRevealAccess,
  resolveClassExamWindow,
  type ClassGroupOverrideSnapshot,
  type ExamWindowInput,
} from "@/modules/exams/schedule";

function utc(iso: string): Date {
  return new Date(iso);
}

describe("Class exam window resolution & cross-group solution reveal guard", () => {
  describe("resolveClassExamWindow", () => {
    const baseExam = {
      openAt: utc("2026-12-01T08:00:00Z"),
      closeAt: utc("2026-12-01T10:00:00Z"),
    };

    it("returns HIDDEN when override.isHidden is true regardless of open/close timestamps", () => {
      const resolved = resolveClassExamWindow(
        baseExam,
        {
          openAt: utc("2026-12-01T09:00:00Z"),
          closeAt: utc("2026-12-01T11:00:00Z"),
          isHidden: true,
        },
        utc("2026-12-01T09:30:00Z")
      );

      expect(resolved).toEqual({
        openAt: utc("2026-12-01T09:00:00Z"),
        closeAt: utc("2026-12-01T11:00:00Z"),
        isHidden: true,
        availability: "HIDDEN",
      });
    });

    it("overrides exam openAt and closeAt when provided and falls back to base exam when null", () => {
      const fullOverride = resolveClassExamWindow(
        baseExam,
        {
          openAt: utc("2026-12-01T10:00:00Z"),
          closeAt: utc("2026-12-01T12:00:00Z"),
          isHidden: false,
        },
        utc("2026-12-01T09:30:00Z")
      );

      expect(fullOverride).toEqual({
        openAt: utc("2026-12-01T10:00:00Z"),
        closeAt: utc("2026-12-01T12:00:00Z"),
        isHidden: false,
        availability: "BEFORE_OPEN",
      });

      const partialOverride = resolveClassExamWindow(
        baseExam,
        {
          openAt: null,
          closeAt: utc("2026-12-01T11:30:00Z"),
          isHidden: false,
        },
        utc("2026-12-01T10:30:00Z")
      );

      expect(partialOverride).toEqual({
        openAt: utc("2026-12-01T08:00:00Z"),
        closeAt: utc("2026-12-01T11:30:00Z"),
        isHidden: false,
        availability: "OPEN",
      });
    });

    it("evaluates BEFORE_OPEN, OPEN, and CLOSED boundaries accurately", () => {
      expect(
        resolveClassExamWindow(baseExam, null, utc("2026-12-01T07:59:59Z"))
          .availability
      ).toBe("BEFORE_OPEN");

      expect(
        resolveClassExamWindow(baseExam, null, utc("2026-12-01T08:00:00Z"))
          .availability
      ).toBe("OPEN");

      expect(
        resolveClassExamWindow(baseExam, null, utc("2026-12-01T09:59:59Z"))
          .availability
      ).toBe("OPEN");

      expect(
        resolveClassExamWindow(baseExam, null, utc("2026-12-01T10:00:00Z"))
          .availability
      ).toBe("CLOSED");

      expect(
        resolveClassExamWindow(
          { openAt: null, closeAt: null },
          null,
          utc("2026-12-01T10:00:00Z")
        ).availability
      ).toBe("OPEN");
    });
  });

  describe("evaluateSolutionRevealAccess", () => {
    const baseWindow: ExamWindowInput = {
      openAt: utc("2026-12-01T08:00:00Z"),
      closeAt: utc("2026-12-01T10:00:00Z"),
      essayUploadGraceMinutes: 5,
      hasPart4: true,
      mode: "TIMED_EXAM",
    };

    it("denies access with UNPUBLISHED when exam is not published", () => {
      const result = evaluateSolutionRevealAccess({
        exam: {
          ...baseWindow,
          isPublished: false,
          solutionRevealRule: "IMMEDIATELY",
          passScore: null,
          maxAttempts: 1,
        },
        classGroupSnapshots: [],
        now: utc("2026-12-01T12:00:00Z"),
      });

      expect(result).toEqual({
        canReveal: false,
        revealAt: null,
        reason: "UNPUBLISHED",
      });
    });

    it("handles MANUAL and IMMEDIATELY rules", () => {
      const manualResult = evaluateSolutionRevealAccess({
        exam: {
          ...baseWindow,
          isPublished: true,
          solutionRevealRule: "MANUAL",
          passScore: null,
          maxAttempts: 1,
        },
        classGroupSnapshots: [],
        now: utc("2026-12-01T12:00:00Z"),
      });

      expect(manualResult).toEqual({
        canReveal: false,
        revealAt: null,
        reason: "MANUAL_LOCKED",
      });

      const immediateResult = evaluateSolutionRevealAccess({
        exam: {
          ...baseWindow,
          isPublished: true,
          solutionRevealRule: "IMMEDIATELY",
          passScore: null,
          maxAttempts: 1,
        },
        classGroupSnapshots: [],
        now: utc("2026-12-01T08:05:00Z"),
      });

      expect(immediateResult).toEqual({
        canReveal: true,
        revealAt: null,
        reason: "IMMEDIATELY",
      });
    });

    it("handles ON_PASS_OR_MAX_ATTEMPTS for practice exams", () => {
      const practiceExam = {
        ...baseWindow,
        mode: "PRACTICE" as const,
        isPublished: true,
        solutionRevealRule: "ON_PASS_OR_MAX_ATTEMPTS" as const,
        passScore: 8,
        maxAttempts: 3,
      };

      expect(
        evaluateSolutionRevealAccess({
          exam: practiceExam,
          classGroupSnapshots: [],
          attemptProgress: null,
        })
      ).toEqual({
        canReveal: false,
        revealAt: null,
        reason: "PASS_OR_ATTEMPTS_REQUIRED",
      });

      expect(
        evaluateSolutionRevealAccess({
          exam: practiceExam,
          classGroupSnapshots: [],
          attemptProgress: { latestOrBestScore: 6.0, attemptsUsed: 1 },
        })
      ).toEqual({
        canReveal: false,
        revealAt: null,
        reason: "PASS_OR_ATTEMPTS_REQUIRED",
      });

      expect(
        evaluateSolutionRevealAccess({
          exam: practiceExam,
          classGroupSnapshots: [],
          attemptProgress: { latestOrBestScore: 8.0, attemptsUsed: 2 },
        })
      ).toEqual({
        canReveal: true,
        revealAt: null,
        reason: "PASS_SCORE_MET",
      });

      expect(
        evaluateSolutionRevealAccess({
          exam: practiceExam,
          classGroupSnapshots: [],
          attemptProgress: { latestOrBestScore: 5.5, attemptsUsed: 3 },
        })
      ).toEqual({
        canReveal: true,
        revealAt: null,
        reason: "MAX_ATTEMPTS_EXHAUSTED",
      });

      expect(
        evaluateSolutionRevealAccess({
          exam: { ...practiceExam, passScore: null },
          classGroupSnapshots: [],
          attemptProgress: { latestOrBestScore: 10, attemptsUsed: 2 },
        })
      ).toEqual({
        canReveal: false,
        revealAt: null,
        reason: "PASS_OR_ATTEMPTS_REQUIRED",
      });
    });

    it("handles AFTER_OWN_GROUP_CLOSE with override closeAt, standalone fallback, and grace window", () => {
      const snapshots: ClassGroupOverrideSnapshot[] = [
        {
          classGroupId: "group-a",
          isActive: true,
          overrideOpenAt: null,
          overrideCloseAt: utc("2026-12-01T10:30:00Z"),
          isHidden: false,
        },
        {
          classGroupId: "group-b",
          isActive: true,
          overrideOpenAt: null,
          overrideCloseAt: utc("2026-12-01T11:00:00Z"),
          isHidden: false,
        },
      ];

      const exam = {
        ...baseWindow,
        isPublished: true,
        solutionRevealRule: "AFTER_OWN_GROUP_CLOSE" as const,
        passScore: null,
        maxAttempts: 1,
      };

      expect(
        evaluateSolutionRevealAccess({
          exam,
          targetClassGroupId: "group-a",
          classGroupSnapshots: snapshots,
          now: utc("2026-12-01T10:34:59Z"),
        })
      ).toEqual({
        canReveal: false,
        revealAt: utc("2026-12-01T10:35:00Z"),
        reason: "BEFORE_CLOSE_WINDOW",
      });

      expect(
        evaluateSolutionRevealAccess({
          exam,
          targetClassGroupId: "group-a",
          classGroupSnapshots: snapshots,
          now: utc("2026-12-01T10:35:00Z"),
        })
      ).toEqual({
        canReveal: true,
        revealAt: utc("2026-12-01T10:35:00Z"),
        reason: "OWN_GROUP_CLOSED",
      });

      expect(
        evaluateSolutionRevealAccess({
          exam: { ...exam, hasPart4: false },
          targetClassGroupId: null,
          classGroupSnapshots: snapshots,
          now: utc("2026-12-01T10:00:00Z"),
        })
      ).toEqual({
        canReveal: true,
        revealAt: utc("2026-12-01T10:00:00Z"),
        reason: "OWN_GROUP_CLOSED",
      });

      expect(
        evaluateSolutionRevealAccess({
          exam: { ...exam, closeAt: null },
          targetClassGroupId: null,
          classGroupSnapshots: [],
          now: utc("2026-12-01T12:00:00Z"),
        })
      ).toEqual({
        canReveal: false,
        revealAt: null,
        reason: "MISSING_CLOSE_TIME",
      });
    });

    describe("AFTER_ALL_GROUPS_CLOSE (Review Focus #3)", () => {
      const allGroupsExam = {
        ...baseWindow,
        isPublished: true,
        solutionRevealRule: "AFTER_ALL_GROUPS_CLOSE" as const,
        passScore: null,
        maxAttempts: 1,
      };

      it("waits for the latest active visible class group close time plus Part IV essay grace", () => {
        const snapshots: ClassGroupOverrideSnapshot[] = [
          {
            classGroupId: "ca-a",
            isActive: true,
            overrideOpenAt: null,
            overrideCloseAt: utc("2026-12-01T10:00:00Z"),
            isHidden: false,
          },
          {
            classGroupId: "ca-b",
            isActive: true,
            overrideOpenAt: null,
            overrideCloseAt: utc("2026-12-01T11:00:00Z"),
            isHidden: false,
          },
        ];

        expect(
          evaluateSolutionRevealAccess({
            exam: allGroupsExam,
            targetClassGroupId: "ca-a",
            classGroupSnapshots: snapshots,
            now: utc("2026-12-01T10:30:00Z"),
          })
        ).toEqual({
          canReveal: false,
          revealAt: utc("2026-12-01T11:05:00Z"),
          reason: "BEFORE_CLOSE_WINDOW",
        });

        expect(
          evaluateSolutionRevealAccess({
            exam: allGroupsExam,
            targetClassGroupId: "ca-a",
            classGroupSnapshots: snapshots,
            now: utc("2026-12-01T11:04:59Z"),
          })
        ).toEqual({
          canReveal: false,
          revealAt: utc("2026-12-01T11:05:00Z"),
          reason: "BEFORE_CLOSE_WINDOW",
        });

        expect(
          evaluateSolutionRevealAccess({
            exam: allGroupsExam,
            targetClassGroupId: "ca-a",
            classGroupSnapshots: snapshots,
            now: utc("2026-12-01T11:05:00Z"),
          })
        ).toEqual({
          canReveal: true,
          revealAt: utc("2026-12-01T11:05:00Z"),
          reason: "ALL_GROUPS_CLOSED",
        });
      });

      it("fails closed with MISSING_CLOSE_TIME if any active visible group lacks a closeAt", () => {
        const snapshots: ClassGroupOverrideSnapshot[] = [
          {
            classGroupId: "ca-a",
            isActive: true,
            overrideOpenAt: null,
            overrideCloseAt: utc("2026-12-01T10:00:00Z"),
            isHidden: false,
          },
          {
            classGroupId: "ca-b",
            isActive: true,
            overrideOpenAt: null,
            overrideCloseAt: null,
            isHidden: false,
          },
        ];

        expect(
          evaluateSolutionRevealAccess({
            exam: { ...allGroupsExam, closeAt: null },
            targetClassGroupId: "ca-a",
            classGroupSnapshots: snapshots,
            now: utc("2026-12-01T15:00:00Z"),
          })
        ).toEqual({
          canReveal: false,
          revealAt: null,
          reason: "MISSING_CLOSE_TIME",
        });
      });

      it("ignores hidden or inactive class groups when computing the latest close window", () => {
        const snapshots: ClassGroupOverrideSnapshot[] = [
          {
            classGroupId: "ca-a",
            isActive: true,
            overrideOpenAt: null,
            overrideCloseAt: utc("2026-12-01T10:00:00Z"),
            isHidden: false,
          },
          {
            classGroupId: "ca-b",
            isActive: true,
            overrideOpenAt: null,
            overrideCloseAt: utc("2026-12-01T11:00:00Z"),
            isHidden: true,
          },
          {
            classGroupId: "ca-c",
            isActive: false,
            overrideOpenAt: null,
            overrideCloseAt: null,
            isHidden: false,
          },
        ];

        expect(
          evaluateSolutionRevealAccess({
            exam: { ...allGroupsExam, closeAt: null },
            targetClassGroupId: "ca-a",
            classGroupSnapshots: snapshots,
            now: utc("2026-12-01T10:05:00Z"),
          })
        ).toEqual({
          canReveal: true,
          revealAt: utc("2026-12-01T10:05:00Z"),
          reason: "ALL_GROUPS_CLOSED",
        });
      });

      it("falls back to exam.closeAt when there are no active visible class groups", () => {
        expect(
          evaluateSolutionRevealAccess({
            exam: { ...allGroupsExam, hasPart4: false },
            classGroupSnapshots: [],
            now: utc("2026-12-01T10:00:00Z"),
          })
        ).toEqual({
          canReveal: true,
          revealAt: utc("2026-12-01T10:00:00Z"),
          reason: "ALL_GROUPS_CLOSED",
        });

        expect(
          evaluateSolutionRevealAccess({
            exam: { ...allGroupsExam, closeAt: null },
            classGroupSnapshots: [],
            now: utc("2026-12-01T10:00:00Z"),
          })
        ).toEqual({
          canReveal: false,
          revealAt: null,
          reason: "MISSING_CLOSE_TIME",
        });
      });

      it("inherits exam.closeAt for active groups with overrideCloseAt = null and ignores grace when hasPart4 is false", () => {
        const snapshots: ClassGroupOverrideSnapshot[] = [
          {
            classGroupId: "ca-a",
            isActive: true,
            overrideOpenAt: null,
            overrideCloseAt: utc("2026-12-01T09:30:00Z"),
            isHidden: false,
          },
          {
            classGroupId: "ca-b",
            isActive: true,
            overrideOpenAt: null,
            overrideCloseAt: null,
            isHidden: false,
          },
        ];

        // ca-b inherits baseWindow.closeAt (10:00), and hasPart4=false skips 5m grace
        expect(
          evaluateSolutionRevealAccess({
            exam: { ...allGroupsExam, hasPart4: false },
            targetClassGroupId: "ca-a",
            classGroupSnapshots: snapshots,
            now: utc("2026-12-01T09:59:59Z"),
          })
        ).toEqual({
          canReveal: false,
          revealAt: utc("2026-12-01T10:00:00Z"),
          reason: "BEFORE_CLOSE_WINDOW",
        });

        expect(
          evaluateSolutionRevealAccess({
            exam: { ...allGroupsExam, hasPart4: false },
            targetClassGroupId: "ca-a",
            classGroupSnapshots: snapshots,
            now: utc("2026-12-01T10:00:00Z"),
          })
        ).toEqual({
          canReveal: true,
          revealAt: utc("2026-12-01T10:00:00Z"),
          reason: "ALL_GROUPS_CLOSED",
        });
      });

      it("extends close-window reveal by durationMinutes when TIMED_EXAM has hardCutoffAtClose=false", () => {
        const snapshots: ClassGroupOverrideSnapshot[] = [
          {
            classGroupId: "ca-a",
            isActive: true,
            overrideOpenAt: null,
            overrideCloseAt: utc("2026-12-01T10:00:00Z"),
            isHidden: false,
          },
        ];

        // hardCutoffAtClose=false + durationMinutes=60 + hasPart4=true (5m grace) -> revealAt = 11:05:00
        expect(
          evaluateSolutionRevealAccess({
            exam: {
              ...baseWindow,
              isPublished: true,
              solutionRevealRule: "AFTER_OWN_GROUP_CLOSE",
              passScore: null,
              maxAttempts: 1,
              hardCutoffAtClose: false,
              durationMinutes: 60,
            },
            targetClassGroupId: "ca-a",
            classGroupSnapshots: snapshots,
            now: utc("2026-12-01T11:04:59Z"),
          })
        ).toEqual({
          canReveal: false,
          revealAt: utc("2026-12-01T11:05:00Z"),
          reason: "BEFORE_CLOSE_WINDOW",
        });

        expect(
          evaluateSolutionRevealAccess({
            exam: {
              ...allGroupsExam,
              hardCutoffAtClose: false,
              durationMinutes: 60,
            },
            targetClassGroupId: "ca-a",
            classGroupSnapshots: snapshots,
            now: utc("2026-12-01T11:05:00Z"),
          })
        ).toEqual({
          canReveal: true,
          revealAt: utc("2026-12-01T11:05:00Z"),
          reason: "ALL_GROUPS_CLOSED",
        });

        // Objective-only (hasPart4=false) with hardCutoffAtClose=false -> 10:00 + 60m = 11:00:00
        expect(
          evaluateSolutionRevealAccess({
            exam: {
              ...allGroupsExam,
              hasPart4: false,
              hardCutoffAtClose: false,
              durationMinutes: 60,
            },
            targetClassGroupId: "ca-a",
            classGroupSnapshots: snapshots,
            now: utc("2026-12-01T10:59:59Z"),
          })
        ).toEqual({
          canReveal: false,
          revealAt: utc("2026-12-01T11:00:00Z"),
          reason: "BEFORE_CLOSE_WINDOW",
        });

        // PRACTICE mode ignores durationMinutes extension even if hardCutoffAtClose=false
        expect(
          evaluateSolutionRevealAccess({
            exam: {
              ...allGroupsExam,
              mode: "PRACTICE",
              hasPart4: false,
              hardCutoffAtClose: false,
              durationMinutes: 60,
            },
            targetClassGroupId: "ca-a",
            classGroupSnapshots: snapshots,
            now: utc("2026-12-01T10:00:00Z"),
          })
        ).toEqual({
          canReveal: true,
          revealAt: utc("2026-12-01T10:00:00Z"),
          reason: "ALL_GROUPS_CLOSED",
        });
      });
    });
  });
});
