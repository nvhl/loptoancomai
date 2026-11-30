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
      maxTabSwitches: true,
      autoSubmitOnMaxTab: true,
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

  const student = await verifyActiveStudentInTenant(
    database,
    tenantId,
    input.userId
  );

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
  let candidateEnrollmentIds: string[] = [];

  const isFreePreviewExam =
    exam.isPublicTrial ||
    exam.isFreePreview ||
    exam.lesson?.isFreePreview === true ||
    exam.lesson?.chapter.isFreePreview === true;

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
      candidateEnrollmentIds = [enrollment.classGroupId];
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
      const visibleEnrollments = activeEnrollments.filter(
        (entry) => overrideByGroupId.get(entry.classGroupId)?.isHidden !== true
      );
      const pool =
        visibleEnrollments.length > 0 ? visibleEnrollments : activeEnrollments;
      candidateEnrollmentIds = pool.map((entry) => entry.classGroupId);
      targetClassGroupId = pool[0].classGroupId;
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

  let paywallSatisfiedByCandidate = false;
  if (
    !input.skipPaywallCheck &&
    !isFreePreviewExam &&
    requestedClassGroupId === null &&
    candidateEnrollmentIds.length > 1
  ) {
    for (const candidateId of candidateEnrollmentIds) {
      const paywall = await getStudentClassPaywallState(database, {
        tenantId,
        userId: student.id,
        classGroupId: candidateId,
        now,
      });
      if (paywall.unlocked) {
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
    const paywall = await getStudentClassPaywallState(database, {
      tenantId,
      userId: student.id,
      classGroupId: targetClassGroupId,
      now,
    });
    if (!paywall.unlocked) {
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
    studentId: student.id,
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
