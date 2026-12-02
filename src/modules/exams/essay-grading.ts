import {
  AttemptStatus,
  ExamMode,
  Prisma,
  type PrismaClient,
} from "@prisma/client";
import {
  AUTO_SUBMIT_SERVER_GRACE_MS,
  finalizeExpiredOrphanAttempts,
} from "@/modules/exams/attempts";
import { buildAttemptAutoCommentFromDb } from "@/modules/exams/auto-comment";
import {
  ExamAccessError,
  ExamConflictError,
  ExamNotFoundError,
  ExamValidationError,
} from "@/modules/exams/errors";
import {
  type ExamPart4Question,
  type ExamQuestionsSchema,
  hasPart4Questions,
  roundScore,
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
  UNSAFE_OBJECT_KEYS,
  normalizeAnswerKeyFromDb,
  normalizeEssayPhotoKeysFromDb,
  normalizeEssayScoresFromDb,
  normalizeQuestionsSchemaFromDb,
  requireEntityId,
  requireTenantId,
  verifyActiveStudentInTenant,
} from "@/modules/exams/student-context";

export {
  type EssayPhotoUrlDto,
  normalizeEssayPhotoKeysFromDb,
  normalizeEssayScoresFromDb,
  signEssayPhotoUrlsForTenant,
};

export const MAX_ESSAY_PHOTOS = 10;
export const MAX_TEACHER_COMMENT_LENGTH = 2000;

export type TeacherSubmissionStatusFilter = "WAITING_ESSAY" | "GRADED" | "ALL";

export interface StudentAttemptEssayPhotosResult {
  attemptId: string;
  essayPhotoKeys: string[];
  photoUrls: EssayPhotoUrlDto[];
}

export interface TeacherSubmissionExamSummaryDto {
  id: string;
  title: string;
  mode: ExamMode;
  totalMaxScore: number;
  maxAutoScore: number;
  maxEssayScore: number;
  hasPart4: boolean;
  part4Questions: ExamPart4Question[];
}

export interface TeacherSubmissionStudentDto {
  id: string;
  fullName: string;
  phone: string | null;
  schoolGrade: string | null;
}

export interface TeacherSubmissionClassGroupDto {
  id: string;
  name: string;
}

export interface TeacherSubmissionSummaryDto {
  attemptId: string;
  examId: string;
  status: AttemptStatus;
  student: TeacherSubmissionStudentDto;
  classGroup: TeacherSubmissionClassGroupDto | null;
  startedAt: Date;
  submittedAt: Date | null;
  autoScore: number | null;
  essayScore: number | null;
  totalScore: number | null;
  essayPhotoCount: number;
  tabSwitchCount: number;
  hasTeacherComment: boolean;
  autoComment: string | null;
}

export interface TeacherExamSubmissionsListDto {
  exam: TeacherSubmissionExamSummaryDto;
  classGroups: Array<{
    id: string;
    name: string;
    joinCode: string;
  }>;
  counts: {
    waitingEssay: number;
    graded: number;
    total: number;
  };
  submissions: TeacherSubmissionSummaryDto[];
}

export interface TeacherSubmissionDetailDto {
  attemptId: string;
  examId: string;
  examTitle: string;
  status: AttemptStatus;
  student: TeacherSubmissionStudentDto;
  classGroup: TeacherSubmissionClassGroupDto | null;
  startedAt: Date;
  submittedAt: Date | null;
  mcqLockedAt: Date | null;
  autoScore: number | null;
  maxAutoScore: number;
  essayScore: number | null;
  maxEssayScore: number;
  totalScore: number | null;
  totalMaxScore: number;
  tabSwitchCount: number;
  hasPart4: boolean;
  part4Questions: ExamPart4Question[];
  essayScores: Record<string, number> | null;
  teacherComment: string | null;
  autoComment: string | null;
  essayPhotoKeys: string[];
  essayPhotoUrls: EssayPhotoUrlDto[];
}

const FINISHED_STATUS_SET: ReadonlySet<AttemptStatus> = new Set(
  FINISHED_ATTEMPT_STATUSES
);

const SUBMISSION_STATUS_SORT_RANK: Record<AttemptStatus, number> = {
  [AttemptStatus.WAITING_ESSAY]: 0,
  [AttemptStatus.SUBMITTED]: 1,
  [AttemptStatus.GRADED]: 2,
  [AttemptStatus.IN_PROGRESS]: 3,
  [AttemptStatus.MCQ_LOCKED_UPLOADING_ESSAY]: 4,
};

const TEACHER_EXAM_SELECT = {
  id: true,
  courseId: true,
  title: true,
  mode: true,
  totalMaxScore: true,
  questionsSchemaJson: true,
  answerKeyJson: true,
  trueFalseScoringMode: true,
} as const;

const TEACHER_SUBMISSION_SCALAR_SELECT = {
  id: true,
  examId: true,
  userId: true,
  status: true,
  startedAt: true,
  submittedAt: true,
  mcqLockedAt: true,
  autoScore: true,
  essayScore: true,
  totalScore: true,
  tabSwitchCount: true,
  answersJson: true,
  essayScoresJson: true,
  teacherComment: true,
  autoComment: true,
  essayPhotoKeysJson: true,
} as const;

const TEACHER_SUBMISSION_RELATIONS_SELECT = {
  user: {
    select: {
      id: true,
      fullName: true,
      phone: true,
      schoolGrade: true,
    },
  },
  classGroup: {
    select: {
      id: true,
      name: true,
    },
  },
} as const;

function validateAndDedupeEssayPhotoKeys(
  tenantId: string,
  rawKeys: unknown
): string[] {
  if (
    !Array.isArray(rawKeys) ||
    rawKeys.some((item) => typeof item !== "string")
  ) {
    throw new ExamValidationError(
      "Danh sách khóa ảnh bài làm tự luận không hợp lệ.",
      "INVALID_ESSAY_PHOTO_KEYS"
    );
  }

  // Enforce the upload cap prior to deduplication so oversized client payloads
  // are always rejected explicitly.
  if (rawKeys.length > MAX_ESSAY_PHOTOS) {
    throw new ExamValidationError(
      `Chỉ được đính kèm tối đa ${MAX_ESSAY_PHOTOS} ảnh bài làm tự luận.`,
      "TOO_MANY_ESSAY_PHOTOS"
    );
  }

  const deduped: string[] = [];
  const seen = new Set<string>();
  for (const rawKey of rawKeys) {
    const validKey = validateExamR2Key(tenantId, rawKey, "essays");
    if (!seen.has(validKey)) {
      seen.add(validKey);
      deduped.push(validKey);
    }
  }
  return deduped;
}

async function resolveOwnedAttemptContext(
  database: ExamDbClient,
  input: {
    tenantId: string;
    userId: string;
    attemptId: string;
  }
): Promise<{ tenantId: string; attemptId: string; studentId: string }> {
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

  return {
    tenantId,
    attemptId,
    studentId: student.id,
  };
}

/**
 * Fetch and sign the student's uploaded Part IV essay photo keys for an owned
 * attempt inside the current tenant.
 */
export async function getStudentAttemptEssayPhotoUrls(
  database: ExamDbClient,
  input: {
    tenantId: string;
    userId: string;
    attemptId: string;
  }
): Promise<StudentAttemptEssayPhotosResult> {
  const { tenantId, attemptId, studentId } = await resolveOwnedAttemptContext(
    database,
    input
  );

  const attempt = await database.examAttempt.findFirst({
    where: {
      id: attemptId,
      userId: studentId,
      exam: { tenantId },
    },
    select: {
      id: true,
      essayPhotoKeysJson: true,
    },
  });

  if (!attempt) {
    throw new ExamNotFoundError(
      "Không tìm thấy phiên làm bài trong không gian này."
    );
  }

  const essayPhotoKeys = normalizeEssayPhotoKeysFromDb(
    attempt.essayPhotoKeysJson
  );
  const photoUrls = await signEssayPhotoUrlsForTenant(tenantId, essayPhotoKeys);

  return {
    attemptId: attempt.id,
    essayPhotoKeys,
    photoUrls,
  };
}

/**
 * Replace the ordered list of Part IV essay photo R2 keys for an open student
 * attempt while enforcing Part IV presence, upload deadline grace, and R2
 * tenant/folder isolation without mutating objective answers or lock state.
 */
export async function updateStudentAttemptEssayPhotos(
  database: ExamDbClient,
  input: {
    tenantId: string;
    userId: string;
    attemptId: string;
    photoKeys: string[];
    now?: Date;
  }
): Promise<StudentAttemptEssayPhotosResult> {
  const { tenantId, attemptId, studentId } = await resolveOwnedAttemptContext(
    database,
    input
  );
  const now = input.now ?? new Date();

  const dedupedKeys = validateAndDedupeEssayPhotoKeys(tenantId, input.photoKeys);

  const attempt = await database.examAttempt.findFirst({
    where: {
      id: attemptId,
      userId: studentId,
      exam: { tenantId },
    },
    select: {
      id: true,
      status: true,
      mcqDeadlineAt: true,
      essayDeadlineAt: true,
      exam: {
        select: {
          mode: true,
          questionsSchemaJson: true,
        },
      },
    },
  });

  if (!attempt) {
    throw new ExamNotFoundError(
      "Không tìm thấy phiên làm bài trong không gian này."
    );
  }

  const questionsSchema = normalizeQuestionsSchemaFromDb(
    attempt.exam.questionsSchemaJson
  );
  if (!hasPart4Questions(questionsSchema)) {
    throw new ExamValidationError(
      "Đề thi này không có phần Tự luận (Phần IV).",
      "EXAM_HAS_NO_PART4"
    );
  }

  if (!OPEN_ATTEMPT_STATUSES.includes(attempt.status)) {
    throw new ExamAccessError(
      "Bài thi đã được nộp, không thể cập nhật ảnh tự luận.",
      "ATTEMPT_ALREADY_SUBMITTED"
    );
  }

  if (attempt.exam.mode === ExamMode.TIMED_EXAM) {
    const uploadDeadline = attempt.essayDeadlineAt ?? attempt.mcqDeadlineAt;
    if (
      uploadDeadline !== null &&
      now.getTime() > uploadDeadline.getTime() + AUTO_SUBMIT_SERVER_GRACE_MS
    ) {
      throw new ExamAccessError(
        "Đã quá thời hạn tải ảnh bài làm tự luận.",
        "ESSAY_UPLOAD_DEADLINE_PASSED"
      );
    }
  }

  const updated = await database.examAttempt.updateMany({
    where: {
      id: attempt.id,
      userId: studentId,
      status: { in: OPEN_ATTEMPT_STATUSES },
      exam: { tenantId },
    },
    data: {
      essayPhotoKeysJson: dedupedKeys,
    },
  });

  if (updated.count === 0) {
    throw new ExamAccessError(
      "Bài thi đã được nộp, không thể cập nhật ảnh tự luận.",
      "ATTEMPT_ALREADY_SUBMITTED"
    );
  }

  const photoUrls = await signEssayPhotoUrlsForTenant(tenantId, dedupedKeys);

  return {
    attemptId: attempt.id,
    essayPhotoKeys: dedupedKeys,
    photoUrls,
  };
}

function validateOptionalNowDate(raw: Date | undefined): Date {
  if (raw === undefined) {
    return new Date();
  }
  if (!(raw instanceof Date) || Number.isNaN(raw.getTime())) {
    throw new ExamValidationError("Thời gian kiểm tra không hợp lệ.", "INVALID_DATE");
  }
  return raw;
}

function computeExamScoreBreakdown(questionsSchema: ExamQuestionsSchema): {
  maxAutoScore: number;
  maxEssayScore: number;
  hasPart4: boolean;
  part4Questions: ExamPart4Question[];
} {
  let maxAutoScore = 0;
  for (const part of [
    questionsSchema.part1,
    questionsSchema.part2,
    questionsSchema.part3,
  ]) {
    for (const q of part) {
      maxAutoScore = roundScore(maxAutoScore + q.maxScore);
    }
  }

  let maxEssayScore = 0;
  for (const q of questionsSchema.part4) {
    maxEssayScore = roundScore(maxEssayScore + q.maxScore);
  }

  return {
    maxAutoScore,
    maxEssayScore,
    hasPart4: hasPart4Questions(questionsSchema),
    part4Questions: questionsSchema.part4,
  };
}

function compareTeacherSubmissions(
  a: TeacherSubmissionSummaryDto,
  b: TeacherSubmissionSummaryDto
): number {
  const rankA = SUBMISSION_STATUS_SORT_RANK[a.status] ?? 99;
  const rankB = SUBMISSION_STATUS_SORT_RANK[b.status] ?? 99;
  if (rankA !== rankB) {
    return rankA - rankB;
  }

  const timeA = (a.submittedAt ?? a.startedAt).getTime();
  const timeB = (b.submittedAt ?? b.startedAt).getTime();
  if (timeA !== timeB) {
    return a.status === AttemptStatus.GRADED ? timeB - timeA : timeA - timeB;
  }

  const startDiff =
    a.status === AttemptStatus.GRADED
      ? b.startedAt.getTime() - a.startedAt.getTime()
      : a.startedAt.getTime() - b.startedAt.getTime();
  if (startDiff !== 0) {
    return startDiff;
  }

  return a.attemptId.localeCompare(b.attemptId);
}

function normalizeTeacherCommentInput(raw: unknown): string | null {
  if (raw === undefined || raw === null) {
    return null;
  }
  if (typeof raw !== "string") {
    throw new ExamValidationError(
      "Nhận xét của giáo viên không hợp lệ.",
      "INVALID_TEACHER_COMMENT"
    );
  }
  // Strip ASCII control characters before tag-stripping so payloads like
  // "<\u0000script>" cannot bypass the tag regex and reassemble after cleanup.
  let cleaned = raw.replace(
    /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g,
    ""
  );
  // Repeatedly strip HTML tags/comments (including nested & unclosed tag prefixes)
  // while preserving math inequalities like "x < 5" and "a < b".
  let previous: string;
  do {
    previous = cleaned;
    cleaned = cleaned
      .replace(/<!--[\s\S]*?(?:-->|$)/g, "")
      .replace(/<\/?[a-zA-Z][^>]*>?/g, "");
  } while (cleaned !== previous);

  const trimmed = cleaned.trim();
  if (trimmed.length === 0) {
    return null;
  }
  if (trimmed.length > MAX_TEACHER_COMMENT_LENGTH) {
    throw new ExamValidationError(
      `Nhận xét của giáo viên tối đa ${MAX_TEACHER_COMMENT_LENGTH} ký tự.`,
      "TEACHER_COMMENT_TOO_LONG"
    );
  }
  return trimmed;
}

function validateAndNormalizeEssayScoresInput(
  rawScores: unknown,
  part4Questions: ExamPart4Question[]
): {
  normalizedScores: Record<string, number>;
  essayScore: number;
} {
  if (!rawScores || typeof rawScores !== "object" || Array.isArray(rawScores)) {
    throw new ExamValidationError(
      "Bảng điểm tự luận không hợp lệ.",
      "INVALID_ESSAY_SCORES"
    );
  }

  const record = rawScores as Record<string, unknown>;
  const part4ByKey = new Map<string, ExamPart4Question>();
  for (const q of part4Questions) {
    part4ByKey.set(String(q.questionNumber), q);
  }

  for (const key of Object.keys(record)) {
    if (UNSAFE_OBJECT_KEYS.has(key) || !part4ByKey.has(key)) {
      throw new ExamValidationError(
        `Câu tự luận số ${key} không nằm trong cấu trúc Phần IV của đề thi.`,
        "UNKNOWN_ESSAY_QUESTION"
      );
    }
  }

  // Also reject explicit own __proto__ property if created via JSON.parse.
  if (Object.prototype.hasOwnProperty.call(record, "__proto__")) {
    throw new ExamValidationError(
      "Bảng điểm tự luận chứa khóa không hợp lệ.",
      "UNKNOWN_ESSAY_QUESTION"
    );
  }

  const normalizedScores: Record<string, number> = {};
  let essayScore = 0;

  for (const q of part4Questions) {
    const key = String(q.questionNumber);
    if (!Object.prototype.hasOwnProperty.call(record, key)) {
      throw new ExamValidationError(
        `Thiếu điểm cho câu tự luận số ${key}.`,
        "MISSING_ESSAY_QUESTION_SCORE"
      );
    }

    const rawVal = record[key];
    if (typeof rawVal !== "number" || !Number.isFinite(rawVal)) {
      throw new ExamValidationError(
        `Điểm câu tự luận số ${key} phải là số hợp lệ.`,
        "INVALID_ESSAY_SCORE"
      );
    }
    if (rawVal < 0 || rawVal > q.maxScore) {
      throw new ExamValidationError(
        `Điểm câu tự luận số ${key} phải nằm trong khoảng từ 0 đến ${q.maxScore}.`,
        "ESSAY_SCORE_OUT_OF_RANGE"
      );
    }

    const rounded = roundScore(rawVal);
    normalizedScores[key] = rounded;
    essayScore = roundScore(essayScore + rounded);
  }

  return { normalizedScores, essayScore };
}

async function buildTeacherSubmissionDetailDto(
  database: ExamDbClient,
  tenantId: string,
  exam: Prisma.ExamGetPayload<{ select: typeof TEACHER_EXAM_SELECT }>,
  row: Prisma.ExamAttemptGetPayload<{
    select: typeof TEACHER_SUBMISSION_SCALAR_SELECT;
  }> & {
    user: TeacherSubmissionStudentDto;
    classGroup: TeacherSubmissionClassGroupDto | null;
  }
): Promise<TeacherSubmissionDetailDto> {
  const questionsSchema = normalizeQuestionsSchemaFromDb(
    exam.questionsSchemaJson
  );
  const breakdown = computeExamScoreBreakdown(questionsSchema);
  const essayPhotoKeys = normalizeEssayPhotoKeysFromDb(row.essayPhotoKeysJson);
  const essayPhotoUrls = await signEssayPhotoUrlsForTenant(
    tenantId,
    essayPhotoKeys
  );
  let resolvedAutoComment = row.autoComment;
  if (!resolvedAutoComment && FINISHED_STATUS_SET.has(row.status)) {
    try {
      resolvedAutoComment = await buildAttemptAutoCommentFromDb(database, {
        tenantId,
        userId: row.userId,
        attemptId: row.id,
        status: row.status,
        questionsSchema,
        answerKey: normalizeAnswerKeyFromDb(exam.answerKeyJson),
        trueFalseScoringMode: exam.trueFalseScoringMode,
        studentAnswers: row.answersJson,
        essayScore: row.essayScore,
        essayPhotoCount: essayPhotoKeys.length,
        totalMaxScore: exam.totalMaxScore,
      });
    } catch {
      resolvedAutoComment = null;
    }
  }

  return {
    attemptId: row.id,
    examId: row.examId,
    examTitle: exam.title,
    status: row.status,
    student: row.user,
    classGroup: row.classGroup,
    startedAt: row.startedAt,
    submittedAt: row.submittedAt,
    mcqLockedAt: row.mcqLockedAt,
    autoScore: row.autoScore,
    maxAutoScore: breakdown.maxAutoScore,
    essayScore: row.essayScore,
    maxEssayScore: breakdown.maxEssayScore,
    totalScore: row.totalScore,
    totalMaxScore: roundScore(exam.totalMaxScore),
    tabSwitchCount: row.tabSwitchCount,
    hasPart4: breakdown.hasPart4,
    part4Questions: breakdown.part4Questions,
    essayScores: normalizeEssayScoresFromDb(row.essayScoresJson),
    teacherComment: row.teacherComment,
    autoComment: resolvedAutoComment,
    essayPhotoKeys,
    essayPhotoUrls,
  };
}

/**
 * List submitted/waiting/graded student attempts for a teacher's exam after
 * finalizing any expired orphan attempts, returning class filter metadata and counts.
 */
export async function listTeacherExamSubmissions(
  database: PrismaClient,
  input: {
    tenantId: string;
    examId: string;
    statusFilter?: TeacherSubmissionStatusFilter;
    classGroupId?: string;
    now?: Date;
  }
): Promise<TeacherExamSubmissionsListDto> {
  const tenantId = requireTenantId(input.tenantId);
  const examId = requireEntityId(
    input.examId,
    "Không tìm thấy đề thi trong không gian của bạn."
  );
  const statusFilter = input.statusFilter ?? "ALL";
  if (
    statusFilter !== "WAITING_ESSAY" &&
    statusFilter !== "GRADED" &&
    statusFilter !== "ALL"
  ) {
    throw new ExamValidationError(
      "Bộ lọc trạng thái bài nộp không hợp lệ.",
      "INVALID_STATUS_FILTER"
    );
  }
  if (
    input.classGroupId !== undefined &&
    typeof input.classGroupId !== "string"
  ) {
    throw new ExamValidationError("Mã lớp học không hợp lệ.", "INVALID_ID");
  }
  const classGroupFilter = input.classGroupId?.trim() || undefined;
  const now = validateOptionalNowDate(input.now);

  const exam = await database.exam.findFirst({
    where: { id: examId, tenantId },
    select: TEACHER_EXAM_SELECT,
  });

  if (!exam) {
    throw new ExamNotFoundError(
      "Không tìm thấy đề thi trong không gian của bạn."
    );
  }

  await finalizeExpiredOrphanAttempts(database, {
    tenantId,
    examId: exam.id,
    now,
  });

  const [classGroups, rows] = await Promise.all([
    exam.courseId
      ? database.classGroup.findMany({
          where: { courseId: exam.courseId, tenantId },
          orderBy: [{ createdAt: "asc" }],
          select: {
            id: true,
            name: true,
            joinCode: true,
          },
        })
      : Promise.resolve([]),
    database.examAttempt.findMany({
      where: {
        examId: exam.id,
        status: { in: FINISHED_ATTEMPT_STATUSES },
        exam: { tenantId },
        user: { tenantId },
        ...(classGroupFilter !== undefined
          ? { classGroupId: classGroupFilter }
          : {}),
      },
      select: {
        id: true,
        examId: true,
        status: true,
        startedAt: true,
        submittedAt: true,
        autoScore: true,
        essayScore: true,
        totalScore: true,
        essayPhotoKeysJson: true,
        tabSwitchCount: true,
        teacherComment: true,
        autoComment: true,
        ...TEACHER_SUBMISSION_RELATIONS_SELECT,
      },
    }),
  ]);

  let waitingEssay = 0;
  let graded = 0;
  const filteredRows: TeacherSubmissionSummaryDto[] = [];

  for (const row of rows) {
    if (row.status === AttemptStatus.WAITING_ESSAY) {
      waitingEssay += 1;
    } else if (row.status === AttemptStatus.GRADED) {
      graded += 1;
    }

    const matchesStatus =
      statusFilter === "ALL" ||
      (statusFilter === "WAITING_ESSAY" &&
        row.status === AttemptStatus.WAITING_ESSAY) ||
      (statusFilter === "GRADED" && row.status === AttemptStatus.GRADED);

    if (!matchesStatus) {
      continue;
    }

    filteredRows.push({
      attemptId: row.id,
      examId: row.examId,
      status: row.status,
      student: row.user,
      classGroup: row.classGroup,
      startedAt: row.startedAt,
      submittedAt: row.submittedAt,
      autoScore: row.autoScore,
      essayScore: row.essayScore,
      totalScore: row.totalScore,
      essayPhotoCount: normalizeEssayPhotoKeysFromDb(row.essayPhotoKeysJson)
        .length,
      tabSwitchCount: row.tabSwitchCount,
      hasTeacherComment:
        typeof row.teacherComment === "string" &&
        row.teacherComment.trim().length > 0,
      autoComment: row.autoComment,
    });
  }

  filteredRows.sort(compareTeacherSubmissions);

  const questionsSchema = normalizeQuestionsSchemaFromDb(
    exam.questionsSchemaJson
  );
  const breakdown = computeExamScoreBreakdown(questionsSchema);

  return {
    exam: {
      id: exam.id,
      title: exam.title,
      mode: exam.mode,
      totalMaxScore: roundScore(exam.totalMaxScore),
      maxAutoScore: breakdown.maxAutoScore,
      maxEssayScore: breakdown.maxEssayScore,
      hasPart4: breakdown.hasPart4,
      part4Questions: breakdown.part4Questions,
    },
    classGroups,
    counts: {
      waitingEssay,
      graded,
      total: rows.length,
    },
    submissions: filteredRows,
  };
}

/**
 * Fetch detailed student submission state, Part IV rubric questions, scores,
 * teacher comment, and signed private R2 URLs for a teacher's grading view.
 */
export async function getTeacherSubmissionDetail(
  database: PrismaClient,
  input: {
    tenantId: string;
    examId: string;
    attemptId: string;
    now?: Date;
  }
): Promise<TeacherSubmissionDetailDto> {
  const tenantId = requireTenantId(input.tenantId);
  const examId = requireEntityId(
    input.examId,
    "Không tìm thấy đề thi trong không gian của bạn."
  );
  const attemptId = requireEntityId(
    input.attemptId,
    "Không tìm thấy bài nộp trong không gian của bạn."
  );
  const now = validateOptionalNowDate(input.now);

  const exam = await database.exam.findFirst({
    where: { id: examId, tenantId },
    select: TEACHER_EXAM_SELECT,
  });

  if (!exam) {
    throw new ExamNotFoundError(
      "Không tìm thấy đề thi trong không gian của bạn."
    );
  }

  await finalizeExpiredOrphanAttempts(database, {
    tenantId,
    examId: exam.id,
    now,
  });

  const attempt = await database.examAttempt.findFirst({
    where: {
      id: attemptId,
      examId: exam.id,
      exam: { tenantId },
      user: { tenantId },
    },
    select: {
      ...TEACHER_SUBMISSION_SCALAR_SELECT,
      ...TEACHER_SUBMISSION_RELATIONS_SELECT,
    },
  });

  if (!attempt) {
    throw new ExamNotFoundError(
      "Không tìm thấy bài nộp trong không gian của bạn."
    );
  }

  return buildTeacherSubmissionDetailDto(database, tenantId, exam, attempt);
}

/**
 * Validate per-question Part IV scores (when present) and optional teacher
 * comment, finalize expired orphan attempts if needed, recompute `autoComment`,
 * and atomically save on any finished attempt (`GRADED`).
 */
export async function gradeTeacherEssaySubmission(
  database: PrismaClient,
  input: {
    tenantId: string;
    examId: string;
    attemptId: string;
    essayScores?: Record<string, number>;
    teacherComment?: string | null;
    now?: Date;
  }
): Promise<TeacherSubmissionDetailDto> {
  const tenantId = requireTenantId(input.tenantId);
  const examId = requireEntityId(
    input.examId,
    "Không tìm thấy đề thi trong không gian của bạn."
  );
  const attemptId = requireEntityId(
    input.attemptId,
    "Không tìm thấy bài nộp trong không gian của bạn."
  );
  const rawEssayScores = input.essayScores ?? {};
  if (
    !rawEssayScores ||
    typeof rawEssayScores !== "object" ||
    Array.isArray(rawEssayScores)
  ) {
    throw new ExamValidationError(
      "Bảng điểm tự luận không hợp lệ.",
      "INVALID_ESSAY_SCORES"
    );
  }
  const teacherComment = normalizeTeacherCommentInput(input.teacherComment);
  const now = validateOptionalNowDate(input.now);

  const exam = await database.exam.findFirst({
    where: { id: examId, tenantId },
    select: TEACHER_EXAM_SELECT,
  });

  if (!exam) {
    throw new ExamNotFoundError(
      "Không tìm thấy đề thi trong không gian của bạn."
    );
  }

  const questionsSchema = normalizeQuestionsSchemaFromDb(
    exam.questionsSchemaJson
  );
  const hasPart4 = hasPart4Questions(questionsSchema);
  let normalizedScores: Record<string, number> | undefined;
  let gradedEssayScore: number | null = null;

  if (!hasPart4) {
    if (Object.keys(rawEssayScores).length > 0) {
      throw new ExamValidationError(
        "Đề thi này không có phần Tự luận (Phần IV).",
        "EXAM_HAS_NO_PART4"
      );
    }
  } else {
    const validated = validateAndNormalizeEssayScoresInput(
      rawEssayScores,
      questionsSchema.part4
    );
    normalizedScores = validated.normalizedScores;
    gradedEssayScore = validated.essayScore;
  }

  await finalizeExpiredOrphanAttempts(database, {
    tenantId,
    examId: exam.id,
    now,
  });

  const attempt = await database.examAttempt.findFirst({
    where: {
      id: attemptId,
      examId: exam.id,
      exam: { tenantId },
      user: { tenantId },
    },
    select: {
      id: true,
      userId: true,
      status: true,
      autoScore: true,
      totalScore: true,
      answersJson: true,
      essayPhotoKeysJson: true,
      ...TEACHER_SUBMISSION_RELATIONS_SELECT,
    },
  });

  if (!attempt) {
    throw new ExamNotFoundError(
      "Không tìm thấy bài nộp trong không gian của bạn."
    );
  }

  if (!FINISHED_STATUS_SET.has(attempt.status)) {
    throw new ExamConflictError(
      hasPart4
        ? "Học sinh chưa nộp bài, chưa thể chấm điểm tự luận."
        : "Học sinh chưa nộp bài, chưa thể lưu nhận xét.",
      "ATTEMPT_NOT_SUBMITTED"
    );
  }

  const effectiveAutoScore = roundScore(attempt.autoScore ?? 0);
  const totalScore = hasPart4
    ? roundScore(effectiveAutoScore + (gradedEssayScore ?? 0))
    : attempt.totalScore ?? effectiveAutoScore;

  const autoComment = await buildAttemptAutoCommentFromDb(database, {
    tenantId,
    userId: attempt.userId,
    attemptId: attempt.id,
    status: AttemptStatus.GRADED,
    questionsSchema,
    answerKey: normalizeAnswerKeyFromDb(exam.answerKeyJson),
    trueFalseScoringMode: exam.trueFalseScoringMode,
    studentAnswers: attempt.answersJson,
    essayScore: hasPart4 ? gradedEssayScore : null,
    essayPhotoCount: normalizeEssayPhotoKeysFromDb(attempt.essayPhotoKeysJson)
      .length,
    totalMaxScore: exam.totalMaxScore,
  });

  const [updated] = await database.examAttempt.updateManyAndReturn({
    where: {
      id: attempt.id,
      examId: exam.id,
      exam: { tenantId },
      status: { in: FINISHED_ATTEMPT_STATUSES },
    },
    data: {
      ...(hasPart4 && normalizedScores !== undefined
        ? {
            essayScoresJson:
              normalizedScores as unknown as Prisma.InputJsonValue,
            essayScore: gradedEssayScore,
          }
        : {}),
      totalScore,
      teacherComment,
      autoComment,
      status: AttemptStatus.GRADED,
    },
    select: TEACHER_SUBMISSION_SCALAR_SELECT,
  });

  if (!updated) {
    throw new ExamConflictError(
      "Trạng thái bài nộp đã thay đổi, vui lòng tải lại trang."
    );
  }

  return buildTeacherSubmissionDetailDto(database, tenantId, exam, {
    ...updated,
    user: attempt.user,
    classGroup: attempt.classGroup,
  });
}
