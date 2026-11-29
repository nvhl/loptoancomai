import { describe, expect, it } from "vitest";
import {
  gradeExamObjectiveAnswers,
  gradePart2Question,
  isShortAnswerMatch,
  normalizeShortAnswerText,
} from "@/modules/exams/grading";
import type { ExamAnswerKey, ExamQuestionsSchema } from "@/modules/exams/schema";

describe("GDPT 2018 objective grading engine", () => {
  describe("normalizeShortAnswerText", () => {
    it("normalizes Vietnamese/English decimal formats and strips redundant signs/zeros", () => {
      expect(normalizeShortAnswerText("-2,5")).toBe("-2.5");
      expect(normalizeShortAnswerText("-2.5")).toBe("-2.5");
      expect(normalizeShortAnswerText("-2.50")).toBe("-2.5");
      expect(normalizeShortAnswerText("  -2.50  ")).toBe("-2.5");
      expect(normalizeShortAnswerText("0,5")).toBe("0.5");
      expect(normalizeShortAnswerText("0.50")).toBe("0.5");
      expect(normalizeShortAnswerText(".5")).toBe("0.5");
      expect(normalizeShortAnswerText(",5")).toBe("0.5");
      expect(normalizeShortAnswerText("+0012,300")).toBe("12.3");
      expect(normalizeShortAnswerText("-0.0")).toBe("0");
      expect(normalizeShortAnswerText("-0")).toBe("0");
      expect(normalizeShortAnswerText("-0.50")).toBe("-0.5");
      expect(normalizeShortAnswerText("+0")).toBe("0");
      expect(normalizeShortAnswerText("000")).toBe("0");
      expect(normalizeShortAnswerText("100")).toBe("100");
      expect(normalizeShortAnswerText("12.")).toBe("12");
    });

    it("preserves fractions and plain text in lowercase with collapsed whitespace", () => {
      expect(normalizeShortAnswerText("1/2")).toBe("1/2");
      expect(normalizeShortAnswerText("  1/2  ")).toBe("1/2");
      expect(normalizeShortAnswerText("  Chiều   Rộng  ")).toBe("chiều rộng");
      expect(normalizeShortAnswerText("ABC")).toBe("abc");
    });
  });

  describe("isShortAnswerMatch (Review Focus #1)", () => {
    it("matches equivalent decimal representations and alternative accepted variants", () => {
      expect(isShortAnswerMatch("-2.5", ["-2,5"])).toBe(true);
      expect(isShortAnswerMatch("-2,5", ["-2,5"])).toBe(true);
      expect(isShortAnswerMatch(" -2.50 ", ["-2,5"])).toBe(true);
      expect(isShortAnswerMatch("-2.51", ["-2,5"])).toBe(false);

      expect(isShortAnswerMatch("0,5", ["0.5", "1/2"])).toBe(true);
      expect(isShortAnswerMatch("0.50", ["0.5", "1/2"])).toBe(true);
      expect(isShortAnswerMatch("1/2", ["0.5", "1/2"])).toBe(true);
      expect(isShortAnswerMatch("1/3", ["0.5", "1/2"])).toBe(false);
    });

    it("matches text answers case-insensitively with normalized whitespace", () => {
      expect(isShortAnswerMatch("  HÀ   NỘI ", ["Hà Nội"])).toBe(true);
    });

    it("rejects null, undefined, empty/whitespace-only strings, and inputs > 30 characters", () => {
      expect(isShortAnswerMatch(null, ["1"])).toBe(false);
      expect(isShortAnswerMatch(undefined, ["1"])).toBe(false);
      expect(isShortAnswerMatch("", ["1"])).toBe(false);
      expect(isShortAnswerMatch("   \t\n ", ["1"])).toBe(false);

      const exact30 = "1".repeat(30);
      const over30 = "1".repeat(31);
      expect(isShortAnswerMatch(exact30, [exact30])).toBe(true);
      expect(isShortAnswerMatch(`  ${exact30}  `, [exact30])).toBe(true);
      expect(isShortAnswerMatch(over30, [over30])).toBe(false);
    });
  });

  describe("gradePart2Question", () => {
    it("applies GDPT 2018 progressive scoring for 0..4 correct sub-items (M = 1.0 and M = 2.0)", () => {
      const expected: [boolean, boolean, boolean, boolean] = [
        true,
        false,
        true,
        false,
      ];

      expect(
        gradePart2Question(
          [false, true, false, true],
          expected,
          1.0,
          "PROGRESSIVE_2018"
        )
      ).toEqual({
        score: 0,
        correctCount: 0,
        itemCorrect: [false, false, false, false],
      });

      expect(
        gradePart2Question(
          [true, true, false, true],
          expected,
          1.0,
          "PROGRESSIVE_2018"
        )
      ).toEqual({
        score: 0.1,
        correctCount: 1,
        itemCorrect: [true, false, false, false],
      });

      expect(
        gradePart2Question(
          [true, false, false, true],
          expected,
          1.0,
          "PROGRESSIVE_2018"
        )
      ).toEqual({
        score: 0.25,
        correctCount: 2,
        itemCorrect: [true, true, false, false],
      });

      expect(
        gradePart2Question(
          [true, false, true, true],
          expected,
          1.0,
          "PROGRESSIVE_2018"
        )
      ).toEqual({
        score: 0.5,
        correctCount: 3,
        itemCorrect: [true, true, true, false],
      });

      expect(
        gradePart2Question(
          [true, false, true, false],
          expected,
          1.0,
          "PROGRESSIVE_2018"
        )
      ).toEqual({
        score: 1.0,
        correctCount: 4,
        itemCorrect: [true, true, true, true],
      });

      expect(
        gradePart2Question(
          [true, false, true, true],
          expected,
          2.0,
          "PROGRESSIVE_2018"
        ).score
      ).toBe(1.0);
    });

    it("never treats null or undefined sub-items as false (Review Focus #2)", () => {
      const expected: [boolean, boolean, boolean, boolean] = [
        false,
        true,
        false,
        true,
      ];

      const result = gradePart2Question(
        [null, true, false, true],
        expected,
        1.0,
        "PROGRESSIVE_2018"
      );

      expect(result).toEqual({
        score: 0.5,
        correctCount: 3,
        itemCorrect: [false, true, true, true],
      });

      expect(
        gradePart2Question(undefined, expected, 1.0, "PROGRESSIVE_2018")
      ).toEqual({
        score: 0,
        correctCount: 0,
        itemCorrect: [false, false, false, false],
      });
    });

    it("applies EQUAL_SPLIT scoring (0.25 * M per correct sub-item)", () => {
      const expected: [boolean, boolean, boolean, boolean] = [
        true,
        false,
        true,
        false,
      ];

      expect(
        gradePart2Question([false, true, false, true], expected, 1.0, "EQUAL_SPLIT")
          .score
      ).toBe(0);
      expect(
        gradePart2Question([true, true, false, true], expected, 1.0, "EQUAL_SPLIT")
          .score
      ).toBe(0.25);
      expect(
        gradePart2Question([true, false, false, true], expected, 1.0, "EQUAL_SPLIT")
          .score
      ).toBe(0.5);
      expect(
        gradePart2Question([true, false, true, true], expected, 1.0, "EQUAL_SPLIT")
          .score
      ).toBe(0.75);
      expect(
        gradePart2Question([true, false, true, false], expected, 1.0, "EQUAL_SPLIT")
          .score
      ).toBe(1.0);
      expect(
        gradePart2Question([true, false, true, true], expected, 2.0, "EQUAL_SPLIT")
          .score
      ).toBe(1.5);
    });
  });

  describe("gradeExamObjectiveAnswers", () => {
    it("grades Part I-III accurately and sums standard 12*0.25 + 4*1.0 + 6*0.5 = 10.0 cleanly", () => {
      const questionsSchema: ExamQuestionsSchema = {
        part1: Array.from({ length: 12 }, (_, idx) => ({
          questionNumber: idx + 1,
          maxScore: 0.25,
        })),
        part2: Array.from({ length: 4 }, (_, idx) => ({
          questionNumber: idx + 1,
          maxScore: 1.0,
        })),
        part3: Array.from({ length: 6 }, (_, idx) => ({
          questionNumber: idx + 1,
          maxScore: 0.5,
        })),
        part4: [{ questionNumber: 1, maxScore: 2.0, title: "Tự luận" }],
      };

      const answerKey: ExamAnswerKey = {
        part1: Object.fromEntries(
          Array.from({ length: 12 }, (_, idx) => [String(idx + 1), "A" as const])
        ),
        part2: Object.fromEntries(
          Array.from({ length: 4 }, (_, idx) => [
            String(idx + 1),
            [true, false, true, false] as [boolean, boolean, boolean, boolean],
          ])
        ),
        part3: Object.fromEntries(
          Array.from({ length: 6 }, (_, idx) => [String(idx + 1), ["-2,5"]])
        ),
      };

      // Perfect objective score
      const perfectStudentAnswers = {
        part1: Object.fromEntries(
          Array.from({ length: 12 }, (_, idx) => [String(idx + 1), "A" as const])
        ),
        part2: Object.fromEntries(
          Array.from({ length: 4 }, (_, idx) => [
            String(idx + 1),
            [true, false, true, false] as [
              boolean | null,
              boolean | null,
              boolean | null,
              boolean | null,
            ],
          ])
        ),
        part3: Object.fromEntries(
          Array.from({ length: 6 }, (_, idx) => [String(idx + 1), " -2.50 "])
        ),
      };

      const perfectResult = gradeExamObjectiveAnswers({
        questionsSchema,
        answerKey,
        studentAnswers: perfectStudentAnswers,
        trueFalseScoringMode: "PROGRESSIVE_2018",
      });

      expect(perfectResult.part1Score).toBe(3);
      expect(perfectResult.part2Score).toBe(4);
      expect(perfectResult.part3Score).toBe(3);
      expect(perfectResult.autoScore).toBe(10);
      expect(perfectResult.maxAutoScore).toBe(10);
      expect(perfectResult.maxEssayScore).toBe(2);
      expect(perfectResult.itemResults).toHaveLength(22);
      expect(perfectResult.itemResults.every((item) => item.isCorrect)).toBe(
        true
      );
    });

    it("grades partial, wrong, and unanswered items without IEEE-754 float drift", () => {
      const questionsSchema: ExamQuestionsSchema = {
        part1: [
          { questionNumber: 1, maxScore: 0.1 },
          { questionNumber: 2, maxScore: 0.2 },
          { questionNumber: 3, maxScore: 0.25 },
        ],
        part2: [
          { questionNumber: 1, maxScore: 1.0 },
        ],
        part3: [
          { questionNumber: 1, maxScore: 0.3 },
          { questionNumber: 2, maxScore: 0.5 },
        ],
        part4: [],
      };

      const answerKey: ExamAnswerKey = {
        part1: { "1": "A", "2": "B", "3": "C" },
        part2: { "1": [false, true, false, true] },
        part3: { "1": ["0.5", "1/2"], "2": ["100"] },
      };

      const result = gradeExamObjectiveAnswers({
        questionsSchema,
        answerKey,
        studentAnswers: {
          part1: { "1": "A", "2": "D", "3": null },
          part2: { "1": [null, true, false, true] },
          part3: { "1": "0,50", "2": null },
        },
        trueFalseScoringMode: "PROGRESSIVE_2018",
      });

      expect(result.part1Score).toBe(0.1);
      expect(result.part2Score).toBe(0.5);
      expect(result.part3Score).toBe(0.3);
      expect(result.autoScore).toBe(0.9);
      expect(result.maxAutoScore).toBe(2.35);
      expect(result.maxEssayScore).toBe(0);
      expect(result.itemResults).toEqual([
        {
          part: 1,
          questionNumber: 1,
          score: 0.1,
          maxScore: 0.1,
          isCorrect: true,
        },
        {
          part: 1,
          questionNumber: 2,
          score: 0,
          maxScore: 0.2,
          isCorrect: false,
        },
        {
          part: 1,
          questionNumber: 3,
          score: 0,
          maxScore: 0.25,
          isCorrect: false,
        },
        {
          part: 2,
          questionNumber: 1,
          score: 0.5,
          maxScore: 1,
          isCorrect: false,
          correctSubCount: 3,
        },
        {
          part: 3,
          questionNumber: 1,
          score: 0.3,
          maxScore: 0.3,
          isCorrect: true,
        },
        {
          part: 3,
          questionNumber: 2,
          score: 0,
          maxScore: 0.5,
          isCorrect: false,
        },
      ]);
    });
  });
});
