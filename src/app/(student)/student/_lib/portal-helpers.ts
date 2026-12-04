import { AttemptStatus } from "@prisma/client";
import { resolveClassExamWindow } from "@/modules/exams/schedule";

export const MIN_DOC_ZOOM_PCT = 60;
export const MAX_DOC_ZOOM_PCT = 200;
export const DOC_ZOOM_STEP_PCT = 20;

export function clampDocumentZoomPct(rawPct: number): number {
  if (!Number.isFinite(rawPct)) {
    return 100;
  }
  return Math.min(MAX_DOC_ZOOM_PCT, Math.max(MIN_DOC_ZOOM_PCT, rawPct));
}

export function buildLessonSyncUrl(
  pathname: string,
  search: string,
  lessonId: string | null
): string {
  const params = new URLSearchParams(search);
  if (lessonId && lessonId.trim()) {
    params.set("lessonId", lessonId.trim());
  } else {
    params.delete("lessonId");
  }
  const query = params.toString();
  return query ? `${pathname}?${query}` : pathname;
}

export function shouldDismissPaymentModalOnEscape(input: {
  key: string;
  uploadStep: string | null;
  isSubmitting: boolean;
}): boolean {
  if (input.key !== "Escape") {
    return false;
  }
  return input.uploadStep === null && !input.isSubmitting;
}

export type AttendancePanelBodyState =
  | "loading"
  | "error"
  | "empty"
  | "records";

export function resolveAttendancePanelBodyState(input: {
  loading: boolean;
  error: string | null;
  recordCount: number;
}): AttendancePanelBodyState {
  if (input.loading) {
    return "loading";
  }
  if (input.error !== null && input.error.trim().length > 0) {
    return "error";
  }
  if (input.recordCount === 0) {
    return "empty";
  }
  return "records";
}

export type TuitionInvoicesBodyState = "error" | "empty" | "invoices";

export function resolveTuitionInvoicesBodyState(input: {
  error: string | null;
  invoiceCount: number;
}): TuitionInvoicesBodyState {
  if (input.invoiceCount > 0) {
    return "invoices";
  }
  if (input.error !== null && input.error.trim().length > 0) {
    return "error";
  }
  return "empty";
}

export function isSafeHttpUrl(
  raw: string | null | undefined
): string | null {
  if (typeof raw !== "string") {
    return null;
  }
  const trimmed = raw.trim();
  if (!/^https?:\/\//i.test(trimmed)) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export interface ClassOpenExamCandidate {
  id: string;
  courseId: string;
  lessonId: string | null;
  openAt: Date | null;
  closeAt: Date | null;
  maxAttempts: number;
  isFreePreview: boolean;
  lessonFreePreview?: boolean;
  chapterFreePreview?: boolean;
  chapterUnlockLocked?: boolean;
  overrides: Array<{
    classGroupId: string;
    openAt: Date | null;
    closeAt: Date | null;
    isHidden: boolean;
  }>;
  attempts: Array<{
    status: AttemptStatus;
  }>;
}

export interface ClassOpenExamSummary {
  openExamCount: number;
  firstOpenExamHref: string | null;
}

const FINISHED_STATUSES = new Set<AttemptStatus>([
  AttemptStatus.SUBMITTED,
  AttemptStatus.WAITING_ESSAY,
  AttemptStatus.GRADED,
]);

const OPEN_STATUSES = new Set<AttemptStatus>([
  AttemptStatus.IN_PROGRESS,
  AttemptStatus.MCQ_LOCKED_UPLOADING_ESSAY,
]);

export function computeOpenExamSummaryForClasses(input: {
  classes: Array<{
    classGroupId: string;
    courseId: string;
    paywallUnlocked: boolean;
  }>;
  exams: ClassOpenExamCandidate[];
  now?: Date;
}): Map<string, ClassOpenExamSummary> {
  const now = input.now ?? new Date();
  const result = new Map<string, ClassOpenExamSummary>();

  const examsByCourseId = new Map<string, ClassOpenExamCandidate[]>();
  for (const exam of input.exams) {
    const list = examsByCourseId.get(exam.courseId) ?? [];
    list.push(exam);
    examsByCourseId.set(exam.courseId, list);
  }

  for (const cls of input.classes) {
    const courseExams = examsByCourseId.get(cls.courseId) ?? [];
    let openExamCount = 0;
    let firstExamId: string | null = null;

    for (const exam of courseExams) {
      if (exam.chapterUnlockLocked) {
        continue;
      }

      const isPreviewAccessible =
        exam.isFreePreview ||
        Boolean(exam.lessonFreePreview) ||
        Boolean(exam.chapterFreePreview);

      if (!cls.paywallUnlocked && !isPreviewAccessible) {
        continue;
      }

      const override = exam.overrides.find(
        (o) => o.classGroupId === cls.classGroupId
      );
      const window = resolveClassExamWindow(
        { openAt: exam.openAt, closeAt: exam.closeAt },
        override ?? null,
        now
      );
      if (window.availability !== "OPEN") {
        continue;
      }

      let hasActiveAttempt = false;
      let attemptsUsed = 0;
      for (const att of exam.attempts) {
        if (OPEN_STATUSES.has(att.status)) {
          hasActiveAttempt = true;
        } else if (FINISHED_STATUSES.has(att.status)) {
          attemptsUsed += 1;
        }
      }

      if (!hasActiveAttempt && attemptsUsed >= exam.maxAttempts) {
        continue;
      }

      openExamCount += 1;
      if (firstExamId === null) {
        firstExamId = exam.id;
      }
    }

    result.set(cls.classGroupId, {
      openExamCount,
      firstOpenExamHref:
        openExamCount === 1 && firstExamId
          ? `/student/exams/${firstExamId}?classGroupId=${encodeURIComponent(cls.classGroupId)}`
          : openExamCount > 1
            ? `/student/classes/${encodeURIComponent(cls.classGroupId)}`
            : null,
    });
  }

  return result;
}

export function buildStudentProgressExamHref(input: {
  examId: string;
  attemptId?: string | null;
  classGroupId?: string | null;
}): string {
  const params = new URLSearchParams();
  if (input.attemptId && input.attemptId.trim()) {
    params.set("attemptId", input.attemptId.trim());
  }
  if (input.classGroupId && input.classGroupId.trim()) {
    params.set("classGroupId", input.classGroupId.trim());
  }
  const query = params.toString();
  const base = `/student/exams/${encodeURIComponent(input.examId)}`;
  return query ? `${base}?${query}` : base;
}

export function reconcileCourseViewerLessonSelection(input: {
  currentSelectedLessonId: string | null;
  previousInitialLessonId: string | null;
  nextInitialLessonId: string | null;
  fallbackSelection: string | null;
  lessons: Array<{
    id: string;
    chapterLocked: boolean;
    paywallLocked: boolean;
  }>;
}): string | null {
  if (
    input.nextInitialLessonId !== input.previousInitialLessonId &&
    input.nextInitialLessonId
  ) {
    return input.fallbackSelection;
  }

  const current =
    input.lessons.find((lesson) => lesson.id === input.currentSelectedLessonId) ??
    null;
  if (!current) {
    return input.fallbackSelection;
  }

  const fallback =
    input.lessons.find((lesson) => lesson.id === input.fallbackSelection) ??
    null;
  if (
    (current.chapterLocked || current.paywallLocked) &&
    fallback &&
    !fallback.chapterLocked &&
    !fallback.paywallLocked
  ) {
    return input.fallbackSelection;
  }

  return current.id;
}

export function reconcileAttendancePropSync<T extends { month: string }>(input: {
  currentMonth: string;
  currentHistory: T;
  previousInitialMonth: string;
  nextInitialHistory: T;
}): {
  nextMonth: string;
  nextHistory: T;
  shouldSync: boolean;
} {
  const userSelectedCustomMonth =
    input.currentMonth !== input.previousInitialMonth &&
    input.currentMonth !== input.nextInitialHistory.month;

  if (userSelectedCustomMonth) {
    return {
      nextMonth: input.currentMonth,
      nextHistory: input.currentHistory,
      shouldSync: false,
    };
  }

  return {
    nextMonth: input.nextInitialHistory.month,
    nextHistory: input.nextInitialHistory,
    shouldSync: true,
  };
}

export const DOC_SIGNED_URL_REFRESH_MS = 90 * 60 * 1000;

export function computePresignedRefreshDelayMs(
  fetchedAtMs: number,
  nowMs = Date.now(),
  refreshIntervalMs = DOC_SIGNED_URL_REFRESH_MS
): number {
  if (!Number.isFinite(fetchedAtMs) || !Number.isFinite(nowMs)) {
    return refreshIntervalMs;
  }
  const elapsed = Math.max(0, nowMs - fetchedAtMs);
  return Math.max(0, refreshIntervalMs - elapsed);
}

export interface ChartPointLabelDecision {
  showIndexLabel: boolean;
  showScoreLabel: boolean;
}

export function getProgressChartLabelVisibility(input: {
  index: number;
  totalCount: number;
}): ChartPointLabelDecision {
  const { index, totalCount } = input;
  if (totalCount <= 0 || index < 0 || index >= totalCount) {
    return { showIndexLabel: false, showScoreLabel: false };
  }

  if (totalCount <= 8) {
    return { showIndexLabel: true, showScoreLabel: true };
  }

  if (index === 0 || index === totalCount - 1) {
    return { showIndexLabel: true, showScoreLabel: true };
  }

  const step = Math.ceil((totalCount - 1) / 7);
  const minTailGap = Math.ceil(step * 0.6);
  const show =
    index % step === 0 && totalCount - 1 - index >= minTailGap;

  return { showIndexLabel: show, showScoreLabel: show };
}
