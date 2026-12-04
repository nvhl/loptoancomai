import { describe, expect, it } from "vitest";
import { ExamValidationError } from "@/modules/exams/domain-errors";
import {
  parsePart1AnswerText,
  parsePart2AnswerText,
  parsePart3AnswerText,
} from "@/modules/exams/parser";
import {
  MAX_SHORT_ANSWER_LENGTH,
  computeTotalMaxScore,
  hasPart4Questions,
  roundScore,
  studentAnswersPayloadSchema,
  validateExamQuestionsAndKey,
} from "@/modules/exams/schema";

describe("Exam 3-part regex answer parser", () => {
  describe("parsePart1AnswerText", () => {
    it("parses compact, punctuated, and Vietnamese Câu formats into uppercase choices", () => {
      const result = parsePart1AnswerText("1A 2c\n3. B 4) d\nCâu 5: A");
      expect(result).toEqual({
        "1": "A",
        "2": "C",
        "3": "B",
        "4": "D",
        "5": "A",
      });
    });

    it("parses dash, colon, comma, and semicolon separated entries", () => {
      const result = parsePart1AnswerText("1-A, 2:B; 3 - D\ncâu 4 - c");
      expect(result).toEqual({
        "1": "A",
        "2": "B",
        "3": "D",
        "4": "C",
      });
    });

    it("rejects empty input", () => {
      expect(() => parsePart1AnswerText("")).toThrow(ExamValidationError);
      expect(() => parsePart1AnswerText("   \n\t  ")).toThrow(
        ExamValidationError
      );
    });

    it("rejects duplicate question numbers", () => {
      expect(() => parsePart1AnswerText("1A 1B")).toThrow(ExamValidationError);
      expect(() => parsePart1AnswerText("Câu 2: A\n2. C")).toThrow(
        ExamValidationError
      );
    });

    it("parses entries with trailing periods such as '1. A. 2. B.' while rejecting '1A.abc'", () => {
      expect(parsePart1AnswerText("1. A. 2. B.")).toEqual({
        "1": "A",
        "2": "B",
      });
      expect(parsePart1AnswerText("1. A.; 2. B.")).toEqual({
        "1": "A",
        "2": "B",
      });
      expect(parsePart1AnswerText("Câu 1: A. Câu 2: D.")).toEqual({
        "1": "A",
        "2": "D",
      });

      expect(() => parsePart1AnswerText("1A.abc")).toThrow(ExamValidationError);
      expect(() => parsePart1AnswerText("1. A.. 2. B.")).toThrow(
        ExamValidationError
      );
    });

    it("rejects choices outside A-D and leftover unparsed tokens", () => {
      expect(() => parsePart1AnswerText("1E")).toThrow(ExamValidationError);
      expect(() => parsePart1AnswerText("1A 2E")).toThrow(ExamValidationError);
      expect(() => parsePart1AnswerText("1A abc")).toThrow(ExamValidationError);
      expect(() => parsePart1AnswerText("1A 2")).toThrow(ExamValidationError);
      expect(() => parsePart1AnswerText("0A")).toThrow(ExamValidationError);
    });
  });

  describe("parsePart2AnswerText", () => {
    it("parses ĐSĐĐ / SĐSĐ, dash-separated, sub-labeled a) b) c) d), and TFTT formats", () => {
      expect(parsePart2AnswerText("1: ĐSĐĐ; 2: SĐSĐ")).toEqual({
        "1": [true, false, true, true],
        "2": [false, true, false, true],
      });

      expect(parsePart2AnswerText("Câu 1: Đ-S-Đ-Đ")).toEqual({
        "1": [true, false, true, true],
      });

      expect(parsePart2AnswerText("1. a) Đ b) S c) Đ d) Đ")).toEqual({
        "1": [true, false, true, true],
      });

      expect(parsePart2AnswerText("Câu 3: a) Đ b) S c) Đ d) S")).toEqual({
        "3": [true, false, true, false],
      });

      expect(parsePart2AnswerText("4 TFTT")).toEqual({
        "4": [true, false, true, true],
      });
    });

    it("maps Đ/đ/D/d/T/t to true and S/s/F/f to false without confusing label d) for answer d", () => {
      expect(
        parsePart2AnswerText("1. a) d b) s c) t d) f\n2: a) S b) D c) F d) Đ")
      ).toEqual({
        "1": [true, false, true, false],
        "2": [false, true, false, true],
      });
    });

    it("rejects empty input, wrong item counts, duplicates, and invalid tokens", () => {
      expect(() => parsePart2AnswerText("")).toThrow(ExamValidationError);
      expect(() => parsePart2AnswerText("1: ĐSĐ")).toThrow(
        ExamValidationError
      );
      expect(() => parsePart2AnswerText("1: ĐSĐĐS")).toThrow(
        ExamValidationError
      );
      expect(() =>
        parsePart2AnswerText("1. a) Đ b) S c) Đ")
      ).toThrow(ExamValidationError);
      expect(() => parsePart2AnswerText("1: ĐSĐĐ; 1: SĐSĐ")).toThrow(
        ExamValidationError
      );
      expect(() => parsePart2AnswerText("1: ĐSĐX")).toThrow(
        ExamValidationError
      );
    });
  });

  describe("parsePart3AnswerText (Review Focus #1)", () => {
    it("parses newline-separated questions with semicolon-separated accepted variants", () => {
      const result = parsePart3AnswerText(
        "1: -2,5\n2: 0.5; 1/2\r\nCâu 3: 1200\n4)  10 ; 10.0 "
      );
      expect(result).toEqual({
        "1": ["-2,5"],
        "2": ["0.5", "1/2"],
        "3": ["1200"],
        "4": ["10", "10.0"],
      });
    });

    it("allows variants up to MAX_SHORT_ANSWER_LENGTH (30) characters", () => {
      const exact30 = "123456789012345678901234567890";
      expect(exact30).toHaveLength(MAX_SHORT_ANSWER_LENGTH);
      expect(parsePart3AnswerText(`1: ${exact30}`)).toEqual({
        "1": [exact30],
      });
    });

    it("rejects empty input, missing/empty variants, duplicates, and variants > 30 characters", () => {
      expect(() => parsePart3AnswerText("")).toThrow(ExamValidationError);
      expect(() => parsePart3AnswerText("   \n  ")).toThrow(
        ExamValidationError
      );
      expect(() => parsePart3AnswerText("1:")).toThrow(ExamValidationError);
      expect(() => parsePart3AnswerText("1:   ")).toThrow(ExamValidationError);
      expect(() => parsePart3AnswerText("1: 0.5;")).toThrow(
        ExamValidationError
      );
      expect(() => parsePart3AnswerText("1: ; 0.5")).toThrow(
        ExamValidationError
      );
      expect(() => parsePart3AnswerText("1: 5\n1: 6")).toThrow(
        ExamValidationError
      );

      const over30 = "1234567890123456789012345678901";
      expect(over30.length).toBe(31);
      expect(() => parsePart3AnswerText(`1: ${over30}`)).toThrow(
        ExamValidationError
      );
      expect(() => parsePart3AnswerText("không hợp lệ")).toThrow(
        ExamValidationError
      );
    });
  });
});

describe("Exam JSON schemas & validation helpers", () => {
  it("rounds scores cleanly to 4 decimal places and normalizes -0", () => {
    expect(roundScore(0.1 + 0.2)).toBe(0.3);
    expect(Object.is(roundScore(-0), 0)).toBe(true);
    expect(roundScore(1.23456)).toBe(1.2346);
  });

  it("computes exact totalMaxScore without IEEE-754 drift and detects Part 4", () => {
    const questions = {
      part1: [
        { questionNumber: 1, maxScore: 0.1 },
        { questionNumber: 2, maxScore: 0.2 },
      ],
      part2: [{ questionNumber: 1, maxScore: 0.7 }],
      part3: [{ questionNumber: 1, maxScore: 0.3 }],
      part4: [{ questionNumber: 1, maxScore: 2, title: "Chứng minh" }],
    };
    const answerKey = {
      part1: { "1": "A", "2": "B" },
      part2: { "1": [true, false, true, false] },
      part3: { "1": ["42"] },
    };

    const validated = validateExamQuestionsAndKey(questions, answerKey);
    expect(validated.totalMaxScore).toBe(3.3);
    expect(validated.hasPart4).toBe(true);
    expect(computeTotalMaxScore(validated.questionsSchema)).toBe(3.3);
    expect(hasPart4Questions(validated.questionsSchema)).toBe(true);
  });

  it("rejects empty exams, invalid scores/numbers, duplicate question numbers, and key mismatches", () => {
    // 0 questions total
    expect(() =>
      validateExamQuestionsAndKey(
        { part1: [], part2: [], part3: [], part4: [] },
        { part1: {}, part2: {}, part3: {} }
      )
    ).toThrow(ExamValidationError);

    // Missing answer key for Part I question
    expect(() =>
      validateExamQuestionsAndKey(
        {
          part1: [{ questionNumber: 1, maxScore: 0.25 }],
          part2: [],
          part3: [],
          part4: [],
        },
        { part1: {}, part2: {}, part3: {} }
      )
    ).toThrow(ExamValidationError);

    // Extra answer key not in questionsSchema
    expect(() =>
      validateExamQuestionsAndKey(
        {
          part1: [{ questionNumber: 1, maxScore: 0.25 }],
          part2: [],
          part3: [],
          part4: [],
        },
        { part1: { "1": "A", "2": "B" }, part2: {}, part3: {} }
      )
    ).toThrow(ExamValidationError);

    // Duplicate questionNumber within a part
    expect(() =>
      validateExamQuestionsAndKey(
        {
          part1: [
            { questionNumber: 1, maxScore: 0.25 },
            { questionNumber: 1, maxScore: 0.25 },
          ],
          part2: [],
          part3: [],
          part4: [],
        },
        { part1: { "1": "A" }, part2: {}, part3: {} }
      )
    ).toThrow(ExamValidationError);

    // maxScore <= 0 or > 100
    expect(() =>
      validateExamQuestionsAndKey(
        {
          part1: [{ questionNumber: 1, maxScore: 0 }],
          part2: [],
          part3: [],
          part4: [],
        },
        { part1: { "1": "A" }, part2: {}, part3: {} }
      )
    ).toThrow(ExamValidationError);
    expect(() =>
      validateExamQuestionsAndKey(
        {
          part1: [{ questionNumber: 1, maxScore: 100.1 }],
          part2: [],
          part3: [],
          part4: [],
        },
        { part1: { "1": "A" }, part2: {}, part3: {} }
      )
    ).toThrow(ExamValidationError);

    // Part III variant > 30 chars
    expect(() =>
      validateExamQuestionsAndKey(
        {
          part1: [],
          part2: [],
          part3: [{ questionNumber: 1, maxScore: 0.5 }],
          part4: [],
        },
        {
          part1: {},
          part2: {},
          part3: { "1": ["a".repeat(31)] },
        }
      )
    ).toThrow(ExamValidationError);
  });

  it("validates partial student answers payload", () => {
    const parsed = studentAnswersPayloadSchema.parse({
      part1: { "1": "A", "2": null },
      part2: { "1": [true, null, false, true] },
      part3: { "1": "0.5", "2": null },
    });
    expect(parsed.part1?.["1"]).toBe("A");
    expect(parsed.part2?.["1"]).toEqual([true, null, false, true]);
  });
});
