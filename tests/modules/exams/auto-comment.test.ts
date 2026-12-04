import { describe, expect, it } from "vitest";
import { AttemptStatus, TrueFalseScoringMode } from "@prisma/client";
import {
  computeExamPartBreakdown,
  generateExamAutoComment,
} from "@/modules/exams/auto-comment";
import { gradeExamObjectiveAnswers } from "@/modules/exams/grading";
import type { ExamAnswerKey, ExamQuestionsSchema } from "@/modules/exams/schema";

describe("exams/auto-comment", () => {
  const fullSchema: ExamQuestionsSchema = {
    part1: [
      { questionNumber: 1, maxScore: 0.5 },
      { questionNumber: 2, maxScore: 0.5 },
      { questionNumber: 3, maxScore: 0.5 },
      { questionNumber: 4, maxScore: 0.5 },
    ],
    part2: [
      { questionNumber: 1, maxScore: 1 },
      { questionNumber: 2, maxScore: 1 },
    ],
    part3: [
      { questionNumber: 1, maxScore: 1 },
      { questionNumber: 2, maxScore: 1 },
    ],
    part4: [{ questionNumber: 1, title: "Bài hình học", maxScore: 4 }],
  };

  const fullKey: ExamAnswerKey = {
    part1: { "1": "A", "2": "B", "3": "C", "4": "D" },
    part2: {
      "1": [true, false, true, false],
      "2": [true, true, false, false],
    },
    part3: { "1": ["5"], "2": ["12"] },
  };

  it("praises strong MCQ performance and calls out improvement over prior attempts", () => {
    const mcqOnlySchema: ExamQuestionsSchema = {
      ...fullSchema,
      part4: [],
    };
    const grading = gradeExamObjectiveAnswers({
      questionsSchema: mcqOnlySchema,
      answerKey: fullKey,
      studentAnswers: {
        part1: { "1": "A", "2": "B", "3": "C", "4": "D" },
        part2: {
          "1": [true, false, true, false],
          "2": [true, true, false, false],
        },
        part3: { "1": "5", "2": "12" },
      },
      trueFalseScoringMode: TrueFalseScoringMode.PROGRESSIVE_2018,
    });

    const breakdown = computeExamPartBreakdown({
      questionsSchema: mcqOnlySchema,
      grading,
      essayScore: null,
      totalMaxScore: 6,
    });

    expect(breakdown.part1).toEqual({ score: 2, maxScore: 2 });
    expect(breakdown.part2).toEqual({ score: 2, maxScore: 2 });
    expect(breakdown.part3).toEqual({ score: 2, maxScore: 2 });
    expect(breakdown.part4).toBeNull();

    const comment = generateExamAutoComment({
      status: AttemptStatus.GRADED,
      breakdown,
      previousAttempts: [
        { normalizedScore10: 6.2, part3Ratio: 0.4 },
        { normalizedScore10: 7.0, part3Ratio: 0.5 },
      ],
    });

    expect(comment).toContain("xuất sắc");
    expect(comment).toContain("tiến bộ rõ rệt");
    expect(comment).toContain("Trả lời ngắn (Phần III)");
  });

  it("pinpoints weak GDPT 2018 objective parts when scores are uneven", () => {
    const mcqOnlySchema: ExamQuestionsSchema = { ...fullSchema, part4: [] };
    const grading = gradeExamObjectiveAnswers({
      questionsSchema: mcqOnlySchema,
      answerKey: fullKey,
      studentAnswers: {
        part1: { "1": "A", "2": "B", "3": "C", "4": "D" },
        part2: {
          "1": [false, true, false, true],
          "2": [false, false, true, true],
        },
        part3: { "1": "99", "2": "99" },
      },
      trueFalseScoringMode: TrueFalseScoringMode.PROGRESSIVE_2018,
    });

    const breakdown = computeExamPartBreakdown({
      questionsSchema: mcqOnlySchema,
      grading,
      totalMaxScore: 6,
    });

    const comment = generateExamAutoComment({
      status: AttemptStatus.GRADED,
      breakdown,
    });

    expect(comment).toContain("Trắc nghiệm (Phần I) làm tốt");
    expect(comment).toContain("Đúng/Sai (Phần II)");
    expect(comment).toContain("Trả lời ngắn (Phần III)");
  });

  it("handles WAITING_ESSAY vs GRADED Part IV cleanly and stays safe on zero-question edge case", () => {
    const grading = gradeExamObjectiveAnswers({
      questionsSchema: fullSchema,
      answerKey: fullKey,
      studentAnswers: {
        part1: { "1": "A", "2": "B", "3": "C", "4": "D" },
        part2: { "1": [true, false, true, false] },
      },
      trueFalseScoringMode: TrueFalseScoringMode.PROGRESSIVE_2018,
    });

    const waitingBreakdown = computeExamPartBreakdown({
      questionsSchema: fullSchema,
      grading,
      essayScore: null,
      totalMaxScore: 10,
    });

    const waitingComment = generateExamAutoComment({
      status: AttemptStatus.WAITING_ESSAY,
      breakdown: waitingBreakdown,
      essayPhotoCount: 2,
    });

    expect(waitingComment).toContain("Phần I–III");
    expect(waitingComment).toContain("đã nộp 2 ảnh");
    expect(waitingComment).toContain("giáo viên");
    expect(waitingComment).not.toContain("cô");

    const waitingNoPhotoComment = generateExamAutoComment({
      status: AttemptStatus.WAITING_ESSAY,
      breakdown: waitingBreakdown,
      essayPhotoCount: 0,
    });
    expect(waitingNoPhotoComment).toContain("giáo viên");
    expect(waitingNoPhotoComment).not.toContain("cô");

    const gradedBreakdown = computeExamPartBreakdown({
      questionsSchema: fullSchema,
      grading,
      essayScore: 3.5,
      totalMaxScore: 10,
    });
    const gradedComment = generateExamAutoComment({
      status: AttemptStatus.GRADED,
      breakdown: gradedBreakdown,
    });
    expect(gradedComment).toContain("Tự luận (Phần IV)");

    // Zero-question / empty schema safety
    const emptySchema: ExamQuestionsSchema = {
      part1: [],
      part2: [],
      part3: [],
      part4: [],
    };
    const emptyGrading = gradeExamObjectiveAnswers({
      questionsSchema: emptySchema,
      answerKey: { part1: {}, part2: {}, part3: {} },
      studentAnswers: {},
      trueFalseScoringMode: TrueFalseScoringMode.PROGRESSIVE_2018,
    });
    const emptyBreakdown = computeExamPartBreakdown({
      questionsSchema: emptySchema,
      grading: emptyGrading,
      totalMaxScore: 0,
    });
    const fallbackComment = generateExamAutoComment({
      status: AttemptStatus.GRADED,
      breakdown: emptyBreakdown,
    });
    expect(typeof fallbackComment).toBe("string");
    expect(fallbackComment.length).toBeGreaterThan(0);
  });
});
