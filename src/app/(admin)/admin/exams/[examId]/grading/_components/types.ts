import type { AttemptStatus, ExamMode } from "@prisma/client";
import {
  BADGE_CLASSES,
  extractApiError,
  formatViDateTime,
} from "@/app/(admin)/admin/exams/_components/types";
import {
  type ExamPart4Question,
  roundScore,
} from "@/modules/exams/schema";

export { BADGE_CLASSES, extractApiError, formatViDateTime };

export const MAX_TEACHER_COMMENT_LENGTH = 2000;
export const GRADING_SUBMISSIONS_PAGE_SIZE = 20;

export type TeacherSubmissionStatusFilter = "WAITING_ESSAY" | "GRADED" | "ALL";

export interface EssayPhotoUrlClientDto {
  key: string;
  url: string;
}

export interface TeacherSubmissionExamSummaryClientDto {
  id: string;
  title: string;
  mode: ExamMode;
  totalMaxScore: number;
  maxAutoScore: number;
  maxEssayScore: number;
  hasPart4: boolean;
  part4Questions: ExamPart4Question[];
}

export interface TeacherSubmissionStudentClientDto {
  id: string;
  fullName: string;
  phone: string | null;
  schoolGrade: string | null;
}

export interface TeacherSubmissionClassGroupClientDto {
  id: string;
  name: string;
}

export interface TeacherSubmissionSummaryClientDto {
  attemptId: string;
  examId: string;
  status: AttemptStatus;
  student: TeacherSubmissionStudentClientDto;
  classGroup: TeacherSubmissionClassGroupClientDto | null;
  startedAt: string;
  submittedAt: string | null;
  autoScore: number | null;
  essayScore: number | null;
  totalScore: number | null;
  essayPhotoCount: number;
  tabSwitchCount: number;
  hasTeacherComment: boolean;
  autoComment?: string | null;
}

export interface TeacherExamSubmissionsListClientDto {
  exam: TeacherSubmissionExamSummaryClientDto;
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
  submissions: TeacherSubmissionSummaryClientDto[];
}

export interface TeacherSubmissionDetailClientDto {
  attemptId: string;
  examId: string;
  examTitle: string;
  status: AttemptStatus;
  student: TeacherSubmissionStudentClientDto;
  classGroup: TeacherSubmissionClassGroupClientDto | null;
  startedAt: string;
  submittedAt: string | null;
  mcqLockedAt: string | null;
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
  autoComment?: string | null;
  essayPhotoKeys: string[];
  essayPhotoUrls: EssayPhotoUrlClientDto[];
}

export interface Part4ScoreValidationResult {
  isValid: boolean;
  errors: Record<string, string>;
  scores: Record<string, number> | null;
  essayScore: number;
}

export const ATTEMPT_STATUS_META: Record<
  AttemptStatus,
  { label: string; badgeClass: string }
> = {
  WAITING_ESSAY: {
    label: "Chờ chấm",
    badgeClass: BADGE_CLASSES.pending,
  },
  GRADED: {
    label: "Đã chấm",
    badgeClass: BADGE_CLASSES.active,
  },
  SUBMITTED: {
    label: "Đã nộp",
    badgeClass: BADGE_CLASSES.accent,
  },
  IN_PROGRESS: {
    label: "Đang làm bài",
    badgeClass: BADGE_CLASSES.draft,
  },
  MCQ_LOCKED_UPLOADING_ESSAY: {
    label: "Đang nộp ảnh",
    badgeClass: BADGE_CLASSES.pending,
  },
};

const STRICT_DECIMAL_REGEX = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/;

const EDITABLE_TAG_NAMES = new Set(["INPUT", "TEXTAREA", "SELECT"]);

/**
 * Format a numeric exam score cleanly for display without floating-point noise.
 */
export function formatExamScore(score: number | null | undefined): string {
  if (typeof score !== "number" || !Number.isFinite(score)) {
    return "—";
  }
  return String(roundScore(score));
}

/**
 * Initialize Part IV score text inputs from persisted essay scores while
 * leaving ungraded questions blank so teachers never accidentally save 0.
 */
export function buildInitialPart4Inputs(
  part4Questions: ReadonlyArray<ExamPart4Question>,
  existingEssayScores: Record<string, number> | null | undefined
): Record<string, string> {
  const inputs: Record<string, string> = {};
  for (const question of part4Questions) {
    const key = String(question.questionNumber);
    const saved = existingEssayScores?.[key];
    inputs[key] =
      typeof saved === "number" && Number.isFinite(saved)
        ? formatExamScore(saved)
        : "";
  }
  return inputs;
}

/**
 * Validate per-question Part IV raw text inputs (supporting Vietnamese comma
 * decimals) and compute a live Part IV sum for valid entered fields.
 */
export function validatePart4ScoreInputs(
  part4Questions: ReadonlyArray<ExamPart4Question>,
  rawInputs: Record<string, string>
): Part4ScoreValidationResult {
  if (part4Questions.length === 0) {
    return {
      isValid: false,
      errors: {},
      scores: null,
      essayScore: 0,
    };
  }

  const errors: Record<string, string> = {};
  const validScores: Record<string, number> = {};
  let runningSum = 0;

  for (const question of part4Questions) {
    const key = String(question.questionNumber);
    const rawValue = rawInputs[key];
    const trimmed = typeof rawValue === "string" ? rawValue.trim() : "";

    if (trimmed.length === 0) {
      errors[key] = `Vui lòng nhập điểm câu ${question.questionNumber}.`;
      continue;
    }

    const normalizedText = trimmed.replace(/,/g, ".");
    if (!STRICT_DECIMAL_REGEX.test(normalizedText)) {
      errors[key] = `Điểm câu ${question.questionNumber} phải là số hợp lệ.`;
      continue;
    }

    const parsed = Number(normalizedText);
    if (!Number.isFinite(parsed)) {
      errors[key] = `Điểm câu ${question.questionNumber} phải là số hợp lệ.`;
      continue;
    }

    if (parsed < 0) {
      errors[key] = `Điểm câu ${question.questionNumber} không được nhỏ hơn 0.`;
      continue;
    }

    if (parsed > question.maxScore) {
      errors[key] = `Điểm câu ${question.questionNumber} tối đa là ${formatExamScore(
        question.maxScore
      )}.`;
      continue;
    }

    const rounded = roundScore(parsed);
    validScores[key] = rounded;
    runningSum = roundScore(runningSum + rounded);
  }

  const isValid = Object.keys(errors).length === 0;
  return {
    isValid,
    errors,
    scores: isValid ? validScores : null,
    essayScore: runningSum,
  };
}

/**
 * Find the next `WAITING_ESSAY` attempt after `currentAttemptId`, wrapping
 * around to earlier items if needed, or returning `null` when none remain.
 */
export function findNextWaitingAttemptId(
  submissions: ReadonlyArray<{ attemptId: string; status: AttemptStatus }>,
  currentAttemptId: string | null
): string | null {
  if (submissions.length === 0) {
    return null;
  }

  const currentIndex =
    currentAttemptId === null
      ? -1
      : submissions.findIndex((item) => item.attemptId === currentAttemptId);

  if (currentIndex === -1) {
    const firstWaiting = submissions.find(
      (item) =>
        item.status === "WAITING_ESSAY" && item.attemptId !== currentAttemptId
    );
    return firstWaiting?.attemptId ?? null;
  }

  for (let i = currentIndex + 1; i < submissions.length; i++) {
    const item = submissions[i];
    if (
      item &&
      item.status === "WAITING_ESSAY" &&
      item.attemptId !== currentAttemptId
    ) {
      return item.attemptId;
    }
  }

  for (let i = 0; i < currentIndex; i++) {
    const item = submissions[i];
    if (
      item &&
      item.status === "WAITING_ESSAY" &&
      item.attemptId !== currentAttemptId
    ) {
      return item.attemptId;
    }
  }

  return null;
}

/**
 * Find the next submission to open after saving (`"Lưu & Chuyển bài tiếp"`),
 * prioritizing `WAITING_ESSAY` in `WAITING_ESSAY`/`ALL` queues and advancing
 * sequentially across `SUBMITTED` or `GRADED` queues.
 */
export function findNextSubmissionAttemptId(
  submissions: ReadonlyArray<{ attemptId: string; status: AttemptStatus }>,
  currentAttemptId: string | null,
  statusFilter: TeacherSubmissionStatusFilter
): string | null {
  if (submissions.length === 0) {
    return null;
  }

  if (statusFilter === "WAITING_ESSAY") {
    return findNextWaitingAttemptId(submissions, currentAttemptId);
  }

  if (statusFilter === "ALL") {
    const nextWaiting = findNextWaitingAttemptId(submissions, currentAttemptId);
    if (nextWaiting !== null) {
      return nextWaiting;
    }
  }

  const currentIndex =
    currentAttemptId === null
      ? -1
      : submissions.findIndex((item) => item.attemptId === currentAttemptId);

  if (currentIndex === -1) {
    const firstOther = submissions.find(
      (item) => item.attemptId !== currentAttemptId
    );
    return firstOther?.attemptId ?? null;
  }

  const nextItem = submissions[currentIndex + 1];
  return nextItem && nextItem.attemptId !== currentAttemptId
    ? nextItem.attemptId
    : null;
}

/**
 * Determine whether current Part IV score inputs or `teacherComment` have
 * unsaved edits relative to the loaded `detail`.
 */
export function areGradingInputsDirty(
  detail: TeacherSubmissionDetailClientDto | null,
  rawScores: Record<string, string>,
  teacherComment: string
): boolean {
  if (
    !detail ||
    detail.status === "IN_PROGRESS" ||
    detail.status === "MCQ_LOCKED_UPLOADING_ESSAY"
  ) {
    return false;
  }

  if (teacherComment !== (detail.teacherComment ?? "")) {
    return true;
  }

  const baseline = buildInitialPart4Inputs(
    detail.part4Questions,
    detail.essayScores
  );
  for (const question of detail.part4Questions) {
    const key = String(question.questionNumber);
    if ((rawScores[key] ?? "") !== (baseline[key] ?? "")) {
      return true;
    }
  }

  return false;
}

export interface PaginatedSubmissionsResult<T> {
  items: T[];
  totalItems: number;
  totalPages: number;
  currentPage: number;
  startIndex: number;
  endIndex: number;
}

export function paginateSubmissions<T>(
  submissions: ReadonlyArray<T>,
  requestedPage: number,
  pageSize = GRADING_SUBMISSIONS_PAGE_SIZE
): PaginatedSubmissionsResult<T> {
  const safePageSize = Math.max(1, pageSize);
  const totalItems = submissions.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / safePageSize));
  const currentPage = Math.min(Math.max(1, requestedPage), totalPages);
  const startIndex = (currentPage - 1) * safePageSize;
  const items = submissions.slice(startIndex, startIndex + safePageSize);
  const endIndex = startIndex + items.length;
  return {
    items,
    totalItems,
    totalPages,
    currentPage,
    startIndex,
    endIndex,
  };
}

export function getPageForAttemptId(
  submissions: ReadonlyArray<{ attemptId: string }>,
  attemptId: string | null,
  pageSize = GRADING_SUBMISSIONS_PAGE_SIZE
): number {
  if (!attemptId) {
    return 1;
  }
  const index = submissions.findIndex((item) => item.attemptId === attemptId);
  if (index === -1) {
    return 1;
  }
  return Math.floor(index / Math.max(1, pageSize)) + 1;
}

/**
 * Optimistically update a submission summary row after a successful grade save.
 */
export function applyOptimisticSubmissionGrade(
  submissions: ReadonlyArray<TeacherSubmissionSummaryClientDto>,
  updated: TeacherSubmissionDetailClientDto
): TeacherSubmissionSummaryClientDto[] {
  return submissions.map((item) =>
    item.attemptId === updated.attemptId
      ? {
          ...item,
          status: updated.status,
          autoScore: updated.autoScore,
          essayScore: updated.essayScore,
          totalScore: updated.totalScore,
          hasTeacherComment:
            typeof updated.teacherComment === "string" &&
            updated.teacherComment.trim().length > 0,
        }
      : item
  );
}

/**
 * Optimistically adjust waiting/graded queue counts after a successful grade save.
 */
export function applyOptimisticGradingCounts(
  counts: TeacherExamSubmissionsListClientDto["counts"],
  previousStatus: AttemptStatus
): TeacherExamSubmissionsListClientDto["counts"] {
  return {
    ...counts,
    waitingEssay:
      previousStatus === "WAITING_ESSAY"
        ? Math.max(0, counts.waitingEssay - 1)
        : counts.waitingEssay,
    graded: previousStatus !== "GRADED" ? counts.graded + 1 : counts.graded,
  };
}

/**
 * Guard viewer keyboard shortcuts so typing scores or teacher comments inside
 * inputs, textareas, selects, or contentEditable regions is never hijacked.
 */
export function shouldIgnoreViewerShortcut(
  activeElement: {
    tagName?: string | null;
    isContentEditable?: boolean | null;
  } | null
): boolean {
  if (!activeElement) {
    return false;
  }
  if (activeElement.isContentEditable) {
    return true;
  }
  const tagName = activeElement.tagName?.trim().toUpperCase() ?? "";
  return EDITABLE_TAG_NAMES.has(tagName);
}
