import type { ExamMode, SolutionRevealRule } from "@prisma/client";

export interface ExamWindowInput {
  openAt: Date | null;
  closeAt: Date | null;
  essayUploadGraceMinutes: number;
  hasPart4: boolean;
  mode: ExamMode;
  hardCutoffAtClose?: boolean;
  durationMinutes?: number;
}

export interface ClassGroupOverrideSnapshot {
  classGroupId: string;
  isActive: boolean;
  overrideOpenAt: Date | null;
  overrideCloseAt: Date | null;
  isHidden: boolean;
}

export type ClassExamAvailability =
  | "HIDDEN"
  | "BEFORE_OPEN"
  | "OPEN"
  | "CLOSED";

export interface ResolvedClassExamWindow {
  openAt: Date | null;
  closeAt: Date | null;
  isHidden: boolean;
  availability: ClassExamAvailability;
}

export type SolutionRevealReason =
  | "UNPUBLISHED"
  | "MANUAL_LOCKED"
  | "IMMEDIATELY"
  | "SUBMIT_REQUIRED"
  | "BEFORE_CLOSE_WINDOW"
  | "MISSING_CLOSE_TIME"
  | "ALL_GROUPS_CLOSED"
  | "OWN_GROUP_CLOSED"
  | "PASS_SCORE_MET"
  | "MAX_ATTEMPTS_EXHAUSTED"
  | "PASS_OR_ATTEMPTS_REQUIRED";

export interface SolutionRevealAccessResult {
  canReveal: boolean;
  revealAt: Date | null;
  reason: SolutionRevealReason;
}

export interface EvaluateSolutionRevealInput {
  exam: ExamWindowInput & {
    isPublished: boolean;
    solutionRevealRule: SolutionRevealRule;
    passScore: number | null;
    maxAttempts: number;
  };
  targetClassGroupId?: string | null;
  classGroupSnapshots: ClassGroupOverrideSnapshot[];
  attemptProgress?: {
    latestOrBestScore: number | null;
    attemptsUsed: number;
  } | null;
  now?: Date;
}

/**
 * Resolve the effective exam availability window for a specific class group override.
 */
export function resolveClassExamWindow(
  exam: { openAt: Date | null; closeAt: Date | null },
  override?: {
    openAt: Date | null;
    closeAt: Date | null;
    isHidden: boolean;
  } | null,
  now: Date = new Date()
): ResolvedClassExamWindow {
  const effectiveOpenAt = override?.openAt ?? exam.openAt ?? null;
  const effectiveCloseAt = override?.closeAt ?? exam.closeAt ?? null;

  if (override?.isHidden === true) {
    return {
      openAt: effectiveOpenAt,
      closeAt: effectiveCloseAt,
      isHidden: true,
      availability: "HIDDEN",
    };
  }

  const nowMs = now.getTime();
  let availability: ClassExamAvailability = "OPEN";

  if (effectiveOpenAt !== null && nowMs < effectiveOpenAt.getTime()) {
    availability = "BEFORE_OPEN";
  } else if (effectiveCloseAt !== null && nowMs >= effectiveCloseAt.getTime()) {
    availability = "CLOSED";
  }

  return {
    openAt: effectiveOpenAt,
    closeAt: effectiveCloseAt,
    isHidden: false,
    availability,
  };
}

function evaluateCloseWindowReveal(
  effectiveCloseAt: Date | null,
  graceMs: number,
  now: Date,
  openReason: "OWN_GROUP_CLOSED" | "ALL_GROUPS_CLOSED"
): SolutionRevealAccessResult {
  if (effectiveCloseAt === null) {
    return { canReveal: false, revealAt: null, reason: "MISSING_CLOSE_TIME" };
  }

  const revealAt = new Date(effectiveCloseAt.getTime() + graceMs);
  if (now.getTime() >= revealAt.getTime()) {
    return { canReveal: true, revealAt, reason: openReason };
  }

  return { canReveal: false, revealAt, reason: "BEFORE_CLOSE_WINDOW" };
}

function evaluateOnPassOrMaxAttempts(
  passScore: number | null,
  maxAttempts: number,
  attemptProgress?: {
    latestOrBestScore: number | null;
    attemptsUsed: number;
  } | null
): SolutionRevealAccessResult {
  if (
    passScore !== null &&
    attemptProgress?.latestOrBestScore !== null &&
    attemptProgress?.latestOrBestScore !== undefined &&
    attemptProgress.latestOrBestScore >= passScore
  ) {
    return { canReveal: true, revealAt: null, reason: "PASS_SCORE_MET" };
  }

  if (attemptProgress && attemptProgress.attemptsUsed >= maxAttempts) {
    return {
      canReveal: true,
      revealAt: null,
      reason: "MAX_ATTEMPTS_EXHAUSTED",
    };
  }

  return {
    canReveal: false,
    revealAt: null,
    reason: "PASS_OR_ATTEMPTS_REQUIRED",
  };
}

/**
 * Determine whether answer keys and solutions can be revealed for an exam
 * while preventing cross-shift leaks across class groups (fail-closed).
 */
export function evaluateSolutionRevealAccess(
  input: EvaluateSolutionRevealInput
): SolutionRevealAccessResult {
  const now = input.now ?? new Date();
  const { exam, targetClassGroupId, classGroupSnapshots, attemptProgress } =
    input;

  if (!exam.isPublished) {
    return { canReveal: false, revealAt: null, reason: "UNPUBLISHED" };
  }

  if (exam.solutionRevealRule === "MANUAL") {
    return { canReveal: false, revealAt: null, reason: "MANUAL_LOCKED" };
  }

  if (exam.solutionRevealRule === "IMMEDIATELY") {
    return { canReveal: true, revealAt: null, reason: "IMMEDIATELY" };
  }

  if (exam.solutionRevealRule === "ON_PASS_OR_MAX_ATTEMPTS") {
    return evaluateOnPassOrMaxAttempts(
      exam.passScore,
      exam.maxAttempts,
      attemptProgress
    );
  }

  // Only exams with Part IV essay questions grant an upload grace window after closeAt.
  const graceMs =
    (exam.hasPart4 ? Math.max(0, exam.essayUploadGraceMinutes) : 0) * 60_000;
  // For TIMED_EXAM without hard cutoff at closeAt, examinees starting just before closeAt
  // can continue for `durationMinutes` (+ essay grace) past closeAt.
  const overtimeMs =
    exam.mode === "TIMED_EXAM" && exam.hardCutoffAtClose === false
      ? Math.max(0, exam.durationMinutes ?? 0) * 60_000
      : 0;
  const totalDelayMs = graceMs + overtimeMs;

  if (exam.solutionRevealRule === "AFTER_OWN_GROUP_CLOSE") {
    const targetSnapshot = targetClassGroupId
      ? classGroupSnapshots.find((g) => g.classGroupId === targetClassGroupId)
      : undefined;
    const effectiveCloseAt = targetSnapshot
      ? (targetSnapshot.overrideCloseAt ?? exam.closeAt)
      : exam.closeAt;

    return evaluateCloseWindowReveal(
      effectiveCloseAt,
      totalDelayMs,
      now,
      "OWN_GROUP_CLOSED"
    );
  }

  // AFTER_ALL_GROUPS_CLOSE: fail closed if any active visible group has no close time.
  const activeVisible = classGroupSnapshots.filter(
    (g) => g.isActive && !g.isHidden
  );

  if (activeVisible.length === 0) {
    return evaluateCloseWindowReveal(
      exam.closeAt,
      totalDelayMs,
      now,
      "ALL_GROUPS_CLOSED"
    );
  }

  let latestCloseMs = -Infinity;
  for (const group of activeVisible) {
    const effectiveCloseAt = group.overrideCloseAt ?? exam.closeAt;
    if (effectiveCloseAt === null) {
      return { canReveal: false, revealAt: null, reason: "MISSING_CLOSE_TIME" };
    }
    const closeMs = effectiveCloseAt.getTime();
    if (closeMs > latestCloseMs) {
      latestCloseMs = closeMs;
    }
  }

  return evaluateCloseWindowReveal(
    new Date(latestCloseMs),
    totalDelayMs,
    now,
    "ALL_GROUPS_CLOSED"
  );
}
