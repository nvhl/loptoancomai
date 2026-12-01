import {
  AttemptStatus,
  ExamMode,
  Prisma,
  type PrismaClient,
  SolutionRevealRule,
} from "@prisma/client";
import { buildYoutubeEmbedUrl } from "@/modules/courses/youtube";
import {
  type ObjectiveGradingItemResult,
  gradeExamObjectiveAnswers,
} from "@/modules/exams/grading";
import { buildAttemptAutoCommentFromDb } from "@/modules/exams/auto-comment";
import {
  ExamAccessError,
  ExamConflictError,
  ExamNotFoundError,
  ExamValidationError,
} from "@/modules/exams/errors";
import {
  evaluateSolutionRevealAccess,
  type SolutionRevealAccessResult,
} from "@/modules/exams/schedule";
import {
  type ExamAnswerKey,
  type StudentAnswersPayload,
  hasPart4Questions,
  roundScore,
  studentAnswersPayloadSchema,
} from "@/modules/exams/schema";
import {
  signEssayPhotoUrlsForTenant,
  validateExamR2Key,
} from "@/modules/exams/service";
import {
  type EssayPhotoUrlDto,
  type ExamDbClient,
  FINISHED_ATTEMPT_STATUSES,
  OPEN_ATTEMPT_STATUSES,
  type ResolvedStudentExamContext,
  normalizeAnswerKeyFromDb,
  normalizeEssayPhotoKeysFromDb,
  normalizeEssayScoresFromDb,
  normalizeQuestionsSchemaFromDb,
  requireEntityId,
  requireTenantId,
  resolveStudentExamContext,
  verifyActiveStudentInTenant,
} from "@/modules/exams/student-context";
import { createPresignedDownloadUrlForTenant } from "@/modules/storage/r2";

export const AUTO_SUBMIT_SERVER_GRACE_MS = 30_000;
export const ORPHAN_FINALIZE_GRACE_MS = 60_000;
export const CAMERA_EXEMPTION_MAX_MS = 90_000;
export const MAX_TAB_SWITCH_LOGS = 100;

const CAMERA_CLOCK_SKEW_MS = 5_000;
const MAX_DRAFT_ENTRIES_PER_PART = 500;
const MAX_PART3_DRAFT_STRING_LENGTH = 100;

const FINISHED_STATUS_SET: ReadonlySet<AttemptStatus> = new Set(
  FINISHED_ATTEMPT_STATUSES
);

const VALID_TAB_EVENT_TYPES = new Set<AttemptTabEventType>([
  "VISIBILITY_HIDDEN",
  "WINDOW_BLUR",
  "CAMERA_EXEMPTION_START",
  "CAMERA_EXEMPTION_END",
]);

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
  essayPhotoKeysJson: true,
  autoScore: true,
  essayScore: true,
  totalScore: true,
  tabSwitchCount: true,
} as const;

const ATTEMPT_DETAIL_SELECT = {
  ...ATTEMPT_SESSION_SELECT,
  essayScoresJson: true,
  teacherComment: true,
  autoComment: true,
} as const;

const ATTEMPT_SUMMARY_SELECT = {
  id: true,
  examId: true,
  classGroupId: true,
  status: true,
  startedAt: true,
  mcqDeadlineAt: true,
  essayDeadlineAt: true,
  mcqLockedAt: true,
  submittedAt: true,
  autoScore: true,
  essayScore: true,
  totalScore: true,
  teacherComment: true,
  autoComment: true,
  tabSwitchCount: true,
  createdAt: true,
} as const;

type SelectedAttemptSessionRow = Prisma.ExamAttemptGetPayload<{
  select: typeof ATTEMPT_SESSION_SELECT;
}>;

type SelectedAttemptDetailRow = Prisma.ExamAttemptGetPayload<{
  select: typeof ATTEMPT_DETAIL_SELECT;
}>;

export type AttemptTabEventType =
  | "VISIBILITY_HIDDEN"
  | "WINDOW_BLUR"
  | "CAMERA_EXEMPTION_START"
  | "CAMERA_EXEMPTION_END";

interface TabSwitchLogEntry {
  eventType: AttemptTabEventType;
  timestamp: string;
  exempted: boolean;
  reason?: string;
}

export interface SubmittedAttemptResultDto {
  attempt: {
    id: string;
    examId: string;
    classGroupId: string | null;
    status: AttemptStatus;
    startedAt: Date;
    mcqDeadlineAt: Date | null;
    essayDeadlineAt: Date | null;
    mcqLockedAt: Date | null;
    submittedAt: Date | null;
    answers: StudentAnswersPayload;
    essayPhotoKeys: string[];
    essayPhotoUrls: EssayPhotoUrlDto[];
    essayScores: Record<string, number> | null;
    autoScore: number | null;
    essayScore: number | null;
    totalScore: number | null;
    teacherComment: string | null;
    autoComment: string | null;
    tabSwitchCount: number;
  };
  grading: {
    autoScore: number;
    maxAutoScore: number;
    maxEssayScore: number;
    totalMaxScore: number;
    part1Score: number;
    part2Score: number;
    part3Score: number;
    hasPart4: boolean;
    itemResults: ObjectiveGradingItemResult[];
  };
  attemptProgress: {
    attemptsUsed: number;
    maxAttempts: number;
    remainingAttempts: number;
    latestOrBestScore: number | null;
  };
  reveal: SolutionRevealAccessResult;
  answerKey: ExamAnswerKey | null;
  solutionPdfUrl: string | null;
  solutionYoutubeEmbedUrl: string | null;
}

export interface RecordAttemptTabEventResult {
  tabSwitchCount: number;
  maxTabSwitches: number;
  autoSubmitted: boolean;
  exempted: boolean;
  attemptStatus: AttemptStatus;
}

export interface StudentExamAttemptSummaryDto {
  id: string;
  examId: string;
  classGroupId: string | null;
  status: AttemptStatus;
  startedAt: Date;
  mcqDeadlineAt: Date | null;
  essayDeadlineAt: Date | null;
  mcqLockedAt: Date | null;
  submittedAt: Date | null;
  autoScore: number | null;
  essayScore: number | null;
  totalScore: number | null;
  teacherComment: string | null;
  autoComment: string | null;
  tabSwitchCount: number;
  createdAt: Date;
}

export interface StudentExamAttemptsListDto {
  examId: string;
  title: string;
  mode: ExamMode;
  durationMinutes: number;
  essayUploadGraceMinutes: number;
  maxAttempts: number;
  maxTabSwitches: number;
  autoSubmitOnMaxTab: boolean;
  solutionRevealRule: SolutionRevealRule;
  hasPart4: boolean;
  totalMaxScore: number;
  attemptsUsed: number;
  remainingAttempts: number;
  activeAttempt: ExamAttemptSessionDto | null;
  attempts: StudentExamAttemptSummaryDto[];
}

export type StudentExamAttemptDetailDto =
  | { kind: "ACTIVE"; session: ExamAttemptSessionDto }
  | { kind: "SUBMITTED"; result: SubmittedAttemptResultDto };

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
  essayPhotoKeys: string[];
  essayPhotoUrls: EssayPhotoUrlDto[];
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
    essayPhotoKeys: string[];
    essayPhotoUrls: EssayPhotoUrlDto[];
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
    essayPhotoKeys: options.essayPhotoKeys,
    essayPhotoUrls: options.essayPhotoUrls,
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

async function buildAttemptSessionDto(
  tenantId: string,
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
): Promise<ExamAttemptSessionDto> {
  const essayPhotoKeys = normalizeEssayPhotoKeysFromDb(row.essayPhotoKeysJson);
  const essayPhotoUrls = await signEssayPhotoUrlsForTenant(
    tenantId,
    essayPhotoKeys
  );
  return mapAttemptSessionDto(row, exam, {
    ...options,
    essayPhotoKeys,
    essayPhotoUrls,
  });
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
      essayPhotoKeysJson: true,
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
    const essayPhotoCount = normalizeEssayPhotoKeysFromDb(
      attempt.essayPhotoKeysJson
    ).length;

    const grading = gradeExamObjectiveAnswers({
      questionsSchema,
      answerKey,
      studentAnswers,
      trueFalseScoringMode: attempt.exam.trueFalseScoringMode,
    });
    const finalStatus = hasPart4
      ? AttemptStatus.WAITING_ESSAY
      : AttemptStatus.GRADED;
    const autoComment = await buildAttemptAutoCommentFromDb(database, {
      tenantId,
      userId: attempt.userId,
      attemptId: attempt.id,
      status: finalStatus,
      questionsSchema,
      answerKey,
      trueFalseScoringMode: attempt.exam.trueFalseScoringMode,
      studentAnswers,
      essayPhotoCount,
      totalMaxScore: attempt.exam.totalMaxScore,
    });

    const result = await database.examAttempt.updateMany({
      where: {
        id: attempt.id,
        userId: attempt.userId,
        status: { in: OPEN_ATTEMPT_STATUSES },
        exam: { tenantId },
      },
      data: {
        status: finalStatus,
        mcqLockedAt: attempt.mcqLockedAt ?? attempt.mcqDeadlineAt ?? now,
        submittedAt: now,
        autoScore: grading.autoScore,
        totalScore: hasPart4 ? null : grading.autoScore,
        autoComment,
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

  const txResult = await database.$transaction(async (tx) => {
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

      return {
        row: currentAttempt,
        isResumed: true,
        attemptsUsed,
      };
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

    return {
      row: created,
      isResumed: false,
      attemptsUsed,
    };
  });

  // Sign essay photo URLs outside the advisory-locked transaction.
  return buildAttemptSessionDto(tenantId, txResult.row, exam, {
    isResumed: txResult.isResumed,
    attemptsUsed: txResult.attemptsUsed,
    hasPart4,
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

  if (!canAcceptMcqAnswers(attempt.status, attempt.mcqDeadlineAt, now)) {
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

function isFinishedAttemptStatus(status: AttemptStatus): boolean {
  return FINISHED_STATUS_SET.has(status);
}

function canAcceptMcqAnswers(
  status: AttemptStatus,
  mcqDeadlineAt: Date | null,
  now: Date
): boolean {
  if (status !== AttemptStatus.IN_PROGRESS) {
    return false;
  }
  return (
    mcqDeadlineAt === null ||
    now.getTime() <= mcqDeadlineAt.getTime() + AUTO_SUBMIT_SERVER_GRACE_MS
  );
}

async function loadOwnedAttemptHeader(
  database: ExamDbClient,
  input: { tenantId: string; userId: string; attemptId: string }
): Promise<{
  tenantId: string;
  attemptId: string;
  studentId: string;
  examId: string;
  classGroupId: string | null;
}> {
  const tenantId = requireTenantId(input.tenantId);
  const attemptId = requireEntityId(
    input.attemptId,
    "Không tìm thấy phiên làm bài trong không gian này."
  );
  const student = await verifyActiveStudentInTenant(
    database,
    tenantId,
    input.userId,
    "Bạn không có quyền truy cập phiên làm bài này."
  );

  const header = await database.examAttempt.findFirst({
    where: {
      id: attemptId,
      userId: student.id,
      exam: { tenantId },
    },
    select: {
      id: true,
      examId: true,
      classGroupId: true,
    },
  });

  if (!header) {
    throw new ExamNotFoundError(
      "Không tìm thấy phiên làm bài trong không gian này."
    );
  }

  return {
    tenantId,
    attemptId: header.id,
    studentId: student.id,
    examId: header.examId,
    classGroupId: header.classGroupId,
  };
}

async function computeAttemptProgress(
  database: ExamDbClient,
  input: {
    tenantId: string;
    examId: string;
    studentId: string;
    maxAttempts: number;
  }
): Promise<{
  attemptsUsed: number;
  maxAttempts: number;
  remainingAttempts: number;
  latestOrBestScore: number | null;
}> {
  const finishedAttempts = await database.examAttempt.findMany({
    where: {
      examId: input.examId,
      userId: input.studentId,
      exam: { tenantId: input.tenantId },
      status: { in: FINISHED_ATTEMPT_STATUSES },
    },
    select: {
      totalScore: true,
      autoScore: true,
    },
  });

  let latestOrBestScore: number | null = null;
  for (const finished of finishedAttempts) {
    const score = finished.totalScore ?? finished.autoScore;
    if (typeof score === "number" && Number.isFinite(score)) {
      latestOrBestScore =
        latestOrBestScore === null ? score : Math.max(latestOrBestScore, score);
    }
  }

  const attemptsUsed = finishedAttempts.length;
  return {
    attemptsUsed,
    maxAttempts: input.maxAttempts,
    remainingAttempts: Math.max(0, input.maxAttempts - attemptsUsed),
    latestOrBestScore,
  };
}

async function evaluateRevealAndSignAssets(
  context: ResolvedStudentExamContext,
  attemptProgress: { attemptsUsed: number; latestOrBestScore: number | null }
): Promise<{
  reveal: SolutionRevealAccessResult;
  answerKey: ExamAnswerKey | null;
  solutionPdfUrl: string | null;
  solutionYoutubeEmbedUrl: string | null;
}> {
  const {
    tenantId,
    now,
    targetClassGroupId,
    classGroupSnapshots,
    window,
    answerKey,
    hasPart4,
    exam,
  } = context;

  const rawReveal = evaluateSolutionRevealAccess({
    exam: {
      openAt: exam.openAt,
      closeAt: exam.closeAt,
      essayUploadGraceMinutes: exam.essayUploadGraceMinutes,
      hasPart4,
      mode: exam.mode,
      isPublished: exam.isPublished,
      solutionRevealRule: exam.solutionRevealRule,
      passScore: exam.passScore,
      maxAttempts: exam.maxAttempts,
    },
    targetClassGroupId,
    classGroupSnapshots,
    attemptProgress,
    now,
  });

  let reveal: SolutionRevealAccessResult =
    window.availability === "BEFORE_OPEN" && rawReveal.canReveal
      ? {
          canReveal: false,
          revealAt: window.openAt,
          reason: "BEFORE_CLOSE_WINDOW",
        }
      : rawReveal;

  if (
    window.availability !== "BEFORE_OPEN" &&
    exam.solutionRevealRule === SolutionRevealRule.IMMEDIATELY &&
    attemptProgress.attemptsUsed === 0
  ) {
    reveal = {
      canReveal: false,
      revealAt: null,
      reason: "SUBMIT_REQUIRED",
    };
  }

  let revealedAnswerKey: ExamAnswerKey | null = null;
  let solutionPdfUrl: string | null = null;
  let solutionYoutubeEmbedUrl: string | null = null;

  if (reveal.canReveal) {
    revealedAnswerKey = answerKey;
    if (exam.solutionPdfKey) {
      solutionPdfUrl = await createPresignedDownloadUrlForTenant(
        tenantId,
        validateExamR2Key(tenantId, exam.solutionPdfKey, "solutions")
      );
    }
    if (exam.solutionYoutubeUrl) {
      solutionYoutubeEmbedUrl = buildYoutubeEmbedUrl(exam.solutionYoutubeUrl);
    }
  }

  return {
    reveal,
    answerKey: revealedAnswerKey,
    solutionPdfUrl,
    solutionYoutubeEmbedUrl,
  };
}

async function buildSubmittedAttemptResult(
  database: ExamDbClient,
  context: ResolvedStudentExamContext,
  committed: SelectedAttemptDetailRow
): Promise<SubmittedAttemptResultDto> {
  const answers = normalizeStudentAnswersFromDb(committed.answersJson);
  const essayPhotoKeys = normalizeEssayPhotoKeysFromDb(
    committed.essayPhotoKeysJson
  );
  const essayScores = normalizeEssayScoresFromDb(committed.essayScoresJson);
  const grading = gradeExamObjectiveAnswers({
    questionsSchema: context.questionsSchema,
    answerKey: context.answerKey,
    studentAnswers: answers,
    trueFalseScoringMode: context.exam.trueFalseScoringMode,
  });

  const attemptProgress = await computeAttemptProgress(database, {
    tenantId: context.tenantId,
    examId: context.exam.id,
    studentId: context.studentId,
    maxAttempts: context.exam.maxAttempts,
  });

  const [
    essayPhotoUrls,
    { reveal, answerKey, solutionPdfUrl, solutionYoutubeEmbedUrl },
  ] = await Promise.all([
    signEssayPhotoUrlsForTenant(context.tenantId, essayPhotoKeys),
    evaluateRevealAndSignAssets(context, attemptProgress),
  ]);

  return {
    attempt: {
      id: committed.id,
      examId: committed.examId,
      classGroupId: committed.classGroupId,
      status: committed.status,
      startedAt: committed.startedAt,
      mcqDeadlineAt: committed.mcqDeadlineAt,
      essayDeadlineAt: committed.essayDeadlineAt,
      mcqLockedAt: committed.mcqLockedAt,
      submittedAt: committed.submittedAt,
      answers,
      essayPhotoKeys,
      essayPhotoUrls,
      essayScores,
      autoScore: committed.autoScore,
      essayScore: committed.essayScore,
      totalScore: committed.totalScore,
      teacherComment: committed.teacherComment,
      autoComment: committed.autoComment,
      tabSwitchCount: committed.tabSwitchCount,
    },
    grading: {
      autoScore: grading.autoScore,
      maxAutoScore: grading.maxAutoScore,
      maxEssayScore: grading.maxEssayScore,
      totalMaxScore: roundScore(context.exam.totalMaxScore),
      part1Score: grading.part1Score,
      part2Score: grading.part2Score,
      part3Score: grading.part3Score,
      hasPart4: context.hasPart4,
      itemResults: grading.itemResults,
    },
    attemptProgress,
    reveal,
    answerKey,
    solutionPdfUrl,
    solutionYoutubeEmbedUrl,
  };
}

async function finalizeOpenAttemptToDb(
  database: ExamDbClient,
  input: {
    tenantId: string;
    studentId: string;
    attempt: SelectedAttemptDetailRow;
    context: ResolvedStudentExamContext;
    answers?: unknown;
    now: Date;
  }
): Promise<SelectedAttemptDetailRow> {
  const { tenantId, studentId, context, now } = input;
  let current = input.attempt;

  if (isFinishedAttemptStatus(current.status)) {
    return current;
  }

  const finalStatus = context.hasPart4
    ? AttemptStatus.WAITING_ESSAY
    : AttemptStatus.GRADED;
  const essayPhotoCount = normalizeEssayPhotoKeysFromDb(
    current.essayPhotoKeysJson
  ).length;

  if (
    input.answers !== undefined &&
    canAcceptMcqAnswers(current.status, current.mcqDeadlineAt, now)
  ) {
    const validatedAnswers = validateDraftAnswersPayload(input.answers);
    const grading = gradeExamObjectiveAnswers({
      questionsSchema: context.questionsSchema,
      answerKey: context.answerKey,
      studentAnswers: validatedAnswers,
      trueFalseScoringMode: context.exam.trueFalseScoringMode,
    });
    const autoComment = await buildAttemptAutoCommentFromDb(database, {
      tenantId,
      userId: studentId,
      attemptId: current.id,
      status: finalStatus,
      questionsSchema: context.questionsSchema,
      answerKey: context.answerKey,
      trueFalseScoringMode: context.exam.trueFalseScoringMode,
      studentAnswers: validatedAnswers,
      essayPhotoCount,
      totalMaxScore: context.exam.totalMaxScore,
    });

    const updateResult = await database.examAttempt.updateMany({
      where: {
        id: current.id,
        userId: studentId,
        status: AttemptStatus.IN_PROGRESS,
        exam: { tenantId },
      },
      data: {
        status: finalStatus,
        mcqLockedAt: current.mcqLockedAt ?? now,
        submittedAt: now,
        autoScore: grading.autoScore,
        totalScore: context.hasPart4 ? null : grading.autoScore,
        autoComment,
        answersJson: validatedAnswers as unknown as Prisma.InputJsonValue,
      },
    });

    const refetched = await database.examAttempt.findFirst({
      where: {
        id: current.id,
        userId: studentId,
        exam: { tenantId },
      },
      select: ATTEMPT_DETAIL_SELECT,
    });

    if (!refetched) {
      throw new ExamConflictError(
        "Trạng thái phiên làm bài đã thay đổi, vui lòng tải lại trang."
      );
    }

    if (updateResult.count === 1 || isFinishedAttemptStatus(refetched.status)) {
      return refetched;
    }

    // Concurrent call transitioned IN_PROGRESS -> MCQ_LOCKED_UPLOADING_ESSAY;
    // finalize below using persisted server answers without overwriting answersJson.
    current = refetched;
  }

  const persistedAnswers = normalizeStudentAnswersFromDb(current.answersJson);
  const grading = gradeExamObjectiveAnswers({
    questionsSchema: context.questionsSchema,
    answerKey: context.answerKey,
    studentAnswers: persistedAnswers,
    trueFalseScoringMode: context.exam.trueFalseScoringMode,
  });
  const autoComment = await buildAttemptAutoCommentFromDb(database, {
    tenantId,
    userId: studentId,
    attemptId: current.id,
    status: finalStatus,
    questionsSchema: context.questionsSchema,
    answerKey: context.answerKey,
    trueFalseScoringMode: context.exam.trueFalseScoringMode,
    studentAnswers: persistedAnswers,
    essayPhotoCount,
    totalMaxScore: context.exam.totalMaxScore,
  });

  await database.examAttempt.updateMany({
    where: {
      id: current.id,
      userId: studentId,
      status: { in: OPEN_ATTEMPT_STATUSES },
      exam: { tenantId },
    },
    data: {
      status: finalStatus,
      mcqLockedAt: current.mcqLockedAt ?? now,
      submittedAt: now,
      autoScore: grading.autoScore,
      totalScore: context.hasPart4 ? null : grading.autoScore,
      autoComment,
    },
  });

  const committed = await database.examAttempt.findFirst({
    where: {
      id: current.id,
      userId: studentId,
      exam: { tenantId },
    },
    select: ATTEMPT_DETAIL_SELECT,
  });

  if (!committed || !isFinishedAttemptStatus(committed.status)) {
    throw new ExamConflictError(
      "Trạng thái phiên làm bài đã thay đổi, vui lòng tải lại trang."
    );
  }

  return committed;
}

async function buildFinalizedLockSessionResponse(
  database: ExamDbClient,
  context: ResolvedStudentExamContext,
  committed: SelectedAttemptDetailRow
): Promise<ExamAttemptSessionDto & { submittedResult: SubmittedAttemptResultDto }> {
  const submittedResult = await buildSubmittedAttemptResult(
    database,
    context,
    committed
  );
  return {
    ...mapAttemptSessionDto(committed, context.exam, {
      isResumed: true,
      attemptsUsed: submittedResult.attemptProgress.attemptsUsed,
      hasPart4: context.hasPart4,
      essayPhotoKeys: submittedResult.attempt.essayPhotoKeys,
      essayPhotoUrls: submittedResult.attempt.essayPhotoUrls,
    }),
    submittedResult,
  };
}

/**
 * Lock Phase 1 (Parts I–III) for an attempt and enter `MCQ_LOCKED_UPLOADING_ESSAY`
 * when Part IV + essay upload grace apply, or finalize immediately otherwise.
 */
export async function lockExamAttemptMcq(
  database: ExamDbClient,
  input: {
    tenantId: string;
    userId: string;
    attemptId: string;
    answers?: unknown;
    now?: Date;
  }
): Promise<ExamAttemptSessionDto & { submittedResult?: SubmittedAttemptResultDto }> {
  const now = input.now ?? new Date();
  const header = await loadOwnedAttemptHeader(database, input);
  const context = await resolveStudentExamContext(database, {
    tenantId: header.tenantId,
    userId: header.studentId,
    examId: header.examId,
    classGroupId: header.classGroupId,
    now,
    skipPaywallCheck: true,
  });

  const attempt = await database.examAttempt.findFirst({
    where: {
      id: header.attemptId,
      userId: header.studentId,
      exam: { tenantId: header.tenantId },
    },
    select: ATTEMPT_DETAIL_SELECT,
  });

  if (!attempt) {
    throw new ExamNotFoundError(
      "Không tìm thấy phiên làm bài trong không gian này."
    );
  }

  if (isFinishedAttemptStatus(attempt.status)) {
    return buildFinalizedLockSessionResponse(database, context, attempt);
  }

  if (attempt.status === AttemptStatus.MCQ_LOCKED_UPLOADING_ESSAY) {
    const progress = await computeAttemptProgress(database, {
      tenantId: header.tenantId,
      examId: header.examId,
      studentId: header.studentId,
      maxAttempts: context.exam.maxAttempts,
    });
    return buildAttemptSessionDto(header.tenantId, attempt, context.exam, {
      isResumed: true,
      attemptsUsed: progress.attemptsUsed,
      hasPart4: context.hasPart4,
    });
  }

  const shouldFinalizeStraight =
    !context.hasPart4 ||
    context.exam.essayUploadGraceMinutes <= 0 ||
    (attempt.essayDeadlineAt !== null &&
      now.getTime() >
        attempt.essayDeadlineAt.getTime() + AUTO_SUBMIT_SERVER_GRACE_MS);

  if (shouldFinalizeStraight) {
    const committed = await finalizeOpenAttemptToDb(database, {
      tenantId: header.tenantId,
      studentId: header.studentId,
      attempt,
      context,
      answers: input.answers,
      now,
    });
    return buildFinalizedLockSessionResponse(database, context, committed);
  }

  const acceptClientAnswers =
    input.answers !== undefined &&
    canAcceptMcqAnswers(attempt.status, attempt.mcqDeadlineAt, now);
  const validatedAnswers = acceptClientAnswers
    ? validateDraftAnswersPayload(input.answers)
    : undefined;
  const studentAnswers =
    validatedAnswers ?? normalizeStudentAnswersFromDb(attempt.answersJson);

  const grading = gradeExamObjectiveAnswers({
    questionsSchema: context.questionsSchema,
    answerKey: context.answerKey,
    studentAnswers,
    trueFalseScoringMode: context.exam.trueFalseScoringMode,
  });

  await database.examAttempt.updateMany({
    where: {
      id: attempt.id,
      userId: header.studentId,
      status: AttemptStatus.IN_PROGRESS,
      exam: { tenantId: header.tenantId },
    },
    data: {
      status: AttemptStatus.MCQ_LOCKED_UPLOADING_ESSAY,
      mcqLockedAt: attempt.mcqLockedAt ?? now,
      autoScore: grading.autoScore,
      ...(validatedAnswers !== undefined
        ? { answersJson: validatedAnswers as unknown as Prisma.InputJsonValue }
        : {}),
    },
  });

  const committed = await database.examAttempt.findFirst({
    where: {
      id: attempt.id,
      userId: header.studentId,
      exam: { tenantId: header.tenantId },
    },
    select: ATTEMPT_DETAIL_SELECT,
  });

  if (!committed) {
    throw new ExamConflictError(
      "Trạng thái phiên làm bài đã thay đổi, vui lòng tải lại trang."
    );
  }

  if (isFinishedAttemptStatus(committed.status)) {
    return buildFinalizedLockSessionResponse(database, context, committed);
  }

  if (committed.status !== AttemptStatus.MCQ_LOCKED_UPLOADING_ESSAY) {
    throw new ExamConflictError(
      "Trạng thái phiên làm bài đã thay đổi, vui lòng tải lại trang."
    );
  }

  const progress = await computeAttemptProgress(database, {
    tenantId: header.tenantId,
    examId: header.examId,
    studentId: header.studentId,
    maxAttempts: context.exam.maxAttempts,
  });

  return buildAttemptSessionDto(header.tenantId, committed, context.exam, {
    isResumed: true,
    attemptsUsed: progress.attemptsUsed,
    hasPart4: context.hasPart4,
  });
}

/**
 * Idempotently finalize an exam attempt, grade objective answers, and return a
 * safe result respecting `evaluateSolutionRevealAccess`.
 */
export async function submitExamAttempt(
  database: ExamDbClient,
  input: {
    tenantId: string;
    userId: string;
    attemptId: string;
    answers?: unknown;
    now?: Date;
  }
): Promise<SubmittedAttemptResultDto> {
  const now = input.now ?? new Date();
  const header = await loadOwnedAttemptHeader(database, input);
  const context = await resolveStudentExamContext(database, {
    tenantId: header.tenantId,
    userId: header.studentId,
    examId: header.examId,
    classGroupId: header.classGroupId,
    now,
    skipPaywallCheck: true,
  });

  const attempt = await database.examAttempt.findFirst({
    where: {
      id: header.attemptId,
      userId: header.studentId,
      exam: { tenantId: header.tenantId },
    },
    select: ATTEMPT_DETAIL_SELECT,
  });

  if (!attempt) {
    throw new ExamNotFoundError(
      "Không tìm thấy phiên làm bài trong không gian này."
    );
  }

  const committed = await finalizeOpenAttemptToDb(database, {
    tenantId: header.tenantId,
    studentId: header.studentId,
    attempt,
    context,
    answers: input.answers,
    now,
  });

  return buildSubmittedAttemptResult(database, context, committed);
}

function parseTabSwitchLogsFromDb(raw: unknown): TabSwitchLogEntry[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const entries: TabSwitchLogEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      continue;
    }
    const record = item as Record<string, unknown>;
    if (
      typeof record.eventType !== "string" ||
      !VALID_TAB_EVENT_TYPES.has(record.eventType as AttemptTabEventType) ||
      typeof record.timestamp !== "string" ||
      typeof record.exempted !== "boolean"
    ) {
      continue;
    }
    entries.push({
      eventType: record.eventType as AttemptTabEventType,
      timestamp: record.timestamp,
      exempted: record.exempted,
      ...(typeof record.reason === "string" ? { reason: record.reason } : {}),
    });
  }
  return entries;
}

function findEarliestUnclosedCameraStartMs(
  logs: TabSwitchLogEntry[]
): number | null {
  let earliestMs: number | null = null;
  for (let i = logs.length - 1; i >= 0; i--) {
    const entry = logs[i];
    if (!entry) {
      continue;
    }
    if (
      entry.eventType === "CAMERA_EXEMPTION_END" ||
      entry.exempted === false
    ) {
      break;
    }
    if (entry.eventType === "CAMERA_EXEMPTION_START") {
      const parsedMs = Date.parse(entry.timestamp);
      if (Number.isFinite(parsedMs)) {
        // Stop walking backwards once we cross an expired >90s gap so an
        // orphaned unclosed start does not poison a fresh camera session.
        if (
          earliestMs !== null &&
          earliestMs - parsedMs > CAMERA_EXEMPTION_MAX_MS
        ) {
          break;
        }
        earliestMs = parsedMs;
      }
    }
  }
  return earliestMs;
}

function isValidCameraExemptionWindow(input: {
  hasPart4: boolean;
  isCameraExemption?: boolean;
  cameraExemptionStartedAt?: Date | null;
  logs: TabSwitchLogEntry[];
  now: Date;
}): boolean {
  if (!input.hasPart4 || input.isCameraExemption === false) {
    return false;
  }

  const serverStartMs = findEarliestUnclosedCameraStartMs(input.logs);
  if (serverStartMs === null) {
    return false;
  }

  const nowMs = input.now.getTime();
  let effectiveStartMs = serverStartMs;
  if (input.cameraExemptionStartedAt != null) {
    const rawClientMs = input.cameraExemptionStartedAt.getTime();
    if (rawClientMs > nowMs + CAMERA_CLOCK_SKEW_MS) {
      return false;
    }
    const clientStartMs = Math.min(rawClientMs, nowMs);
    effectiveStartMs = Math.min(clientStartMs, serverStartMs);
  }

  const elapsedMs = nowMs - effectiveStartMs;
  return elapsedMs >= 0 && elapsedMs <= CAMERA_EXEMPTION_MAX_MS;
}

/**
 * Record an anti-cheat visibility/blur or camera-exemption event inside a
 * per-attempt advisory-locked transaction, enforcing 90s camera & essay-grace
 * exemptions and optional auto-submission on `tabSwitchCount > maxTabSwitches`.
 */
export async function recordAttemptTabEvent(
  database: PrismaClient,
  input: {
    tenantId: string;
    userId: string;
    attemptId: string;
    eventType: AttemptTabEventType;
    isCameraExemption?: boolean;
    cameraExemptionStartedAt?: Date | null;
    now?: Date;
  }
): Promise<RecordAttemptTabEventResult> {
  const tenantId = requireTenantId(input.tenantId);
  const attemptId = requireEntityId(
    input.attemptId,
    "Không tìm thấy phiên làm bài trong không gian này."
  );
  if (!VALID_TAB_EVENT_TYPES.has(input.eventType)) {
    throw new ExamValidationError(
      "Loại sự kiện giám sát không hợp lệ.",
      "INVALID_TAB_EVENT_TYPE"
    );
  }
  if (
    input.cameraExemptionStartedAt !== undefined &&
    input.cameraExemptionStartedAt !== null &&
    (!(input.cameraExemptionStartedAt instanceof Date) ||
      Number.isNaN(input.cameraExemptionStartedAt.getTime()))
  ) {
    throw new ExamValidationError(
      "Thời điểm bắt đầu miễn trừ camera không hợp lệ.",
      "INVALID_DATE"
    );
  }

  const now = input.now ?? new Date();
  const student = await verifyActiveStudentInTenant(
    database,
    tenantId,
    input.userId,
    "Bạn không có quyền truy cập phiên làm bài này."
  );

  const lockKey = `tab_event:${attemptId}`;

  return database.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey})::bigint)`;

    const attempt = await tx.examAttempt.findFirst({
      where: {
        id: attemptId,
        userId: student.id,
        exam: { tenantId },
      },
      select: {
        id: true,
        status: true,
        mcqLockedAt: true,
        answersJson: true,
        essayPhotoKeysJson: true,
        tabSwitchCount: true,
        tabSwitchLogsJson: true,
        exam: {
          select: {
            totalMaxScore: true,
            maxTabSwitches: true,
            autoSubmitOnMaxTab: true,
            questionsSchemaJson: true,
            answerKeyJson: true,
            trueFalseScoringMode: true,
          },
        },
      },
    });

    if (!attempt) {
      throw new ExamNotFoundError(
        "Không tìm thấy phiên làm bài trong không gian này."
      );
    }

    if (isFinishedAttemptStatus(attempt.status)) {
      return {
        tabSwitchCount: attempt.tabSwitchCount,
        maxTabSwitches: attempt.exam.maxTabSwitches,
        autoSubmitted: false,
        exempted: true,
        attemptStatus: attempt.status,
      };
    }

    const logs = parseTabSwitchLogsFromDb(attempt.tabSwitchLogsJson);
    const questionsSchema = normalizeQuestionsSchemaFromDb(
      attempt.exam.questionsSchemaJson
    );
    const hasPart4 = hasPart4Questions(questionsSchema);

    let exempted = false;
    let reason: string | undefined;

    if (
      input.eventType === "CAMERA_EXEMPTION_START" ||
      input.eventType === "CAMERA_EXEMPTION_END"
    ) {
      exempted = true;
    } else if (attempt.status === AttemptStatus.MCQ_LOCKED_UPLOADING_ESSAY) {
      exempted = true;
      reason = "MCQ_LOCKED_UPLOADING_ESSAY";
    } else if (
      isValidCameraExemptionWindow({
        hasPart4,
        isCameraExemption: input.isCameraExemption,
        cameraExemptionStartedAt: input.cameraExemptionStartedAt,
        logs,
        now,
      })
    ) {
      exempted = true;
      reason = "CAMERA_EXEMPTION";
    }

    const nextCount = exempted
      ? attempt.tabSwitchCount
      : attempt.tabSwitchCount + 1;
    const nextLogs = [
      ...logs,
      {
        eventType: input.eventType,
        timestamp: now.toISOString(),
        exempted,
        ...(reason ? { reason } : {}),
      } satisfies TabSwitchLogEntry,
    ].slice(-MAX_TAB_SWITCH_LOGS);

    const shouldAutoSubmit =
      !exempted &&
      attempt.exam.autoSubmitOnMaxTab &&
      nextCount > attempt.exam.maxTabSwitches;

    let autoSubmitFields:
      | {
          status: AttemptStatus;
          mcqLockedAt: Date;
          submittedAt: Date;
          autoScore: number;
          totalScore: number | null;
          autoComment: string;
        }
      | undefined;

    if (shouldAutoSubmit) {
      const answerKey = normalizeAnswerKeyFromDb(attempt.exam.answerKeyJson);
      const studentAnswers = normalizeStudentAnswersFromDb(attempt.answersJson);
      const grading = gradeExamObjectiveAnswers({
        questionsSchema,
        answerKey,
        studentAnswers,
        trueFalseScoringMode: attempt.exam.trueFalseScoringMode,
      });
      const finalStatus = hasPart4
        ? AttemptStatus.WAITING_ESSAY
        : AttemptStatus.GRADED;
      const autoComment = await buildAttemptAutoCommentFromDb(tx, {
        tenantId,
        userId: student.id,
        attemptId,
        status: finalStatus,
        questionsSchema,
        answerKey,
        trueFalseScoringMode: attempt.exam.trueFalseScoringMode,
        studentAnswers,
        essayPhotoCount: normalizeEssayPhotoKeysFromDb(attempt.essayPhotoKeysJson)
          .length,
        totalMaxScore: attempt.exam.totalMaxScore,
      });
      autoSubmitFields = {
        status: finalStatus,
        mcqLockedAt: attempt.mcqLockedAt ?? now,
        submittedAt: now,
        autoScore: grading.autoScore,
        totalScore: hasPart4 ? null : grading.autoScore,
        autoComment,
      };
    }

    const [updated] = await tx.examAttempt.updateManyAndReturn({
      where: {
        id: attemptId,
        userId: student.id,
        status: { in: OPEN_ATTEMPT_STATUSES },
        exam: { tenantId },
      },
      data: {
        ...(exempted ? {} : { tabSwitchCount: nextCount }),
        tabSwitchLogsJson: nextLogs as unknown as Prisma.InputJsonValue,
        ...(autoSubmitFields ?? {}),
      },
      select: {
        status: true,
        tabSwitchCount: true,
      },
    });

    if (!updated) {
      const latest = await tx.examAttempt.findFirst({
        where: { id: attemptId, userId: student.id, exam: { tenantId } },
        select: { status: true, tabSwitchCount: true },
      });
      if (latest && isFinishedAttemptStatus(latest.status)) {
        return {
          tabSwitchCount: latest.tabSwitchCount,
          maxTabSwitches: attempt.exam.maxTabSwitches,
          autoSubmitted: false,
          exempted: true,
          attemptStatus: latest.status,
        };
      }
      throw new ExamConflictError(
        "Trạng thái phiên làm bài đã thay đổi, vui lòng tải lại trang."
      );
    }

    return {
      tabSwitchCount: updated.tabSwitchCount,
      maxTabSwitches: attempt.exam.maxTabSwitches,
      autoSubmitted: shouldAutoSubmit,
      exempted,
      attemptStatus: updated.status,
    };
  });
}

/**
 * List a student's attempts and safe exam policy metadata after finalizing any
 * expired orphan attempts for that student and exam.
 */
export async function listStudentExamAttempts(
  database: ExamDbClient,
  input: {
    tenantId: string;
    userId: string;
    examId: string;
    classGroupId?: string | null;
    now?: Date;
  }
): Promise<StudentExamAttemptsListDto> {
  const context = await resolveStudentExamContext(database, {
    ...input,
    skipPaywallCheck: true,
  });
  const { tenantId, studentId, now, hasPart4, exam } = context;

  await finalizeExpiredOrphanAttempts(database, {
    tenantId,
    examId: exam.id,
    userId: studentId,
    now,
  });

  const rows = await database.examAttempt.findMany({
    where: {
      examId: exam.id,
      userId: studentId,
      exam: { tenantId },
    },
    orderBy: [{ startedAt: "desc" }, { createdAt: "desc" }],
    select: {
      ...ATTEMPT_SUMMARY_SELECT,
      updatedAt: true,
      answersJson: true,
      essayPhotoKeysJson: true,
    },
  });

  let attemptsUsed = 0;
  let activeRow: (typeof rows)[number] | null = null;
  const attempts: StudentExamAttemptSummaryDto[] = [];

  for (const row of rows) {
    if (isFinishedAttemptStatus(row.status)) {
      attemptsUsed += 1;
    } else if (activeRow === null) {
      activeRow = row;
    }

    attempts.push({
      id: row.id,
      examId: row.examId,
      classGroupId: row.classGroupId,
      status: row.status,
      startedAt: row.startedAt,
      mcqDeadlineAt: row.mcqDeadlineAt,
      essayDeadlineAt: row.essayDeadlineAt,
      mcqLockedAt: row.mcqLockedAt,
      submittedAt: row.submittedAt,
      autoScore: row.autoScore,
      essayScore: row.essayScore,
      totalScore: row.totalScore,
      teacherComment: row.teacherComment,
      autoComment: row.autoComment,
      tabSwitchCount: row.tabSwitchCount,
      createdAt: row.createdAt,
    });
  }

  const activeAttempt = activeRow
    ? await buildAttemptSessionDto(tenantId, activeRow, exam, {
        isResumed: true,
        attemptsUsed,
        hasPart4,
      })
    : null;

  return {
    examId: exam.id,
    title: exam.title,
    mode: exam.mode,
    durationMinutes: exam.durationMinutes,
    essayUploadGraceMinutes: exam.essayUploadGraceMinutes,
    maxAttempts: exam.maxAttempts,
    maxTabSwitches: exam.maxTabSwitches,
    autoSubmitOnMaxTab: exam.autoSubmitOnMaxTab,
    solutionRevealRule: exam.solutionRevealRule,
    hasPart4,
    totalMaxScore: roundScore(exam.totalMaxScore),
    attemptsUsed,
    remainingAttempts: Math.max(0, exam.maxAttempts - attemptsUsed),
    activeAttempt,
    attempts,
  };
}

/**
 * Fetch detailed state for a single student attempt (either active session or
 * submitted result with reveal gating) after finalizing expired orphans.
 */
export async function getStudentExamAttemptDetail(
  database: ExamDbClient,
  input: {
    tenantId: string;
    userId: string;
    attemptId: string;
    now?: Date;
  }
): Promise<StudentExamAttemptDetailDto> {
  const now = input.now ?? new Date();
  const header = await loadOwnedAttemptHeader(database, input);

  await finalizeExpiredOrphanAttempts(database, {
    tenantId: header.tenantId,
    examId: header.examId,
    userId: header.studentId,
    now,
  });

  const context = await resolveStudentExamContext(database, {
    tenantId: header.tenantId,
    userId: header.studentId,
    examId: header.examId,
    classGroupId: header.classGroupId,
    now,
    skipPaywallCheck: true,
  });

  const attempt = await database.examAttempt.findFirst({
    where: {
      id: header.attemptId,
      userId: header.studentId,
      exam: { tenantId: header.tenantId },
    },
    select: ATTEMPT_DETAIL_SELECT,
  });

  if (!attempt) {
    throw new ExamNotFoundError(
      "Không tìm thấy phiên làm bài trong không gian này."
    );
  }

  if (isFinishedAttemptStatus(attempt.status)) {
    const result = await buildSubmittedAttemptResult(database, context, attempt);
    return { kind: "SUBMITTED", result };
  }

  const progress = await computeAttemptProgress(database, {
    tenantId: header.tenantId,
    examId: header.examId,
    studentId: header.studentId,
    maxAttempts: context.exam.maxAttempts,
  });

  return {
    kind: "ACTIVE",
    session: await buildAttemptSessionDto(
      header.tenantId,
      attempt,
      context.exam,
      {
        isResumed: true,
        attemptsUsed: progress.attemptsUsed,
        hasPart4: context.hasPart4,
      }
    ),
  };
}
