import { AttemptStatus, type TrueFalseScoringMode } from "@prisma/client";
import {
  gradeExamObjectiveAnswers,
  type ObjectiveGradingResult,
} from "@/modules/exams/grading";
import {
  roundScore,
  studentAnswersPayloadSchema,
  type ExamAnswerKey,
  type ExamQuestionsSchema,
  type StudentAnswersPayload,
} from "@/modules/exams/schema";
import {
  normalizeAnswerKeyFromDb,
  normalizeQuestionsSchemaFromDb,
  type ExamDbClient,
} from "@/modules/exams/student-context";

export interface ExamPartScorePair {
  score: number;
  maxScore: number;
}

export interface ExamNullablePartScorePair {
  score: number | null;
  maxScore: number;
}

export interface ExamPartBreakdown {
  part1: ExamPartScorePair | null;
  part2: ExamPartScorePair | null;
  part3: ExamPartScorePair | null;
  part4: ExamNullablePartScorePair | null;
  autoScore: number;
  maxAutoScore: number;
  maxEssayScore: number;
  totalMaxScore: number;
}

export interface PreviousAttemptProgressSnapshot {
  normalizedScore10: number | null;
  part1Ratio?: number | null;
  part2Ratio?: number | null;
  part3Ratio?: number | null;
  part4Ratio?: number | null;
}

export interface GenerateExamAutoCommentInput {
  status: AttemptStatus;
  breakdown: ExamPartBreakdown;
  essayPhotoCount?: number;
  previousAttempts?: readonly PreviousAttemptProgressSnapshot[];
}

function sumQuestionMaxScore(
  items: ReadonlyArray<{ maxScore: number }>
): number {
  let sum = 0;
  for (const item of items) {
    sum = roundScore(sum + item.maxScore);
  }
  return sum;
}

/**
 * Compute per-part score & maxScore breakdown according to the GDPT 2018 schema.
 */
export function computeExamPartBreakdown(input: {
  questionsSchema: ExamQuestionsSchema;
  grading: ObjectiveGradingResult;
  essayScore?: number | null;
  totalMaxScore?: number;
}): ExamPartBreakdown {
  const part1Max = sumQuestionMaxScore(input.questionsSchema.part1);
  const part2Max = sumQuestionMaxScore(input.questionsSchema.part2);
  const part3Max = sumQuestionMaxScore(input.questionsSchema.part3);
  const part4Max = sumQuestionMaxScore(input.questionsSchema.part4);

  const computedTotalMax = roundScore(
    input.grading.maxAutoScore + input.grading.maxEssayScore
  );
  const totalMaxScore =
    typeof input.totalMaxScore === "number" && input.totalMaxScore > 0
      ? roundScore(input.totalMaxScore)
      : computedTotalMax;

  return {
    part1:
      part1Max > 0
        ? { score: roundScore(input.grading.part1Score), maxScore: part1Max }
        : null,
    part2:
      part2Max > 0
        ? { score: roundScore(input.grading.part2Score), maxScore: part2Max }
        : null,
    part3:
      part3Max > 0
        ? { score: roundScore(input.grading.part3Score), maxScore: part3Max }
        : null,
    part4:
      part4Max > 0
        ? {
            score:
              typeof input.essayScore === "number"
                ? roundScore(input.essayScore)
                : null,
            maxScore: part4Max,
          }
        : null,
    autoScore: roundScore(input.grading.autoScore),
    maxAutoScore: roundScore(input.grading.maxAutoScore),
    maxEssayScore: roundScore(input.grading.maxEssayScore),
    totalMaxScore,
  };
}

interface RatedPartEntry {
  key: "part1" | "part2" | "part3" | "part4";
  label: string;
  ratio: number;
}

function collectRatedParts(
  breakdown: ExamPartBreakdown,
  includePart4: boolean
): RatedPartEntry[] {
  const entries: RatedPartEntry[] = [];
  if (breakdown.part1 && breakdown.part1.maxScore > 0) {
    entries.push({
      key: "part1",
      label: "Trắc nghiệm (Phần I)",
      ratio: breakdown.part1.score / breakdown.part1.maxScore,
    });
  }
  if (breakdown.part2 && breakdown.part2.maxScore > 0) {
    entries.push({
      key: "part2",
      label: "Đúng/Sai (Phần II)",
      ratio: breakdown.part2.score / breakdown.part2.maxScore,
    });
  }
  if (breakdown.part3 && breakdown.part3.maxScore > 0) {
    entries.push({
      key: "part3",
      label: "Trả lời ngắn (Phần III)",
      ratio: breakdown.part3.score / breakdown.part3.maxScore,
    });
  }
  if (
    includePart4 &&
    breakdown.part4 &&
    breakdown.part4.maxScore > 0 &&
    breakdown.part4.score !== null
  ) {
    entries.push({
      key: "part4",
      label: "Tự luận (Phần IV)",
      ratio: breakdown.part4.score / breakdown.part4.maxScore,
    });
  }
  return entries;
}

function getPreviousPartRatio(
  snapshot: PreviousAttemptProgressSnapshot,
  key: RatedPartEntry["key"]
): number | null {
  switch (key) {
    case "part1":
      return snapshot.part1Ratio ?? null;
    case "part2":
      return snapshot.part2Ratio ?? null;
    case "part3":
      return snapshot.part3Ratio ?? null;
    case "part4":
      return snapshot.part4Ratio ?? null;
  }
}

/**
 * Generate structured, plain-text Vietnamese academic feedback based on overall
 * GDPT 2018 part performance and trend versus previous graded attempts.
 */
export function generateExamAutoComment(
  input: GenerateExamAutoCommentInput
): string {
  const { status, breakdown, essayPhotoCount = 0, previousAttempts = [] } = input;
  const waitingEssay =
    status === AttemptStatus.WAITING_ESSAY ||
    (breakdown.part4 !== null && breakdown.part4.score === null);

  if (waitingEssay && breakdown.part4 !== null && breakdown.part4.score === null) {
    const parts: string[] = [];
    if (breakdown.maxAutoScore > 0) {
      const objPct = (breakdown.autoScore / breakdown.maxAutoScore) * 100;
      if (objPct >= 85) {
        parts.push(
          "Phần trắc nghiệm (Phần I–III) đạt kết quả tốt, nắm chắc kiến thức nền tảng."
        );
      } else if (objPct >= 60) {
        parts.push(
          "Phần trắc nghiệm (Phần I–III) đạt mức khá, vẫn còn một số ý mất điểm."
        );
      } else {
        parts.push(
          "Phần trắc nghiệm (Phần I–III) còn sai nhiều, em cần rà lại lý thuyết cơ bản."
        );
      }
    }

    const objectiveParts = collectRatedParts(breakdown, false);
    const weakObj = objectiveParts
      .filter((p) => p.ratio < 0.65)
      .map((p) => p.label);
    if (weakObj.length > 0 && objectiveParts.length > 1) {
      parts.push(`Nên tập trung luyện thêm dạng câu ${weakObj.join(", ")}.`);
    }

    parts.push(
      essayPhotoCount > 0
        ? `Phần Tự luận (đã nộp ${essayPhotoCount} ảnh) đang chờ giáo viên chấm để tổng hợp điểm toàn bài.`
        : "Phần Tự luận đang chờ giáo viên kiểm tra và chấm điểm."
    );
    return parts.join(" ");
  }

  const effectiveTotal = roundScore(
    breakdown.autoScore + (breakdown.part4?.score ?? 0)
  );
  const effectiveMax =
    breakdown.totalMaxScore > 0
      ? breakdown.totalMaxScore
      : roundScore(breakdown.maxAutoScore + breakdown.maxEssayScore);
  const overallRatio = effectiveMax > 0 ? effectiveTotal / effectiveMax : 0;
  const overallPct = overallRatio * 100;
  const currentScore10 = roundScore(overallRatio * 10);

  const sentences: string[] = [];

  if (overallPct >= 90) {
    sentences.push(
      "Kết quả xuất sắc, em nắm vững kiến thức trọng tâm và xử lý tốt các dạng bài."
    );
  } else if (overallPct >= 80) {
    sentences.push("Bài làm tốt, nền tảng kiến thức khá vững.");
  } else if (overallPct >= 65) {
    sentences.push(
      "Bài làm đạt mức khá, đã có nền tảng nhưng vẫn còn vài chỗ mất điểm đáng tiếc."
    );
  } else if (overallPct >= 50) {
    sentences.push(
      "Bài làm ở mức trung bình, em cần ôn lại các dạng bài cơ bản để giữ chắc điểm."
    );
  } else {
    sentences.push(
      "Kết quả còn thấp, em cần xem kỹ lại kiến thức nền và luyện tập thêm trước bài tới."
    );
  }

  const ratedParts = collectRatedParts(breakdown, true);
  if (ratedParts.length >= 2) {
    const strongParts = ratedParts
      .filter((p) => p.ratio >= 0.8)
      .map((p) => p.label);
    const weakParts = ratedParts
      .filter((p) => p.ratio < 0.65)
      .map((p) => p.label);

    if (strongParts.length > 0 && weakParts.length > 0) {
      sentences.push(
        `Phần ${strongParts.join(", ")} làm tốt; cần rèn thêm phần ${weakParts.join(", ")}.`
      );
    } else if (weakParts.length > 0) {
      sentences.push(
        `Cần củng cố kỹ hơn ở phần ${weakParts.join(", ")}.`
      );
    } else if (strongParts.length === ratedParts.length && overallPct >= 80) {
      sentences.push("Các phần trong đề đều được xử lý đồng đều.");
    }
  } else if (ratedParts.length === 1 && overallPct < 75) {
    sentences.push(`Em cần rèn kỹ hơn phần ${ratedParts[0].label}.`);
  }

  const priorWithScore = previousAttempts.filter(
    (item): item is PreviousAttemptProgressSnapshot & { normalizedScore10: number } =>
      typeof item.normalizedScore10 === "number" &&
      Number.isFinite(item.normalizedScore10)
  );

  if (priorWithScore.length > 0) {
    const priorAvg10 =
      priorWithScore.reduce((acc, item) => acc + item.normalizedScore10, 0) /
      priorWithScore.length;
    const delta10 = roundScore(currentScore10 - priorAvg10);

    const latestPrior = priorWithScore[priorWithScore.length - 1];
    const improvedParts: string[] = [];
    for (const part of ratedParts) {
      const prevRatio = getPreviousPartRatio(latestPrior, part.key);
      if (prevRatio !== null && prevRatio < 0.6 && part.ratio >= 0.75) {
        improvedParts.push(part.label);
      }
    }

    if (delta10 >= 0.75) {
      sentences.push(
        improvedParts.length > 0
          ? `Điểm số có sự tiến bộ rõ rệt so với các bài trước, đặc biệt đã cải thiện ở phần ${improvedParts.join(", ")}.`
          : "Điểm số có sự tiến bộ rõ rệt so với các bài trước, hãy tiếp tục phát huy."
      );
    } else if (delta10 <= -0.75) {
      sentences.push(
        "Điểm số lần này giảm nhẹ so với các bài gần đây, em nên rà lại các câu sai để khắc phục sớm."
      );
    } else if (improvedParts.length > 0) {
      sentences.push(
        `Phong độ làm bài ổn định và đã có cải thiện tích cực ở phần ${improvedParts.join(", ")}.`
      );
    } else {
      sentences.push("Phong độ làm bài giữ mức ổn định so với các bài trước.");
    }
  }

  return sentences.join(" ");
}

function safeParseAnswersJson(raw: unknown): StudentAnswersPayload {
  const parsed = studentAnswersPayloadSchema.safeParse(raw);
  return parsed.success ? parsed.data : {};
}

/**
 * Grade current attempt's parts and fetch up to 5 prior finished attempts of the
 * student in the same tenant to generate a contextual rule-based `autoComment`.
 */
export async function buildAttemptAutoCommentFromDb(
  database: ExamDbClient,
  input: {
    tenantId: string;
    userId: string;
    attemptId: string;
    status: AttemptStatus;
    questionsSchema: ExamQuestionsSchema;
    answerKey: ExamAnswerKey;
    trueFalseScoringMode: TrueFalseScoringMode;
    studentAnswers: unknown;
    essayScore?: number | null;
    essayPhotoCount?: number;
    totalMaxScore: number;
  }
): Promise<string> {
  const normalizedAnswers = safeParseAnswersJson(input.studentAnswers);
  const grading = gradeExamObjectiveAnswers({
    questionsSchema: input.questionsSchema,
    answerKey: input.answerKey,
    studentAnswers: normalizedAnswers,
    trueFalseScoringMode: input.trueFalseScoringMode,
  });

  const breakdown = computeExamPartBreakdown({
    questionsSchema: input.questionsSchema,
    grading,
    essayScore: input.essayScore,
    totalMaxScore: input.totalMaxScore,
  });

  const priorRows = await database.examAttempt.findMany({
    where: {
      userId: input.userId,
      id: { not: input.attemptId },
      exam: { tenantId: input.tenantId },
      status: { in: [AttemptStatus.GRADED, AttemptStatus.SUBMITTED] },
    },
    orderBy: [{ submittedAt: "desc" }, { startedAt: "desc" }],
    take: 5,
    select: {
      autoScore: true,
      essayScore: true,
      totalScore: true,
      answersJson: true,
      exam: {
        select: {
          totalMaxScore: true,
          questionsSchemaJson: true,
          answerKeyJson: true,
          trueFalseScoringMode: true,
        },
      },
    },
  });

  const snapshots: PreviousAttemptProgressSnapshot[] = [...priorRows]
    .reverse()
    .map((row) => {
      const effectiveTotal = row.totalScore ?? row.autoScore;
      const maxScore = row.exam.totalMaxScore > 0 ? row.exam.totalMaxScore : 10;
      const normalizedScore10 =
        typeof effectiveTotal === "number"
          ? roundScore((effectiveTotal / maxScore) * 10)
          : null;

      try {
        const schema = normalizeQuestionsSchemaFromDb(
          row.exam.questionsSchemaJson
        );
        const key = normalizeAnswerKeyFromDb(row.exam.answerKeyJson);
        const ans = safeParseAnswersJson(row.answersJson);
        const g = gradeExamObjectiveAnswers({
          questionsSchema: schema,
          answerKey: key,
          studentAnswers: ans,
          trueFalseScoringMode: row.exam.trueFalseScoringMode,
        });
        const prevBd = computeExamPartBreakdown({
          questionsSchema: schema,
          grading: g,
          essayScore: row.essayScore,
          totalMaxScore: row.exam.totalMaxScore,
        });
        return {
          normalizedScore10,
          part1Ratio:
            prevBd.part1 && prevBd.part1.maxScore > 0
              ? prevBd.part1.score / prevBd.part1.maxScore
              : null,
          part2Ratio:
            prevBd.part2 && prevBd.part2.maxScore > 0
              ? prevBd.part2.score / prevBd.part2.maxScore
              : null,
          part3Ratio:
            prevBd.part3 && prevBd.part3.maxScore > 0
              ? prevBd.part3.score / prevBd.part3.maxScore
              : null,
          part4Ratio:
            prevBd.part4 &&
            prevBd.part4.maxScore > 0 &&
            prevBd.part4.score !== null
              ? prevBd.part4.score / prevBd.part4.maxScore
              : null,
        };
      } catch {
        return { normalizedScore10 };
      }
    });

  return generateExamAutoComment({
    status: input.status,
    breakdown,
    essayPhotoCount: input.essayPhotoCount,
    previousAttempts: snapshots,
  });
}
