import {
  AttemptStatus,
  EnrollmentStatus,
  ExamMode,
  Prisma,
  type PrismaClient,
  SolutionRevealRule,
  TrueFalseScoringMode,
  UserRole,
} from "@prisma/client";
import { z } from "zod";
import {
  buildYoutubeEmbedUrl,
  extractYoutubeVideoId,
} from "@/modules/courses/youtube";
import {
  ExamAccessError,
  ExamNotFoundError,
  ExamValidationError,
} from "@/modules/exams/errors";
import {
  type ClassExamAvailability,
  type ClassGroupOverrideSnapshot,
  evaluateSolutionRevealAccess,
  resolveClassExamWindow,
  type SolutionRevealAccessResult,
} from "@/modules/exams/schedule";
import {
  type ExamAnswerKey,
  type ExamQuestionsSchema,
  hasPart4Questions,
  validateExamQuestionsAndKey,
} from "@/modules/exams/schema";
import { createPresignedDownloadUrlForTenant } from "@/modules/storage/r2";

const MAX_TITLE_LENGTH = 200;
const MIN_TITLE_LENGTH = 2;
const MAX_R2_KEY_BYTES = 1024;
const TENANT_ID_PATTERN = /^[A-Za-z0-9_-]+$/;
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

export const updateExamBodySchema = createExamBodySchema.partial();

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

function requireTenantId(rawTenantId: string): string {
  if (typeof rawTenantId !== "string" || !rawTenantId.trim()) {
    throw new ExamValidationError(
      "Không xác định được không gian giáo viên.",
      "INVALID_TENANT"
    );
  }
  const trimmed = rawTenantId.trim();
  if (!TENANT_ID_PATTERN.test(trimmed)) {
    throw new ExamValidationError(
      "Không xác định được không gian giáo viên.",
      "INVALID_TENANT"
    );
  }
  return trimmed;
}

function requireEntityId(rawId: string, notFoundMessage: string): string {
  if (typeof rawId !== "string" || !rawId.trim()) {
    throw new ExamNotFoundError(notFoundMessage);
  }
  return rawId.trim();
}

function normalizeOptionalId(raw: string | null | undefined): string | null {
  if (raw === undefined || raw === null) {
    return null;
  }
  if (typeof raw !== "string") {
    throw new ExamValidationError("Mã định danh không hợp lệ.", "INVALID_ID");
  }
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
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
 * Validate an R2 object key for exam or solution PDF/image assets, enforcing
 * tenant isolation and path safety.
 */
export function validateExamR2Key(
  tenantId: string,
  rawKey: string,
  folder: "exams" | "solutions"
): string {
  const validTenantId = requireTenantId(tenantId);

  if (
    typeof rawKey !== "string" ||
    rawKey.length === 0 ||
    rawKey !== rawKey.trim() ||
    CONTROL_OR_SPACE_REGEX.test(rawKey) ||
    rawKey.includes("\\") ||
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

function normalizeSolutionPdfKey(
  tenantId: string,
  rawKey: string | null | undefined
): string | null {
  if (rawKey === undefined || rawKey === null || rawKey === "") {
    return null;
  }
  return validateExamR2Key(tenantId, rawKey, "solutions");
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

function normalizeQuestionsSchemaFromDb(raw: unknown): ExamQuestionsSchema {
  const obj =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  return {
    part1: Array.isArray(obj.part1)
      ? (obj.part1 as ExamQuestionsSchema["part1"])
      : [],
    part2: Array.isArray(obj.part2)
      ? (obj.part2 as ExamQuestionsSchema["part2"])
      : [],
    part3: Array.isArray(obj.part3)
      ? (obj.part3 as ExamQuestionsSchema["part3"])
      : [],
    part4: Array.isArray(obj.part4)
      ? (obj.part4 as ExamQuestionsSchema["part4"])
      : [],
  };
}

function normalizeAnswerKeyFromDb(raw: unknown): ExamAnswerKey {
  const obj =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  return {
    part1:
      obj.part1 && typeof obj.part1 === "object" && !Array.isArray(obj.part1)
        ? (obj.part1 as ExamAnswerKey["part1"])
        : {},
    part2:
      obj.part2 && typeof obj.part2 === "object" && !Array.isArray(obj.part2)
        ? (obj.part2 as ExamAnswerKey["part2"])
        : {},
    part3:
      obj.part3 && typeof obj.part3 === "object" && !Array.isArray(obj.part3)
        ? (obj.part3 as ExamAnswerKey["part3"])
        : {},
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

  const courseClassGroups = row.courseId
    ? await database.classGroup.findMany({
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
    : [];

  return {
    ...mapTeacherExamRecord(row),
    course: row.course,
    lesson: row.lesson,
    classOverrides: row.classOverrides,
    courseClassGroups,
  };
}

/**
 * Update an Exam owned by `tenantId`, validating merged fields and clearing stale
 * ClassExamOverride records inside a transaction if `courseId` changes.
 */
export async function updateExam(
  database: PrismaClient,
  input: UpdateExamInput
): Promise<TeacherExamRecord> {
  const tenantId = requireTenantId(input.tenantId);
  const examId = requireEntityId(
    input.examId,
    "Không tìm thấy đề thi trong không gian của bạn."
  );

  try {
    const updated = await database.$transaction(async (tx) => {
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

      return tx.exam.update({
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
    });

    return mapTeacherExamRecord(updated);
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
 * Delete an Exam owned by `tenantId`.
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

  const deleted = await database.exam.deleteMany({
    where: { id: examId, tenantId },
  });
  if (deleted.count === 0) {
    throw new ExamNotFoundError(
      "Không tìm thấy đề thi trong không gian của bạn."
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
  const tenantId = requireTenantId(input.tenantId);
  const examId = requireEntityId(
    input.examId,
    "Không tìm thấy đề thi trong không gian này."
  );
  const requestedClassGroupId = normalizeOptionalId(input.classGroupId);
  const now = input.now ?? new Date();

  const exam = await database.exam.findFirst({
    where: { id: examId, tenantId },
    select: {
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
      trueFalseScoringMode: true,
      questionsSchemaJson: true,
      answerKeyJson: true,
      totalMaxScore: true,
      isPublished: true,
      course: {
        select: {
          id: true,
          isPublished: true,
        },
      },
      lesson: {
        select: {
          id: true,
          isPublished: true,
          chapter: {
            select: {
              id: true,
              isPublished: true,
              unlockLocked: true,
              term: {
                select: {
                  id: true,
                  isPublished: true,
                },
              },
            },
          },
        },
      },
    },
  });

  if (!exam) {
    throw new ExamNotFoundError("Không tìm thấy đề thi trong không gian này.");
  }

  if (!exam.isPublished) {
    throw new ExamAccessError("Đề thi này hiện chưa được phát hành.");
  }

  const userId =
    typeof input.userId === "string" ? input.userId.trim() : "";
  if (!userId) {
    throw new ExamAccessError("Bạn không có quyền truy cập đề thi này.");
  }

  const student = await database.user.findFirst({
    where: {
      id: userId,
      tenantId,
      isActive: true,
      role: UserRole.STUDENT,
    },
    select: { id: true },
  });
  if (!student) {
    throw new ExamAccessError(
      "Tài khoản học sinh không hợp lệ hoặc đang bị tạm khóa."
    );
  }

  const courseGroups = exam.courseId
    ? await database.classGroup.findMany({
        where: { courseId: exam.courseId, tenantId },
        orderBy: [{ createdAt: "asc" }],
        select: {
          id: true,
          isActive: true,
          examOverrides: {
            where: { examId: exam.id },
            select: {
              openAt: true,
              closeAt: true,
              isHidden: true,
            },
          },
        },
      })
    : [];

  const overrideByGroupId = new Map<
    string,
    { openAt: Date | null; closeAt: Date | null; isHidden: boolean }
  >();
  const classGroupSnapshots: ClassGroupOverrideSnapshot[] = courseGroups.map(
    (group) => {
      const override = group.examOverrides[0] ?? null;
      if (override) {
        overrideByGroupId.set(group.id, override);
      }
      return {
        classGroupId: group.id,
        isActive: group.isActive,
        overrideOpenAt: override?.openAt ?? null,
        overrideCloseAt: override?.closeAt ?? null,
        isHidden: override?.isHidden ?? false,
      };
    }
  );

  let targetClassGroupId: string | null = null;

  if (!exam.isPublicTrial) {
    if (!exam.courseId || !exam.course || !exam.course.isPublished) {
      throw new ExamAccessError("Khóa học chứa đề thi này chưa được phát hành.");
    }

    if (exam.lessonId) {
      if (
        !exam.lesson ||
        !exam.lesson.isPublished ||
        !exam.lesson.chapter.isPublished ||
        !exam.lesson.chapter.term.isPublished
      ) {
        throw new ExamAccessError("Bài học chứa đề thi này hiện chưa được mở.");
      }
      if (exam.lesson.chapter.unlockLocked) {
        throw new ExamAccessError("Chương học chứa đề thi này đang bị khóa.");
      }
    }

    if (requestedClassGroupId !== null) {
      const enrollment = await database.enrollment.findFirst({
        where: {
          userId: student.id,
          classGroupId: requestedClassGroupId,
          status: EnrollmentStatus.ACTIVE,
          classGroup: {
            tenantId,
            courseId: exam.courseId,
            isActive: true,
          },
        },
        select: { classGroupId: true },
      });
      if (!enrollment) {
        throw new ExamAccessError(
          "Bạn chưa được kích hoạt trong lớp học này để truy cập đề thi."
        );
      }
      targetClassGroupId = enrollment.classGroupId;
    } else {
      const activeEnrollments = await database.enrollment.findMany({
        where: {
          userId: student.id,
          status: EnrollmentStatus.ACTIVE,
          classGroup: {
            tenantId,
            courseId: exam.courseId,
            isActive: true,
          },
        },
        orderBy: [{ joinedAt: "asc" }],
        select: { classGroupId: true },
      });
      if (activeEnrollments.length === 0) {
        throw new ExamAccessError(
          "Bạn cần là học sinh đang theo học lớp của khóa học này để truy cập đề thi."
        );
      }
      const visibleEnrollment = activeEnrollments.find(
        (entry) => overrideByGroupId.get(entry.classGroupId)?.isHidden !== true
      );
      targetClassGroupId =
        (visibleEnrollment ?? activeEnrollments[0]).classGroupId;
    }
  } else if (requestedClassGroupId !== null) {
    const matchedGroup = courseGroups.find(
      (group) => group.id === requestedClassGroupId && group.isActive
    );
    if (!matchedGroup) {
      throw new ExamNotFoundError(
        "Không tìm thấy lớp học phù hợp cho đề thi thử này."
      );
    }
    targetClassGroupId = matchedGroup.id;
  }

  const targetOverride = targetClassGroupId
    ? (overrideByGroupId.get(targetClassGroupId) ?? null)
    : null;

  const window = resolveClassExamWindow(
    { openAt: exam.openAt, closeAt: exam.closeAt },
    targetOverride,
    now
  );
  if (window.availability === "HIDDEN") {
    throw new ExamAccessError("Đề thi này hiện đang bị ẩn đối với lớp của bạn.");
  }

  const questionsSchema = normalizeQuestionsSchemaFromDb(
    exam.questionsSchemaJson
  );
  const hasPart4 = hasPart4Questions(questionsSchema);

  const finishedAttempts = await database.examAttempt.findMany({
    where: {
      examId: exam.id,
      userId: student.id,
      status: {
        in: [
          AttemptStatus.SUBMITTED,
          AttemptStatus.WAITING_ESSAY,
          AttemptStatus.GRADED,
        ],
      },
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

  let answerKey: ExamAnswerKey | null = null;
  let solutionPdfUrl: string | null = null;
  let solutionYoutubeEmbedUrl: string | null = null;

  if (reveal.canReveal) {
    answerKey = normalizeAnswerKeyFromDb(exam.answerKeyJson);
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
    answerKey,
    solutionPdfUrl,
    solutionYoutubeEmbedUrl,
  };
}
