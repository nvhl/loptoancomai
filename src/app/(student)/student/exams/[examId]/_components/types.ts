import type {
  AttemptStatus,
  ExamMode,
  SolutionRevealRule,
  TrueFalseScoringMode,
} from "@prisma/client";
import type { ObjectiveGradingItemResult } from "@/modules/exams/grading";
import type {
  ClassExamAvailability,
  SolutionRevealReason,
} from "@/modules/exams/schedule";
import {
  MAX_SHORT_ANSWER_LENGTH,
  type ExamAnswerKey,
  type ExamQuestionsSchema,
  type StudentAnswersPayload,
  studentAnswersPayloadSchema,
} from "@/modules/exams/schema";

export interface SolutionRevealAccessClientDto {
  canReveal: boolean;
  revealAt: string | null;
  reason: SolutionRevealReason;
}

export interface EssayPhotoUrlClientDto {
  key: string;
  url: string;
}

export interface StudentExamSafeAccessClientDto {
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
  openAt: string | null;
  closeAt: string | null;
  examPdfUrl: string | null;
  reveal: SolutionRevealAccessClientDto;
  attemptProgress: {
    attemptsUsed: number;
    latestOrBestScore: number | null;
  };
  answerKey: ExamAnswerKey | null;
  solutionPdfUrl: string | null;
  solutionYoutubeEmbedUrl: string | null;
}

export interface ExamAttemptSessionClientDto {
  id: string;
  examId: string;
  classGroupId: string | null;
  status: AttemptStatus;
  isResumed: boolean;
  startedAt: string;
  mcqDeadlineAt: string | null;
  essayDeadlineAt: string | null;
  mcqLockedAt: string | null;
  submittedAt: string | null;
  updatedAt: string;
  answersUpdatedAt: string;
  answers: StudentAnswersPayload;
  essayPhotoKeys: string[];
  essayPhotoUrls: EssayPhotoUrlClientDto[];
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

export interface SubmittedAttemptResultClientDto {
  attempt: {
    id: string;
    examId: string;
    classGroupId: string | null;
    status: AttemptStatus;
    startedAt: string;
    mcqDeadlineAt: string | null;
    essayDeadlineAt: string | null;
    mcqLockedAt: string | null;
    submittedAt: string | null;
    answers: StudentAnswersPayload;
    essayPhotoKeys: string[];
    essayPhotoUrls: EssayPhotoUrlClientDto[];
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
  reveal: SolutionRevealAccessClientDto;
  answerKey: ExamAnswerKey | null;
  solutionPdfUrl: string | null;
  solutionYoutubeEmbedUrl: string | null;
}

export interface AttemptSummaryClientDto {
  id: string;
  examId: string;
  classGroupId: string | null;
  status: AttemptStatus;
  startedAt: string;
  mcqDeadlineAt: string | null;
  essayDeadlineAt: string | null;
  mcqLockedAt: string | null;
  submittedAt: string | null;
  autoScore: number | null;
  essayScore: number | null;
  totalScore: number | null;
  teacherComment?: string | null;
  autoComment?: string | null;
  tabSwitchCount: number;
  createdAt: string;
}

export interface AttemptsListClientDto {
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
  activeAttempt: ExamAttemptSessionClientDto | null;
  attempts: AttemptSummaryClientDto[];
}

export interface LocalExamDraftPayload {
  answers: StudentAnswersPayload;
  updatedAt: number;
}

const IMAGE_SHEET_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".gif",
  ".svg",
  ".avif",
]);

export const DEFAULT_LEFT_PANE_WIDTH_PCT = 54;
export const MIN_LEFT_PANE_WIDTH_PCT = 35;
export const MAX_LEFT_PANE_WIDTH_PCT = 70;

export function clampLeftPaneWidthPct(rawPct: number): number {
  if (!Number.isFinite(rawPct)) {
    return DEFAULT_LEFT_PANE_WIDTH_PCT;
  }
  return Math.min(
    MAX_LEFT_PANE_WIDTH_PCT,
    Math.max(MIN_LEFT_PANE_WIDTH_PCT, rawPct)
  );
}

export function formatExamScore(score: number | null | undefined): string {
  if (typeof score !== "number" || !Number.isFinite(score)) {
    return "—";
  }
  const rounded = Math.round(score * 10000) / 10000;
  const normalized = rounded === 0 ? 0 : rounded;
  return String(normalized);
}

export function formatCountdownMs(ms: number): string {
  const clampedMs = Math.max(0, Number.isFinite(ms) ? ms : 0);
  const totalSeconds = Math.ceil(clampedMs / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  const pad = (value: number) => String(value).padStart(2, "0");
  if (hours > 0) {
    return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
  }
  return `${pad(minutes)}:${pad(seconds)}`;
}

export function formatViDateTime(
  input: string | null | undefined
): string {
  if (!input) {
    return "";
  }
  const date = new Date(input);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  return date.toLocaleString("vi-VN", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function isImageSheetUrl(rawUrl: string | null | undefined): boolean {
  if (!rawUrl) {
    return false;
  }
  try {
    const pathname = new URL(rawUrl).pathname.toLowerCase();
    for (const ext of IMAGE_SHEET_EXTENSIONS) {
      if (pathname.endsWith(ext)) {
        return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}

export function toggleShortAnswerSign(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith("-")) {
    return trimmed.slice(1);
  }
  if (trimmed.startsWith("+")) {
    const candidate = `-${trimmed.slice(1)}`;
    return candidate.length <= MAX_SHORT_ANSWER_LENGTH ? candidate : trimmed;
  }
  const candidate = `-${trimmed}`;
  return candidate.length <= MAX_SHORT_ANSWER_LENGTH ? candidate : trimmed;
}

export function countAnsweredObjectiveQuestions(
  schema: ExamQuestionsSchema,
  answers: StudentAnswersPayload
): { answered: number; total: number } {
  let answered = 0;

  for (const q of schema.part1) {
    const choice = answers.part1?.[String(q.questionNumber)];
    if (choice === "A" || choice === "B" || choice === "C" || choice === "D") {
      answered += 1;
    }
  }

  for (const q of schema.part2) {
    const tuple = answers.part2?.[String(q.questionNumber)];
    if (
      Array.isArray(tuple) &&
      tuple.length === 4 &&
      tuple.every((item) => typeof item === "boolean")
    ) {
      answered += 1;
    }
  }

  for (const q of schema.part3) {
    const val = answers.part3?.[String(q.questionNumber)];
    if (typeof val === "string" && val.trim().length > 0) {
      answered += 1;
    }
  }

  const total =
    schema.part1.length + schema.part2.length + schema.part3.length;

  return { answered, total };
}

export function getExamDraftStorageKey(
  tenantSlug: string,
  attemptId: string
): string {
  return `wdh_draft_${tenantSlug}_${attemptId}`;
}

export function parseLocalExamDraft(
  rawJson: string | null
): LocalExamDraftPayload | null {
  if (!rawJson) {
    return null;
  }
  try {
    const parsed = JSON.parse(rawJson) as {
      answers?: unknown;
      updatedAt?: unknown;
    } | null;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return null;
    }

    const updatedAtMs =
      typeof parsed.updatedAt === "number"
        ? parsed.updatedAt
        : typeof parsed.updatedAt === "string"
          ? Date.parse(parsed.updatedAt)
          : NaN;
    if (!Number.isFinite(updatedAtMs) || updatedAtMs <= 0) {
      return null;
    }

    const validatedAnswers = studentAnswersPayloadSchema.safeParse(
      parsed.answers
    );
    if (!validatedAnswers.success) {
      return null;
    }

    return {
      answers: validatedAnswers.data,
      updatedAt: updatedAtMs,
    };
  } catch {
    return null;
  }
}

export function isLocalDraftNewerThanServer(
  localDraft: LocalExamDraftPayload,
  serverUpdatedAtIso: string | null | undefined
): boolean {
  if (!serverUpdatedAtIso) {
    return true;
  }
  const serverMs = Date.parse(serverUpdatedAtIso);
  if (!Number.isFinite(serverMs)) {
    return true;
  }
  return localDraft.updatedAt > serverMs;
}

export function shouldIgnoreExamPdfIframeBlur(input: {
  visibilityState: DocumentVisibilityState | string;
  activeElementTagName: string | null | undefined;
  isExamPdfFrame: boolean;
}): boolean {
  return (
    input.visibilityState === "visible" &&
    input.activeElementTagName?.trim().toUpperCase() === "IFRAME" &&
    input.isExamPdfFrame
  );
}

export function shouldUsePhase2LockTransition(input: {
  status: AttemptStatus;
  mcqDeadlinePassed: boolean;
  hasPart4: boolean;
  essayUploadGraceMinutes: number;
}): boolean {
  return (
    input.status === "IN_PROGRESS" &&
    input.mcqDeadlinePassed &&
    input.hasPart4 &&
    input.essayUploadGraceMinutes > 0
  );
}

/**
 * Return true only when an incoming server `essayPhotoUrls` snapshot belongs to the
 * active attempt and no local essay upload/delete started or completed after the
 * request was dispatched.
 */
export function shouldApplyServerEssayPhotosSnapshot(input: {
  expectedAttemptId: string | null;
  incomingAttemptId: string | null;
  epochAtRequestStart: number;
  currentEpoch: number;
  isMutationInFlight: boolean;
}): boolean {
  if (
    !input.expectedAttemptId ||
    !input.incomingAttemptId ||
    input.expectedAttemptId !== input.incomingAttemptId
  ) {
    return false;
  }
  if (input.isMutationInFlight) {
    return false;
  }
  return input.currentEpoch === input.epochAtRequestStart;
}

export function shouldEnableManualPhase2Lock(input: {
  status: AttemptStatus;
  mode: ExamMode;
  hasPart4: boolean;
  essayUploadGraceMinutes: number;
  shouldRetryLockMcq: boolean;
}): boolean {
  return (
    input.status === "IN_PROGRESS" &&
    input.mode === "TIMED_EXAM" &&
    input.hasPart4 &&
    input.essayUploadGraceMinutes > 0 &&
    !input.shouldRetryLockMcq
  );
}

export function isHeicImageFile(file: {
  type?: string | null;
  name?: string | null;
}): boolean {
  const mime = (file.type ?? "").trim().toLowerCase();
  const name = (file.name ?? "").trim().toLowerCase();
  return (
    mime === "image/heic" ||
    mime === "image/heif" ||
    mime.includes("heic") ||
    mime.includes("heif") ||
    /\.(heic|heif)$/i.test(name)
  );
}

export function formatEssayUploadErrorMessage(
  file: { type?: string | null; name?: string | null },
  error: unknown
): string {
  const rawMessage =
    error instanceof Error && error.message
      ? error.message
      : "Không thể tải ảnh lên. Vui lòng thử lại.";

  if (
    isHeicImageFile(file) &&
    /Không thể mở tệp ảnh|nén tệp ảnh|đọc kích thước ảnh/i.test(rawMessage)
  ) {
    const label = file.name?.trim() ? ` (${file.name.trim()})` : "";
    return `Trình duyệt không hỗ trợ đọc ảnh HEIC${label}. Trên iPhone, hãy chọn “Chụp ảnh bài làm” trực tiếp hoặc chuyển ảnh sang JPG.`;
  }

  return rawMessage;
}

export function shouldShowZaloSolutionFallback(
  solutionPdfUrl: string | null | undefined
): boolean {
  return Boolean(solutionPdfUrl) && !isImageSheetUrl(solutionPdfUrl);
}

export type ExamPdfZaloBannerMode =
  | "none"
  | "timed_exam_warning"
  | "external_handoff";

export function getExamPdfZaloBannerMode(input: {
  isActiveTimedExam: boolean;
  isImageSheet: boolean;
}): ExamPdfZaloBannerMode {
  if (input.isImageSheet) {
    return "none";
  }
  return input.isActiveTimedExam ? "timed_exam_warning" : "external_handoff";
}

export type AutoTransitionKind = "phase2_lock" | "final_submit" | null;

export function resolveAutoTransitionKind(input: {
  status: AttemptStatus;
  hasPart4: boolean;
  essayUploadGraceMinutes: number;
}): Exclude<AutoTransitionKind, null> {
  return shouldUsePhase2LockTransition({
    status: input.status,
    mcqDeadlinePassed: true,
    hasPart4: input.hasPart4,
    essayUploadGraceMinutes: input.essayUploadGraceMinutes,
  })
    ? "phase2_lock"
    : "final_submit";
}

export function resolveExamSubmitButtonLabel(input: {
  isAutoTransitioning: boolean;
  autoTransitionKind: AutoTransitionKind;
  isSubmitting: boolean;
  shouldRetryLockMcq?: boolean;
  isPhase2Essay: boolean;
  isUploadingEssay?: boolean;
  variant?: "bar" | "mobile" | "dialog" | "phase2_footer";
}): string {
  if (input.isUploadingEssay) {
    return input.variant === "phase2_footer"
      ? "Đang tải ảnh lên, vui lòng đợi..."
      : "Đang tải ảnh...";
  }
  if (input.isAutoTransitioning) {
    if (input.variant === "phase2_footer") {
      return "Đang tự nộp bài...";
    }
    return input.autoTransitionKind === "final_submit"
      ? "Đang tự nộp bài..."
      : "Đang chuyển pha...";
  }
  if (input.isSubmitting) {
    if (input.variant === "mobile") return "Đang nộp...";
    if (input.variant === "phase2_footer") return "Đang hoàn tất nộp bài...";
    return "Đang nộp bài...";
  }
  if (input.shouldRetryLockMcq) {
    return "Thử khóa trắc nghiệm";
  }
  if (input.variant === "dialog") {
    return "Xác nhận nộp bài";
  }
  return input.isPhase2Essay ? "Hoàn tất nộp bài" : "Nộp bài";
}

export function getEssayPhase1HelperCopy(input: {
  mode: ExamMode;
  hasPhase2Grace: boolean;
}): string {
  if (input.hasPhase2Grace) {
    return "Bạn có thể chụp và tải ảnh bài làm Tự luận ngay khi làm xong, hoặc tải bổ sung ở pha bù giờ sau khi khóa Trắc nghiệm.";
  }
  if (input.mode === "PRACTICE") {
    return "Bạn đang ở chế độ luyện tập tự do. Hãy chụp và tải ảnh bài làm Tự luận trước khi bấm Nộp bài.";
  }
  return "Đề thi này không có thời gian bù giờ riêng cho Tự luận. Hãy chụp và tải ảnh bài làm trước khi hết giờ làm bài.";
}

export type McqLockedSyncReconciliationAction =
  | { kind: "apply_phase2_attempt"; attempt: ExamAttemptSessionClientDto }
  | { kind: "trigger_deadline_transition"; attempt: ExamAttemptSessionClientDto }
  | { kind: "finalize_orphan_submit"; attemptId: string }
  | { kind: "noop" };

export function resolveMcqLockedSyncAction(input: {
  latestActiveAttempt: ExamAttemptSessionClientDto | null;
  previousAttemptId: string | null;
  isTransitioningOrSubmitting: boolean;
}): McqLockedSyncReconciliationAction {
  if (input.latestActiveAttempt) {
    if (input.latestActiveAttempt.status === "MCQ_LOCKED_UPLOADING_ESSAY") {
      return input.isTransitioningOrSubmitting
        ? { kind: "noop" }
        : { kind: "apply_phase2_attempt", attempt: input.latestActiveAttempt };
    }
    if (input.latestActiveAttempt.status === "IN_PROGRESS") {
      return input.isTransitioningOrSubmitting
        ? { kind: "noop" }
        : {
            kind: "trigger_deadline_transition",
            attempt: input.latestActiveAttempt,
          };
    }
    return { kind: "noop" };
  }

  if (input.previousAttemptId && !input.isTransitioningOrSubmitting) {
    return {
      kind: "finalize_orphan_submit",
      attemptId: input.previousAttemptId,
    };
  }

  return { kind: "noop" };
}

export interface ReconcileRscActiveAttemptSyncResult {
  nextActiveAttempt: ExamAttemptSessionClientDto | null;
  nextAnswers: StudentAnswersPayload;
  nextEssayPhotos: EssayPhotoUrlClientDto[];
  shouldResetHydration: boolean;
  shouldClearEssayMutationState: boolean;
  shouldClearSubmittedResult: boolean;
}

export function reconcileRscActiveAttemptSync(input: {
  currentAttemptId: string | null;
  currentStatus: AttemptStatus | null;
  currentAnswers: StudentAnswersPayload;
  currentAnswersUpdatedAt: string | null;
  hasDirtyLocalAnswers: boolean;
  currentEssayPhotos: EssayPhotoUrlClientDto[];
  essayMutationEpoch: number;
  isEssayMutationInFlight: boolean;
  incomingAttempt: ExamAttemptSessionClientDto | null;
}): ReconcileRscActiveAttemptSyncResult {
  const { incomingAttempt } = input;
  if (!incomingAttempt) {
    return {
      nextActiveAttempt: null,
      nextAnswers: {},
      nextEssayPhotos: [],
      shouldResetHydration: input.currentAttemptId !== null,
      shouldClearEssayMutationState: input.currentAttemptId !== null,
      shouldClearSubmittedResult: false,
    };
  }

  const isDifferentAttempt = input.currentAttemptId !== incomingAttempt.id;
  if (isDifferentAttempt) {
    const incomingPhotos = incomingAttempt.essayPhotoUrls ?? [];
    return {
      nextActiveAttempt: incomingAttempt,
      nextAnswers: incomingAttempt.answers ?? {},
      nextEssayPhotos: incomingPhotos,
      shouldResetHydration: true,
      shouldClearEssayMutationState: true,
      shouldClearSubmittedResult: true,
    };
  }

  const incomingKeys = incomingAttempt.essayPhotoKeys ?? [];
  const currentKeys = input.currentEssayPhotos.map((item) => item.key);
  const samePhotoKeys =
    incomingKeys.length === currentKeys.length &&
    incomingKeys.every((key, idx) => key === currentKeys[idx]);

  const canApplyPhotos = shouldApplyServerEssayPhotosSnapshot({
    expectedAttemptId: input.currentAttemptId,
    incomingAttemptId: incomingAttempt.id,
    epochAtRequestStart: samePhotoKeys ? input.essayMutationEpoch : 0,
    currentEpoch: input.essayMutationEpoch,
    isMutationInFlight: input.isEssayMutationInFlight,
  });

  const resolvedPhotos = canApplyPhotos
    ? (incomingAttempt.essayPhotoUrls ?? [])
    : input.currentEssayPhotos;

  let resolvedAnswers = input.currentAnswers;
  if (incomingAttempt.status === "MCQ_LOCKED_UPLOADING_ESSAY") {
    resolvedAnswers = incomingAttempt.answers ?? input.currentAnswers;
  } else if (!input.hasDirtyLocalAnswers) {
    const incomingMs = Date.parse(incomingAttempt.answersUpdatedAt);
    const currentMs = input.currentAnswersUpdatedAt
      ? Date.parse(input.currentAnswersUpdatedAt)
      : NaN;
    const isIncomingOlder =
      Number.isFinite(incomingMs) &&
      Number.isFinite(currentMs) &&
      incomingMs < currentMs;
    if (!isIncomingOlder) {
      resolvedAnswers = incomingAttempt.answers ?? {};
    }
  }

  const mergedAttempt: ExamAttemptSessionClientDto = canApplyPhotos
    ? {
        ...incomingAttempt,
        answers: resolvedAnswers,
      }
    : {
        ...incomingAttempt,
        answers: resolvedAnswers,
        essayPhotoKeys: resolvedPhotos.map((item) => item.key),
        essayPhotoUrls: resolvedPhotos,
      };

  return {
    nextActiveAttempt: mergedAttempt,
    nextAnswers: resolvedAnswers,
    nextEssayPhotos: resolvedPhotos,
    shouldResetHydration: false,
    shouldClearEssayMutationState: false,
    shouldClearSubmittedResult: true,
  };
}

// Presigned R2 download URLs expire at 120m (7200s); refresh proactively at 90m.
export const PRESIGNED_URL_REFRESH_INTERVAL_MS = 90 * 60 * 1000;
export const PRESIGNED_URL_ERROR_RETRY_COOLDOWN_MS = 10_000;

export function shouldProactivelyRefreshPresignedUrls(input: {
  lastRefreshedAtMs: number;
  nowMs: number;
  visibilityState: DocumentVisibilityState | string;
  intervalMs?: number;
}): boolean {
  if (input.visibilityState !== "visible") {
    return false;
  }
  const intervalMs = input.intervalMs ?? PRESIGNED_URL_REFRESH_INTERVAL_MS;
  return input.nowMs - input.lastRefreshedAtMs >= intervalMs;
}

export function shouldRetryAssetOnError(input: {
  lastErrorRetryAtMs: number | null;
  nowMs: number;
  cooldownMs?: number;
}): boolean {
  if (input.lastErrorRetryAtMs === null) {
    return true;
  }
  const cooldownMs = input.cooldownMs ?? PRESIGNED_URL_ERROR_RETRY_COOLDOWN_MS;
  return input.nowMs - input.lastErrorRetryAtMs >= cooldownMs;
}

export const MAX_KEEPALIVE_BODY_BYTES = 60_000;

export function getUtf8ByteLength(payload: string): number {
  if (typeof TextEncoder !== "undefined") {
    return new TextEncoder().encode(payload).byteLength;
  }
  return Buffer.byteLength(payload, "utf8");
}

export function isWithinKeepaliveByteBudget(
  payload: string,
  maxBytes = MAX_KEEPALIVE_BODY_BYTES
): boolean {
  return getUtf8ByteLength(payload) <= maxBytes;
}

export interface DraftFlushResult {
  ok: boolean;
  locked: boolean;
}

export type DraftPatchOutcome =
  | { kind: "ok" }
  | { kind: "locked" }
  | { kind: "error" };

export interface DraftSyncCoordinator {
  markLocalEdit: (answers: StudentAnswersPayload) => void;
  resetFromHydration: (
    answers: StudentAnswersPayload,
    hasNewerLocalDraft: boolean
  ) => void;
  markCleared: () => void;
  isDirty: () => boolean;
  getLatestAnswers: () => StudentAnswersPayload;
  getRevisions: () => { local: number; synced: number };
  flush: (
    sendPatch: (answers: StudentAnswersPayload) => Promise<DraftPatchOutcome>,
    options?: {
      force?: boolean;
      answers?: StudentAnswersPayload;
      canContinue?: () => boolean;
    }
  ) => Promise<DraftFlushResult>;
}

/**
 * Coordinates two-tier draft revisions so edits made while an autosync PATCH is
 * in flight are guaranteed to be flushed before an awaiting flush() resolves.
 */
export function createDraftSyncCoordinator(
  initialAnswers: StudentAnswersPayload = {}
): DraftSyncCoordinator {
  let dirty = false;
  let localRevision = 0;
  let syncedRevision = 0;
  let latestAnswers: StudentAnswersPayload = initialAnswers;
  let inFlightFlush: Promise<DraftFlushResult> | null = null;

  return {
    markLocalEdit(answers: StudentAnswersPayload) {
      latestAnswers = answers;
      localRevision += 1;
      dirty = true;
    },
    resetFromHydration(
      answers: StudentAnswersPayload,
      hasNewerLocalDraft: boolean
    ) {
      latestAnswers = answers;
      if (hasNewerLocalDraft) {
        dirty = true;
        localRevision += 1;
      } else {
        dirty = false;
        syncedRevision = localRevision;
      }
    },
    markCleared() {
      dirty = false;
      syncedRevision = localRevision;
    },
    isDirty() {
      return dirty;
    },
    getLatestAnswers() {
      return latestAnswers;
    },
    getRevisions() {
      return { local: localRevision, synced: syncedRevision };
    },
    async flush(sendPatch, options) {
      if (options?.canContinue && !options.canContinue()) {
        return { ok: false, locked: false };
      }

      if (options?.answers) {
        latestAnswers = options.answers;
        localRevision += 1;
        dirty = true;
      }

      if (!options?.force && !dirty && localRevision <= syncedRevision) {
        return { ok: true, locked: false };
      }

      const revBeforeWait = localRevision;
      while (inFlightFlush) {
        const prevResult = await inFlightFlush;
        if (
          prevResult.locked ||
          (options?.canContinue && !options.canContinue())
        ) {
          return prevResult;
        }
        const hasPendingRevision =
          localRevision > syncedRevision &&
          (prevResult.ok || localRevision > revBeforeWait);
        if (!hasPendingRevision && !(options?.force && !prevResult.ok)) {
          return prevResult;
        }
      }

      const task = (async (): Promise<DraftFlushResult> => {
        try {
          while (true) {
            if (options?.canContinue && !options.canContinue()) {
              return { ok: false, locked: false };
            }
            const revisionAtStart = localRevision;
            const payloadToSync = latestAnswers;
            const outcome = await sendPatch(payloadToSync);

            if (outcome.kind === "locked") {
              dirty = false;
              syncedRevision = localRevision;
              return { ok: false, locked: true };
            }
            if (outcome.kind === "error") {
              return { ok: false, locked: false };
            }

            syncedRevision = Math.max(syncedRevision, revisionAtStart);
            if (localRevision > syncedRevision) {
              continue;
            }

            dirty = false;
            return { ok: true, locked: false };
          }
        } finally {
          inFlightFlush = null;
        }
      })();

      inFlightFlush = task;
      return task;
    },
  };
}

export function buildExamRoomAttemptUrl(
  pathname: string,
  search: string,
  attemptId: string | null
): string {
  const params = new URLSearchParams(search);
  if (attemptId && attemptId.trim()) {
    params.set("attemptId", attemptId.trim());
  } else {
    params.delete("attemptId");
  }
  const query = params.toString();
  return query ? `${pathname}?${query}` : pathname;
}

export async function extractExamApiError(
  response: Response,
  fallback: string
): Promise<{ message: string; code?: string }> {
  try {
    const data = (await response.json()) as {
      error?: unknown;
      code?: unknown;
    } | null;
    const message =
      typeof data?.error === "string" && data.error.trim()
        ? data.error
        : fallback;
    const code = typeof data?.code === "string" ? data.code : undefined;
    return { message, code };
  } catch {
    return { message: fallback };
  }
}
