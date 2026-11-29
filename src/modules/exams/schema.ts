import { z } from "zod";
import { ExamValidationError } from "./domain-errors";

export const MAX_SHORT_ANSWER_LENGTH = 30;
export const MAX_QUESTION_NUMBER = 500;
export const MAX_QUESTION_SCORE = 100;

export type Part1Choice = "A" | "B" | "C" | "D";

export type TrueFalseQuad = [boolean, boolean, boolean, boolean];

export interface ExamPartQuestion {
  questionNumber: number;
  maxScore: number;
}

export interface ExamPart4Question {
  questionNumber: number;
  maxScore: number;
  title?: string;
}

export interface ExamQuestionsSchema {
  part1: ExamPartQuestion[];
  part2: ExamPartQuestion[];
  part3: ExamPartQuestion[];
  part4: ExamPart4Question[];
}

export interface ExamAnswerKey {
  part1: Record<string, Part1Choice>;
  part2: Record<string, TrueFalseQuad>;
  part3: Record<string, string[]>;
}

export interface StudentAnswersPayload {
  part1?: Record<string, Part1Choice | null>;
  part2?: Record<
    string,
    [boolean | null, boolean | null, boolean | null, boolean | null]
  >;
  part3?: Record<string, string | null>;
}

const part1ChoiceSchema = z.enum(["A", "B", "C", "D"]);

const trueFalseQuadSchema = z.tuple([
  z.boolean(),
  z.boolean(),
  z.boolean(),
  z.boolean(),
]);

const examPartQuestionSchema = z.object({
  questionNumber: z
    .number({ message: "Số thứ tự câu hỏi phải là số nguyên dương." })
    .int("Số thứ tự câu hỏi phải là số nguyên dương.")
    .min(1, "Số thứ tự câu hỏi phải từ 1 đến 500.")
    .max(MAX_QUESTION_NUMBER, "Số thứ tự câu hỏi phải từ 1 đến 500."),
  maxScore: z
    .number({ message: "Điểm tối đa của câu hỏi phải là số hợp lệ." })
    .finite("Điểm tối đa của câu hỏi phải là số hợp lệ.")
    .gt(0, "Điểm tối đa của câu hỏi phải lớn hơn 0.")
    .lte(MAX_QUESTION_SCORE, "Điểm tối đa của mỗi câu không vượt quá 100."),
});

const examPart4QuestionSchema = examPartQuestionSchema.extend({
  title: z.string().trim().max(200, "Tiêu đề câu tự luận tối đa 200 ký tự.").optional(),
});

const examQuestionsSchemaValidator = z.object({
  part1: z.array(examPartQuestionSchema),
  part2: z.array(examPartQuestionSchema),
  part3: z.array(examPartQuestionSchema),
  part4: z.array(examPart4QuestionSchema),
});

const examAnswerKeyValidator = z.object({
  part1: z.record(z.string(), part1ChoiceSchema),
  part2: z.record(z.string(), trueFalseQuadSchema),
  part3: z.record(
    z.string(),
    z
      .array(z.string({ message: "Đáp án trả lời ngắn phải là chuỗi ký tự." }))
      .min(1, "Mỗi câu trả lời ngắn cần ít nhất 1 đáp án đúng.")
  ),
});

export const studentAnswersPayloadSchema: z.ZodType<StudentAnswersPayload> =
  z.object({
    part1: z.record(z.string(), part1ChoiceSchema.nullable()).optional(),
    part2: z
      .record(
        z.string(),
        z.tuple([
          z.boolean().nullable(),
          z.boolean().nullable(),
          z.boolean().nullable(),
          z.boolean().nullable(),
        ])
      )
      .optional(),
    part3: z.record(z.string(), z.string().nullable()).optional(),
  });

/**
 * Round a floating-point score to 4 decimal places and normalize -0 to 0.
 */
export function roundScore(value: number): number {
  const rounded = Math.round(value * 10000) / 10000;
  return rounded === 0 ? 0 : rounded;
}

/**
 * Return true if the exam contains at least one Part IV (essay) question.
 */
export function hasPart4Questions(questionsSchema: ExamQuestionsSchema): boolean {
  return questionsSchema.part4.length > 0;
}

/**
 * Compute the total maximum score across all parts rounded to 4 decimal places.
 */
export function computeTotalMaxScore(
  questionsSchema: ExamQuestionsSchema
): number {
  let sum = 0;
  for (const part of [
    questionsSchema.part1,
    questionsSchema.part2,
    questionsSchema.part3,
    questionsSchema.part4,
  ]) {
    for (const q of part) {
      sum += q.maxScore;
    }
  }
  return roundScore(sum);
}

function collectPartQuestionNumbers(
  questions: ExamPartQuestion[],
  partLabel: string
): Set<string> {
  const seen = new Set<string>();
  for (const q of questions) {
    const key = String(q.questionNumber);
    if (seen.has(key)) {
      throw new ExamValidationError(
        `${partLabel} có số câu bị trùng lặp: câu ${q.questionNumber}.`,
        "DUPLICATE_QUESTION_NUMBER"
      );
    }
    seen.add(key);
  }
  return seen;
}

function assertExactKeyParity(
  expectedKeys: Set<string>,
  actualRecord: Record<string, unknown>,
  partLabel: string
): void {
  for (const key of expectedKeys) {
    if (!Object.prototype.hasOwnProperty.call(actualRecord, key)) {
      throw new ExamValidationError(
        `${partLabel} thiếu đáp án cho câu ${key}.`,
        "MISSING_ANSWER_KEY"
      );
    }
  }
  for (const key of Object.keys(actualRecord)) {
    if (!expectedKeys.has(key)) {
      throw new ExamValidationError(
        `${partLabel} có đáp án thừa cho câu ${key} không nằm trong cấu trúc đề.`,
        "EXTRA_ANSWER_KEY"
      );
    }
  }
}

/**
 * Validate exam question schema and answer key consistency across Parts I–IV.
 */
export function validateExamQuestionsAndKey(
  rawQuestionsSchema: unknown,
  rawAnswerKey: unknown
): {
  questionsSchema: ExamQuestionsSchema;
  answerKey: ExamAnswerKey;
  totalMaxScore: number;
  hasPart4: boolean;
} {
  const parsedQuestions =
    examQuestionsSchemaValidator.safeParse(rawQuestionsSchema);
  if (!parsedQuestions.success) {
    throw new ExamValidationError(
      parsedQuestions.error.issues[0]?.message ??
        "Cấu trúc câu hỏi đề thi không hợp lệ."
    );
  }

  const parsedKey = examAnswerKeyValidator.safeParse(rawAnswerKey);
  if (!parsedKey.success) {
    throw new ExamValidationError(
      parsedKey.error.issues[0]?.message ?? "Đáp án đề thi không hợp lệ."
    );
  }

  const questionsSchema: ExamQuestionsSchema = {
    part1: parsedQuestions.data.part1,
    part2: parsedQuestions.data.part2,
    part3: parsedQuestions.data.part3,
    part4: parsedQuestions.data.part4.map((q) =>
      q.title && q.title.length > 0
        ? { questionNumber: q.questionNumber, maxScore: q.maxScore, title: q.title }
        : { questionNumber: q.questionNumber, maxScore: q.maxScore }
    ),
  };

  const totalQuestions =
    questionsSchema.part1.length +
    questionsSchema.part2.length +
    questionsSchema.part3.length +
    questionsSchema.part4.length;
  if (totalQuestions < 1) {
    throw new ExamValidationError(
      "Đề thi phải có ít nhất 1 câu hỏi.",
      "EMPTY_EXAM_QUESTIONS"
    );
  }

  const part1Keys = collectPartQuestionNumbers(questionsSchema.part1, "Phần I");
  const part2Keys = collectPartQuestionNumbers(
    questionsSchema.part2,
    "Phần II"
  );
  const part3Keys = collectPartQuestionNumbers(
    questionsSchema.part3,
    "Phần III"
  );
  collectPartQuestionNumbers(questionsSchema.part4, "Phần IV");

  assertExactKeyParity(part1Keys, parsedKey.data.part1, "Phần I");
  assertExactKeyParity(part2Keys, parsedKey.data.part2, "Phần II");
  assertExactKeyParity(part3Keys, parsedKey.data.part3, "Phần III");

  const normalizedPart3: Record<string, string[]> = {};
  for (const [key, variants] of Object.entries(parsedKey.data.part3)) {
    const trimmedVariants = variants.map((v) => v.trim());
    for (const variant of trimmedVariants) {
      if (variant.length === 0) {
        throw new ExamValidationError(
          `Phần III câu ${key} chứa đáp án rỗng.`,
          "EMPTY_SHORT_ANSWER"
        );
      }
      if (variant.length > MAX_SHORT_ANSWER_LENGTH) {
        throw new ExamValidationError(
          `Phần III câu ${key} có phương án vượt quá ${MAX_SHORT_ANSWER_LENGTH} ký tự.`,
          "SHORT_ANSWER_TOO_LONG"
        );
      }
    }
    normalizedPart3[key] = trimmedVariants;
  }

  const answerKey: ExamAnswerKey = {
    part1: parsedKey.data.part1,
    part2: parsedKey.data.part2,
    part3: normalizedPart3,
  };

  return {
    questionsSchema,
    answerKey,
    totalMaxScore: computeTotalMaxScore(questionsSchema),
    hasPart4: hasPart4Questions(questionsSchema),
  };
}
