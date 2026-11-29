import type { TrueFalseScoringMode } from "@prisma/client";
import {
  MAX_SHORT_ANSWER_LENGTH,
  roundScore,
  type ExamAnswerKey,
  type ExamQuestionsSchema,
  type StudentAnswersPayload,
  type TrueFalseQuad,
} from "./schema";

const DECIMAL_NUMBER_REGEX = /^[+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+)$/;
const PROGRESSIVE_2018_MULTIPLIERS = [0, 0.1, 0.25, 0.5, 1.0] as const;

export interface ObjectiveGradingItemResult {
  part: 1 | 2 | 3;
  questionNumber: number;
  score: number;
  maxScore: number;
  isCorrect: boolean;
  correctSubCount?: number;
}

export interface ObjectiveGradingResult {
  autoScore: number;
  maxAutoScore: number;
  maxEssayScore: number;
  part1Score: number;
  part2Score: number;
  part3Score: number;
  itemResults: ObjectiveGradingItemResult[];
}

/**
 * Normalize a Part III short-answer string for canonical comparison.
 * Valid decimal strings (supporting `.` or `,`) are canonicalized without float loss;
 * all other inputs (fractions, words) have whitespace collapsed and are lowercased.
 */
export function normalizeShortAnswerText(raw: string): string {
  const cleaned = raw.trim().replace(/\s+/g, " ");
  if (!DECIMAL_NUMBER_REGEX.test(cleaned)) {
    return cleaned.toLowerCase();
  }

  let sign = "";
  let unsigned = cleaned;
  if (cleaned.startsWith("-") || cleaned.startsWith("+")) {
    sign = cleaned[0] === "-" ? "-" : "";
    unsigned = cleaned.slice(1);
  }

  const [rawInt = "", rawFrac = ""] = unsigned.replace(",", ".").split(".");
  const intPart = rawInt.replace(/^0+/, "") || "0";
  const fracPart = rawFrac.replace(/0+$/, "");

  if (intPart === "0" && fracPart === "") {
    return "0";
  }

  return fracPart.length > 0
    ? `${sign}${intPart}.${fracPart}`
    : `${sign}${intPart}`;
}

/**
 * Check whether a student's Part III answer matches any accepted answer variant.
 * Rejects null/undefined, blank strings, and trimmed strings exceeding MAX_SHORT_ANSWER_LENGTH.
 */
export function isShortAnswerMatch(
  studentRaw: string | null | undefined,
  acceptedAnswers: string[]
): boolean {
  if (typeof studentRaw !== "string") {
    return false;
  }

  const trimmed = studentRaw.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_SHORT_ANSWER_LENGTH) {
    return false;
  }

  const normalizedStudent = normalizeShortAnswerText(trimmed);
  return acceptedAnswers.some((variant) => {
    const trimmedVariant = variant.trim();
    if (trimmedVariant.length === 0) {
      return false;
    }
    return normalizeShortAnswerText(trimmedVariant) === normalizedStudent;
  });
}

/**
 * Grade a single Part II True/False question with 4 sub-items (a, b, c, d).
 * Null or undefined student sub-items always evaluate as incorrect (false).
 */
export function gradePart2Question(
  studentTuple: readonly (boolean | null | undefined)[] | undefined,
  expectedTuple: TrueFalseQuad,
  maxScore: number,
  mode: TrueFalseScoringMode
): {
  score: number;
  correctCount: number;
  itemCorrect: [boolean, boolean, boolean, boolean];
} {
  const itemCorrect: [boolean, boolean, boolean, boolean] = [
    false,
    false,
    false,
    false,
  ];
  let correctCount = 0;

  for (let i = 0; i < 4; i++) {
    const studentVal = studentTuple?.[i];
    const isItemCorrect =
      typeof studentVal === "boolean" && studentVal === expectedTuple[i];
    itemCorrect[i] = isItemCorrect;
    if (isItemCorrect) {
      correctCount += 1;
    }
  }

  const multiplier =
    mode === "EQUAL_SPLIT"
      ? correctCount * 0.25
      : (PROGRESSIVE_2018_MULTIPLIERS[correctCount] ?? 0);

  return {
    score: roundScore(maxScore * multiplier),
    correctCount,
    itemCorrect,
  };
}

/**
 * Grade all objective questions (Parts I–III) for an exam attempt and compute
 * per-part, total auto-graded, and Part IV essay maximum scores without float drift.
 */
export function gradeExamObjectiveAnswers(input: {
  questionsSchema: ExamQuestionsSchema;
  answerKey: ExamAnswerKey;
  studentAnswers: StudentAnswersPayload;
  trueFalseScoringMode: TrueFalseScoringMode;
}): ObjectiveGradingResult {
  const { questionsSchema, answerKey, studentAnswers, trueFalseScoringMode } =
    input;

  const itemResults: ObjectiveGradingItemResult[] = [];
  let part1Score = 0;
  let part2Score = 0;
  let part3Score = 0;
  let maxAutoScore = 0;

  for (const question of questionsSchema.part1) {
    const key = String(question.questionNumber);
    const maxScore = roundScore(question.maxScore);
    maxAutoScore = roundScore(maxAutoScore + maxScore);

    const expected = answerKey.part1[key];
    const studentChoice = studentAnswers.part1?.[key];
    const isCorrect =
      expected !== undefined &&
      studentChoice !== undefined &&
      studentChoice !== null &&
      studentChoice === expected;
    const score = isCorrect ? maxScore : 0;

    part1Score = roundScore(part1Score + score);
    itemResults.push({
      part: 1,
      questionNumber: question.questionNumber,
      score,
      maxScore,
      isCorrect,
    });
  }

  for (const question of questionsSchema.part2) {
    const key = String(question.questionNumber);
    const maxScore = roundScore(question.maxScore);
    maxAutoScore = roundScore(maxAutoScore + maxScore);

    const expectedTuple = answerKey.part2[key];
    const studentTuple = studentAnswers.part2?.[key];

    const graded = expectedTuple
      ? gradePart2Question(
          studentTuple,
          expectedTuple,
          maxScore,
          trueFalseScoringMode
        )
      : {
          score: 0,
          correctCount: 0,
          itemCorrect: [false, false, false, false] as [
            boolean,
            boolean,
            boolean,
            boolean,
          ],
        };

    part2Score = roundScore(part2Score + graded.score);
    itemResults.push({
      part: 2,
      questionNumber: question.questionNumber,
      score: graded.score,
      maxScore,
      isCorrect: graded.correctCount === 4,
      correctSubCount: graded.correctCount,
    });
  }

  for (const question of questionsSchema.part3) {
    const key = String(question.questionNumber);
    const maxScore = roundScore(question.maxScore);
    maxAutoScore = roundScore(maxAutoScore + maxScore);

    const acceptedAnswers = answerKey.part3[key] ?? [];
    const studentRaw = studentAnswers.part3?.[key];
    const isCorrect = isShortAnswerMatch(studentRaw, acceptedAnswers);
    const score = isCorrect ? maxScore : 0;

    part3Score = roundScore(part3Score + score);
    itemResults.push({
      part: 3,
      questionNumber: question.questionNumber,
      score,
      maxScore,
      isCorrect,
    });
  }

  let maxEssayScore = 0;
  for (const question of questionsSchema.part4) {
    maxEssayScore = roundScore(maxEssayScore + question.maxScore);
  }

  const autoScore = roundScore(part1Score + part2Score + part3Score);

  return {
    autoScore,
    maxAutoScore,
    maxEssayScore,
    part1Score,
    part2Score,
    part3Score,
    itemResults,
  };
}
