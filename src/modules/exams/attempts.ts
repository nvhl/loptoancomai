import {
  AttemptStatus,
  ExamMode,
  Prisma,
  type PrismaClient,
  SolutionRevealRule,
} from "@prisma/client";
import { gradeExamObjectiveAnswers } from "@/modules/exams/grading";
import {
  ExamAccessError,
  ExamConflictError,
  ExamNotFoundError,
  ExamValidationError,
} from "@/modules/exams/errors";
import {
  type StudentAnswersPayload,
  hasPart4Questions,
  studentAnswersPayloadSchema,
} from "@/modules/exams/schema";
import {
  type ExamDbClient,
  FINISHED_ATTEMPT_STATUSES,
  OPEN_ATTEMPT_STATUSES,
  normalizeAnswerKeyFromDb,
  normalizeQuestionsSchemaFromDb,
  requireEntityId,
  requireTenantId,
  resolveStudentExamContext,
  verifyActiveStudentInTenant,
} from "@/modules/exams/student-context";

export const AUTO_SUBMIT_SERVER_GRACE_MS = 30_000;
export const ORPHAN_FINALIZE_GRACE_MS = 60_000;

const MAX_DRAFT_ENTRIES_PER_PART = 500;
const MAX_PART3_DRAFT_STRING_LENGTH = 100;

const ATTEMPT_SESSION_SELECT = {
  id: true,
  examId: true,
  classGroupId: true,
  status: true,
  startedAt: true,
  mcqDeadlineAt: true,
  essayDeadlineAt: true,
  mcqLockedAt: true,
  submittedAt: true,
  updatedAt: true,
  answersJson: true,
  autoScore: true,
  essayScore: true,
  totalScore: true,
  tabSwitchCount: true,
} as const;

type SelectedAttemptSessionRow = Prisma.ExamAttemptGetPayload<{
  select: typeof ATTEMPT_SESSION_SELECT;
}>;

export interface ExamAttemptSessionDto {
  id: string;
  examId: string;
  classGroupId: string | null;
  status: AttemptStatus;
  isResumed: boolean;
  startedAt: Date;
  mcqDeadlineAt: Date | null;
  essayDeadlineAt: Date | null;
  mcqLockedAt: Date | null;
  submittedAt: Date | null;
  updatedAt: Date;
  answers: StudentAnswersPayload;
  autoScore: number | null;
  essayScore: number | null;
  totalScore: number | null;
  tabSwitchCount: number;
  maxTabSwitches: number;
  autoSubmitOnMaxTab: boolean;
  mode: ExamMode;
  durationMinutes: number;
  essayUploadGraceMinutes: number;
  hasPart4: boolean;
  solutionRevealRule: SolutionRevealRule;
  maxAttempts: number;
  attemptsUsed: number;
}

function requireOptionalFilterId(
  raw: string | undefined,
  fieldLabel: string
): string | undefined {
  if (raw === undefined) {
    return undefined;
  }
  if (typeof raw !== "string" || !raw.trim()) {
    throw new ExamValidationError(
      `${fieldLabel} không được để trống.`,
      "INVALID_ID"
    );
  }
  return raw.trim();
}

function normalizeStudentAnswersFromDb(raw: unknown): StudentAnswersPayload {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {};
  }
  const parsed = studentAnswersPayloadSchema.safeParse(raw);
  return parsed.success ? parsed.data : {};
}

function validateDraftAnswersPayload(rawAnswers: unknown): StudentAnswersPayload {
  const parsed = studentAnswersPayloadSchema.safeParse(rawAnswers);
  if (!parsed.success) {
    throw new ExamValidationError(
      parsed.error.issues[0]?.message ?? "Dữ liệu bài làm không hợp lệ."
    );
  }

  const data = parsed.data;
  const partEntries = [
    ["Phần I", data.part1],
    ["Phần II", data.part2],
    ["Phần III", data.part3],
  ] as const;

  for (const [partLabel, partRecord] of partEntries) {
    if (
      partRecord &&
      Object.keys(partRecord).length > MAX_DRAFT_ENTRIES_PER_PART
    ) {
      throw new ExamValidationError(
        `${partLabel} vượt quá giới hạn tối đa ${MAX_DRAFT_ENTRIES_PER_PART} câu trả lời lưu nháp.`,
        "DRAFT_TOO_MANY_ENTRIES"
      );
    }
  }

  if (data.part3) {
    for (const [questionKey, answerValue] of Object.entries(data.part3)) {
      if (
        typeof answerValue === "string" &&
        answerValue.length > MAX_PART3_DRAFT_STRING_LENGTH
      ) {
        throw new ExamValidationError(
          `Câu ${questionKey} Phần III vượt quá giới hạn ${MAX_PART3_DRAFT_STRING_LENGTH} ký tự khi lưu nháp.`,
          "DRAFT_SHORT_ANSWER_TOO_LONG"
        );
      }
    }
  }

  return {
    ...(data.part1 !== undefined ? { part1: data.part1 } : {}),
    ...(data.part2 !== undefined ? { part2: data.part2 } : {}),
    ...(data.part3 !== undefined ? { part3: data.part3 } : {}),
  };
}

function mapAttemptSessionDto(
  row: SelectedAttemptSessionRow,
  exam: {
    mode: ExamMode;
    durationMinutes: number;
    essayUploadGraceMinutes: number;
    maxTabSwitches: number;
    autoSubmitOnMaxTab: boolean;
    solutionRevealRule: SolutionRevealRule;
    maxAttempts: number;
  },
  options: {
    isResumed: boolean;
    attemptsUsed: number;
    hasPart4: boolean;
  }
): ExamAttemptSessionDto {
  return {
    id: row.id,
    examId: row.examId,
    classGroupId: row.classGroupId,
    status: row.status,
    isResumed: options.isResumed,
    startedAt: row.startedAt,
    mcqDeadlineAt: row.mcqDeadlineAt,
    essayDeadlineAt: row.essayDeadlineAt,
    mcqLockedAt: row.mcqLockedAt,
    submittedAt: row.submittedAt,
    updatedAt: row.updatedAt,
    answers: normalizeStudentAnswersFromDb(row.answersJson),
    autoScore: row.autoScore,
    essayScore: row.essayScore,
    totalScore: row.totalScore,
    tabSwitchCount: row.tabSwitchCount,
    maxTabSwitches: exam.maxTabSwitches,
    autoSubmitOnMaxTab: exam.autoSubmitOnMaxTab,
    mode: exam.mode,
    durationMinutes: exam.durationMinutes,
    essayUploadGraceMinutes: exam.essayUploadGraceMinutes,
    hasPart4: options.hasPart4,
    solutionRevealRule: exam.solutionRevealRule,
    maxAttempts: exam.maxAttempts,
    attemptsUsed: options.attemptsUsed,
  };
}

/**
 * Compute server-authoritative Part I–III (`mcqDeadlineAt`) and Part IV upload
 * (`essayDeadlineAt`) deadlines for an exam attempt.
 */
export function computeAttemptDeadlines(input: {
  startedAt: Date;
  mode: ExamMode;
  durationMinutes: number;
  hardCutoffAtClose: boolean;
  effectiveCloseAt: Date | null;
  hasPart4: boolean;
  essayUploadGraceMinutes: number;
}): { mcqDeadlineAt: Date | null; essayDeadlineAt: Date | null } {
  if (input.mode === ExamMode.PRACTICE) {
    return { mcqDeadlineAt: null, essayDeadlineAt: null };
  }

  const durationDeadlineMs =
    input.startedAt.getTime() + input.durationMinutes * 60_000;
  const mcqMs =
    input.hardCutoffAtClose && input.effectiveCloseAt !== null
      ? Math.min(durationDeadlineMs, input.effectiveCloseAt.getTime())
      : durationDeadlineMs;

  const mcqDeadlineAt = new Date(mcqMs);
  const essayDeadlineAt =
    input.hasPart4 && input.essayUploadGraceMinutes > 0
      ? new Date(mcqMs + input.essayUploadGraceMinutes * 60_000)
      : null;

  return { mcqDeadlineAt, essayDeadlineAt };
}

/**
 * Scan and atomically finalize expired TIMED_EXAM attempts whose final deadline
 * (`essayDeadlineAt ?? mcqDeadlineAt`) has passed by more than `ORPHAN_FINALIZE_GRACE_MS` (60s).
 */
export async function finalizeExpiredOrphanAttempts(
  database: ExamDbClient,
  input: {
    tenantId: string;
    examId?: string;
    userId?: string;
    now?: Date;
  }
): Promise<number> {
  const tenantId = requireTenantId(input.tenantId);
  const examId = requireOptionalFilterId(input.examId, "Mã đề thi");
  const userId = requireOptionalFilterId(input.userId, "Mã học sinh");
  const now = input.now ?? new Date();
  const cutoff = new Date(now.getTime() - ORPHAN_FINALIZE_GRACE_MS);

  const candidates = await database.examAttempt.findMany({
    where: {
      status: { in: OPEN_ATTEMPT_STATUSES },
      exam: {
        tenantId,
        mode: ExamMode.TIMED_EXAM,
      },
      ...(examId !== undefined ? { examId } : {}),
      ...(userId !== undefined ? { userId } : {}),
      OR: [
        { essayDeadlineAt: { lt: cutoff } },
        { essayDeadlineAt: null, mcqDeadlineAt: { lt: cutoff } },
      ],
    },
    select: {
      id: true,
      userId: true,
      status: true,
      mcqDeadlineAt: true,
      essayDeadlineAt: true,
      mcqLockedAt: true,
      answersJson: true,
      exam: {
        select: {
          questionsSchemaJson: true,
          answerKeyJson: true,
          trueFalseScoringMode: true,
        },
      },
    },
  });

  let finalizedCount = 0;

  for (const attempt of candidates) {
    const finalDeadline = attempt.essayDeadlineAt ?? attempt.mcqDeadlineAt;
    if (
      finalDeadline === null ||
      now.getTime() <= finalDeadline.getTime() + ORPHAN_FINALIZE_GRACE_MS
    ) {
      continue;
    }

    const questionsSchema = normalizeQuestionsSchemaFromDb(
      attempt.exam.questionsSchemaJson
    );
    const answerKey = normalizeAnswerKeyFromDb(attempt.exam.answerKeyJson);
    const hasPart4 = hasPart4Questions(questionsSchema);
    const studentAnswers = normalizeStudentAnswersFromDb(attempt.answersJson);

    const grading = gradeExamObjectiveAnswers({
      questionsSchema,
      answerKey,
      studentAnswers,
      trueFalseScoringMode: attempt.exam.trueFalseScoringMode,
    });

    const result = await database.examAttempt.updateMany({
      where: {
        id: attempt.id,
        userId: attempt.userId,
        status: { in: OPEN_ATTEMPT_STATUSES },
        exam: { tenantId },
      },
      data: {
        status: hasPart4
          ? AttemptStatus.WAITING_ESSAY
          : AttemptStatus.GRADED,
        mcqLockedAt: attempt.mcqLockedAt ?? attempt.mcqDeadlineAt ?? now,
        submittedAt: now,
        autoScore: grading.autoScore,
        totalScore: hasPart4 ? null : grading.autoScore,
      },
    });

    finalizedCount += result.count;
  }

  return finalizedCount;
}

/**
 * Start a new student exam attempt or resume an existing open attempt inside a
 * per-(tenant, exam, user) advisory-locked transaction after finalizing expired orphans.
 */
export async function startOrResumeExamAttempt(
  database: PrismaClient,
  input: {
    tenantId: string;
    userId: string;
    examId: string;
    classGroupId?: string | null;
    now?: Date;
  }
): Promise<ExamAttemptSessionDto> {
  const {
    tenantId,
    studentId,
    now,
    targetClassGroupId,
    window,
    questionsSchema,
    answerKey,
    hasPart4,
    exam,
  } = await resolveStudentExamContext(database, input);

  const lockKey = `exam_attempt:${tenantId}:${exam.id}:${studentId}`;

  return database.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey})::bigint)`;

    await finalizeExpiredOrphanAttempts(tx, {
      tenantId,
      examId: exam.id,
      userId: studentId,
      now,
    });

    const openAttempt = await tx.examAttempt.findFirst({
      where: {
        examId: exam.id,
        userId: studentId,
        exam: { tenantId },
        status: { in: OPEN_ATTEMPT_STATUSES },
      },
      orderBy: [{ startedAt: "desc" }, { createdAt: "desc" }],
      select: ATTEMPT_SESSION_SELECT,
    });

    const attemptsUsed = await tx.examAttempt.count({
      where: {
        examId: exam.id,
        userId: studentId,
        exam: { tenantId },
        status: { in: FINISHED_ATTEMPT_STATUSES },
      },
    });

    if (openAttempt) {
      let currentAttempt = openAttempt;
      const shouldAutoLockMcq =
        currentAttempt.status === AttemptStatus.IN_PROGRESS &&
        currentAttempt.mcqDeadlineAt !== null &&
        currentAttempt.essayDeadlineAt !== null &&
        now.getTime() >
          currentAttempt.mcqDeadlineAt.getTime() + AUTO_SUBMIT_SERVER_GRACE_MS &&
        hasPart4 &&
        exam.essayUploadGraceMinutes > 0;

      if (shouldAutoLockMcq) {
        const persistedAnswers = normalizeStudentAnswersFromDb(
          currentAttempt.answersJson
        );
        const grading = gradeExamObjectiveAnswers({
          questionsSchema,
          answerKey,
          studentAnswers: persistedAnswers,
          trueFalseScoringMode: exam.trueFalseScoringMode,
        });

        const [locked] = await tx.examAttempt.updateManyAndReturn({
          where: {
            id: currentAttempt.id,
            userId: studentId,
            status: AttemptStatus.IN_PROGRESS,
            exam: { tenantId },
          },
          data: {
            status: AttemptStatus.MCQ_LOCKED_UPLOADING_ESSAY,
            mcqLockedAt: currentAttempt.mcqLockedAt ?? now,
            autoScore: grading.autoScore,
          },
          select: ATTEMPT_SESSION_SELECT,
        });

        if (!locked) {
          throw new ExamConflictError(
            "Trạng thái phiên làm bài đã thay đổi, vui lòng tải lại trang."
          );
        }
        currentAttempt = locked;
      }

      return mapAttemptSessionDto(currentAttempt, exam, {
        isResumed: true,
        attemptsUsed,
        hasPart4,
      });
    }

    if (window.availability === "BEFORE_OPEN") {
      throw new ExamAccessError("Đề thi chưa tới thời gian mở.", "EXAM_NOT_OPEN");
    }
    if (window.availability === "CLOSED") {
      throw new ExamAccessError("Đề thi đã hết thời gian mở.", "EXAM_CLOSED");
    }

    if (attemptsUsed >= exam.maxAttempts) {
      throw new ExamAccessError(
        "Bạn đã sử dụng hết số lượt làm bài cho phép.",
        "MAX_ATTEMPTS_REACHED"
      );
    }

    const { mcqDeadlineAt, essayDeadlineAt } = computeAttemptDeadlines({
      startedAt: now,
      mode: exam.mode,
      durationMinutes: exam.durationMinutes,
      hardCutoffAtClose: exam.hardCutoffAtClose,
      effectiveCloseAt: window.closeAt,
      hasPart4,
      essayUploadGraceMinutes: exam.essayUploadGraceMinutes,
    });

    const created = await tx.examAttempt.create({
      data: {
        examId: exam.id,
        userId: studentId,
        classGroupId: targetClassGroupId,
        status: AttemptStatus.IN_PROGRESS,
        startedAt: now,
        mcqDeadlineAt,
        essayDeadlineAt,
        answersJson: {},
      },
      select: ATTEMPT_SESSION_SELECT,
    });

    return mapAttemptSessionDto(created, exam, {
      isResumed: false,
      attemptsUsed,
      hasPart4,
    });
  });
}

/**
 * Persist a student's objective answers draft while the attempt is still in
 * `IN_PROGRESS` and within `mcqDeadlineAt + AUTO_SUBMIT_SERVER_GRACE_MS` (30s).
 */
export async function syncExamAttemptDraft(
  database: PrismaClient,
  input: {
    tenantId: string;
    userId: string;
    attemptId: string;
    answers: unknown;
    now?: Date;
  }
): Promise<{ id: string; status: AttemptStatus; updatedAt: Date }> {
  const tenantId = requireTenantId(input.tenantId);
  const attemptId = requireEntityId(
    input.attemptId,
    "Không tìm thấy phiên làm bài trong không gian này."
  );
  const now = input.now ?? new Date();
  const validatedAnswers = validateDraftAnswersPayload(input.answers);

  const student = await verifyActiveStudentInTenant(
    database,
    tenantId,
    input.userId,
    "Bạn không có quyền truy cập phiên làm bài này."
  );

  const attempt = await database.examAttempt.findFirst({
    where: {
      id: attemptId,
      userId: student.id,
      exam: { tenantId },
    },
    select: {
      id: true,
      status: true,
      mcqDeadlineAt: true,
    },
  });

  if (!attempt) {
    throw new ExamNotFoundError(
      "Không tìm thấy phiên làm bài trong không gian này."
    );
  }

  if (
    attempt.status !== AttemptStatus.IN_PROGRESS ||
    (attempt.mcqDeadlineAt !== null &&
      now.getTime() >
        attempt.mcqDeadlineAt.getTime() + AUTO_SUBMIT_SERVER_GRACE_MS)
  ) {
    throw new ExamAccessError(
      "Phần Trắc nghiệm đã được khóa, không thể lưu nháp đáp án.",
      "MCQ_ALREADY_LOCKED"
    );
  }

  const [updated] = await database.examAttempt.updateManyAndReturn({
    where: {
      id: attemptId,
      userId: student.id,
      status: AttemptStatus.IN_PROGRESS,
      exam: { tenantId },
    },
    data: {
      answersJson: validatedAnswers as unknown as Prisma.InputJsonValue,
    },
    select: {
      id: true,
      status: true,
      updatedAt: true,
    },
  });

  if (!updated) {
    throw new ExamAccessError(
      "Phần Trắc nghiệm đã được khóa, không thể lưu nháp đáp án.",
      "MCQ_ALREADY_LOCKED"
    );
  }

  return updated;
}
