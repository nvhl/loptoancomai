import { describe, expect, it } from "vitest";
import {
  applyOptimisticGradingCounts,
  applyOptimisticSubmissionGrade,
  buildInitialPart4Inputs,
  findNextWaitingAttemptId,
  formatExamScore,
  shouldIgnoreViewerShortcut,
  validatePart4ScoreInputs,
  type TeacherSubmissionDetailClientDto,
  type TeacherSubmissionSummaryClientDto,
} from "@/app/(admin)/admin/exams/[examId]/grading/_components/types";
import type { ExamPart4Question } from "@/modules/exams/schema";

describe("teacher essay grading pure helpers", () => {
  const part4Questions: ExamPart4Question[] = [
    { questionNumber: 1, maxScore: 2, title: "Khảo sát hàm số" },
    { questionNumber: 2, maxScore: 1.5, title: "Hình học không gian" },
  ];

  describe("validatePart4ScoreInputs", () => {
    it("accepts valid integers, decimals, and Vietnamese comma decimals", () => {
      const result = validatePart4ScoreInputs(part4Questions, {
        "1": " 1,75 ",
        "2": "1.5",
      });

      expect(result.isValid).toBe(true);
      expect(result.errors).toEqual({});
      expect(result.scores).toEqual({
        "1": 1.75,
        "2": 1.5,
      });
      expect(result.essayScore).toBe(3.25);
    });

    it("accepts zero and leading-decimal notation like ,5", () => {
      const result = validatePart4ScoreInputs(part4Questions, {
        "1": "0",
        "2": ",5",
      });

      expect(result.isValid).toBe(true);
      expect(result.errors).toEqual({});
      expect(result.scores).toEqual({
        "1": 0,
        "2": 0.5,
      });
      expect(result.essayScore).toBe(0.5);
    });

    it("rejects negative numbers and reports per-question errors while preserving live sum of valid inputs", () => {
      const result = validatePart4ScoreInputs(part4Questions, {
        "1": "-0,25",
        "2": "1.25",
      });

      expect(result.isValid).toBe(false);
      expect(result.scores).toBeNull();
      expect(result.errors["1"]).toMatch(/không được nhỏ hơn 0/i);
      expect(result.errors["2"]).toBeUndefined();
      expect(result.essayScore).toBe(1.25);
    });

    it("rejects scores exceeding question maxScore", () => {
      const result = validatePart4ScoreInputs(part4Questions, {
        "1": "2.25",
        "2": "1.51",
      });

      expect(result.isValid).toBe(false);
      expect(result.scores).toBeNull();
      expect(result.errors["1"]).toMatch(/tối đa là 2/i);
      expect(result.errors["2"]).toMatch(/tối đa là 1\.5/i);
      expect(result.essayScore).toBe(0);
    });

    it("rejects non-numeric, multi-comma, and scientific notation strings", () => {
      const result1 = validatePart4ScoreInputs(part4Questions, {
        "1": "abc",
        "2": "1,2,3",
      });
      expect(result1.isValid).toBe(false);
      expect(result1.scores).toBeNull();
      expect(result1.errors["1"]).toBeTruthy();
      expect(result1.errors["2"]).toBeTruthy();

      const result2 = validatePart4ScoreInputs(part4Questions, {
        "1": "1e0",
        "2": "Infinity",
      });
      expect(result2.isValid).toBe(false);
      expect(result2.scores).toBeNull();
      expect(result2.errors["1"]).toBeTruthy();
      expect(result2.errors["2"]).toBeTruthy();
    });

    it("rejects empty or missing question inputs", () => {
      const result = validatePart4ScoreInputs(part4Questions, {
        "1": "   ",
      });

      expect(result.isValid).toBe(false);
      expect(result.scores).toBeNull();
      expect(result.errors["1"]).toMatch(/nhập điểm câu 1/i);
      expect(result.errors["2"]).toMatch(/nhập điểm câu 2/i);
      expect(result.essayScore).toBe(0);
    });

    it("returns invalid when part4Questions is empty", () => {
      const result = validatePart4ScoreInputs([], {});

      expect(result.isValid).toBe(false);
      expect(result.scores).toBeNull();
      expect(result.errors).toEqual({});
      expect(result.essayScore).toBe(0);
    });
  });

  describe("findNextWaitingAttemptId", () => {
    it("picks the next WAITING_ESSAY attempt after currentAttemptId, skipping non-waiting items", () => {
      const submissions = [
        { attemptId: "a1", status: "GRADED" as const },
        { attemptId: "a2", status: "WAITING_ESSAY" as const },
        { attemptId: "a3", status: "SUBMITTED" as const },
        { attemptId: "a4", status: "WAITING_ESSAY" as const },
      ];

      expect(findNextWaitingAttemptId(submissions, "a2")).toBe("a4");
    });

    it("wraps around to pick a WAITING_ESSAY attempt earlier in the list", () => {
      const submissions = [
        { attemptId: "a1", status: "WAITING_ESSAY" as const },
        { attemptId: "a2", status: "GRADED" as const },
        { attemptId: "a3", status: "WAITING_ESSAY" as const },
        { attemptId: "a4", status: "GRADED" as const },
      ];

      expect(findNextWaitingAttemptId(submissions, "a3")).toBe("a1");
    });

    it("returns null when no other WAITING_ESSAY attempt remains", () => {
      const onlyCurrentWaiting = [
        { attemptId: "a1", status: "GRADED" as const },
        { attemptId: "a2", status: "WAITING_ESSAY" as const },
      ];
      expect(findNextWaitingAttemptId(onlyCurrentWaiting, "a2")).toBeNull();

      const noneWaiting = [
        { attemptId: "a1", status: "GRADED" as const },
        { attemptId: "a2", status: "GRADED" as const },
      ];
      expect(findNextWaitingAttemptId(noneWaiting, "a1")).toBeNull();
      expect(findNextWaitingAttemptId([], "a1")).toBeNull();
    });

    it("falls back to first WAITING_ESSAY when currentAttemptId is null or no longer in list", () => {
      const submissions = [
        { attemptId: "a1", status: "GRADED" as const },
        { attemptId: "a2", status: "WAITING_ESSAY" as const },
      ];

      expect(findNextWaitingAttemptId(submissions, null)).toBe("a2");
      expect(findNextWaitingAttemptId(submissions, "missing")).toBe("a2");
    });
  });

  describe("buildInitialPart4Inputs & viewer helpers", () => {
    it("prefills existing scores and leaves missing questions empty (never 0)", () => {
      expect(
        buildInitialPart4Inputs(part4Questions, { "1": 1.25 })
      ).toEqual({
        "1": "1.25",
        "2": "",
      });
      expect(buildInitialPart4Inputs(part4Questions, null)).toEqual({
        "1": "",
        "2": "",
      });
    });

    it("formats scores without floating-point noise", () => {
      expect(formatExamScore(null)).toBe("—");
      expect(formatExamScore(-0)).toBe("0");
      expect(formatExamScore(7.5000001)).toBe("7.5");
    });

    it("ignores image viewer keyboard shortcuts when focus is inside form controls", () => {
      expect(shouldIgnoreViewerShortcut({ tagName: "INPUT" })).toBe(true);
      expect(shouldIgnoreViewerShortcut({ tagName: "textarea" })).toBe(true);
      expect(shouldIgnoreViewerShortcut({ tagName: "SELECT" })).toBe(true);
      expect(
        shouldIgnoreViewerShortcut({ tagName: "DIV", isContentEditable: true })
      ).toBe(true);
      expect(
        shouldIgnoreViewerShortcut({ tagName: "BUTTON", isContentEditable: false })
      ).toBe(false);
      expect(shouldIgnoreViewerShortcut(null)).toBe(false);
    });
  });

  describe("optimistic grading list and counts fallback helpers", () => {
    it("updates the saved row status, scores, and comment flag while keeping other rows intact", () => {
      const list: TeacherSubmissionSummaryClientDto[] = [
        {
          attemptId: "a1",
          examId: "exam1",
          status: "WAITING_ESSAY",
          student: { id: "s1", fullName: "Nguyễn An", phone: "0901234567", schoolGrade: "12" },
          classGroup: { id: "c1", name: "12A1" },
          startedAt: "2026-11-30T01:00:00.000Z",
          submittedAt: "2026-11-30T01:30:00.000Z",
          autoScore: 6.5,
          essayScore: null,
          totalScore: 6.5,
          essayPhotoCount: 2,
          tabSwitchCount: 0,
          hasTeacherComment: false,
        },
        {
          attemptId: "a2",
          examId: "exam1",
          status: "WAITING_ESSAY",
          student: { id: "s2", fullName: "Trần Bình", phone: null, schoolGrade: "12" },
          classGroup: null,
          startedAt: "2026-11-30T01:00:00.000Z",
          submittedAt: "2026-11-30T01:35:00.000Z",
          autoScore: 7,
          essayScore: null,
          totalScore: 7,
          essayPhotoCount: 1,
          tabSwitchCount: 1,
          hasTeacherComment: false,
        },
      ];

      const updated: TeacherSubmissionDetailClientDto = {
        attemptId: "a1",
        examId: "exam1",
        examTitle: "Đề kiểm tra",
        status: "GRADED",
        student: list[0]!.student,
        classGroup: list[0]!.classGroup,
        startedAt: list[0]!.startedAt,
        submittedAt: list[0]!.submittedAt,
        mcqLockedAt: null,
        autoScore: 6.5,
        maxAutoScore: 7,
        essayScore: 2.5,
        maxEssayScore: 3,
        totalScore: 9,
        totalMaxScore: 10,
        tabSwitchCount: 0,
        hasPart4: true,
        part4Questions: [{ questionNumber: 1, maxScore: 3 }],
        essayScores: { "1": 2.5 },
        teacherComment: "  Làm tốt  ",
        essayPhotoKeys: [],
        essayPhotoUrls: [],
      };

      const next = applyOptimisticSubmissionGrade(list, updated);
      expect(next[0]!.status).toBe("GRADED");
      expect(next[0]!.essayScore).toBe(2.5);
      expect(next[0]!.totalScore).toBe(9);
      expect(next[0]!.hasTeacherComment).toBe(true);
      expect(next[1]).toEqual(list[1]);
      expect(findNextWaitingAttemptId(next, "a1")).toBe("a2");
    });

    it("updates waitingEssay and graded counts accurately based on previous status", () => {
      expect(
        applyOptimisticGradingCounts(
          { waitingEssay: 2, graded: 1, total: 3 },
          "WAITING_ESSAY"
        )
      ).toEqual({ waitingEssay: 1, graded: 2, total: 3 });

      expect(
        applyOptimisticGradingCounts(
          { waitingEssay: 0, graded: 3, total: 3 },
          "GRADED"
        )
      ).toEqual({ waitingEssay: 0, graded: 3, total: 3 });

      expect(
        applyOptimisticGradingCounts(
          { waitingEssay: 0, graded: 1, total: 2 },
          "SUBMITTED"
        )
      ).toEqual({ waitingEssay: 0, graded: 2, total: 2 });
    });
  });
});
