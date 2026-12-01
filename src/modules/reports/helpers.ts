import type {
  ExamAnswerKey,
  ExamQuestionsSchema,
  StudentAnswersPayload,
} from "@/modules/exams/schema";
import { gradeExamObjectiveAnswers } from "@/modules/exams/grading";
import type { TrueFalseScoringMode } from "@prisma/client";

const FORMULA_TRIGGER_REGEX = /^[\t\r\n ]*[=+\-@]|^[\t\r]/;

/**
 * Neutralize spreadsheet formula injection (CSV/Excel DDE & formula execution)
 * by prefixing a leading single quote when the cell starts with `=`, `+`, `-`, `@`, `\t`, or `\r`.
 */
export function sanitizeExcelCell(raw: string | null | undefined): string {
  if (raw === null || raw === undefined) return "";
  const str = String(raw);
  if (str.length === 0) return "";
  if (FORMULA_TRIGGER_REGEX.test(str)) {
    return `'${str}`;
  }
  return str;
}

export interface ScoreHistogramBin {
  label: string;
  min: number;
  max: number;
  count: number;
  percentage: number;
}

/**
 * Build an intuitive score distribution histogram (5 academic bands scaled to `maxScore`,
 * e.g. on a 10-point scale: 0–4, 4–6, 6–7.5, 7.5–9, 9–10).
 */
export function buildScoreHistogram(
  scores: readonly number[],
  maxScore: number
): ScoreHistogramBin[] {
  const safeMax = maxScore > 0 ? maxScore : 10;
  const bands: Array<{ label: string; min: number; max: number }> = [
    {
      label: `0 – ${(safeMax * 0.4).toFixed(1)}`,
      min: 0,
      max: safeMax * 0.4,
    },
    {
      label: `${(safeMax * 0.4).toFixed(1)} – ${(safeMax * 0.6).toFixed(1)}`,
      min: safeMax * 0.4,
      max: safeMax * 0.6,
    },
    {
      label: `${(safeMax * 0.6).toFixed(1)} – ${(safeMax * 0.75).toFixed(1)}`,
      min: safeMax * 0.6,
      max: safeMax * 0.75,
    },
    {
      label: `${(safeMax * 0.75).toFixed(1)} – ${(safeMax * 0.9).toFixed(1)}`,
      min: safeMax * 0.75,
      max: safeMax * 0.9,
    },
    {
      label: `${(safeMax * 0.9).toFixed(1)} – ${safeMax.toFixed(1)}`,
      min: safeMax * 0.9,
      max: safeMax + 0.0001,
    },
  ];

  const counts = bands.map(() => 0);
  for (const rawScore of scores) {
    if (!Number.isFinite(rawScore)) continue;
    const clamped = Math.max(0, Math.min(safeMax, rawScore));
    const idx = bands.findIndex((b, i) =>
      i === bands.length - 1
        ? clamped >= b.min && clamped <= b.max
        : clamped >= b.min && clamped < b.max
    );
    if (idx >= 0) counts[idx] += 1;
  }

  const total = scores.length;
  return bands.map((band, i) => ({
    label: band.label,
    min: band.min,
    max: i === bands.length - 1 ? safeMax : band.max,
    count: counts[i],
    percentage: total > 0 ? Math.round((counts[i] / total) * 1000) / 10 : 0,
  }));
}

export interface QuestionAccuracyStat {
  part: 1 | 2 | 3;
  questionNumber: number;
  label: string;
  correctCount: number;
  totalAttempts: number;
  accuracyPercent: number;
}

/**
 * Compute per-question objective accuracy across a set of submitted attempts.
 */
export function computeQuestionAccuracy(input: {
  questionsSchema: ExamQuestionsSchema;
  answerKey: ExamAnswerKey;
  trueFalseScoringMode: TrueFalseScoringMode;
  attemptsAnswers: readonly StudentAnswersPayload[];
}): QuestionAccuracyStat[] {
  const statsMap = new Map<
    string,
    { part: 1 | 2 | 3; questionNumber: number; correctCount: number }
  >();

  for (const q of input.questionsSchema.part1) {
    statsMap.set(`1:${q.questionNumber}`, {
      part: 1,
      questionNumber: q.questionNumber,
      correctCount: 0,
    });
  }
  for (const q of input.questionsSchema.part2) {
    statsMap.set(`2:${q.questionNumber}`, {
      part: 2,
      questionNumber: q.questionNumber,
      correctCount: 0,
    });
  }
  for (const q of input.questionsSchema.part3) {
    statsMap.set(`3:${q.questionNumber}`, {
      part: 3,
      questionNumber: q.questionNumber,
      correctCount: 0,
    });
  }

  const totalAttempts = input.attemptsAnswers.length;
  for (const answers of input.attemptsAnswers) {
    const graded = gradeExamObjectiveAnswers({
      questionsSchema: input.questionsSchema,
      answerKey: input.answerKey,
      studentAnswers: answers,
      trueFalseScoringMode: input.trueFalseScoringMode,
    });
    for (const item of graded.itemResults) {
      const entry = statsMap.get(`${item.part}:${item.questionNumber}`);
      if (entry && item.isCorrect) {
        entry.correctCount += 1;
      }
    }
  }

  const partLabel = (p: 1 | 2 | 3) =>
    p === 1 ? "P1" : p === 2 ? "P2" : "P3";

  return Array.from(statsMap.values()).map((entry) => ({
    part: entry.part,
    questionNumber: entry.questionNumber,
    label: `${partLabel(entry.part)} · Câu ${entry.questionNumber}`,
    correctCount: entry.correctCount,
    totalAttempts,
    accuracyPercent:
      totalAttempts > 0
        ? Math.round((entry.correctCount / totalAttempts) * 1000) / 10
        : 0,
  }));
}

/**
 * Pure helper generating a polite Zalo reminder list of students who have not yet submitted an exam.
 */
export function formatZaloMissingExamReminder(input: {
  examTitle: string;
  classGroupName?: string | null;
  missingStudents: ReadonlyArray<{ fullName: string; phone?: string | null }>;
}): string {
  const headerClass = input.classGroupName
    ? ` (${input.classGroupName})`
    : "";
  if (input.missingStudents.length === 0) {
    return `Tất cả học sinh${headerClass} đã hoàn thành bài "${input.examTitle}". Cảm ơn các em!`;
  }

  const lines = [
    `[NHẮC LÀM BÀI] ${input.examTitle}${headerClass}`,
    `Các em sau đây chưa nộp bài (${input.missingStudents.length} bạn), vui lòng hoàn thành sớm giúp cô:`,
    ...input.missingStudents.map((s, idx) => `${idx + 1}. ${s.fullName}`),
  ];
  return lines.join("\n");
}
