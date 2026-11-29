import { ExamMode } from "@prisma/client";
import { AUTO_SUBMIT_SERVER_GRACE_MS } from "@/modules/exams/attempts";
import {
  ExamAccessError,
  ExamNotFoundError,
  ExamValidationError,
} from "@/modules/exams/errors";
import { hasPart4Questions } from "@/modules/exams/schema";
import { validateExamR2Key } from "@/modules/exams/service";
import {
  type ExamDbClient,
  OPEN_ATTEMPT_STATUSES,
  normalizeQuestionsSchemaFromDb,
  requireEntityId,
  requireTenantId,
  verifyActiveStudentInTenant,
} from "@/modules/exams/student-context";
import { createPresignedDownloadUrlForTenant } from "@/modules/storage/r2";

export const MAX_ESSAY_PHOTOS = 10;

const UNSAFE_OBJECT_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export interface EssayPhotoUrlDto {
  key: string;
  url: string;
}

export interface StudentAttemptEssayPhotosResult {
  attemptId: string;
  essayPhotoKeys: string[];
  photoUrls: EssayPhotoUrlDto[];
}

/**
 * Safely normalize persisted `essayPhotoKeysJson` from PostgreSQL into an
 * ordered string array, discarding non-string or blank entries.
 */
export function normalizeEssayPhotoKeysFromDb(raw: unknown): string[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw.filter(
    (item): item is string =>
      typeof item === "string" && item.trim().length > 0
  );
}

/**
 * Safely parse persisted `essayScoresJson` into a finite numeric map keyed by
 * question number, returning `null` when empty, missing, or malformed.
 */
export function normalizeEssayScoresFromDb(
  raw: unknown
): Record<string, number> | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }

  const parsed: Record<string, number> = {};
  let count = 0;
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (
      UNSAFE_OBJECT_KEYS.has(key) ||
      key.trim().length === 0 ||
      typeof value !== "number" ||
      !Number.isFinite(value)
    ) {
      continue;
    }
    parsed[key] = value;
    count++;
  }

  return count > 0 ? parsed : null;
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
