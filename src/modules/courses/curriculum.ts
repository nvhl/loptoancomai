import {
  AttemptStatus,
  EnrollmentStatus,
  ExamMode,
  Prisma,
  type PrismaClient,
  UserRole,
} from "@prisma/client";
import {
  CourseAccessError,
  CourseNotFoundError,
  CourseValidationError,
} from "@/modules/courses/errors";
import {
  buildYoutubeEmbedUrl,
  extractYoutubeVideoId,
} from "@/modules/courses/youtube";
import { finalizeExpiredOrphanAttempts } from "@/modules/exams/attempts";
import {
  type ClassExamAvailability,
  resolveClassExamWindow,
} from "@/modules/exams/schedule";
import { hasPart4Questions, roundScore } from "@/modules/exams/schema";
import {
  FINISHED_ATTEMPT_STATUSES,
  normalizeQuestionsSchemaFromDb,
  OPEN_ATTEMPT_STATUSES,
} from "@/modules/exams/student-context";
import {
  createPresignedDownloadUrlForTenant,
  deleteObjectFromR2BestEffort,
} from "@/modules/storage/r2";
import { TuitionPaymentRequiredError } from "@/modules/tuition/domain-errors";
import {
  getStudentClassPaywallState,
  type PaywallEvaluationResult,
} from "@/modules/tuition/paywall";

const MAX_TITLE_LENGTH = 200;
const MAX_SORT_ORDER = 2_147_483_647;
const MAX_R2_KEY_BYTES = 1024;
const TENANT_ID_PATTERN = /^[A-Za-z0-9_-]+$/;
const CONTROL_OR_SPACE_REGEX = /[\u0000-\u001F\u007F\s]/;
const OPEN_STATUS_SET: ReadonlySet<AttemptStatus> = new Set(OPEN_ATTEMPT_STATUSES);
const FINISHED_STATUS_SET: ReadonlySet<AttemptStatus> = new Set(
  FINISHED_ATTEMPT_STATUSES
);

const TERM_SELECT = {
  id: true,
  courseId: true,
  title: true,
  sortOrder: true,
  isPublished: true,
  createdAt: true,
  updatedAt: true,
} as const;

const CHAPTER_SELECT = {
  id: true,
  termId: true,
  title: true,
  sortOrder: true,
  unlockLocked: true,
  isFreePreview: true,
  isPublished: true,
  createdAt: true,
  updatedAt: true,
} as const;

const LESSON_SELECT = {
  id: true,
  chapterId: true,
  title: true,
  contentNote: true,
  isFreePreview: true,
  isPublished: true,
  sortOrder: true,
  createdAt: true,
  updatedAt: true,
} as const;

const LESSON_DOCUMENT_SELECT = {
  id: true,
  lessonId: true,
  title: true,
  r2Key: true,
  allowDownload: true,
  sortOrder: true,
  createdAt: true,
} as const;

const LESSON_VIDEO_SELECT = {
  id: true,
  lessonId: true,
  title: true,
  youtubeUrl: true,
  sortOrder: true,
  createdAt: true,
} as const;

export interface TermRecord {
  id: string;
  courseId: string;
  title: string;
  sortOrder: number;
  isPublished: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface ChapterRecord {
  id: string;
  termId: string;
  title: string;
  sortOrder: number;
  unlockLocked: boolean;
  isFreePreview: boolean;
  isPublished: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface LessonRecord {
  id: string;
  chapterId: string;
  title: string;
  contentNote: string | null;
  isFreePreview: boolean;
  isPublished: boolean;
  sortOrder: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface LessonDocumentRecord {
  id: string;
  lessonId: string;
  title: string;
  r2Key: string;
  allowDownload: boolean;
  sortOrder: number;
  createdAt: Date;
}

export interface LessonVideoRecord {
  id: string;
  lessonId: string;
  title: string;
  youtubeUrl: string;
  embedUrl: string;
  sortOrder: number;
  createdAt: Date;
}

export interface DeleteCurriculumNodeResult {
  id: string;
  deleted: true;
}

export interface CreateTermInput {
  tenantId: string;
  courseId: string;
  title: string;
  sortOrder?: number;
  isPublished?: boolean;
}

export interface UpdateTermInput {
  tenantId: string;
  termId: string;
  title?: string;
  sortOrder?: number;
  isPublished?: boolean;
}

export interface DeleteTermInput {
  tenantId: string;
  termId: string;
}

export interface CreateChapterInput {
  tenantId: string;
  termId: string;
  title: string;
  sortOrder?: number;
  unlockLocked?: boolean;
  isFreePreview?: boolean;
  isPublished?: boolean;
}

export interface UpdateChapterInput {
  tenantId: string;
  chapterId: string;
  title?: string;
  sortOrder?: number;
  unlockLocked?: boolean;
  isFreePreview?: boolean;
  isPublished?: boolean;
}

export interface DeleteChapterInput {
  tenantId: string;
  chapterId: string;
}

export interface CreateLessonInput {
  tenantId: string;
  chapterId: string;
  title: string;
  contentNote?: string | null;
  isFreePreview?: boolean;
  isPublished?: boolean;
  sortOrder?: number;
}

export interface UpdateLessonInput {
  tenantId: string;
  lessonId: string;
  title?: string;
  contentNote?: string | null;
  isFreePreview?: boolean;
  isPublished?: boolean;
  sortOrder?: number;
}

export interface DeleteLessonInput {
  tenantId: string;
  lessonId: string;
}

export interface AddLessonDocumentInput {
  tenantId: string;
  lessonId: string;
  title: string;
  r2Key: string;
  allowDownload?: boolean;
  sortOrder?: number;
}

export interface DeleteLessonDocumentInput {
  tenantId: string;
  documentId: string;
}

export interface UpdateLessonDocumentInput {
  tenantId: string;
  documentId: string;
  title?: string;
  allowDownload?: boolean;
  sortOrder?: number;
}

export interface CleanupOrphanedLessonDocumentKeyInput {
  tenantId: string;
  lessonId: string;
  r2Key: string;
}

export interface CleanupOrphanedLessonDocumentKeyResult {
  deleted: boolean;
}

export interface AddLessonVideoInput {
  tenantId: string;
  lessonId: string;
  title: string;
  youtubeUrl: string;
  sortOrder?: number;
}

export interface UpdateLessonVideoInput {
  tenantId: string;
  videoId: string;
  title?: string;
  youtubeUrl?: string;
  sortOrder?: number;
}

export interface DeleteLessonVideoInput {
  tenantId: string;
  videoId: string;
}

export type CurriculumReorderParentType =
  | "TERM"
  | "CHAPTER"
  | "LESSON"
  | "DOCUMENT"
  | "VIDEO";

export interface ReorderCurriculumItemsInput {
  tenantId: string;
  parentType: CurriculumReorderParentType;
  parentId: string;
  orderedIds: string[];
}

export interface ReorderCurriculumItemsResult {
  parentType: CurriculumReorderParentType;
  parentId: string;
  orderedIds: string[];
}

export interface StudentCurriculumDocument {
  id: string;
  title: string;
  allowDownload: boolean;
  sortOrder: number;
  createdAt: Date;
}

export interface StudentCurriculumVideo {
  id: string;
  title: string;
  embedUrl: string;
  sortOrder: number;
  createdAt: Date;
}

export interface StudentCurriculumExam {
  id: string;
  title: string;
  mode: ExamMode;
  paywallLocked: boolean;
  durationMinutes: number;
  maxAttempts: number;
  totalMaxScore: number;
  hasPart4: boolean;
  availability: Exclude<ClassExamAvailability, "HIDDEN">;
  openAt: Date | null;
  closeAt: Date | null;
  attemptsUsed: number;
  hasActiveAttempt: boolean;
  latestOrBestScore: number | null;
  latestAttemptStatus: AttemptStatus | null;
}

export interface StudentCurriculumLesson {
  id: string;
  title: string;
  contentNote: string | null;
  isFreePreview: boolean;
  paywallLocked: boolean;
  sortOrder: number;
  createdAt: Date;
  documents: StudentCurriculumDocument[];
  videos: StudentCurriculumVideo[];
  exams: StudentCurriculumExam[];
}

export interface StudentCurriculumChapter {
  id: string;
  title: string;
  sortOrder: number;
  isLocked: boolean;
  unlockLocked: boolean;
  isFreePreview: boolean;
  paywallLocked: boolean;
  createdAt: Date;
  lessons: StudentCurriculumLesson[];
}

export interface StudentCurriculumTerm {
  id: string;
  title: string;
  sortOrder: number;
  createdAt: Date;
  chapters: StudentCurriculumChapter[];
}

export interface StudentCourseCurriculum {
  classGroup: {
    id: string;
    name: string;
    joinCode: string;
    scheduleText: string | null;
    zaloGroupUrl: string | null;
  };
  course: {
    id: string;
    title: string;
    slug: string;
    description: string | null;
    gradeLevel: string | null;
  };
  paywall: PaywallEvaluationResult;
  terms: StudentCurriculumTerm[];
}

export interface AuthorizedLessonDocumentUrlResult {
  url: string;
  allowDownload: boolean;
  title: string;
}

function requireTenantId(tenantId: string): string {
  if (typeof tenantId !== "string" || !tenantId.trim()) {
    throw new CourseValidationError(
      "Không xác định được không gian giáo viên.",
      "INVALID_TENANT",
      400
    );
  }
  return tenantId.trim();
}

function requireEntityId(rawId: string, notFoundMessage: string): string {
  if (typeof rawId !== "string" || !rawId.trim()) {
    throw new CourseNotFoundError(notFoundMessage);
  }
  return rawId.trim();
}

function validateTitle(raw: string, emptyMessage: string): string {
  if (typeof raw !== "string") {
    throw new CourseValidationError(emptyMessage, "INVALID_TITLE", 400);
  }
  const trimmed = raw.trim();
  if (trimmed.length < 1) {
    throw new CourseValidationError(emptyMessage, "INVALID_TITLE", 400);
  }
  if (trimmed.length > MAX_TITLE_LENGTH) {
    throw new CourseValidationError(
      `Tiêu đề không được vượt quá ${MAX_TITLE_LENGTH} ký tự.`,
      "INVALID_TITLE",
      400
    );
  }
  return trimmed;
}

function validateSortOrder(sortOrder: number | undefined, fallback = 0): number {
  if (sortOrder === undefined) {
    return fallback;
  }
  if (
    typeof sortOrder !== "number" ||
    !Number.isInteger(sortOrder) ||
    sortOrder < 0 ||
    sortOrder > MAX_SORT_ORDER
  ) {
    throw new CourseValidationError(
      "Thứ tự sắp xếp phải là số nguyên không âm hợp lệ.",
      "INVALID_SORT_ORDER",
      400
    );
  }
  return sortOrder;
}

function requireBoolean(value: boolean, message: string): boolean {
  if (typeof value !== "boolean") {
    throw new CourseValidationError(message, "INVALID_BOOLEAN_FLAG", 400);
  }
  return value;
}

function normalizeContentNote(raw: string | null | undefined): string | null {
  if (raw === undefined || raw === null) {
    return null;
  }
  if (typeof raw !== "string") {
    throw new CourseValidationError(
      "Ghi chú bài học không hợp lệ.",
      "INVALID_CONTENT_NOTE",
      400
    );
  }
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function validateLessonR2Key(tenantId: string, rawKey: string): string {
  if (!TENANT_ID_PATTERN.test(tenantId)) {
    throw new CourseValidationError(
      "Không xác định được không gian giáo viên.",
      "INVALID_TENANT",
      400
    );
  }

  if (
    typeof rawKey !== "string" ||
    rawKey.length === 0 ||
    rawKey !== rawKey.trim() ||
    CONTROL_OR_SPACE_REGEX.test(rawKey) ||
    rawKey.includes("\\") ||
    rawKey.includes("%") ||
    Buffer.byteLength(rawKey, "utf8") > MAX_R2_KEY_BYTES
  ) {
    throw new CourseValidationError(
      "Khóa tệp tài liệu không hợp lệ.",
      "INVALID_LESSON_R2_KEY",
      400
    );
  }

  const segments = rawKey.split("/");
  if (segments.some((seg) => seg === "" || seg === "." || seg === "..")) {
    throw new CourseValidationError(
      "Khóa tệp tài liệu không hợp lệ.",
      "INVALID_LESSON_R2_KEY",
      400
    );
  }

  // Reject another tenant's key (including prefix collisions like tenantA2) with 403.
  if (rawKey.startsWith("tenants/") && !rawKey.startsWith(`tenants/${tenantId}/`)) {
    throw new CourseAccessError(
      "Không thể gắn tệp tài liệu thuộc không gian giáo viên khác.",
      "CROSS_TENANT_R2_KEY"
    );
  }

  const expectedPrefix = `tenants/${tenantId}/lessons/`;
  if (!rawKey.startsWith(expectedPrefix)) {
    throw new CourseValidationError(
      "Khóa tệp tài liệu phải nằm trong thư mục bài học của không gian hiện tại.",
      "INVALID_LESSON_R2_KEY",
      400
    );
  }

  return rawKey;
}

function isForeignKeyNotFoundError(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2003"
  );
}

async function cleanupUnreferencedLessonR2Keys(
  database: PrismaClient,
  tenantId: string,
  candidateKeys: readonly string[]
): Promise<void> {
  const uniqueKeys = Array.from(
    new Set(
      candidateKeys.filter(
        (key): key is string => typeof key === "string" && key.trim().length > 0
      )
    )
  );
  if (uniqueKeys.length === 0) {
    return;
  }

  const stillReferenced = await database.lessonDocument.findMany({
    where: { r2Key: { in: uniqueKeys } },
    select: { r2Key: true },
  });
  const referencedSet = new Set(stillReferenced.map((row) => row.r2Key));

  for (const key of uniqueKeys) {
    if (!referencedSet.has(key)) {
      await deleteObjectFromR2BestEffort(tenantId, key);
    }
  }
}

function buildCommonCurriculumUpdates(input: {
  title?: string;
  sortOrder?: number;
  isPublished?: boolean;
}): { title?: string; sortOrder?: number; isPublished?: boolean } {
  const updates: { title?: string; sortOrder?: number; isPublished?: boolean } = {};
  if (input.title !== undefined) {
    updates.title = validateTitle(input.title, "Tiêu đề không được để trống.");
  }
  if (input.sortOrder !== undefined) {
    updates.sortOrder = validateSortOrder(input.sortOrder);
  }
  if (input.isPublished !== undefined) {
    updates.isPublished = requireBoolean(
      input.isPublished,
      "Trạng thái hiển thị không hợp lệ."
    );
  }
  return updates;
}

/**
 * Create a Term inside a Course owned by `tenantId`.
 */
export async function createTerm(
  database: PrismaClient,
  input: CreateTermInput
): Promise<TermRecord> {
  const tenantId = requireTenantId(input.tenantId);
  const courseId = requireEntityId(
    input.courseId,
    "Không tìm thấy khóa học trong không gian của bạn."
  );
  const title = validateTitle(input.title, "Tên học kỳ không được để trống.");
  const sortOrder = validateSortOrder(input.sortOrder, 0);
  const isPublished =
    input.isPublished === undefined
      ? true
      : requireBoolean(input.isPublished, "Trạng thái hiển thị không hợp lệ.");

  try {
    return await database.$transaction(async (tx) => {
      const course = await tx.course.findFirst({
        where: { id: courseId, tenantId },
        select: { id: true },
      });
      if (!course) {
        throw new CourseNotFoundError(
          "Không tìm thấy khóa học trong không gian của bạn."
        );
      }

      return tx.term.create({
        data: {
          courseId: course.id,
          title,
          sortOrder,
          isPublished,
        },
        select: TERM_SELECT,
      });
    });
  } catch (error) {
    if (isForeignKeyNotFoundError(error)) {
      throw new CourseNotFoundError(
        "Không tìm thấy khóa học trong không gian của bạn."
      );
    }
    throw error;
  }
}

/**
 * Update a Term owned by `tenantId`.
 */
export async function updateTerm(
  database: PrismaClient,
  input: UpdateTermInput
): Promise<TermRecord> {
  const tenantId = requireTenantId(input.tenantId);
  const termId = requireEntityId(
    input.termId,
    "Không tìm thấy học kỳ trong không gian của bạn."
  );
  const updates: Prisma.TermUpdateManyMutationInput =
    buildCommonCurriculumUpdates(input);

  if (Object.keys(updates).length === 0) {
    const existing = await database.term.findFirst({
      where: { id: termId, course: { tenantId } },
      select: TERM_SELECT,
    });
    if (!existing) {
      throw new CourseNotFoundError(
        "Không tìm thấy học kỳ trong không gian của bạn."
      );
    }
    return existing;
  }

  const [updated] = await database.term.updateManyAndReturn({
    where: { id: termId, course: { tenantId } },
    data: updates,
    select: TERM_SELECT,
  });
  if (!updated) {
    throw new CourseNotFoundError(
      "Không tìm thấy học kỳ trong không gian của bạn."
    );
  }
  return updated;
}

/**
 * Delete a Term (cascading to chapters and lessons) owned by `tenantId`,
 * cleaning up any orphaned descendant LessonDocument R2 objects best-effort.
 */
export async function deleteTerm(
  database: PrismaClient,
  input: DeleteTermInput
): Promise<DeleteCurriculumNodeResult> {
  const tenantId = requireTenantId(input.tenantId);
  const termId = requireEntityId(
    input.termId,
    "Không tìm thấy học kỳ trong không gian của bạn."
  );

  const candidateKeys = await database.$transaction(async (tx) => {
    const docs = await tx.lessonDocument.findMany({
      where: {
        lesson: {
          chapter: {
            termId,
            term: { course: { tenantId } },
          },
        },
      },
      select: { r2Key: true },
    });

    const deleted = await tx.term.deleteMany({
      where: { id: termId, course: { tenantId } },
    });
    if (deleted.count === 0) {
      throw new CourseNotFoundError(
        "Không tìm thấy học kỳ trong không gian của bạn."
      );
    }

    return docs.map((doc) => doc.r2Key);
  });

  await cleanupUnreferencedLessonR2Keys(database, tenantId, candidateKeys);
  return { id: termId, deleted: true };
}

/**
 * Create a Chapter under a Term owned by `tenantId`.
 */
export async function createChapter(
  database: PrismaClient,
  input: CreateChapterInput
): Promise<ChapterRecord> {
  const tenantId = requireTenantId(input.tenantId);
  const termId = requireEntityId(
    input.termId,
    "Không tìm thấy học kỳ trong không gian của bạn."
  );
  const title = validateTitle(input.title, "Tên chương học không được để trống.");
  const sortOrder = validateSortOrder(input.sortOrder, 0);
  const unlockLocked =
    input.unlockLocked === undefined
      ? false
      : requireBoolean(input.unlockLocked, "Trạng thái khóa chương không hợp lệ.");
  const isFreePreview =
    input.isFreePreview === undefined
      ? false
      : requireBoolean(input.isFreePreview, "Trạng thái học thử không hợp lệ.");
  const isPublished =
    input.isPublished === undefined
      ? true
      : requireBoolean(input.isPublished, "Trạng thái hiển thị không hợp lệ.");

  try {
    return await database.$transaction(async (tx) => {
      const term = await tx.term.findFirst({
        where: { id: termId, course: { tenantId } },
        select: { id: true },
      });
      if (!term) {
        throw new CourseNotFoundError(
          "Không tìm thấy học kỳ trong không gian của bạn."
        );
      }

      return tx.chapter.create({
        data: {
          termId: term.id,
          title,
          sortOrder,
          unlockLocked,
          isFreePreview,
          isPublished,
        },
        select: CHAPTER_SELECT,
      });
    });
  } catch (error) {
    if (isForeignKeyNotFoundError(error)) {
      throw new CourseNotFoundError(
        "Không tìm thấy học kỳ trong không gian của bạn."
      );
    }
    throw error;
  }
}

/**
 * Update a Chapter owned by `tenantId`.
 */
export async function updateChapter(
  database: PrismaClient,
  input: UpdateChapterInput
): Promise<ChapterRecord> {
  const tenantId = requireTenantId(input.tenantId);
  const chapterId = requireEntityId(
    input.chapterId,
    "Không tìm thấy chương học trong không gian của bạn."
  );
  const updates: Prisma.ChapterUpdateManyMutationInput =
    buildCommonCurriculumUpdates(input);

  if (input.unlockLocked !== undefined) {
    updates.unlockLocked = requireBoolean(
      input.unlockLocked,
      "Trạng thái khóa chương không hợp lệ."
    );
  }
  if (input.isFreePreview !== undefined) {
    updates.isFreePreview = requireBoolean(
      input.isFreePreview,
      "Trạng thái học thử không hợp lệ."
    );
  }

  if (Object.keys(updates).length === 0) {
    const existing = await database.chapter.findFirst({
      where: { id: chapterId, term: { course: { tenantId } } },
      select: CHAPTER_SELECT,
    });
    if (!existing) {
      throw new CourseNotFoundError(
        "Không tìm thấy chương học trong không gian của bạn."
      );
    }
    return existing;
  }

  const [updated] = await database.chapter.updateManyAndReturn({
    where: { id: chapterId, term: { course: { tenantId } } },
    data: updates,
    select: CHAPTER_SELECT,
  });
  if (!updated) {
    throw new CourseNotFoundError(
      "Không tìm thấy chương học trong không gian của bạn."
    );
  }
  return updated;
}

/**
 * Delete a Chapter owned by `tenantId`, cleaning up any orphaned descendant
 * LessonDocument R2 objects best-effort.
 */
export async function deleteChapter(
  database: PrismaClient,
  input: DeleteChapterInput
): Promise<DeleteCurriculumNodeResult> {
  const tenantId = requireTenantId(input.tenantId);
  const chapterId = requireEntityId(
    input.chapterId,
    "Không tìm thấy chương học trong không gian của bạn."
  );

  const candidateKeys = await database.$transaction(async (tx) => {
    const docs = await tx.lessonDocument.findMany({
      where: {
        lesson: {
          chapterId,
          chapter: { term: { course: { tenantId } } },
        },
      },
      select: { r2Key: true },
    });

    const deleted = await tx.chapter.deleteMany({
      where: { id: chapterId, term: { course: { tenantId } } },
    });
    if (deleted.count === 0) {
      throw new CourseNotFoundError(
        "Không tìm thấy chương học trong không gian của bạn."
      );
    }

    return docs.map((doc) => doc.r2Key);
  });

  await cleanupUnreferencedLessonR2Keys(database, tenantId, candidateKeys);
  return { id: chapterId, deleted: true };
}

/**
 * Create a Lesson under a Chapter owned by `tenantId`.
 */
export async function createLesson(
  database: PrismaClient,
  input: CreateLessonInput
): Promise<LessonRecord> {
  const tenantId = requireTenantId(input.tenantId);
  const chapterId = requireEntityId(
    input.chapterId,
    "Không tìm thấy chương học trong không gian của bạn."
  );
  const title = validateTitle(input.title, "Tên bài học không được để trống.");
  const contentNote = normalizeContentNote(input.contentNote);
  const sortOrder = validateSortOrder(input.sortOrder, 0);
  const isFreePreview =
    input.isFreePreview === undefined
      ? false
      : requireBoolean(input.isFreePreview, "Trạng thái học thử không hợp lệ.");
  const isPublished =
    input.isPublished === undefined
      ? true
      : requireBoolean(input.isPublished, "Trạng thái hiển thị không hợp lệ.");

  try {
    return await database.$transaction(async (tx) => {
      const chapter = await tx.chapter.findFirst({
        where: { id: chapterId, term: { course: { tenantId } } },
        select: { id: true },
      });
      if (!chapter) {
        throw new CourseNotFoundError(
          "Không tìm thấy chương học trong không gian của bạn."
        );
      }

      return tx.lesson.create({
        data: {
          chapterId: chapter.id,
          title,
          contentNote,
          isFreePreview,
          isPublished,
          sortOrder,
        },
        select: LESSON_SELECT,
      });
    });
  } catch (error) {
    if (isForeignKeyNotFoundError(error)) {
      throw new CourseNotFoundError(
        "Không tìm thấy chương học trong không gian của bạn."
      );
    }
    throw error;
  }
}

/**
 * Update a Lesson owned by `tenantId`.
 */
export async function updateLesson(
  database: PrismaClient,
  input: UpdateLessonInput
): Promise<LessonRecord> {
  const tenantId = requireTenantId(input.tenantId);
  const lessonId = requireEntityId(
    input.lessonId,
    "Không tìm thấy bài học trong không gian của bạn."
  );
  const updates: Prisma.LessonUpdateManyMutationInput =
    buildCommonCurriculumUpdates(input);

  if (input.contentNote !== undefined) {
    updates.contentNote = normalizeContentNote(input.contentNote);
  }
  if (input.isFreePreview !== undefined) {
    updates.isFreePreview = requireBoolean(
      input.isFreePreview,
      "Trạng thái học thử không hợp lệ."
    );
  }

  if (Object.keys(updates).length === 0) {
    const existing = await database.lesson.findFirst({
      where: { id: lessonId, chapter: { term: { course: { tenantId } } } },
      select: LESSON_SELECT,
    });
    if (!existing) {
      throw new CourseNotFoundError(
        "Không tìm thấy bài học trong không gian của bạn."
      );
    }
    return existing;
  }

  const [updated] = await database.lesson.updateManyAndReturn({
    where: { id: lessonId, chapter: { term: { course: { tenantId } } } },
    data: updates,
    select: LESSON_SELECT,
  });
  if (!updated) {
    throw new CourseNotFoundError(
      "Không tìm thấy bài học trong không gian của bạn."
    );
  }
  return updated;
}

/**
 * Delete a Lesson owned by `tenantId`, cleaning up any orphaned child
 * LessonDocument R2 objects best-effort.
 */
export async function deleteLesson(
  database: PrismaClient,
  input: DeleteLessonInput
): Promise<DeleteCurriculumNodeResult> {
  const tenantId = requireTenantId(input.tenantId);
  const lessonId = requireEntityId(
    input.lessonId,
    "Không tìm thấy bài học trong không gian của bạn."
  );

  const candidateKeys = await database.$transaction(async (tx) => {
    const docs = await tx.lessonDocument.findMany({
      where: {
        lessonId,
        lesson: { chapter: { term: { course: { tenantId } } } },
      },
      select: { r2Key: true },
    });

    const deleted = await tx.lesson.deleteMany({
      where: { id: lessonId, chapter: { term: { course: { tenantId } } } },
    });
    if (deleted.count === 0) {
      throw new CourseNotFoundError(
        "Không tìm thấy bài học trong không gian của bạn."
      );
    }

    return docs.map((doc) => doc.r2Key);
  });

  await cleanupUnreferencedLessonR2Keys(database, tenantId, candidateKeys);
  return { id: lessonId, deleted: true };
}

/**
 * Bind an R2 lesson document key (strictly scoped to `tenants/${tenantId}/lessons/`)
 * to a Lesson owned by `tenantId`.
 */
export async function addLessonDocument(
  database: PrismaClient,
  input: AddLessonDocumentInput
): Promise<LessonDocumentRecord> {
  const tenantId = requireTenantId(input.tenantId);
  const lessonId = requireEntityId(
    input.lessonId,
    "Không tìm thấy bài học trong không gian của bạn."
  );
  const title = validateTitle(input.title, "Tên tài liệu không được để trống.");
  const r2Key = validateLessonR2Key(tenantId, input.r2Key);
  const allowDownload =
    input.allowDownload === undefined
      ? true
      : requireBoolean(input.allowDownload, "Quyền tải tài liệu không hợp lệ.");
  const sortOrder = validateSortOrder(input.sortOrder, 0);

  try {
    return await database.$transaction(async (tx) => {
      const lesson = await tx.lesson.findFirst({
        where: { id: lessonId, chapter: { term: { course: { tenantId } } } },
        select: { id: true },
      });
      if (!lesson) {
        throw new CourseNotFoundError(
          "Không tìm thấy bài học trong không gian của bạn."
        );
      }

      return tx.lessonDocument.create({
        data: {
          lessonId: lesson.id,
          title,
          r2Key,
          allowDownload,
          sortOrder,
        },
        select: LESSON_DOCUMENT_SELECT,
      });
    });
  } catch (error) {
    if (isForeignKeyNotFoundError(error)) {
      throw new CourseNotFoundError(
        "Không tìm thấy bài học trong không gian của bạn."
      );
    }
    throw error;
  }
}

/**
 * Update metadata (`title`, `allowDownload`, `sortOrder`) on a LessonDocument
 * owned by `tenantId` (never mutating `r2Key`).
 */
export async function updateLessonDocument(
  database: PrismaClient,
  input: UpdateLessonDocumentInput
): Promise<LessonDocumentRecord> {
  const tenantId = requireTenantId(input.tenantId);
  const documentId = requireEntityId(
    input.documentId,
    "Không tìm thấy tài liệu bài học trong không gian của bạn."
  );

  const updates: Prisma.LessonDocumentUpdateManyMutationInput = {};
  if (input.title !== undefined) {
    updates.title = validateTitle(input.title, "Tên tài liệu không được để trống.");
  }
  if (input.allowDownload !== undefined) {
    updates.allowDownload = requireBoolean(
      input.allowDownload,
      "Quyền tải tài liệu không hợp lệ."
    );
  }
  if (input.sortOrder !== undefined) {
    updates.sortOrder = validateSortOrder(input.sortOrder);
  }

  if (Object.keys(updates).length === 0) {
    const existing = await database.lessonDocument.findFirst({
      where: {
        id: documentId,
        lesson: { chapter: { term: { course: { tenantId } } } },
      },
      select: LESSON_DOCUMENT_SELECT,
    });
    if (!existing) {
      throw new CourseNotFoundError(
        "Không tìm thấy tài liệu bài học trong không gian của bạn."
      );
    }
    return existing;
  }

  const [updated] = await database.lessonDocument.updateManyAndReturn({
    where: {
      id: documentId,
      lesson: { chapter: { term: { course: { tenantId } } } },
    },
    data: updates,
    select: LESSON_DOCUMENT_SELECT,
  });
  if (!updated) {
    throw new CourseNotFoundError(
      "Không tìm thấy tài liệu bài học trong không gian của bạn."
    );
  }
  return updated;
}

/**
 * Clean up an orphaned lesson-asset R2 object when direct upload succeeded but
 * metadata creation failed, validating tenant ownership and DB non-reference.
 */
export async function cleanupOrphanedLessonDocumentKey(
  database: PrismaClient,
  input: CleanupOrphanedLessonDocumentKeyInput
): Promise<CleanupOrphanedLessonDocumentKeyResult> {
  const tenantId = requireTenantId(input.tenantId);
  const lessonId = requireEntityId(
    input.lessonId,
    "Không tìm thấy bài học trong không gian của bạn."
  );
  const safeKey = validateLessonR2Key(tenantId, input.r2Key);

  const lesson = await database.lesson.findFirst({
    where: { id: lessonId, chapter: { term: { course: { tenantId } } } },
    select: { id: true },
  });
  if (!lesson) {
    throw new CourseNotFoundError(
      "Không tìm thấy bài học trong không gian của bạn."
    );
  }

  const referenced = await database.lessonDocument.findFirst({
    where: { r2Key: safeKey },
    select: { id: true },
  });
  if (referenced) {
    return { deleted: false };
  }

  await deleteObjectFromR2BestEffort(tenantId, safeKey);
  return { deleted: true };
}

/**
 * Delete a LessonDocument owned by `tenantId`.
 */
export async function deleteLessonDocument(
  database: PrismaClient,
  input: DeleteLessonDocumentInput
): Promise<DeleteCurriculumNodeResult> {
  const tenantId = requireTenantId(input.tenantId);
  const documentId = requireEntityId(
    input.documentId,
    "Không tìm thấy tài liệu bài học trong không gian của bạn."
  );

  const existing = await database.lessonDocument.findFirst({
    where: {
      id: documentId,
      lesson: { chapter: { term: { course: { tenantId } } } },
    },
    select: { id: true, r2Key: true },
  });
  if (!existing) {
    throw new CourseNotFoundError(
      "Không tìm thấy tài liệu bài học trong không gian của bạn."
    );
  }

  const deleted = await database.lessonDocument.deleteMany({
    where: {
      id: documentId,
      lesson: { chapter: { term: { course: { tenantId } } } },
    },
  });
  if (deleted.count === 0) {
    throw new CourseNotFoundError(
      "Không tìm thấy tài liệu bài học trong không gian của bạn."
    );
  }

  await cleanupUnreferencedLessonR2Keys(database, tenantId, [existing.r2Key]);
  return { id: documentId, deleted: true };
}

/**
 * Validate and attach a YouTube video (stored as canonical youtube-nocookie embed URL)
 * to a Lesson owned by `tenantId`.
 */
export async function addLessonVideo(
  database: PrismaClient,
  input: AddLessonVideoInput
): Promise<LessonVideoRecord> {
  const tenantId = requireTenantId(input.tenantId);
  const lessonId = requireEntityId(
    input.lessonId,
    "Không tìm thấy bài học trong không gian của bạn."
  );
  const title = validateTitle(input.title, "Tên video không được để trống.");
  const videoId = extractYoutubeVideoId(input.youtubeUrl);
  const embedUrl = buildYoutubeEmbedUrl(videoId);
  const sortOrder = validateSortOrder(input.sortOrder, 0);

  try {
    return await database.$transaction(async (tx) => {
      const lesson = await tx.lesson.findFirst({
        where: { id: lessonId, chapter: { term: { course: { tenantId } } } },
        select: { id: true },
      });
      if (!lesson) {
        throw new CourseNotFoundError(
          "Không tìm thấy bài học trong không gian của bạn."
        );
      }

      const created = await tx.lessonVideo.create({
        data: {
          lessonId: lesson.id,
          title,
          youtubeUrl: embedUrl,
          sortOrder,
        },
        select: LESSON_VIDEO_SELECT,
      });

      return {
        ...created,
        embedUrl,
      };
    });
  } catch (error) {
    if (isForeignKeyNotFoundError(error)) {
      throw new CourseNotFoundError(
        "Không tìm thấy bài học trong không gian của bạn."
      );
    }
    throw error;
  }
}

/**
 * Update metadata (`title`, `youtubeUrl`, `sortOrder`) on a LessonVideo owned by
 * `tenantId`, validating and normalizing YouTube URLs.
 */
export async function updateLessonVideo(
  database: PrismaClient,
  input: UpdateLessonVideoInput
): Promise<LessonVideoRecord> {
  const tenantId = requireTenantId(input.tenantId);
  const videoId = requireEntityId(
    input.videoId,
    "Không tìm thấy video bài học trong không gian của bạn."
  );

  const updates: Prisma.LessonVideoUpdateManyMutationInput = {};
  if (input.title !== undefined) {
    updates.title = validateTitle(input.title, "Tên video không được để trống.");
  }
  if (input.youtubeUrl !== undefined) {
    const parsedId = extractYoutubeVideoId(input.youtubeUrl);
    updates.youtubeUrl = buildYoutubeEmbedUrl(parsedId);
  }
  if (input.sortOrder !== undefined) {
    updates.sortOrder = validateSortOrder(input.sortOrder);
  }

  if (Object.keys(updates).length === 0) {
    const existing = await database.lessonVideo.findFirst({
      where: {
        id: videoId,
        lesson: { chapter: { term: { course: { tenantId } } } },
      },
      select: LESSON_VIDEO_SELECT,
    });
    if (!existing) {
      throw new CourseNotFoundError(
        "Không tìm thấy video bài học trong không gian của bạn."
      );
    }
    return {
      ...existing,
      embedUrl: buildYoutubeEmbedUrl(existing.youtubeUrl),
    };
  }

  const [updated] = await database.lessonVideo.updateManyAndReturn({
    where: {
      id: videoId,
      lesson: { chapter: { term: { course: { tenantId } } } },
    },
    data: updates,
    select: LESSON_VIDEO_SELECT,
  });
  if (!updated) {
    throw new CourseNotFoundError(
      "Không tìm thấy video bài học trong không gian của bạn."
    );
  }
  return {
    ...updated,
    embedUrl: buildYoutubeEmbedUrl(updated.youtubeUrl),
  };
}

/**
 * Delete a LessonVideo owned by `tenantId`.
 */
export async function deleteLessonVideo(
  database: PrismaClient,
  input: DeleteLessonVideoInput
): Promise<DeleteCurriculumNodeResult> {
  const tenantId = requireTenantId(input.tenantId);
  const videoId = requireEntityId(
    input.videoId,
    "Không tìm thấy video bài học trong không gian của bạn."
  );

  const deleted = await database.lessonVideo.deleteMany({
    where: {
      id: videoId,
      lesson: { chapter: { term: { course: { tenantId } } } },
    },
  });
  if (deleted.count === 0) {
    throw new CourseNotFoundError(
      "Không tìm thấy video bài học trong không gian của bạn."
    );
  }
  return { id: videoId, deleted: true };
}

/**
 * Atomically reorder all sibling items (`TERM`, `CHAPTER`, `LESSON`, `DOCUMENT`,
 * or `VIDEO`) under an owned parent node (`0..n-1`), validating exact ID set match.
 */
export async function reorderCurriculumItems(
  database: PrismaClient,
  input: ReorderCurriculumItemsInput
): Promise<ReorderCurriculumItemsResult> {
  const tenantId = requireTenantId(input.tenantId);
  const parentId = requireEntityId(
    input.parentId,
    "Không tìm thấy mục cha trong không gian của bạn."
  );
  if (!Array.isArray(input.orderedIds)) {
    throw new CourseValidationError(
      "Danh sách thứ tự mục không hợp lệ.",
      "INVALID_REORDER_IDS",
      400
    );
  }

  const normalizedIds = input.orderedIds.map((id) =>
    typeof id === "string" ? id.trim() : ""
  );
  if (normalizedIds.some((id) => id.length === 0)) {
    throw new CourseValidationError(
      "Danh sách thứ tự mục chứa mã định danh không hợp lệ.",
      "INVALID_REORDER_IDS",
      400
    );
  }

  const uniqueIds = new Set(normalizedIds);
  if (uniqueIds.size !== normalizedIds.length) {
    throw new CourseValidationError(
      "Danh sách thứ tự mục không được chứa phần tử trùng lặp.",
      "INVALID_REORDER_IDS",
      400
    );
  }

  return database.$transaction(async (tx) => {
    let existingIds: string[] = [];

    if (input.parentType === "TERM") {
      const course = await tx.course.findFirst({
        where: { id: parentId, tenantId },
        select: { id: true, terms: { select: { id: true } } },
      });
      if (!course) {
        throw new CourseNotFoundError(
          "Không tìm thấy khóa học trong không gian của bạn."
        );
      }
      existingIds = course.terms.map((item) => item.id);
    } else if (input.parentType === "CHAPTER") {
      const term = await tx.term.findFirst({
        where: { id: parentId, course: { tenantId } },
        select: { id: true, chapters: { select: { id: true } } },
      });
      if (!term) {
        throw new CourseNotFoundError(
          "Không tìm thấy học kỳ trong không gian của bạn."
        );
      }
      existingIds = term.chapters.map((item) => item.id);
    } else if (input.parentType === "LESSON") {
      const chapter = await tx.chapter.findFirst({
        where: { id: parentId, term: { course: { tenantId } } },
        select: { id: true, lessons: { select: { id: true } } },
      });
      if (!chapter) {
        throw new CourseNotFoundError(
          "Không tìm thấy chương học trong không gian của bạn."
        );
      }
      existingIds = chapter.lessons.map((item) => item.id);
    } else if (input.parentType === "DOCUMENT" || input.parentType === "VIDEO") {
      const lesson = await tx.lesson.findFirst({
        where: { id: parentId, chapter: { term: { course: { tenantId } } } },
        select: {
          id: true,
          documents:
            input.parentType === "DOCUMENT" ? { select: { id: true } } : false,
          videos:
            input.parentType === "VIDEO" ? { select: { id: true } } : false,
        },
      });
      if (!lesson) {
        throw new CourseNotFoundError(
          "Không tìm thấy bài học trong không gian của bạn."
        );
      }
      existingIds =
        input.parentType === "DOCUMENT"
          ? (lesson.documents as Array<{ id: string }>).map((item) => item.id)
          : (lesson.videos as Array<{ id: string }>).map((item) => item.id);
    } else {
      throw new CourseValidationError(
        "Loại mục sắp xếp không hợp lệ.",
        "INVALID_REORDER_PARENT_TYPE",
        400
      );
    }

    const existingSet = new Set(existingIds);
    if (
      existingIds.length !== normalizedIds.length ||
      normalizedIds.some((id) => !existingSet.has(id))
    ) {
      throw new CourseValidationError(
        "Danh sách thứ tự mục không khớp với dữ liệu hiện tại.",
        "INVALID_REORDER_IDS",
        400
      );
    }

    for (let index = 0; index < normalizedIds.length; index++) {
      const childId = normalizedIds[index]!;
      if (input.parentType === "TERM") {
        await tx.term.updateMany({
          where: { id: childId, courseId: parentId, course: { tenantId } },
          data: { sortOrder: index },
        });
      } else if (input.parentType === "CHAPTER") {
        await tx.chapter.updateMany({
          where: {
            id: childId,
            termId: parentId,
            term: { course: { tenantId } },
          },
          data: { sortOrder: index },
        });
      } else if (input.parentType === "LESSON") {
        await tx.lesson.updateMany({
          where: {
            id: childId,
            chapterId: parentId,
            chapter: { term: { course: { tenantId } } },
          },
          data: { sortOrder: index },
        });
      } else if (input.parentType === "DOCUMENT") {
        await tx.lessonDocument.updateMany({
          where: {
            id: childId,
            lessonId: parentId,
            lesson: { chapter: { term: { course: { tenantId } } } },
          },
          data: { sortOrder: index },
        });
      } else {
        await tx.lessonVideo.updateMany({
          where: {
            id: childId,
            lessonId: parentId,
            lesson: { chapter: { term: { course: { tenantId } } } },
          },
          data: { sortOrder: index },
        });
      }
    }

    return {
      parentType: input.parentType,
      parentId,
      orderedIds: normalizedIds,
    };
  });
}

interface CurriculumExamQueryRow {
  id: string;
  title: string;
  mode: ExamMode;
  isFreePreview: boolean;
  isPublicTrial: boolean;
  durationMinutes: number;
  maxAttempts: number;
  totalMaxScore: number;
  openAt: Date | null;
  closeAt: Date | null;
  questionsSchemaJson: Prisma.JsonValue;
  classOverrides: Array<{
    openAt: Date | null;
    closeAt: Date | null;
    isHidden: boolean;
  }>;
  attempts: Array<{
    status: AttemptStatus;
    totalScore: number | null;
    autoScore: number | null;
  }>;
}

function mapStudentCurriculumExams(
  exams: CurriculumExamQueryRow[],
  now: Date,
  options?: { lessonPaywallLocked?: boolean }
): StudentCurriculumExam[] {
  const mapped: StudentCurriculumExam[] = [];

  for (const exam of exams) {
    const window = resolveClassExamWindow(
      { openAt: exam.openAt, closeAt: exam.closeAt },
      exam.classOverrides[0] ?? null,
      now
    );
    if (window.availability === "HIDDEN") {
      continue;
    }

    const questionsSchema = normalizeQuestionsSchemaFromDb(
      exam.questionsSchemaJson
    );

    let attemptsUsed = 0;
    let hasActiveAttempt = false;
    let latestOrBestScore: number | null = null;

    for (const attempt of exam.attempts) {
      if (OPEN_STATUS_SET.has(attempt.status)) {
        hasActiveAttempt = true;
      }
      if (FINISHED_STATUS_SET.has(attempt.status)) {
        attemptsUsed += 1;
        const score = attempt.totalScore ?? attempt.autoScore;
        if (typeof score === "number" && Number.isFinite(score)) {
          latestOrBestScore =
            latestOrBestScore === null
              ? score
              : Math.max(latestOrBestScore, score);
        }
      }
    }

    const examPaywallLocked = Boolean(
      options?.lessonPaywallLocked &&
        !exam.isFreePreview &&
        !exam.isPublicTrial &&
        !hasActiveAttempt
    );

    mapped.push({
      id: exam.id,
      title: exam.title,
      mode: exam.mode,
      paywallLocked: examPaywallLocked,
      durationMinutes: exam.durationMinutes,
      maxAttempts: exam.maxAttempts,
      totalMaxScore: roundScore(exam.totalMaxScore),
      hasPart4: hasPart4Questions(questionsSchema),
      availability: window.availability,
      openAt: window.openAt,
      closeAt: window.closeAt,
      attemptsUsed,
      hasActiveAttempt,
      latestOrBestScore,
      latestAttemptStatus: exam.attempts[0]?.status ?? null,
    });
  }

  return mapped;
}

/**
 * Return the published curriculum tree for an ACTIVE student in an active ClassGroup
 * and published Course, omitting raw R2 keys and masking locked chapter content.
 */
export async function getStudentCourseCurriculum(
  database: PrismaClient,
  input: { tenantId: string; userId: string; classGroupId: string; now?: Date }
): Promise<StudentCourseCurriculum> {
  const tenantId = requireTenantId(input.tenantId);
  const classGroupId = requireEntityId(
    input.classGroupId,
    "Không tìm thấy lớp học trong không gian này."
  );
  const userId =
    typeof input.userId === "string" ? input.userId.trim() : "";
  const now = input.now ?? new Date();

  const classGroup = await database.classGroup.findFirst({
    where: { id: classGroupId, tenantId },
    select: {
      id: true,
      tenantId: true,
      name: true,
      joinCode: true,
      scheduleText: true,
      zaloGroupUrl: true,
      isActive: true,
      course: {
        select: {
          id: true,
          tenantId: true,
          title: true,
          slug: true,
          description: true,
          gradeLevel: true,
          isPublished: true,
        },
      },
    },
  });

  if (!classGroup || classGroup.course.tenantId !== tenantId) {
    throw new CourseNotFoundError("Không tìm thấy lớp học trong không gian này.");
  }

  if (!userId) {
    throw new CourseAccessError("Bạn không có quyền truy cập lớp học này.");
  }

  const enrollment = await database.enrollment.findFirst({
    where: {
      userId,
      classGroupId: classGroup.id,
      classGroup: { tenantId },
      user: { tenantId },
    },
    select: {
      id: true,
      status: true,
      user: {
        select: {
          id: true,
          isActive: true,
        },
      },
    },
  });

  if (!enrollment) {
    throw new CourseAccessError("Bạn chưa tham gia lớp học này.");
  }

  if (!enrollment.user.isActive) {
    throw new CourseAccessError("Tài khoản học sinh hiện đang bị tạm khóa.");
  }

  if (enrollment.status === EnrollmentStatus.PENDING) {
    throw new CourseAccessError(
      "Yêu cầu tham gia lớp học của bạn đang chờ giáo viên duyệt."
    );
  }

  if (enrollment.status !== EnrollmentStatus.ACTIVE) {
    throw new CourseAccessError(
      "Quyền học tập của bạn tại lớp học này hiện đang tạm khóa."
    );
  }

  if (!classGroup.isActive) {
    throw new CourseAccessError("Lớp học này hiện đang tạm đóng.");
  }

  if (!classGroup.course.isPublished) {
    throw new CourseAccessError("Khóa học này chưa được phát hành.");
  }

  await finalizeExpiredOrphanAttempts(database, {
    tenantId,
    userId,
    now,
  });

  const paywall = await getStudentClassPaywallState(database, {
    tenantId,
    userId,
    classGroupId: classGroup.id,
    now,
  });

  const terms = await database.term.findMany({
    where: {
      courseId: classGroup.course.id,
      course: { tenantId },
      isPublished: true,
    },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    select: {
      id: true,
      title: true,
      sortOrder: true,
      createdAt: true,
      chapters: {
        where: { isPublished: true },
        orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
        select: {
          id: true,
          title: true,
          sortOrder: true,
          unlockLocked: true,
          isFreePreview: true,
          createdAt: true,
          lessons: {
            where: { isPublished: true },
            orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
            select: {
              id: true,
              title: true,
              contentNote: true,
              isFreePreview: true,
              sortOrder: true,
              createdAt: true,
              documents: {
                orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
                select: {
                  id: true,
                  title: true,
                  allowDownload: true,
                  sortOrder: true,
                  createdAt: true,
                },
              },
              videos: {
                orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
                select: {
                  id: true,
                  title: true,
                  youtubeUrl: true,
                  sortOrder: true,
                  createdAt: true,
                },
              },
              exams: {
                where: {
                  tenantId,
                  courseId: classGroup.course.id,
                  isPublished: true,
                },
                orderBy: [{ createdAt: "asc" }],
                select: {
                  id: true,
                  title: true,
                  mode: true,
                  isFreePreview: true,
                  isPublicTrial: true,
                  durationMinutes: true,
                  maxAttempts: true,
                  totalMaxScore: true,
                  openAt: true,
                  closeAt: true,
                  questionsSchemaJson: true,
                  classOverrides: {
                    where: { classGroupId: classGroup.id },
                    select: {
                      openAt: true,
                      closeAt: true,
                      isHidden: true,
                    },
                  },
                  attempts: {
                    where: { userId },
                    orderBy: [{ startedAt: "desc" }, { createdAt: "desc" }],
                    select: {
                      status: true,
                      totalScore: true,
                      autoScore: true,
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
  });

  return {
    classGroup: {
      id: classGroup.id,
      name: classGroup.name,
      joinCode: classGroup.joinCode,
      scheduleText: classGroup.scheduleText,
      zaloGroupUrl: classGroup.zaloGroupUrl,
    },
    course: {
      id: classGroup.course.id,
      title: classGroup.course.title,
      slug: classGroup.course.slug,
      description: classGroup.course.description,
      gradeLevel: classGroup.course.gradeLevel,
    },
    paywall,
    terms: terms.map((term) => ({
      id: term.id,
      title: term.title,
      sortOrder: term.sortOrder,
      createdAt: term.createdAt,
      chapters: term.chapters.map((chapter) => {
        const isLocked = chapter.unlockLocked === true;
        const chapterHasFreePreviewLesson = chapter.lessons.some(
          (lesson) => lesson.isFreePreview
        );
        const chapterPaywallLocked =
          !paywall.unlocked &&
          !chapter.isFreePreview &&
          !chapterHasFreePreviewLesson;
        return {
          id: chapter.id,
          title: chapter.title,
          sortOrder: chapter.sortOrder,
          isLocked,
          unlockLocked: isLocked,
          isFreePreview: chapter.isFreePreview,
          paywallLocked: chapterPaywallLocked,
          createdAt: chapter.createdAt,
          lessons: chapter.lessons.map((lesson) => {
            const isLessonFreePreview =
              chapter.isFreePreview || lesson.isFreePreview;
            const lessonPaywallLocked =
              !paywall.unlocked && !isLessonFreePreview;
            const hideLessonContent = isLocked || lessonPaywallLocked;
            const visibleExams = isLocked
              ? []
              : lessonPaywallLocked
                ? lesson.exams.filter(
                    (exam) =>
                      exam.isFreePreview ||
                      exam.isPublicTrial ||
                      exam.attempts.some(
                        (a) =>
                          FINISHED_STATUS_SET.has(a.status) ||
                          OPEN_STATUS_SET.has(a.status)
                      )
                  )
                : lesson.exams;
            return {
              id: lesson.id,
              title: lesson.title,
              contentNote: hideLessonContent ? null : lesson.contentNote,
              isFreePreview: lesson.isFreePreview,
              paywallLocked: lessonPaywallLocked,
              sortOrder: lesson.sortOrder,
              createdAt: lesson.createdAt,
              documents: hideLessonContent
                ? []
                : lesson.documents.map((doc) => ({
                    id: doc.id,
                    title: doc.title,
                    allowDownload: doc.allowDownload,
                    sortOrder: doc.sortOrder,
                    createdAt: doc.createdAt,
                  })),
              videos: hideLessonContent
                ? []
                : lesson.videos.map((video) => ({
                    id: video.id,
                    title: video.title,
                    embedUrl: buildYoutubeEmbedUrl(video.youtubeUrl),
                    sortOrder: video.sortOrder,
                    createdAt: video.createdAt,
                  })),
              exams: mapStudentCurriculumExams(visibleExams, now, {
                lessonPaywallLocked,
              }),
            };
          }),
        };
      }),
    })),
  };
}

/**
 * Authorize access to a LessonDocument inside `tenantId` and return a short-lived
 * tenant-scoped R2 presigned download URL.
 */
export async function getAuthorizedLessonDocumentUrl(
  database: PrismaClient,
  input: {
    tenantId: string;
    userId: string;
    role: UserRole;
    documentId: string;
  }
): Promise<AuthorizedLessonDocumentUrlResult> {
  const tenantId = requireTenantId(input.tenantId);
  const documentId = requireEntityId(
    input.documentId,
    "Không tìm thấy tài liệu bài học."
  );

  const doc = await database.lessonDocument.findFirst({
    where: {
      id: documentId,
      lesson: {
        chapter: {
          term: {
            course: {
              tenantId,
            },
          },
        },
      },
    },
    select: {
      id: true,
      title: true,
      r2Key: true,
      allowDownload: true,
      lesson: {
        select: {
          id: true,
          isPublished: true,
          isFreePreview: true,
          chapter: {
            select: {
              id: true,
              isPublished: true,
              unlockLocked: true,
              isFreePreview: true,
              term: {
                select: {
                  id: true,
                  isPublished: true,
                  course: {
                    select: {
                      id: true,
                      tenantId: true,
                      isPublished: true,
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
  });

  if (!doc || doc.lesson.chapter.term.course.tenantId !== tenantId) {
    throw new CourseNotFoundError("Không tìm thấy tài liệu bài học.");
  }

  if (input.role !== UserRole.TEACHER) {
    if (input.role !== UserRole.STUDENT) {
      throw new CourseAccessError("Bạn không có quyền truy cập tài liệu này.");
    }

    const userId =
      typeof input.userId === "string" ? input.userId.trim() : "";
    if (!userId) {
      throw new CourseAccessError("Bạn không có quyền truy cập tài liệu này.");
    }

    const lesson = doc.lesson;
    const chapter = lesson.chapter;
    const term = chapter.term;
    const course = term.course;

    const activeEnrollments = await database.enrollment.findMany({
      where: {
        userId,
        status: EnrollmentStatus.ACTIVE,
        user: {
          tenantId,
          isActive: true,
        },
        classGroup: {
          tenantId,
          courseId: course.id,
          isActive: true,
        },
      },
      select: { id: true, classGroupId: true },
    });

    if (activeEnrollments.length === 0) {
      throw new CourseAccessError(
        "Bạn cần là học sinh đang theo học lớp của khóa học này để xem tài liệu."
      );
    }

    if (
      !course.isPublished ||
      !term.isPublished ||
      !chapter.isPublished ||
      !lesson.isPublished
    ) {
      throw new CourseAccessError(
        "Tài liệu này hiện chưa được mở cho học sinh."
      );
    }

    if (chapter.unlockLocked) {
      throw new CourseAccessError("Chương học này đang bị khóa.");
    }

    if (!chapter.isFreePreview && !lesson.isFreePreview) {
      let hasUnlockedClass = false;
      for (const enrollment of activeEnrollments) {
        const paywall = await getStudentClassPaywallState(database, {
          tenantId,
          userId,
          classGroupId: enrollment.classGroupId,
        });
        if (paywall.unlocked) {
          hasUnlockedClass = true;
          break;
        }
      }

      if (!hasUnlockedClass) {
        throw new TuitionPaymentRequiredError(
          "Vui lòng hoàn tất học phí để mở tài liệu bài học này."
        );
      }
    }
  }

  const safeKey = validateLessonR2Key(tenantId, doc.r2Key);
  const url = await createPresignedDownloadUrlForTenant(tenantId, safeKey);
  return {
    url,
    allowDownload: doc.allowDownload,
    title: doc.title,
  };
}
