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
  return `wcb_draft_${tenantSlug}_${attemptId}`;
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
