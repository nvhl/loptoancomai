import {
  AttemptStatus,
  ExamMode,
  Prisma,
  type PrismaClient,
  SolutionRevealRule,
  TrueFalseScoringMode,
} from "@prisma/client";
import { z } from "zod";
import { isValidIsoDateString } from "@/lib/date-validation";
import {
  buildYoutubeEmbedUrl,
  extractYoutubeVideoId,
} from "@/modules/courses/youtube";
import { buildAttemptAutoCommentFromDb } from "@/modules/exams/auto-comment";
import {
  ExamAccessError,
  ExamNotFoundError,
  ExamValidationError,
} from "@/modules/exams/errors";
import { gradeExamObjectiveAnswers } from "@/modules/exams/grading";
import {
  type ClassExamAvailability,
  evaluateSolutionRevealAccess,
  type SolutionRevealAccessResult,
} from "@/modules/exams/schedule";
import {
  type ExamAnswerKey,
  type ExamQuestionsSchema,
  type StudentAnswersPayload,
  hasPart4Questions,
  roundScore,
  studentAnswersPayloadSchema,
  validateExamQuestionsAndKey,
} from "@/modules/exams/schema";
import {
  type EssayPhotoUrlDto,
  FINISHED_ATTEMPT_STATUSES,
  OPEN_ATTEMPT_STATUSES,
  normalizeAnswerKeyFromDb,
  normalizeEssayPhotoKeysFromDb,
  normalizeEssayScoresFromDb,
  normalizeOptionalId,
  normalizeQuestionsSchemaFromDb,
  requireEntityId,
  requireTenantId,
  resolveStudentExamContext,
} from "@/modules/exams/student-context";
import {
  createPresignedDownloadUrlForTenant,
  deleteObjectFromR2BestEffort,
} from "@/modules/storage/r2";
import { TuitionPaymentRequiredError } from "@/modules/tuition/domain-errors";

const MAX_TITLE_LENGTH = 200;
const MIN_TITLE_LENGTH = 2;
const MAX_R2_KEY_BYTES = 1024;
const CONTROL_OR_SPACE_REGEX = /[\u0000-\u001F\u007F\s]/;

const optionalNullableDateInputSchema = z
  .union([z.string(), z.date(), z.null()])
  .optional();

const jsonObjectInputSchema = z.record(z.string(), z.unknown());

export const createExamBodySchema = z.object({
  title: z.string(),
  courseId: z.string().nullable().optional(),
  lessonId: z.string().nullable().optional(),
  mode: z.nativeEnum(ExamMode).optional(),
  isPublicTrial: z.boolean().optional(),
  isFreePreview: z.boolean().optional(),
  examPdfKey: z.string(),
  solutionPdfKey: z.string().nullable().optional(),
  solutionYoutubeUrl: z.string().nullable().optional(),
  solutionRevealRule: z.nativeEnum(SolutionRevealRule).optional(),
  passScore: z.number().nullable().optional(),
  openAt: optionalNullableDateInputSchema,
  closeAt: optionalNullableDateInputSchema,
  durationMinutes: z.number().optional(),
  hardCutoffAtClose: z.boolean().optional(),
  essayUploadGraceMinutes: z.number().optional(),
  maxAttempts: z.number().optional(),
  maxTabSwitches: z.number().optional(),
  autoSubmitOnMaxTab: z.boolean().optional(),
  trueFalseScoringMode: z.nativeEnum(TrueFalseScoringMode).optional(),
  questionsSchema: jsonObjectInputSchema,
  answerKey: jsonObjectInputSchema,
  isPublished: z.boolean().optional(),
});

export const updateExamBodySchema = createExamBodySchema.partial().extend({
  regradeExistingAttempts: z.boolean().optional(),
});

export const upsertClassExamOverridesBodySchema = z.object({
  overrides: z.array(
    z.object({
      classGroupId: z.string(),
      openAt: optionalNullableDateInputSchema,
      closeAt: optionalNullableDateInputSchema,
      isHidden: z.boolean().optional(),
    })
  ),
});

const EXAM_SELECT = {
  id: true,
  tenantId: true,
  courseId: true,
  lessonId: true,
  title: true,
  mode: true,
  isPublicTrial: true,
  isFreePreview: true,
  examPdfKey: true,
  solutionPdfKey: true,
  solutionYoutubeUrl: true,
  solutionRevealRule: true,
  passScore: true,
  openAt: true,
  closeAt: true,
  durationMinutes: true,
  hardCutoffAtClose: true,
  essayUploadGraceMinutes: true,
  maxAttempts: true,
  maxTabSwitches: true,
  autoSubmitOnMaxTab: true,
  trueFalseScoringMode: true,
  questionsSchemaJson: true,
  answerKeyJson: true,
  totalMaxScore: true,
  isPublished: true,
  createdAt: true,
  updatedAt: true,
} as const;

const CLASS_EXAM_OVERRIDE_SELECT = {
  id: true,
  examId: true,
  classGroupId: true,
  openAt: true,
  closeAt: true,
  isHidden: true,
  createdAt: true,
  updatedAt: true,
} as const;

const EXAM_COURSE_SELECT = {
  id: true,
  title: true,
  slug: true,
  isPublished: true,
} as const;

const EXAM_LESSON_SELECT = {
  id: true,
  title: true,
  chapter: {
    select: {
      id: true,
      title: true,
      term: {
        select: {
          id: true,
          title: true,
          courseId: true,
        },
      },
    },
  },
} as const;

export interface TeacherExamRecord {
  id: string;
  tenantId: string;
  courseId: string | null;
  lessonId: string | null;
  title: string;
  mode: ExamMode;
  isPublicTrial: boolean;
  isFreePreview: boolean;
  examPdfKey: string;
  solutionPdfKey: string | null;
  solutionYoutubeUrl: string | null;
  solutionRevealRule: SolutionRevealRule;
  passScore: number | null;
  openAt: Date | null;
  closeAt: Date | null;
  durationMinutes: number;
  hardCutoffAtClose: boolean;
  essayUploadGraceMinutes: number;
  maxAttempts: number;
  maxTabSwitches: number;
  autoSubmitOnMaxTab: boolean;
  trueFalseScoringMode: TrueFalseScoringMode;
  questionsSchema: ExamQuestionsSchema;
  answerKey: ExamAnswerKey;
  totalMaxScore: number;
  hasPart4: boolean;
  isPublished: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface ClassExamOverrideRecord {
  id: string;
  examId: string;
  classGroupId: string;
  openAt: Date | null;
  closeAt: Date | null;
  isHidden: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface TeacherExamCourseSummary {
  id: string;
  title: string;
  slug: string;
  isPublished: boolean;
}

export interface TeacherExamLessonSummary {
  id: string;
  title: string;
  chapter: {
    id: string;
    title: string;
    term: {
      id: string;
      title: string;
      courseId: string;
    };
  };
}

export interface TeacherExamSummary {
  id: string;
  tenantId: string;
  courseId: string | null;
  lessonId: string | null;
  title: string;
  mode: ExamMode;
  isPublicTrial: boolean;
  isFreePreview: boolean;
  solutionRevealRule: SolutionRevealRule;
  passScore: number | null;
  openAt: Date | null;
  closeAt: Date | null;
  durationMinutes: number;
  maxAttempts: number;
  totalMaxScore: number;
  hasPart4: boolean;
  questionCounts: {
    part1: number;
    part2: number;
    part3: number;
    part4: number;
    total: number;
  };
  isPublished: boolean;
  createdAt: Date;
  updatedAt: Date;
  course: TeacherExamCourseSummary | null;
  lesson: TeacherExamLessonSummary | null;
  overrideCount: number;
  attemptCount: number;
  waitingEssayCount: number;
}

export interface TeacherExamDetail extends TeacherExamRecord {
  course: TeacherExamCourseSummary | null;
  lesson: TeacherExamLessonSummary | null;
  classOverrides: ClassExamOverrideRecord[];
  courseClassGroups: Array<{
    id: string;
    courseId: string;
    name: string;
    joinCode: string;
    isActive: boolean;
    createdAt: Date;
  }>;
  attemptCount: number;
  finishedAttemptCount: number;
  waitingEssayCount: number;
}

export interface UpdateExamRecord extends TeacherExamRecord {
  regradedAttemptCount: number;
}

export interface TeacherExamAssetUrls {
  examPdfUrl: string;
  solutionPdfUrl: string | null;
  solutionYoutubeEmbedUrl: string | null;
}

export interface TeacherCourseExamPickerItem {
  id: string;
  title: string;
  sortOrder: number;
  terms: Array<{
    id: string;
    title: string;
    sortOrder: number;
    chapters: Array<{
      id: string;
      title: string;
      sortOrder: number;
      lessons: Array<{
        id: string;
        title: string;
        sortOrder: number;
      }>;
    }>;
  }>;
}

export interface StudentExamSafeAccessDto {
  id: string;
  title: string;
  mode: ExamMode;
  isPublicTrial: boolean;
  isFreePreview: boolean;
  courseId: string | null;
  lessonId: string | null;
  durationMinutes: number;
  hardCutoffAtClose: boolean;
  essayUploadGraceMinutes: number;
  maxAttempts: number;
  passScore: number | null;
  trueFalseScoringMode: TrueFalseScoringMode;
  totalMaxScore: number;
  questionsSchema: ExamQuestionsSchema;
  availability: Exclude<ClassExamAvailability, "HIDDEN">;
  openAt: Date | null;
  closeAt: Date | null;
  examPdfUrl: string | null;
  reveal: SolutionRevealAccessResult;
  attemptProgress: {
    attemptsUsed: number;
    latestOrBestScore: number | null;
  };
  answerKey: ExamAnswerKey | null;
  solutionPdfUrl: string | null;
  solutionYoutubeEmbedUrl: string | null;
}

export interface CreateExamInput {
  tenantId: string;
  courseId?: string | null;
  lessonId?: string | null;
  title: string;
  mode?: ExamMode;
  isPublicTrial?: boolean;
  isFreePreview?: boolean;
  examPdfKey: string;
  solutionPdfKey?: string | null;
  solutionYoutubeUrl?: string | null;
  solutionRevealRule?: SolutionRevealRule;
  passScore?: number | null;
  openAt?: Date | string | null;
  closeAt?: Date | string | null;
  durationMinutes?: number;
  hardCutoffAtClose?: boolean;
  essayUploadGraceMinutes?: number;
  maxAttempts?: number;
  maxTabSwitches?: number;
  autoSubmitOnMaxTab?: boolean;
  trueFalseScoringMode?: TrueFalseScoringMode;
  questionsSchema: unknown;
  answerKey: unknown;
  isPublished?: boolean;
}

export interface UpdateExamInput {
  tenantId: string;
  examId: string;
  courseId?: string | null;
  lessonId?: string | null;
  title?: string;
  mode?: ExamMode;
  isPublicTrial?: boolean;
  isFreePreview?: boolean;
  examPdfKey?: string;
  solutionPdfKey?: string | null;
  solutionYoutubeUrl?: string | null;
  solutionRevealRule?: SolutionRevealRule;
  passScore?: number | null;
  openAt?: Date | string | null;
  closeAt?: Date | string | null;
  durationMinutes?: number;
  hardCutoffAtClose?: boolean;
  essayUploadGraceMinutes?: number;
  maxAttempts?: number;
  maxTabSwitches?: number;
  autoSubmitOnMaxTab?: boolean;
  trueFalseScoringMode?: TrueFalseScoringMode;
  questionsSchema?: unknown;
  answerKey?: unknown;
  isPublished?: boolean;
  regradeExistingAttempts?: boolean;
}

export interface ListTeacherExamsFilters {
  courseId?: string;
  mode?: ExamMode;
  isPublicTrial?: boolean;
  search?: string;
}

export interface ClassExamOverrideInput {
  classGroupId: string;
  openAt?: Date | string | null;
  closeAt?: Date | string | null;
  isHidden?: boolean;
}

function validateExamTitle(raw: string): string {
  if (typeof raw !== "string") {
    throw new ExamValidationError(
      "Tiêu đề đề thi không hợp lệ.",
      "INVALID_TITLE"
    );
  }
  const trimmed = raw.trim();
  if (trimmed.length < MIN_TITLE_LENGTH || trimmed.length > MAX_TITLE_LENGTH) {
    throw new ExamValidationError(
      `Tiêu đề đề thi phải có từ ${MIN_TITLE_LENGTH} đến ${MAX_TITLE_LENGTH} ký tự.`,
      "INVALID_TITLE"
    );
  }
  return trimmed;
}

function validateIntRange(
  raw: number | undefined,
  defaultValue: number,
  min: number,
  max: number,
  fieldLabel: string,
  code: string
): number {
  if (raw === undefined) {
    return defaultValue;
  }
  if (
    typeof raw !== "number" ||
    !Number.isFinite(raw) ||
    !Number.isInteger(raw) ||
    raw < min ||
    raw > max
  ) {
    throw new ExamValidationError(
      `${fieldLabel} phải là số nguyên từ ${min} đến ${max}.`,
      code
    );
  }
  return raw;
}

function validateBoolean(
  raw: boolean | undefined,
  defaultValue: boolean,
  fieldLabel: string
): boolean {
  if (raw === undefined) {
    return defaultValue;
  }
  if (typeof raw !== "boolean") {
    throw new ExamValidationError(
      `${fieldLabel} phải là giá trị đúng/sai (boolean).`,
      "INVALID_BOOLEAN_FLAG"
    );
  }
  return raw;
}

function parseOptionalDate(
  raw: Date | string | null | undefined,
  fieldLabel: string
): Date | null {
  if (raw === undefined || raw === null) {
    return null;
  }
  if (raw instanceof Date) {
    if (Number.isNaN(raw.getTime())) {
      throw new ExamValidationError(
        `${fieldLabel} không hợp lệ.`,
        "INVALID_DATE"
      );
    }
    return raw;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (trimmed.length === 0) {
      return null;
    }
    if (!isValidIsoDateString(trimmed)) {
      throw new ExamValidationError(
        `${fieldLabel} không hợp lệ.`,
        "INVALID_DATE"
      );
    }
    const parsed = new Date(trimmed);
    if (Number.isNaN(parsed.getTime())) {
      throw new ExamValidationError(
        `${fieldLabel} không hợp lệ.`,
        "INVALID_DATE"
      );
    }
    return parsed;
  }
  throw new ExamValidationError(`${fieldLabel} không hợp lệ.`, "INVALID_DATE");
}

function validateTimeWindow(openAt: Date | null, closeAt: Date | null): void {
  if (openAt !== null && closeAt !== null) {
    if (openAt.getTime() >= closeAt.getTime()) {
      throw new ExamValidationError(
        "Thời gian mở đề phải sớm hơn thời gian đóng đề.",
        "INVALID_TIME_WINDOW"
      );
    }
  }
}

function validatePassScore(
  rawPassScore: number | null | undefined,
  totalMaxScore: number
): number | null {
  if (rawPassScore === undefined || rawPassScore === null) {
    return null;
  }
  if (
    typeof rawPassScore !== "number" ||
    !Number.isFinite(rawPassScore) ||
    rawPassScore <= 0 ||
    rawPassScore > totalMaxScore
  ) {
    throw new ExamValidationError(
      `Điểm đạt (passScore) phải lớn hơn 0 và không vượt quá tổng điểm đề (${totalMaxScore}).`,
      "INVALID_PASS_SCORE"
    );
  }
  return rawPassScore;
}

function validateRevealRuleConsistency(
  solutionRevealRule: SolutionRevealRule,
  mode: ExamMode,
  passScore: number | null,
  totalMaxScore: number
): void {
  if (solutionRevealRule === SolutionRevealRule.ON_PASS_OR_MAX_ATTEMPTS) {
    if (mode !== ExamMode.PRACTICE) {
      throw new ExamValidationError(
        "Quy tắc mở lời giải theo điểm đạt chỉ áp dụng cho đề ở chế độ Luyện tập (PRACTICE).",
        "INVALID_REVEAL_RULE"
      );
    }
    if (passScore === null || passScore <= 0 || passScore > totalMaxScore) {
      throw new ExamValidationError(
        `Quy tắc mở lời giải theo điểm đạt yêu cầu điểm đạt hợp lệ (0 < passScore <= ${totalMaxScore}).`,
        "PASS_SCORE_REQUIRED"
      );
    }
  }
}

function normalizeSolutionYoutubeUrl(
  rawUrl: string | null | undefined
): string | null {
  if (rawUrl === undefined || rawUrl === null) {
    return null;
  }
  if (typeof rawUrl !== "string") {
    throw new ExamValidationError(
      "Liên kết YouTube lời giải không hợp lệ.",
      "INVALID_YOUTUBE_URL"
    );
  }
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0) {
    return null;
  }
  const videoId = extractYoutubeVideoId(trimmed);
  return `https://www.youtube.com/watch?v=${videoId}`;
}

/**
 * Validate an R2 object key for exam, solution, or student essay assets,
 * enforcing tenant isolation and path safety.
 */
export function validateExamR2Key(
  tenantId: string,
  rawKey: string,
  folder: "exams" | "solutions" | "essays"
): string {
  const validTenantId = requireTenantId(tenantId);

  if (
    typeof rawKey !== "string" ||
    rawKey.length === 0 ||
    rawKey !== rawKey.trim() ||
    CONTROL_OR_SPACE_REGEX.test(rawKey) ||
    rawKey.includes("\\") ||
    rawKey.includes("%") ||
    Buffer.byteLength(rawKey, "utf8") > MAX_R2_KEY_BYTES
  ) {
    throw new ExamValidationError(
      "Khóa tệp R2 không hợp lệ.",
      "INVALID_EXAM_R2_KEY"
    );
  }

  const segments = rawKey.split("/");
  if (segments.some((seg) => seg === "" || seg === "." || seg === "..")) {
    throw new ExamValidationError(
      "Khóa tệp R2 không hợp lệ.",
      "INVALID_EXAM_R2_KEY"
    );
  }

  // Reject keys belonging to any other tenant (including prefix collisions like tenantA2).
  if (
    rawKey.startsWith("tenants/") &&
    !rawKey.startsWith(`tenants/${validTenantId}/`)
  ) {
    throw new ExamAccessError(
      "Không thể sử dụng tệp R2 thuộc không gian giáo viên khác.",
      "CROSS_TENANT_R2_KEY"
    );
  }

  const expectedPrefix = `tenants/${validTenantId}/${folder}/`;
  if (!rawKey.startsWith(expectedPrefix)) {
    throw new ExamValidationError(
      `Khóa tệp phải nằm trong thư mục ${expectedPrefix}.`,
      "INVALID_EXAM_R2_KEY"
    );
  }

  return rawKey;
}

/**
 * Validate and sign tenant-scoped `essays/` R2 keys for private download.
 * Short-circuits before reading R2 env vars when `photoKeys` is empty.
 */
export async function signEssayPhotoUrlsForTenant(
  tenantId: string,
  photoKeys: readonly string[],
  expiresInSeconds?: number
): Promise<EssayPhotoUrlDto[]> {
  const validTenantId = requireTenantId(tenantId);
  if (photoKeys.length === 0) {
    return [];
  }

  const validatedKeys = photoKeys.map((rawKey) =>
    validateExamR2Key(validTenantId, rawKey, "essays")
  );

  return Promise.all(
    validatedKeys.map(async (key) => ({
      key,
      url: await createPresignedDownloadUrlForTenant(
        validTenantId,
        key,
        expiresInSeconds
      ),
    }))
  );
}

function normalizeSolutionPdfKey(
  tenantId: string,
  rawKey: string | null | undefined
): string | null {
  if (rawKey === undefined || rawKey === null || rawKey === "") {
    return null;
  }
  return validateExamR2Key(tenantId, rawKey, "solutions");
}

async function deleteExamR2KeyIfUnreferenced(
  database: PrismaClient,
  tenantId: string,
  key: string | null | undefined
): Promise<void> {
  if (!key) {
    return;
  }
  const stillReferenced = await database.exam.findFirst({
    where: {
      tenantId,
      OR: [{ examPdfKey: key }, { solutionPdfKey: key }],
    },
    select: { id: true },
  });
  if (!stillReferenced) {
    await deleteObjectFromR2BestEffort(tenantId, key);
  }
}

/**
 * Verify tenant ownership and confirm an exam/solution R2 key is unreferenced
 * by any Exam in the tenant before deleting it from R2.
 */
export async function cleanupOrphanedExamAssetKey(
  database: PrismaClient,
  input: { tenantId: string; assetKey: string }
): Promise<{ deleted: boolean }> {
  const tenantId = requireTenantId(input.tenantId);
  if (typeof input.assetKey !== "string" || !input.assetKey.trim()) {
    throw new ExamValidationError(
      "Khóa tệp R2 không hợp lệ.",
      "INVALID_EXAM_R2_KEY"
    );
  }

  const folder: "exams" | "solutions" = input.assetKey.startsWith(
    `tenants/${tenantId}/solutions/`
  )
    ? "solutions"
    : "exams";
  const safeKey = validateExamR2Key(tenantId, input.assetKey, folder);

  const stillReferenced = await database.exam.findFirst({
    where: {
      tenantId,
      OR: [{ examPdfKey: safeKey }, { solutionPdfKey: safeKey }],
    },
    select: { id: true },
  });

  if (stillReferenced) {
    return { deleted: false };
  }

  await deleteObjectFromR2BestEffort(tenantId, safeKey);
  return { deleted: true };
}

function isForeignKeyNotFoundError(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2003"
  );
}

function isRecordNotFoundError(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2025"
  );
}

async function resolveExamCourseAndLesson(
  tx: Prisma.TransactionClient,
  tenantId: string,
  rawCourseId: string | null,
  rawLessonId: string | null
): Promise<{ courseId: string | null; lessonId: string | null }> {
  if (rawCourseId !== null) {
    const course = await tx.course.findFirst({
      where: { id: rawCourseId, tenantId },
      select: { id: true },
    });
    if (!course) {
      throw new ExamNotFoundError(
        "Không tìm thấy khóa học trong không gian của bạn."
      );
    }
  }

  if (rawLessonId === null) {
    return { courseId: rawCourseId, lessonId: null };
  }

  const lesson = await tx.lesson.findFirst({
    where: {
      id: rawLessonId,
      chapter: { term: { course: { tenantId } } },
    },
    select: {
      id: true,
      chapter: {
        select: {
          term: {
            select: {
              courseId: true,
            },
          },
        },
      },
    },
  });

  if (!lesson) {
    throw new ExamNotFoundError(
      "Không tìm thấy bài học trong không gian của bạn."
    );
  }

  const lessonCourseId = lesson.chapter.term.courseId;
  if (rawCourseId !== null && rawCourseId !== lessonCourseId) {
    throw new ExamValidationError(
      "Bài học được chọn không thuộc khóa học đã chỉ định.",
      "LESSON_COURSE_MISMATCH"
    );
  }

  return {
    courseId: lessonCourseId,
    lessonId: lesson.id,
  };
}

type RawSelectedExamRow = Prisma.ExamGetPayload<{ select: typeof EXAM_SELECT }>;

function mapTeacherExamRecord(row: RawSelectedExamRow): TeacherExamRecord {
  const questionsSchema = normalizeQuestionsSchemaFromDb(
    row.questionsSchemaJson
  );
  const answerKey = normalizeAnswerKeyFromDb(row.answerKeyJson);

  return {
    id: row.id,
    tenantId: row.tenantId,
    courseId: row.courseId,
    lessonId: row.lessonId,
    title: row.title,
    mode: row.mode,
    isPublicTrial: row.isPublicTrial,
    isFreePreview: row.isFreePreview,
    examPdfKey: row.examPdfKey,
    solutionPdfKey: row.solutionPdfKey,
    solutionYoutubeUrl: row.solutionYoutubeUrl,
    solutionRevealRule: row.solutionRevealRule,
    passScore: row.passScore,
    openAt: row.openAt,
    closeAt: row.closeAt,
    durationMinutes: row.durationMinutes,
    hardCutoffAtClose: row.hardCutoffAtClose,
    essayUploadGraceMinutes: row.essayUploadGraceMinutes,
    maxAttempts: row.maxAttempts,
    maxTabSwitches: row.maxTabSwitches,
    autoSubmitOnMaxTab: row.autoSubmitOnMaxTab,
    trueFalseScoringMode: row.trueFalseScoringMode,
    questionsSchema,
    answerKey,
    totalMaxScore: row.totalMaxScore,
    hasPart4: hasPart4Questions(questionsSchema),
    isPublished: row.isPublished,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function resolveExamNumericSettings(
  input: {
    durationMinutes?: number;
    essayUploadGraceMinutes?: number;
    maxAttempts?: number;
    maxTabSwitches?: number;
  },
  defaults: {
    durationMinutes: number;
    essayUploadGraceMinutes: number;
    maxAttempts: number;
    maxTabSwitches: number;
  }
) {
  return {
    durationMinutes: validateIntRange(
      input.durationMinutes,
      defaults.durationMinutes,
      1,
      600,
      "Thời gian làm bài (phút)",
      "INVALID_DURATION_MINUTES"
    ),
    essayUploadGraceMinutes: validateIntRange(
      input.essayUploadGraceMinutes,
      defaults.essayUploadGraceMinutes,
      0,
      60,
      "Thời gian bù nộp tự luận (phút)",
      "INVALID_GRACE_MINUTES"
    ),
    maxAttempts: validateIntRange(
      input.maxAttempts,
      defaults.maxAttempts,
      1,
      100,
      "Số lượt làm bài tối đa",
      "INVALID_MAX_ATTEMPTS"
    ),
    maxTabSwitches: validateIntRange(
      input.maxTabSwitches,
      defaults.maxTabSwitches,
      0,
      100,
      "Số lần chuyển tab tối đa",
      "INVALID_MAX_TAB_SWITCHES"
    ),
  };
}

function resolveExamBooleanFlags(
  input: {
    isPublicTrial?: boolean;
    isFreePreview?: boolean;
    isPublished?: boolean;
    hardCutoffAtClose?: boolean;
    autoSubmitOnMaxTab?: boolean;
  },
  defaults: {
    isPublicTrial: boolean;
    isFreePreview: boolean;
    isPublished: boolean;
    hardCutoffAtClose: boolean;
    autoSubmitOnMaxTab: boolean;
  }
) {
  return {
    isPublicTrial: validateBoolean(
      input.isPublicTrial,
      defaults.isPublicTrial,
      "Trạng thái đề thi thử"
    ),
    isFreePreview: validateBoolean(
      input.isFreePreview,
      defaults.isFreePreview,
      "Trạng thái xem thử"
    ),
    isPublished: validateBoolean(
      input.isPublished,
      defaults.isPublished,
      "Trạng thái phát hành"
    ),
    hardCutoffAtClose: validateBoolean(
      input.hardCutoffAtClose,
      defaults.hardCutoffAtClose,
      "Cài đặt chốt giờ đóng đề"
    ),
    autoSubmitOnMaxTab: validateBoolean(
      input.autoSubmitOnMaxTab,
      defaults.autoSubmitOnMaxTab,
      "Cài đặt tự động nộp bài"
    ),
  };
}

/**
 * Create a new tenant-scoped Exam after validating R2 asset keys, YouTube URL,
 * Course/Lesson ownership, numeric bounds, schedule window, and GDPT 2018 question/key parity.
 */
export async function createExam(
  database: PrismaClient,
  input: CreateExamInput
): Promise<TeacherExamRecord> {
  const tenantId = requireTenantId(input.tenantId);
  const title = validateExamTitle(input.title);
  const mode = input.mode ?? ExamMode.PRACTICE;
  const flags = resolveExamBooleanFlags(input, {
    isPublicTrial: false,
    isFreePreview: false,
    isPublished: false,
    hardCutoffAtClose: true,
    autoSubmitOnMaxTab: false,
  });
  const solutionRevealRule =
    input.solutionRevealRule ?? SolutionRevealRule.IMMEDIATELY;
  const trueFalseScoringMode =
    input.trueFalseScoringMode ?? TrueFalseScoringMode.PROGRESSIVE_2018;

  const examPdfKey = validateExamR2Key(tenantId, input.examPdfKey, "exams");
  const solutionPdfKey = normalizeSolutionPdfKey(tenantId, input.solutionPdfKey);
  const solutionYoutubeUrl = normalizeSolutionYoutubeUrl(
    input.solutionYoutubeUrl
  );

  const openAt = parseOptionalDate(input.openAt, "Thời gian mở đề");
  const closeAt = parseOptionalDate(input.closeAt, "Thời gian đóng đề");
  validateTimeWindow(openAt, closeAt);

  const numeric = resolveExamNumericSettings(input, {
    durationMinutes: 60,
    essayUploadGraceMinutes: 5,
    maxAttempts: 1,
    maxTabSwitches: 5,
  });

  const validatedSchema = validateExamQuestionsAndKey(
    input.questionsSchema,
    input.answerKey
  );
  const passScore = validatePassScore(
    input.passScore,
    validatedSchema.totalMaxScore
  );
  validateRevealRuleConsistency(
    solutionRevealRule,
    mode,
    passScore,
    validatedSchema.totalMaxScore
  );

  const rawCourseId = normalizeOptionalId(input.courseId);
  const rawLessonId = normalizeOptionalId(input.lessonId);

  try {
    const created = await database.$transaction(async (tx) => {
      const bound = await resolveExamCourseAndLesson(
        tx,
        tenantId,
        rawCourseId,
        rawLessonId
      );

      return tx.exam.create({
        data: {
          tenantId,
          courseId: bound.courseId,
          lessonId: bound.lessonId,
          title,
          mode,
          isPublicTrial: flags.isPublicTrial,
          isFreePreview: flags.isFreePreview,
          examPdfKey,
          solutionPdfKey,
          solutionYoutubeUrl,
          solutionRevealRule,
          passScore,
          openAt,
          closeAt,
          durationMinutes: numeric.durationMinutes,
          hardCutoffAtClose: flags.hardCutoffAtClose,
          essayUploadGraceMinutes: numeric.essayUploadGraceMinutes,
          maxAttempts: numeric.maxAttempts,
          maxTabSwitches: numeric.maxTabSwitches,
          autoSubmitOnMaxTab: flags.autoSubmitOnMaxTab,
          trueFalseScoringMode,
          questionsSchemaJson:
            validatedSchema.questionsSchema as unknown as Prisma.InputJsonValue,
          answerKeyJson:
            validatedSchema.answerKey as unknown as Prisma.InputJsonValue,
          totalMaxScore: validatedSchema.totalMaxScore,
          isPublished: flags.isPublished,
        },
        select: EXAM_SELECT,
      });
    });

    return mapTeacherExamRecord(created);
  } catch (error) {
    if (isForeignKeyNotFoundError(error)) {
      throw new ExamNotFoundError(
        "Không tìm thấy khóa học hoặc bài học trong không gian của bạn."
      );
    }
    throw error;
  }
}

/**
 * List exams owned by `tenantId` with optional courseId, mode, isPublicTrial, and title search filters.
 */
export async function listTeacherExams(
  database: PrismaClient,
  rawTenantId: string,
  filters?: ListTeacherExamsFilters
): Promise<TeacherExamSummary[]> {
  const tenantId = requireTenantId(rawTenantId);

  const where: Prisma.ExamWhereInput = { tenantId };
  if (filters?.courseId !== undefined && filters.courseId.trim() !== "") {
    where.courseId = filters.courseId.trim();
  }
  if (filters?.mode !== undefined) {
    where.mode = filters.mode;
  }
  if (filters?.isPublicTrial !== undefined) {
    where.isPublicTrial = filters.isPublicTrial;
  }
  if (filters?.search !== undefined && filters.search.trim() !== "") {
    where.title = {
      contains: filters.search.trim(),
      mode: "insensitive",
    };
  }

  const rows = await database.exam.findMany({
    where,
    orderBy: [{ updatedAt: "desc" }, { createdAt: "desc" }],
    select: {
      id: true,
      tenantId: true,
      courseId: true,
      lessonId: true,
      title: true,
      mode: true,
      isPublicTrial: true,
      isFreePreview: true,
      solutionRevealRule: true,
      passScore: true,
      openAt: true,
      closeAt: true,
      durationMinutes: true,
      maxAttempts: true,
      questionsSchemaJson: true,
      totalMaxScore: true,
      isPublished: true,
      createdAt: true,
      updatedAt: true,
      course: { select: EXAM_COURSE_SELECT },
      lesson: { select: EXAM_LESSON_SELECT },
      _count: {
        select: {
          classOverrides: true,
          attempts: true,
        },
      },
    },
  });

  const examIds = rows.map((row) => row.id);
  const waitingEssayByExamId = new Map<string, number>();
  if (examIds.length > 0) {
    const groupedWaiting = await database.examAttempt.groupBy({
      by: ["examId"],
      where: {
        examId: { in: examIds },
        status: AttemptStatus.WAITING_ESSAY,
        exam: { tenantId },
      },
      _count: { _all: true },
    });
    for (const entry of groupedWaiting) {
      waitingEssayByExamId.set(entry.examId, entry._count._all);
    }
  }

  return rows.map((row) => {
    const schema = normalizeQuestionsSchemaFromDb(row.questionsSchemaJson);
    const questionCounts = {
      part1: schema.part1.length,
      part2: schema.part2.length,
      part3: schema.part3.length,
      part4: schema.part4.length,
      total:
        schema.part1.length +
        schema.part2.length +
        schema.part3.length +
        schema.part4.length,
    };

    return {
      id: row.id,
      tenantId: row.tenantId,
      courseId: row.courseId,
      lessonId: row.lessonId,
      title: row.title,
      mode: row.mode,
      isPublicTrial: row.isPublicTrial,
      isFreePreview: row.isFreePreview,
      solutionRevealRule: row.solutionRevealRule,
      passScore: row.passScore,
      openAt: row.openAt,
      closeAt: row.closeAt,
      durationMinutes: row.durationMinutes,
      maxAttempts: row.maxAttempts,
      totalMaxScore: row.totalMaxScore,
      hasPart4: hasPart4Questions(schema),
      questionCounts,
      isPublished: row.isPublished,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      course: row.course,
      lesson: row.lesson,
      overrideCount: row._count.classOverrides,
      attemptCount: row._count.attempts,
      waitingEssayCount: waitingEssayByExamId.get(row.id) ?? 0,
    };
  });
}

/**
 * Fetch a single Exam owned by `tenantId` together with Course, Lesson,
 * existing ClassExamOverrides, and all ClassGroups belonging to its Course.
 */
export async function getTeacherExamDetail(
  database: PrismaClient,
  input: { tenantId: string; examId: string }
): Promise<TeacherExamDetail> {
  const tenantId = requireTenantId(input.tenantId);
  const examId = requireEntityId(
    input.examId,
    "Không tìm thấy đề thi trong không gian của bạn."
  );

  const row = await database.exam.findFirst({
    where: { id: examId, tenantId },
    select: {
      ...EXAM_SELECT,
      course: { select: EXAM_COURSE_SELECT },
      lesson: { select: EXAM_LESSON_SELECT },
      classOverrides: {
        orderBy: [{ createdAt: "asc" }],
        select: CLASS_EXAM_OVERRIDE_SELECT,
      },
    },
  });

  if (!row) {
    throw new ExamNotFoundError(
      "Không tìm thấy đề thi trong không gian của bạn."
    );
  }

  const [courseClassGroups, attemptCount, finishedAttemptCount, waitingEssayCount] =
    await Promise.all([
      row.courseId
        ? database.classGroup.findMany({
            where: { courseId: row.courseId, tenantId },
            orderBy: [{ createdAt: "asc" }],
            select: {
              id: true,
              courseId: true,
              name: true,
              joinCode: true,
              isActive: true,
              createdAt: true,
            },
          })
        : Promise.resolve([]),
      database.examAttempt.count({
        where: {
          examId: row.id,
          exam: { tenantId },
        },
      }),
      database.examAttempt.count({
        where: {
          examId: row.id,
          status: { in: FINISHED_ATTEMPT_STATUSES },
          exam: { tenantId },
        },
      }),
      database.examAttempt.count({
        where: {
          examId: row.id,
          status: AttemptStatus.WAITING_ESSAY,
          exam: { tenantId },
        },
      }),
    ]);

  return {
    ...mapTeacherExamRecord(row),
    course: row.course,
    lesson: row.lesson,
    classOverrides: row.classOverrides,
    courseClassGroups,
    attemptCount,
    finishedAttemptCount,
    waitingEssayCount,
  };
}

/**
 * Update an Exam owned by `tenantId`, validating merged fields, clearing stale
 * ClassExamOverride records inside a transaction if `courseId` changes, and
 * optionally re-grading objective Parts I–III on existing attempts without
 * mutating `answersJson`, `answersUpdatedAt`, or Part IV `essayScoresJson`.
 */
export async function updateExam(
  database: PrismaClient,
  input: UpdateExamInput
): Promise<UpdateExamRecord> {
  const tenantId = requireTenantId(input.tenantId);
  const examId = requireEntityId(
    input.examId,
    "Không tìm thấy đề thi trong không gian của bạn."
  );
  const regradeExistingAttempts = validateBoolean(
    input.regradeExistingAttempts,
    false,
    "Tùy chọn chấm lại bài làm"
  );

  try {
    let staleExamPdfKey: string | null = null;
    let staleSolutionPdfKey: string | null = null;

    const { updated, regradedAttemptCount } = await database.$transaction(
      async (tx) => {
        const existing = await tx.exam.findFirst({
          where: { id: examId, tenantId },
          select: EXAM_SELECT,
        });
        if (!existing) {
          throw new ExamNotFoundError(
            "Không tìm thấy đề thi trong không gian của bạn."
          );
        }

        const title =
          input.title !== undefined
            ? validateExamTitle(input.title)
            : existing.title;
        const mode = input.mode ?? existing.mode;
        const flags = resolveExamBooleanFlags(input, {
          isPublicTrial: existing.isPublicTrial,
          isFreePreview: existing.isFreePreview,
          isPublished: existing.isPublished,
          hardCutoffAtClose: existing.hardCutoffAtClose,
          autoSubmitOnMaxTab: existing.autoSubmitOnMaxTab,
        });
        const solutionRevealRule =
          input.solutionRevealRule ?? existing.solutionRevealRule;
        const trueFalseScoringMode =
          input.trueFalseScoringMode ?? existing.trueFalseScoringMode;

        const examPdfKey =
          input.examPdfKey !== undefined
            ? validateExamR2Key(tenantId, input.examPdfKey, "exams")
            : existing.examPdfKey;
        const solutionPdfKey =
          input.solutionPdfKey !== undefined
            ? normalizeSolutionPdfKey(tenantId, input.solutionPdfKey)
            : existing.solutionPdfKey;

        if (examPdfKey !== existing.examPdfKey) {
          staleExamPdfKey = existing.examPdfKey;
        }
        if (existing.solutionPdfKey && solutionPdfKey !== existing.solutionPdfKey) {
          staleSolutionPdfKey = existing.solutionPdfKey;
        }
        const solutionYoutubeUrl =
          input.solutionYoutubeUrl !== undefined
            ? normalizeSolutionYoutubeUrl(input.solutionYoutubeUrl)
            : existing.solutionYoutubeUrl;

        const openAt =
          input.openAt !== undefined
            ? parseOptionalDate(input.openAt, "Thời gian mở đề")
            : existing.openAt;
        const closeAt =
          input.closeAt !== undefined
            ? parseOptionalDate(input.closeAt, "Thời gian đóng đề")
            : existing.closeAt;
        validateTimeWindow(openAt, closeAt);

        const numeric = resolveExamNumericSettings(input, {
          durationMinutes: existing.durationMinutes,
          essayUploadGraceMinutes: existing.essayUploadGraceMinutes,
          maxAttempts: existing.maxAttempts,
          maxTabSwitches: existing.maxTabSwitches,
        });

        const mergedQuestions =
          input.questionsSchema !== undefined
            ? input.questionsSchema
            : existing.questionsSchemaJson;
        const mergedAnswerKey =
          input.answerKey !== undefined
            ? input.answerKey
            : existing.answerKeyJson;
        const validatedSchema = validateExamQuestionsAndKey(
          mergedQuestions,
          mergedAnswerKey
        );

        const passScore = validatePassScore(
          input.passScore !== undefined ? input.passScore : existing.passScore,
          validatedSchema.totalMaxScore
        );
        validateRevealRuleConsistency(
          solutionRevealRule,
          mode,
          passScore,
          validatedSchema.totalMaxScore
        );

        const courseIdProvided = input.courseId !== undefined;
        const lessonIdProvided = input.lessonId !== undefined;
        let rawCourseId = courseIdProvided
          ? normalizeOptionalId(input.courseId)
          : existing.courseId;
        let rawLessonId = lessonIdProvided
          ? normalizeOptionalId(input.lessonId)
          : existing.lessonId;

        if (courseIdProvided && rawCourseId === null && !lessonIdProvided) {
          rawLessonId = null;
        } else if (
          !courseIdProvided &&
          lessonIdProvided &&
          rawLessonId !== null
        ) {
          rawCourseId = null;
        }

        const bound = await resolveExamCourseAndLesson(
          tx,
          tenantId,
          rawCourseId,
          rawLessonId
        );

        if (existing.courseId !== bound.courseId) {
          await tx.classExamOverride.deleteMany({
            where: { examId: existing.id },
          });
        } else if (
          bound.courseId !== null &&
          (input.openAt !== undefined || input.closeAt !== undefined)
        ) {
          const existingOverrides = await tx.classExamOverride.findMany({
            where: { examId: existing.id },
            select: {
              openAt: true,
              closeAt: true,
              classGroup: { select: { name: true } },
            },
          });
          for (const ovr of existingOverrides) {
            try {
              validateTimeWindow(ovr.openAt ?? openAt, ovr.closeAt ?? closeAt);
            } catch (error) {
              if (error instanceof ExamValidationError) {
                throw new ExamValidationError(
                  `Lịch của lớp "${ovr.classGroup.name}" bị xung đột (thời gian mở đề phải sớm hơn thời gian đóng đề).`,
                  "INVALID_TIME_WINDOW"
                );
              }
              throw error;
            }
          }
        }

        const savedRow = await tx.exam.update({
          where: { id: existing.id },
          data: {
            courseId: bound.courseId,
            lessonId: bound.lessonId,
            title,
            mode,
            isPublicTrial: flags.isPublicTrial,
            isFreePreview: flags.isFreePreview,
            examPdfKey,
            solutionPdfKey,
            solutionYoutubeUrl,
            solutionRevealRule,
            passScore,
            openAt,
            closeAt,
            durationMinutes: numeric.durationMinutes,
            hardCutoffAtClose: flags.hardCutoffAtClose,
            essayUploadGraceMinutes: numeric.essayUploadGraceMinutes,
            maxAttempts: numeric.maxAttempts,
            maxTabSwitches: numeric.maxTabSwitches,
            autoSubmitOnMaxTab: flags.autoSubmitOnMaxTab,
            trueFalseScoringMode,
            questionsSchemaJson:
              validatedSchema.questionsSchema as unknown as Prisma.InputJsonValue,
            answerKeyJson:
              validatedSchema.answerKey as unknown as Prisma.InputJsonValue,
            totalMaxScore: validatedSchema.totalMaxScore,
            isPublished: flags.isPublished,
          },
          select: EXAM_SELECT,
        });

        let regradedCount = 0;
        if (regradeExistingAttempts) {
          const attemptsToRegrade = await tx.examAttempt.findMany({
            where: {
              examId: existing.id,
              exam: { tenantId },
              status: {
                in: [
                  ...FINISHED_ATTEMPT_STATUSES,
                  AttemptStatus.MCQ_LOCKED_UPLOADING_ESSAY,
                ],
              },
            },
            select: {
              id: true,
              userId: true,
              status: true,
              answersJson: true,
              essayPhotoKeysJson: true,
              essayScore: true,
              essayScoresJson: true,
            },
          });

          const part4Questions = validatedSchema.questionsSchema.part4;
          const nextHasPart4 = hasPart4Questions(validatedSchema.questionsSchema);
          let maxPart4Score = 0;
          for (const q of part4Questions) {
            maxPart4Score = roundScore(maxPart4Score + q.maxScore);
          }

          for (const attempt of attemptsToRegrade) {
            const parsedAnswers = studentAnswersPayloadSchema.safeParse(
              attempt.answersJson
            );
            const studentAnswers: StudentAnswersPayload = parsedAnswers.success
              ? parsedAnswers.data
              : {};
            const grading = gradeExamObjectiveAnswers({
              questionsSchema: validatedSchema.questionsSchema,
              answerKey: validatedSchema.answerKey,
              studentAnswers,
              trueFalseScoringMode,
            });

            if (attempt.status === AttemptStatus.MCQ_LOCKED_UPLOADING_ESSAY) {
              const res = await tx.examAttempt.updateMany({
                where: {
                  id: attempt.id,
                  examId: existing.id,
                  exam: { tenantId },
                  status: AttemptStatus.MCQ_LOCKED_UPLOADING_ESSAY,
                },
                data: {
                  autoScore: grading.autoScore,
                },
              });
              regradedCount += res.count;
              continue;
            }

            const essayPhotoCount = normalizeEssayPhotoKeysFromDb(
              attempt.essayPhotoKeysJson
            ).length;

            let nextStatus: AttemptStatus;
            let nextTotalScore: number | null;
            let nextEssayScore: number | null = null;
            let nextEssayScoresJson: Prisma.InputJsonValue | typeof Prisma.DbNull =
              Prisma.DbNull;

            if (nextHasPart4) {
              const existingEssayScores = normalizeEssayScoresFromDb(
                attempt.essayScoresJson
              );
              if (attempt.essayScore !== null) {
                if (existingEssayScores !== null) {
                  const recomputedScores: Record<string, number> = {};
                  let recomputedSum = 0;
                  let matchedCount = 0;

                  for (const q of part4Questions) {
                    const key = String(q.questionNumber);
                    if (
                      Object.prototype.hasOwnProperty.call(
                        existingEssayScores,
                        key
                      )
                    ) {
                      const clamped = roundScore(
                        Math.min(
                          Math.max(0, existingEssayScores[key]),
                          q.maxScore
                        )
                      );
                      recomputedScores[key] = clamped;
                      recomputedSum = roundScore(recomputedSum + clamped);
                      matchedCount += 1;
                    }
                  }

                  if (matchedCount === part4Questions.length) {
                    nextStatus = AttemptStatus.GRADED;
                    nextEssayScore = recomputedSum;
                    nextEssayScoresJson =
                      recomputedScores as unknown as Prisma.InputJsonValue;
                    nextTotalScore = roundScore(
                      grading.autoScore + recomputedSum
                    );
                  } else {
                    nextStatus = AttemptStatus.WAITING_ESSAY;
                    nextEssayScore = null;
                    nextEssayScoresJson =
                      matchedCount > 0
                        ? (recomputedScores as unknown as Prisma.InputJsonValue)
                        : Prisma.DbNull;
                    nextTotalScore = null;
                  }
                } else {
                  const clampedLegacyScore = roundScore(
                    Math.min(Math.max(0, attempt.essayScore), maxPart4Score)
                  );
                  nextStatus = AttemptStatus.GRADED;
                  nextEssayScore = clampedLegacyScore;
                  nextEssayScoresJson = Prisma.DbNull;
                  nextTotalScore = roundScore(
                    grading.autoScore + clampedLegacyScore
                  );
                }
              } else if (
                attempt.status === AttemptStatus.SUBMITTED &&
                essayPhotoCount === 0
              ) {
                nextStatus = AttemptStatus.SUBMITTED;
                nextEssayScore = null;
                nextEssayScoresJson = Prisma.DbNull;
                nextTotalScore = grading.autoScore;
              } else {
                nextStatus = AttemptStatus.WAITING_ESSAY;
                nextEssayScore = null;
                nextEssayScoresJson = Prisma.DbNull;
                nextTotalScore = null;
              }
            } else {
              nextStatus =
                attempt.status === AttemptStatus.WAITING_ESSAY
                  ? AttemptStatus.GRADED
                  : attempt.status;
              nextEssayScore = null;
              nextEssayScoresJson = Prisma.DbNull;
              nextTotalScore = grading.autoScore;
            }

            const autoComment = await buildAttemptAutoCommentFromDb(tx, {
              tenantId,
              userId: attempt.userId,
              attemptId: attempt.id,
              status: nextStatus,
              questionsSchema: validatedSchema.questionsSchema,
              answerKey: validatedSchema.answerKey,
              trueFalseScoringMode,
              studentAnswers,
              essayScore: nextEssayScore,
              essayPhotoCount,
              totalMaxScore: validatedSchema.totalMaxScore,
            });

            const res = await tx.examAttempt.updateMany({
              where: {
                id: attempt.id,
                examId: existing.id,
                exam: { tenantId },
                status: { in: FINISHED_ATTEMPT_STATUSES },
              },
              data: {
                autoScore: grading.autoScore,
                essayScore: nextEssayScore,
                essayScoresJson: nextEssayScoresJson,
                totalScore: nextTotalScore,
                status: nextStatus,
                autoComment,
              },
            });
            regradedCount += res.count;
          }
        }

        return { updated: savedRow, regradedAttemptCount: regradedCount };
      }
    );

    if (staleExamPdfKey) {
      await deleteExamR2KeyIfUnreferenced(database, tenantId, staleExamPdfKey);
    }
    if (staleSolutionPdfKey) {
      await deleteExamR2KeyIfUnreferenced(
        database,
        tenantId,
        staleSolutionPdfKey
      );
    }

    return {
      ...mapTeacherExamRecord(updated),
      regradedAttemptCount,
    };
  } catch (error) {
    if (isForeignKeyNotFoundError(error) || isRecordNotFoundError(error)) {
      throw new ExamNotFoundError(
        "Không tìm thấy đề thi, khóa học hoặc bài học trong không gian của bạn."
      );
    }
    throw error;
  }
}

/**
 * Duplicate an Exam owned by `tenantId` as an unpublished 0-attempt copy
 * without sharing attempt rows or class overrides.
 */
export async function cloneExam(
  database: PrismaClient,
  input: { tenantId: string; examId: string }
): Promise<TeacherExamSummary> {
  const tenantId = requireTenantId(input.tenantId);
  const examId = requireEntityId(
    input.examId,
    "Không tìm thấy đề thi trong không gian của bạn."
  );

  const existing = await database.exam.findFirst({
    where: { id: examId, tenantId },
    select: EXAM_SELECT,
  });
  if (!existing) {
    throw new ExamNotFoundError(
      "Không tìm thấy đề thi trong không gian của bạn."
    );
  }

  const examPdfKey = validateExamR2Key(tenantId, existing.examPdfKey, "exams");
  const solutionPdfKey = normalizeSolutionPdfKey(
    tenantId,
    existing.solutionPdfKey
  );

  const CLONE_SUFFIX = " (Bản sao)";
  const baseTitle = existing.title.trim();
  const clonedTitle =
    baseTitle.length + CLONE_SUFFIX.length <= MAX_TITLE_LENGTH
      ? `${baseTitle}${CLONE_SUFFIX}`
      : `${baseTitle
          .slice(0, MAX_TITLE_LENGTH - CLONE_SUFFIX.length)
          .trimEnd()}${CLONE_SUFFIX}`;

  const created = await database.exam.create({
    data: {
      tenantId,
      courseId: existing.courseId,
      lessonId: existing.lessonId,
      title: clonedTitle,
      mode: existing.mode,
      isPublicTrial: existing.isPublicTrial,
      isFreePreview: existing.isFreePreview,
      examPdfKey,
      solutionPdfKey,
      solutionYoutubeUrl: existing.solutionYoutubeUrl,
      solutionRevealRule: existing.solutionRevealRule,
      passScore: existing.passScore,
      openAt: existing.openAt,
      closeAt: existing.closeAt,
      durationMinutes: existing.durationMinutes,
      hardCutoffAtClose: existing.hardCutoffAtClose,
      essayUploadGraceMinutes: existing.essayUploadGraceMinutes,
      maxAttempts: existing.maxAttempts,
      maxTabSwitches: existing.maxTabSwitches,
      autoSubmitOnMaxTab: existing.autoSubmitOnMaxTab,
      trueFalseScoringMode: existing.trueFalseScoringMode,
      questionsSchemaJson:
        existing.questionsSchemaJson as Prisma.InputJsonValue,
      answerKeyJson: existing.answerKeyJson as Prisma.InputJsonValue,
      totalMaxScore: existing.totalMaxScore,
      isPublished: false,
    },
    select: {
      ...EXAM_SELECT,
      course: { select: EXAM_COURSE_SELECT },
      lesson: { select: EXAM_LESSON_SELECT },
    },
  });

  const schema = normalizeQuestionsSchemaFromDb(created.questionsSchemaJson);
  return {
    id: created.id,
    tenantId: created.tenantId,
    courseId: created.courseId,
    lessonId: created.lessonId,
    title: created.title,
    mode: created.mode,
    isPublicTrial: created.isPublicTrial,
    isFreePreview: created.isFreePreview,
    solutionRevealRule: created.solutionRevealRule,
    passScore: created.passScore,
    openAt: created.openAt,
    closeAt: created.closeAt,
    durationMinutes: created.durationMinutes,
    maxAttempts: created.maxAttempts,
    totalMaxScore: created.totalMaxScore,
    hasPart4: hasPart4Questions(schema),
    questionCounts: {
      part1: schema.part1.length,
      part2: schema.part2.length,
      part3: schema.part3.length,
      part4: schema.part4.length,
      total:
        schema.part1.length +
        schema.part2.length +
        schema.part3.length +
        schema.part4.length,
    },
    isPublished: created.isPublished,
    createdAt: created.createdAt,
    updatedAt: created.updatedAt,
    course: created.course,
    lesson: created.lesson,
    overrideCount: 0,
    attemptCount: 0,
    waitingEssayCount: 0,
  };
}

/**
 * Delete an Exam owned by `tenantId`, cleaning up unreferenced R2 PDFs best-effort.
 */
export async function deleteExam(
  database: PrismaClient,
  input: { tenantId: string; examId: string }
): Promise<{ id: string; deleted: true }> {
  const tenantId = requireTenantId(input.tenantId);
  const examId = requireEntityId(
    input.examId,
    "Không tìm thấy đề thi trong không gian của bạn."
  );

  const existing = await database.exam.findFirst({
    where: { id: examId, tenantId },
    select: { id: true, examPdfKey: true, solutionPdfKey: true },
  });
  if (!existing) {
    throw new ExamNotFoundError(
      "Không tìm thấy đề thi trong không gian của bạn."
    );
  }

  const deleted = await database.exam.deleteMany({
    where: { id: examId, tenantId },
  });
  if (deleted.count === 0) {
    throw new ExamNotFoundError(
      "Không tìm thấy đề thi trong không gian của bạn."
    );
  }

  await deleteExamR2KeyIfUnreferenced(database, tenantId, existing.examPdfKey);
  if (existing.solutionPdfKey) {
    await deleteExamR2KeyIfUnreferenced(
      database,
      tenantId,
      existing.solutionPdfKey
    );
  }

  return { id: examId, deleted: true };
}

/**
 * Replace/upsert per-ClassGroup schedule overrides for an Exam inside a transaction,
 * verifying every ClassGroup belongs to `exam.courseId` & `tenantId` and validating effective windows.
 */
export async function upsertClassExamOverrides(
  database: PrismaClient,
  input: {
    tenantId: string;
    examId: string;
    overrides: ClassExamOverrideInput[];
  }
): Promise<ClassExamOverrideRecord[]> {
  const tenantId = requireTenantId(input.tenantId);
  const examId = requireEntityId(
    input.examId,
    "Không tìm thấy đề thi trong không gian của bạn."
  );

  const seenGroupIds = new Set<string>();
  const parsedEntries: Array<{
    classGroupId: string;
    openAt: Date | null;
    closeAt: Date | null;
    isHidden: boolean;
  }> = [];

  for (const item of input.overrides) {
    const classGroupId = requireEntityId(
      item.classGroupId,
      "Không tìm thấy lớp học thuộc khóa học này."
    );
    if (seenGroupIds.has(classGroupId)) {
      throw new ExamValidationError(
        "Danh sách cấu hình lịch theo ca chứa lớp học bị trùng lặp.",
        "DUPLICATE_CLASS_GROUP_OVERRIDE"
      );
    }
    seenGroupIds.add(classGroupId);

    const openAt = parseOptionalDate(item.openAt, "Thời gian mở đề theo lớp");
    const closeAt = parseOptionalDate(
      item.closeAt,
      "Thời gian đóng đề theo lớp"
    );
    validateTimeWindow(openAt, closeAt);

    const isHidden = validateBoolean(
      item.isHidden,
      false,
      "Trạng thái ẩn đề theo lớp"
    );
    parsedEntries.push({ classGroupId, openAt, closeAt, isHidden });
  }

  return database.$transaction(async (tx) => {
    const exam = await tx.exam.findFirst({
      where: { id: examId, tenantId },
      select: {
        id: true,
        courseId: true,
        openAt: true,
        closeAt: true,
      },
    });
    if (!exam) {
      throw new ExamNotFoundError(
        "Không tìm thấy đề thi trong không gian của bạn."
      );
    }
    if (exam.courseId === null) {
      throw new ExamValidationError(
        "Đề thi độc lập chưa gắn khóa học nên không thể cấu hình lịch theo lớp.",
        "EXAM_HAS_NO_COURSE"
      );
    }

    for (const entry of parsedEntries) {
      validateTimeWindow(
        entry.openAt ?? exam.openAt,
        entry.closeAt ?? exam.closeAt
      );
    }

    const classGroupIds = parsedEntries.map((entry) => entry.classGroupId);
    if (classGroupIds.length === 0) {
      await tx.classExamOverride.deleteMany({
        where: { examId: exam.id },
      });
      return [];
    }

    const validGroups = await tx.classGroup.findMany({
      where: {
        id: { in: classGroupIds },
        tenantId,
        courseId: exam.courseId,
      },
      select: { id: true },
    });
    if (validGroups.length !== classGroupIds.length) {
      throw new ExamNotFoundError(
        "Không tìm thấy lớp học thuộc khóa học này trong không gian của bạn."
      );
    }

    await tx.classExamOverride.deleteMany({
      where: {
        examId: exam.id,
        classGroupId: { notIn: classGroupIds },
      },
    });

    const saved: ClassExamOverrideRecord[] = [];
    for (const entry of parsedEntries) {
      const record = await tx.classExamOverride.upsert({
        where: {
          examId_classGroupId: {
            examId: exam.id,
            classGroupId: entry.classGroupId,
          },
        },
        create: {
          examId: exam.id,
          classGroupId: entry.classGroupId,
          openAt: entry.openAt,
          closeAt: entry.closeAt,
          isHidden: entry.isHidden,
        },
        update: {
          openAt: entry.openAt,
          closeAt: entry.closeAt,
          isHidden: entry.isHidden,
        },
        select: CLASS_EXAM_OVERRIDE_SELECT,
      });
      saved.push(record);
    }

    return saved;
  });
}

/**
 * Generate short-lived tenant-scoped R2 presigned preview URLs and YouTube embed URL
 * for the owning teacher.
 */
export async function getTeacherExamAssetUrls(
  database: PrismaClient,
  input: { tenantId: string; examId: string }
): Promise<TeacherExamAssetUrls> {
  const tenantId = requireTenantId(input.tenantId);
  const examId = requireEntityId(
    input.examId,
    "Không tìm thấy đề thi trong không gian của bạn."
  );

  const exam = await database.exam.findFirst({
    where: { id: examId, tenantId },
    select: {
      id: true,
      examPdfKey: true,
      solutionPdfKey: true,
      solutionYoutubeUrl: true,
    },
  });

  if (!exam) {
    throw new ExamNotFoundError(
      "Không tìm thấy đề thi trong không gian của bạn."
    );
  }

  const safeExamPdfKey = validateExamR2Key(tenantId, exam.examPdfKey, "exams");
  const examPdfUrl = await createPresignedDownloadUrlForTenant(
    tenantId,
    safeExamPdfKey
  );

  let solutionPdfUrl: string | null = null;
  if (exam.solutionPdfKey) {
    const safeSolutionPdfKey = validateExamR2Key(
      tenantId,
      exam.solutionPdfKey,
      "solutions"
    );
    solutionPdfUrl = await createPresignedDownloadUrlForTenant(
      tenantId,
      safeSolutionPdfKey
    );
  }

  const solutionYoutubeEmbedUrl = exam.solutionYoutubeUrl
    ? buildYoutubeEmbedUrl(exam.solutionYoutubeUrl)
    : null;

  return {
    examPdfUrl,
    solutionPdfUrl,
    solutionYoutubeEmbedUrl,
  };
}

/**
 * Return a minimal Course -> Term -> Chapter -> Lesson tree scoped to `tenantId`
 * for the exam course/lesson picker UI.
 */
export async function listTeacherCoursesForExamPicker(
  database: PrismaClient,
  rawTenantId: string
): Promise<TeacherCourseExamPickerItem[]> {
  const tenantId = requireTenantId(rawTenantId);

  return database.course.findMany({
    where: { tenantId },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    select: {
      id: true,
      title: true,
      sortOrder: true,
      terms: {
        orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
        select: {
          id: true,
          title: true,
          sortOrder: true,
          chapters: {
            orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
            select: {
              id: true,
              title: true,
              sortOrder: true,
              lessons: {
                orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
                select: {
                  id: true,
                  title: true,
                  sortOrder: true,
                },
              },
            },
          },
        },
      },
    },
  });
}

/**
 * Build a safe student exam access payload strictly gated by publication status,
 * active enrollment (unless `isPublicTrial`), class shift schedule window, and
 * cross-group solution reveal rules (never leaking keys/solutions before allowed).
 */
export async function getStudentExamSafeAccess(
  database: PrismaClient,
  input: {
    tenantId: string;
    userId: string;
    examId: string;
    classGroupId?: string | null;
    now?: Date;
  }
): Promise<StudentExamSafeAccessDto> {
  let context: Awaited<ReturnType<typeof resolveStudentExamContext>>;
  try {
    context = await resolveStudentExamContext(database, input);
  } catch (error) {
    if (!(error instanceof TuitionPaymentRequiredError)) {
      throw error;
    }

    const fallbackContext = await resolveStudentExamContext(database, {
      ...input,
      skipPaywallCheck: true,
    });
    const openAttempts = await database.examAttempt.findMany({
      where: {
        examId: fallbackContext.exam.id,
        userId: fallbackContext.studentId,
        exam: { tenantId: fallbackContext.tenantId },
        status: { in: OPEN_ATTEMPT_STATUSES },
      },
      select: {
        id: true,
        mcqDeadlineAt: true,
        essayDeadlineAt: true,
      },
    });
    const hasActiveOpenAttempt = openAttempts.some((attempt) => {
      if (fallbackContext.exam.mode !== ExamMode.TIMED_EXAM) {
        return true;
      }
      const finalDeadline = attempt.essayDeadlineAt ?? attempt.mcqDeadlineAt;
      return (
        finalDeadline === null ||
        fallbackContext.now.getTime() <= finalDeadline.getTime() + 60_000
      );
    });
    if (!hasActiveOpenAttempt) {
      throw error;
    }
    context = fallbackContext;
  }
  const {
    tenantId,
    studentId,
    now,
    targetClassGroupId,
    classGroupSnapshots,
    window,
    questionsSchema,
    answerKey,
    hasPart4,
    exam,
  } = context;

  const finishedAttempts = await database.examAttempt.findMany({
    where: {
      examId: exam.id,
      userId: studentId,
      exam: { tenantId },
      status: { in: FINISHED_ATTEMPT_STATUSES },
    },
    select: {
      totalScore: true,
      autoScore: true,
    },
  });

  let latestOrBestScore: number | null = null;
  for (const attempt of finishedAttempts) {
    const score = attempt.totalScore ?? attempt.autoScore;
    if (typeof score === "number" && Number.isFinite(score)) {
      latestOrBestScore =
        latestOrBestScore === null ? score : Math.max(latestOrBestScore, score);
    }
  }

  const attemptProgress = {
    attemptsUsed: finishedAttempts.length,
    latestOrBestScore,
  };

  const rawReveal = evaluateSolutionRevealAccess({
    exam: {
      openAt: exam.openAt,
      closeAt: exam.closeAt,
      essayUploadGraceMinutes: exam.essayUploadGraceMinutes,
      hasPart4,
      mode: exam.mode,
      hardCutoffAtClose: exam.hardCutoffAtClose,
      durationMinutes: exam.durationMinutes,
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

  // Never leak answers or solutions before the exam window opens even under IMMEDIATELY,
  // and under IMMEDIATELY require at least 1 finished attempt before revealing solutions.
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

  const examPdfUrl =
    window.availability === "BEFORE_OPEN"
      ? null
      : await createPresignedDownloadUrlForTenant(
          tenantId,
          validateExamR2Key(tenantId, exam.examPdfKey, "exams")
        );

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
    id: exam.id,
    title: exam.title,
    mode: exam.mode,
    isPublicTrial: exam.isPublicTrial,
    isFreePreview: exam.isFreePreview,
    courseId: exam.courseId,
    lessonId: exam.lessonId,
    durationMinutes: exam.durationMinutes,
    hardCutoffAtClose: exam.hardCutoffAtClose,
    essayUploadGraceMinutes: exam.essayUploadGraceMinutes,
    maxAttempts: exam.maxAttempts,
    passScore: exam.passScore,
    trueFalseScoringMode: exam.trueFalseScoringMode,
    totalMaxScore: exam.totalMaxScore,
    questionsSchema,
    availability: window.availability,
    openAt: window.openAt,
    closeAt: window.closeAt,
    examPdfUrl,
    reveal,
    attemptProgress,
    answerKey: revealedAnswerKey,
    solutionPdfUrl,
    solutionYoutubeEmbedUrl,
  };
}
