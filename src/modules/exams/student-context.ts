import {
  AttemptStatus,
  BillingMode,
  ExamMode,
  type Prisma,
  type PrismaClient,
  SolutionRevealRule,
  TrueFalseScoringMode,
  UserRole,
} from "@prisma/client";
import {
  ExamAccessError,
  ExamNotFoundError,
  ExamValidationError,
} from "@/modules/exams/errors";
import {
  type ClassExamAvailability,
  type ClassGroupOverrideSnapshot,
  resolveClassExamWindow,
  type ResolvedClassExamWindow,
} from "@/modules/exams/schedule";
import {
  type ExamAnswerKey,
  type ExamQuestionsSchema,
  hasPart4Questions,
} from "@/modules/exams/schema";
import { TuitionPaymentRequiredError } from "@/modules/tuition/domain-errors";
import { getStudentClassPaywallState } from "@/modules/tuition/paywall";

const TENANT_ID_PATTERN = /^[A-Za-z0-9_-]+$/;

export const UNSAFE_OBJECT_KEYS = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);

export interface EssayPhotoUrlDto {
  key: string;
  url: string;
}

export type ExamDbClient = PrismaClient | Prisma.TransactionClient;

export const OPEN_ATTEMPT_STATUSES: AttemptStatus[] = [
  AttemptStatus.IN_PROGRESS,
  AttemptStatus.MCQ_LOCKED_UPLOADING_ESSAY,
];

export const FINISHED_ATTEMPT_STATUSES: AttemptStatus[] = [
  AttemptStatus.SUBMITTED,
  AttemptStatus.WAITING_ESSAY,
  AttemptStatus.GRADED,
];

export interface ResolvedStudentExamContext {
  tenantId: string;
  studentId: string;
  now: Date;
  targetClassGroupId: string | null;
  classGroupSnapshots: ClassGroupOverrideSnapshot[];
  window: Omit<ResolvedClassExamWindow, "availability"> & {
    availability: Exclude<ClassExamAvailability, "HIDDEN">;
  };
  questionsSchema: ExamQuestionsSchema;
  answerKey: ExamAnswerKey;
  hasPart4: boolean;
  exam: {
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
    totalMaxScore: number;
    isPublished: boolean;
  };
}

/**
 * Validate and trim a workspace `tenantId`, rejecting blank or unsafe characters.
 */
export function requireTenantId(rawTenantId: string): string {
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

/**
 * Validate and trim a required entity ID, throwing `ExamNotFoundError` when empty.
 */
export function requireEntityId(rawId: string, notFoundMessage: string): string {
  if (typeof rawId !== "string" || !rawId.trim()) {
    throw new ExamNotFoundError(notFoundMessage);
  }
  return rawId.trim();
}

/**
 * Normalize an optional nullable ID (`undefined`/`null`/blank -> `null`).
 */
export function normalizeOptionalId(
  raw: string | null | undefined
): string | null {
  if (raw === undefined || raw === null) {
    return null;
  }
  if (typeof raw !== "string") {
    throw new ExamValidationError("Mã định danh không hợp lệ.", "INVALID_ID");
  }
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Normalize persisted `questionsSchemaJson` from PostgreSQL with safe array fallbacks.
 */
export function normalizeQuestionsSchemaFromDb(
  raw: unknown
): ExamQuestionsSchema {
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

/**
 * Normalize persisted `answerKeyJson` from PostgreSQL with safe record fallbacks.
 */
export function normalizeAnswerKeyFromDb(raw: unknown): ExamAnswerKey {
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
 * Verify that `rawUserId` corresponds to an active `STUDENT` user inside `tenantId`.
 */
export async function verifyActiveStudentInTenant(
  database: ExamDbClient,
  tenantId: string,
  rawUserId: string,
  missingUserIdMessage = "Bạn không có quyền truy cập đề thi này."
): Promise<{ id: string }> {
  const userId = typeof rawUserId === "string" ? rawUserId.trim() : "";
  if (!userId) {
    throw new ExamAccessError(missingUserIdMessage);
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
  return student;
}

function parseUtcJsonDate(value: unknown): Date | null {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  if (typeof value !== "string" || !value) {
    return null;
  }
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/**
 * Single source of truth for student exam access control: validates tenant-scoped
 * published Exam, active STUDENT user, Course/Term/Chapter/Lesson publication & lock state,
 * active Enrollment (unless `isPublicTrial`), ClassExamOverride visibility, and time window
 * WITHOUT signing R2 presigned URLs or querying ExamAttempt rows.
 */
export async function resolveStudentExamContext(
  database: ExamDbClient,
  input: {
    tenantId: string;
    userId: string;
    examId: string;
    classGroupId?: string | null;
    now?: Date;
    skipPaywallCheck?: boolean;
  }
): Promise<ResolvedStudentExamContext> {
  const tenantId = requireTenantId(input.tenantId);
  const examId = requireEntityId(
    input.examId,
    "Không tìm thấy đề thi trong không gian này."
  );
  const requestedClassGroupId = normalizeOptionalId(input.classGroupId);
  const now = input.now ?? new Date();
  const rawUserId = typeof input.userId === "string" ? input.userId.trim() : "";

  if (!rawUserId) {
    throw new ExamAccessError("Bạn không có quyền truy cập đề thi này.");
  }

  const examRows = await database.$queryRaw<
    Array<{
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
      questionsSchemaJson: unknown;
      answerKeyJson: unknown;
      totalMaxScore: number;
      isPublished: boolean;
      courseIsPublished: boolean | null;
      lessonIsPublished: boolean | null;
      lessonIsFreePreview: boolean | null;
      chapterIsPublished: boolean | null;
      chapterUnlockLocked: boolean | null;
      chapterIsFreePreview: boolean | null;
      termIsPublished: boolean | null;
      studentId: string | null;
      groupsJson: unknown;
    }>
  >`
    SELECT
      e.id,
      e."tenantId",
      e."courseId",
      e."lessonId",
      e.title,
      e.mode,
      e."isPublicTrial",
      e."isFreePreview",
      e."examPdfKey",
      e."solutionPdfKey",
      e."solutionYoutubeUrl",
      e."solutionRevealRule",
      e."passScore",
      e."openAt",
      e."closeAt",
      e."durationMinutes",
      e."hardCutoffAtClose",
      e."essayUploadGraceMinutes",
      e."maxAttempts",
      e."maxTabSwitches",
      e."autoSubmitOnMaxTab",
      e."trueFalseScoringMode",
      e."questionsSchemaJson",
      e."answerKeyJson",
      e."totalMaxScore",
      e."isPublished",
      c."isPublished" AS "courseIsPublished",
      l."isPublished" AS "lessonIsPublished",
      l."isFreePreview" AS "lessonIsFreePreview",
      ch."isPublished" AS "chapterIsPublished",
      ch."unlockLocked" AS "chapterUnlockLocked",
      ch."isFreePreview" AS "chapterIsFreePreview",
      tm."isPublished" AS "termIsPublished",
      u.id AS "studentId",
      COALESCE((
        SELECT json_agg(
          json_build_object(
            'id', cg.id,
            'isActive', cg."isActive",
            'billingMode', cg."billingMode",
            'overrideOpenAt', to_char(ov."openAt", 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
            'overrideCloseAt', to_char(ov."closeAt", 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
            'overrideIsHidden', COALESCE(ov."isHidden", false),
            'enrolledJoinedAt', to_char(en."joinedAt", 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
            'enrolledManualAccessUntil', to_char(en."manualAccessUntil", 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
            'isEnrolled', (en.id IS NOT NULL)
          )
          ORDER BY cg."createdAt" ASC
        )
        FROM "ClassGroup" cg
        LEFT JOIN "ClassExamOverride" ov
          ON ov."classGroupId" = cg.id
          AND ov."examId" = e.id
        LEFT JOIN "Enrollment" en
          ON en."classGroupId" = cg.id
          AND en."userId" = ${rawUserId}
          AND en.status = 'ACTIVE'::"EnrollmentStatus"
        WHERE cg."tenantId" = ${tenantId}
          AND cg."courseId" = e."courseId"
      ), '[]'::json) AS "groupsJson"
    FROM "Exam" e
    LEFT JOIN "Course" c ON c.id = e."courseId"
    LEFT JOIN "Lesson" l ON l.id = e."lessonId"
    LEFT JOIN "Chapter" ch ON ch.id = l."chapterId"
    LEFT JOIN "Term" tm ON tm.id = ch."termId"
    LEFT JOIN "User" u
      ON u.id = ${rawUserId}
      AND u."tenantId" = ${tenantId}
      AND u."isActive" = true
      AND u.role = 'STUDENT'::"UserRole"
    WHERE e.id = ${examId}
      AND e."tenantId" = ${tenantId}
    LIMIT 1
  `;

  const exam = examRows[0];
  if (!exam) {
    throw new ExamNotFoundError("Không tìm thấy đề thi trong không gian này.");
  }

  const rawGroups = Array.isArray(exam.groupsJson) ? exam.groupsJson : [];
  const groupRows = rawGroups.map((entry) => {
    const rec = (entry ?? {}) as Record<string, unknown>;
    return {
      id: String(rec.id ?? ""),
      isActive: Boolean(rec.isActive),
      billingMode: rec.billingMode as BillingMode,
      overrideOpenAt: parseUtcJsonDate(rec.overrideOpenAt),
      overrideCloseAt: parseUtcJsonDate(rec.overrideCloseAt),
      overrideIsHidden: Boolean(rec.overrideIsHidden),
      enrolledJoinedAt: parseUtcJsonDate(rec.enrolledJoinedAt),
      enrolledManualAccessUntil: parseUtcJsonDate(rec.enrolledManualAccessUntil),
      isEnrolled: Boolean(rec.isEnrolled),
    };
  });

  if (!exam.isPublished) {
    throw new ExamAccessError("Đề thi này hiện chưa được phát hành.");
  }

  if (!exam.studentId) {
    throw new ExamAccessError(
      "Tài khoản học sinh không hợp lệ hoặc đang bị tạm khóa."
    );
  }

  if (!exam.isPublicTrial) {
    if (!exam.courseId || exam.courseIsPublished !== true) {
      throw new ExamAccessError("Khóa học chứa đề thi này chưa được phát hành.");
    }

    if (exam.lessonId) {
      if (
        exam.lessonIsPublished !== true ||
        exam.chapterIsPublished !== true ||
        exam.termIsPublished !== true
      ) {
        throw new ExamAccessError("Bài học chứa đề thi này hiện chưa được mở.");
      }
      if (exam.chapterUnlockLocked === true) {
        throw new ExamAccessError("Chương học chứa đề thi này đang bị khóa.");
      }
    }
  }

  const groupById = new Map(groupRows.map((group) => [group.id, group]));
  const activeEnrollments = groupRows
    .filter((group) => group.isActive && group.isEnrolled)
    .sort(
      (a, b) =>
        (a.enrolledJoinedAt?.getTime() ?? 0) -
        (b.enrolledJoinedAt?.getTime() ?? 0)
    );

  const overrideByGroupId = new Map<
    string,
    { openAt: Date | null; closeAt: Date | null; isHidden: boolean }
  >();
  const classGroupSnapshots: ClassGroupOverrideSnapshot[] = groupRows.map(
    (group) => {
      const hasOverride =
        group.overrideOpenAt !== null ||
        group.overrideCloseAt !== null ||
        group.overrideIsHidden;
      if (hasOverride) {
        overrideByGroupId.set(group.id, {
          openAt: group.overrideOpenAt,
          closeAt: group.overrideCloseAt,
          isHidden: group.overrideIsHidden,
        });
      }
      return {
        classGroupId: group.id,
        isActive: group.isActive,
        overrideOpenAt: group.overrideOpenAt,
        overrideCloseAt: group.overrideCloseAt,
        isHidden: group.overrideIsHidden,
      };
    }
  );

  let targetClassGroupId: string | null = null;
  let candidateEnrollmentIds: string[] = [];

  const isFreePreviewExam =
    exam.isPublicTrial ||
    exam.isFreePreview ||
    exam.lessonIsFreePreview === true ||
    exam.chapterIsFreePreview === true;

  if (!exam.isPublicTrial) {
    if (requestedClassGroupId !== null) {
      const enrollment = activeEnrollments.find(
        (e) => e.id === requestedClassGroupId
      );
      if (!enrollment) {
        throw new ExamAccessError(
          "Bạn chưa được kích hoạt trong lớp học này để truy cập đề thi."
        );
      }
      targetClassGroupId = enrollment.id;
      candidateEnrollmentIds = [enrollment.id];
    } else {
      if (activeEnrollments.length === 0) {
        throw new ExamAccessError(
          "Bạn cần là học sinh đang theo học lớp của khóa học này để truy cập đề thi."
        );
      }
      const visibleEnrollments = activeEnrollments.filter(
        (entry) => overrideByGroupId.get(entry.id)?.isHidden !== true
      );
      const pool =
        visibleEnrollments.length > 0 ? visibleEnrollments : activeEnrollments;
      candidateEnrollmentIds = pool.map((entry) => entry.id);
      targetClassGroupId = pool[0].id;
    }
  } else if (requestedClassGroupId !== null) {
    const matchedGroup = groupRows.find(
      (group) => group.id === requestedClassGroupId && group.isActive
    );
    if (!matchedGroup) {
      throw new ExamNotFoundError(
        "Không tìm thấy lớp học phù hợp cho đề thi thử này."
      );
    }
    targetClassGroupId = matchedGroup.id;
  }

  const checkClassUnlocked = async (classGroupIdToCheck: string) => {
    const grp = groupById.get(classGroupIdToCheck);
    if (grp) {
      if (grp.billingMode === BillingMode.FREE) {
        return true;
      }
      if (
        grp.enrolledManualAccessUntil !== null &&
        now.getTime() <= grp.enrolledManualAccessUntil.getTime()
      ) {
        return true;
      }
    }
    const paywall = await getStudentClassPaywallState(database, {
      tenantId,
      userId: exam.studentId!,
      classGroupId: classGroupIdToCheck,
      now,
    });
    return paywall.unlocked;
  };

  let paywallSatisfiedByCandidate = false;
  if (
    !input.skipPaywallCheck &&
    !isFreePreviewExam &&
    requestedClassGroupId === null &&
    candidateEnrollmentIds.length > 1
  ) {
    for (const candidateId of candidateEnrollmentIds) {
      if (await checkClassUnlocked(candidateId)) {
        targetClassGroupId = candidateId;
        paywallSatisfiedByCandidate = true;
        break;
      }
    }
    if (!paywallSatisfiedByCandidate) {
      throw new TuitionPaymentRequiredError(
        "Vui lòng hoàn tất học phí để mở đề thi này."
      );
    }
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

  if (
    !input.skipPaywallCheck &&
    !isFreePreviewExam &&
    !paywallSatisfiedByCandidate &&
    targetClassGroupId !== null
  ) {
    if (!(await checkClassUnlocked(targetClassGroupId))) {
      throw new TuitionPaymentRequiredError(
        "Vui lòng hoàn tất học phí để mở đề thi này."
      );
    }
  }

  const questionsSchema = normalizeQuestionsSchemaFromDb(
    exam.questionsSchemaJson
  );
  const answerKey = normalizeAnswerKeyFromDb(exam.answerKeyJson);

  return {
    tenantId,
    studentId: exam.studentId,
    now,
    targetClassGroupId,
    classGroupSnapshots,
    window: {
      openAt: window.openAt,
      closeAt: window.closeAt,
      isHidden: window.isHidden,
      availability: window.availability,
    },
    questionsSchema,
    answerKey,
    hasPart4: hasPart4Questions(questionsSchema),
    exam: {
      id: exam.id,
      tenantId: exam.tenantId,
      courseId: exam.courseId,
      lessonId: exam.lessonId,
      title: exam.title,
      mode: exam.mode,
      isPublicTrial: exam.isPublicTrial,
      isFreePreview: exam.isFreePreview,
      examPdfKey: exam.examPdfKey,
      solutionPdfKey: exam.solutionPdfKey,
      solutionYoutubeUrl: exam.solutionYoutubeUrl,
      solutionRevealRule: exam.solutionRevealRule,
      passScore: exam.passScore,
      openAt: exam.openAt,
      closeAt: exam.closeAt,
      durationMinutes: exam.durationMinutes,
      hardCutoffAtClose: exam.hardCutoffAtClose,
      essayUploadGraceMinutes: exam.essayUploadGraceMinutes,
      maxAttempts: exam.maxAttempts,
      maxTabSwitches: exam.maxTabSwitches,
      autoSubmitOnMaxTab: exam.autoSubmitOnMaxTab,
      trueFalseScoringMode: exam.trueFalseScoringMode,
      totalMaxScore: exam.totalMaxScore,
      isPublished: exam.isPublished,
    },
  };
}
