"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { AttemptStatus } from "@prisma/client";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  Clock,
  Copy,
  ExternalLink,
  FileText,
  GripVertical,
  Loader2,
  Lock,
  Send,
  ShieldAlert,
  X,
} from "lucide-react";
import { buildZaloExternalHandoffUrl } from "@/modules/tenant/handoff-url";
import type {
  Part1Choice,
  StudentAnswersPayload,
} from "@/modules/exams/schema";
import { AnswerSheetPane } from "@/app/(student)/student/exams/[examId]/_components/AnswerSheetPane";
import {
  EssayPhotoUploader,
  MAX_ESSAY_PHOTOS,
} from "@/app/(student)/student/exams/[examId]/_components/EssayPhotoUploader";
import { ExamPdfViewerPane } from "@/app/(student)/student/exams/[examId]/_components/ExamPdfViewerPane";
import { ExamResultSummary } from "@/app/(student)/student/exams/[examId]/_components/ExamResultSummary";
import { ExamTimerBar } from "@/app/(student)/student/exams/[examId]/_components/ExamTimerBar";
import {
  type AttemptsListClientDto,
  type AutoTransitionKind,
  DEFAULT_LEFT_PANE_WIDTH_PCT,
  type EssayPhotoUrlClientDto,
  type ExamAttemptSessionClientDto,
  type StudentExamSafeAccessClientDto,
  type SubmittedAttemptResultClientDto,
  buildExamRoomAttemptUrl,
  clampLeftPaneWidthPct,
  countAnsweredObjectiveQuestions,
  extractExamApiError,
  formatCountdownMs,
  formatExamScore,
  formatViDateTime,
  reconcileRscActiveAttemptSync,
  resolveAutoTransitionKind,
  resolveExamSubmitButtonLabel,
  resolveMcqLockedSyncAction,
  shouldApplyServerEssayPhotosSnapshot,
  shouldEnableManualPhase2Lock,
  shouldProactivelyRefreshPresignedUrls,
  shouldUsePhase2LockTransition,
} from "@/app/(student)/student/exams/[examId]/_components/types";
import { useAntiCheatMonitor } from "@/app/(student)/student/exams/[examId]/_hooks/useAntiCheatMonitor";
import { useTwoTierExamDraft } from "@/app/(student)/student/exams/[examId]/_hooks/useTwoTierExamDraft";

interface ExamRoomWorkspaceProps {
  tenantSlug: string;
  isCookieTenant?: boolean;
  classGroupId: string | null;
  initialAccess: StudentExamSafeAccessClientDto;
  initialAttemptsList: AttemptsListClientDto;
  initialSubmittedResult: SubmittedAttemptResultClientDto | null;
}

const REVEAL_RULE_LABELS: Record<
  AttemptsListClientDto["solutionRevealRule"],
  string
> = {
  IMMEDIATELY: "Mở đáp án ngay sau khi nộp bài",
  AFTER_ALL_GROUPS_CLOSE: "Mở đáp án sau khi tất cả các ca thi đóng",
  AFTER_OWN_GROUP_CLOSE: "Mở đáp án sau khi ca thi của lớp bạn đóng",
  ON_PASS_OR_MAX_ATTEMPTS: "Mở đáp án khi đạt điểm chuẩn hoặc hết lượt thi",
  MANUAL: "Giáo viên chủ động mở đáp án sau",
};

export function ExamRoomWorkspace({
  tenantSlug,
  isCookieTenant = false,
  classGroupId,
  initialAccess,
  initialAttemptsList,
  initialSubmittedResult,
}: ExamRoomWorkspaceProps) {
  const router = useRouter();
  const [access, setAccess] = useState<StudentExamSafeAccessClientDto>(initialAccess);
  const [attemptsList, setAttemptsList] =
    useState<AttemptsListClientDto>(initialAttemptsList);
  const [activeAttempt, setActiveAttempt] =
    useState<ExamAttemptSessionClientDto | null>(
      initialAttemptsList.activeAttempt
    );
  const [submittedResult, setSubmittedResult] =
    useState<SubmittedAttemptResultClientDto | null>(initialSubmittedResult);
  const [answers, setAnswers] = useState<StudentAnswersPayload>(
    initialAttemptsList.activeAttempt?.answers ?? {}
  );
  const [essayPhotos, setEssayPhotos] = useState<EssayPhotoUrlClientDto[]>(
    initialAttemptsList.activeAttempt?.essayPhotoUrls ?? []
  );
  const [isUploadingEssay, setIsUploadingEssay] = useState(false);
  const [showMobilePdfInPhase2, setShowMobilePdfInPhase2] = useState(false);

  const [isStarting, setIsStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmAction, setConfirmAction] = useState<"submit" | "lock_mcq">(
    "submit"
  );
  const [loadingAttemptId, setLoadingAttemptId] = useState<string | null>(null);
  const [attemptSwitchError, setAttemptSwitchError] = useState<string | null>(
    null
  );
  const [isExiting, setIsExiting] = useState(false);

  const [isAutoTransitioning, setIsAutoTransitioning] = useState(false);
  const [autoTransitionKind, setAutoTransitionKind] =
    useState<AutoTransitionKind>(null);
  const [mcqDeadlinePassed, setMcqDeadlinePassed] = useState(false);
  const [remainingMs, setRemainingMs] = useState<number | null>(null);
  const [isRefreshingExamAsset, setIsRefreshingExamAsset] = useState(false);
  const [lobbyPageHref, setLobbyPageHref] = useState("");
  const [isZaloWebView, setIsZaloWebView] = useState(false);
  const [copiedLobbyLink, setCopiedLobbyLink] = useState(false);
  const [lobbyCopyError, setLobbyCopyError] = useState<string | null>(null);

  const [leftPaneWidthPct, setLeftPaneWidthPct] = useState(
    DEFAULT_LEFT_PANE_WIDTH_PCT
  );
  const [isResizing, setIsResizing] = useState(false);

  const splitContainerRef = useRef<HTMLDivElement | null>(null);
  const answersRef = useRef(answers);
  answersRef.current = answers;

  const isUploadingEssayRef = useRef(isUploadingEssay);
  isUploadingEssayRef.current = isUploadingEssay;
  const essayPhotosRef = useRef<EssayPhotoUrlClientDto[]>(
    initialAttemptsList.activeAttempt?.essayPhotoUrls ?? []
  );
  const essayMutationEpochRef = useRef(0);
  const hydratedAttemptIdRef = useRef<string | null>(
    initialAttemptsList.activeAttempt?.id ?? null
  );

  const isStartingRef = useRef(false);
  const isSubmittingRef = useRef(false);
  const isTransitioningRequestRef = useRef(false);
  const isExitingRef = useRef(false);
  const activeAttemptRef = useRef(activeAttempt);
  activeAttemptRef.current = activeAttempt;
  const isAutoTransitioningRef = useRef(isAutoTransitioning);
  isAutoTransitioningRef.current = isAutoTransitioning;
  const mcqDeadlinePassedRef = useRef(mcqDeadlinePassed);
  mcqDeadlinePassedRef.current = mcqDeadlinePassed;
  const autoTriggeredKeyRef = useRef<string | null>(null);
  const jitterTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);
  const lastAssetRefreshAtRef = useRef<number>(Date.now());
  const isRefreshingExamAssetRef = useRef(false);
  const lobbyCopyTimerRef = useRef<number | null>(null);
  const prevInitialAccessRef = useRef(initialAccess);
  const prevInitialAttemptsListRef = useRef(initialAttemptsList);
  const prevInitialSubmittedResultRef = useRef(initialSubmittedResult);

  useEffect(() => {
    mountedRef.current = true;
    setLobbyPageHref(window.location.href);
    setIsZaloWebView(/Zalo/i.test(navigator.userAgent));
    return () => {
      mountedRef.current = false;
      if (jitterTimerRef.current !== null) {
        window.clearTimeout(jitterTimerRef.current);
        jitterTimerRef.current = null;
      }
      if (lobbyCopyTimerRef.current !== null) {
        window.clearTimeout(lobbyCopyTimerRef.current);
        lobbyCopyTimerRef.current = null;
      }
    };
  }, []);

  const classGroupQuery = classGroupId
    ? `?classGroupId=${encodeURIComponent(classGroupId)}`
    : "";

  const syncAttemptUrlParam = useCallback((targetAttemptId: string | null) => {
    if (typeof window === "undefined") {
      return;
    }
    const nextHref = buildExamRoomAttemptUrl(
      window.location.pathname,
      window.location.search,
      targetAttemptId
    );
    const currentHref = `${window.location.pathname}${window.location.search}`;
    if (nextHref !== currentHref) {
      window.history.replaceState(window.history.state, "", nextHref);
    }
  }, []);

  const refreshExamAccess = useCallback(async (): Promise<boolean> => {
    if (isRefreshingExamAssetRef.current) {
      return false;
    }
    isRefreshingExamAssetRef.current = true;
    if (mountedRef.current) {
      setIsRefreshingExamAsset(true);
    }
    try {
      const response = await fetch(
        `/api/student/exams/${access.id}/access${classGroupQuery}`,
        { cache: "no-store" }
      );
      if (response.ok) {
        const data = (await response.json()) as StudentExamSafeAccessClientDto;
        if (mountedRef.current) {
          lastAssetRefreshAtRef.current = Date.now();
          setAccess(data);
        }
        return true;
      }
      return false;
    } catch {
      return false;
    } finally {
      isRefreshingExamAssetRef.current = false;
      if (mountedRef.current) {
        setIsRefreshingExamAsset(false);
      }
    }
  }, [access.id, classGroupQuery]);

  const refreshAttemptsList = useCallback(
    async (
      fallbackSubmitted?: SubmittedAttemptResultClientDto
    ): Promise<AttemptsListClientDto | null> => {
      try {
        const response = await fetch(
          `/api/student/exams/${access.id}/attempts${classGroupQuery}`,
          { cache: "no-store" }
        );
        if (response.ok) {
          const data = (await response.json()) as AttemptsListClientDto;
          if (mountedRef.current) {
            setAttemptsList(data);
          }
          return data;
        }
      } catch {
        // Fallback below if network refresh fails after successful submit
      }

      if (fallbackSubmitted && mountedRef.current) {
        setAttemptsList((prev) => {
          const exists = prev.attempts.some(
            (item) => item.id === fallbackSubmitted.attempt.id
          );
          const summaryEntry = {
            id: fallbackSubmitted.attempt.id,
            examId: fallbackSubmitted.attempt.examId,
            classGroupId: fallbackSubmitted.attempt.classGroupId,
            status: fallbackSubmitted.attempt.status,
            startedAt: fallbackSubmitted.attempt.startedAt,
            mcqDeadlineAt: fallbackSubmitted.attempt.mcqDeadlineAt,
            essayDeadlineAt: fallbackSubmitted.attempt.essayDeadlineAt,
            mcqLockedAt: fallbackSubmitted.attempt.mcqLockedAt,
            submittedAt: fallbackSubmitted.attempt.submittedAt,
            autoScore: fallbackSubmitted.attempt.autoScore,
            essayScore: fallbackSubmitted.attempt.essayScore,
            totalScore: fallbackSubmitted.attempt.totalScore,
            teacherComment: fallbackSubmitted.attempt.teacherComment,
            autoComment: fallbackSubmitted.attempt.autoComment,
            tabSwitchCount: fallbackSubmitted.attempt.tabSwitchCount,
            createdAt: fallbackSubmitted.attempt.startedAt,
          };
          return {
            ...prev,
            activeAttempt: null,
            attemptsUsed: fallbackSubmitted.attemptProgress.attemptsUsed,
            remainingAttempts:
              fallbackSubmitted.attemptProgress.remainingAttempts,
            attempts: exists ? prev.attempts : [summaryEntry, ...prev.attempts],
          };
        });
      }
      return null;
    },
    [access.id, classGroupQuery]
  );

  const finalizeSubmitAttempt = useCallback(
    async (
      attemptId: string,
      answersPayload?: StudentAnswersPayload
    ): Promise<SubmittedAttemptResultClientDto | null> => {
      if (isSubmittingRef.current) {
        return null;
      }
      if (jitterTimerRef.current !== null) {
        window.clearTimeout(jitterTimerRef.current);
        jitterTimerRef.current = null;
      }
      isSubmittingRef.current = true;
      setIsSubmitting(true);
      setSubmitError(null);

      try {
        const response = await fetch(
          `/api/student/attempts/${attemptId}/submit`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            cache: "no-store",
            body: JSON.stringify(
              answersPayload !== undefined ? { answers: answersPayload } : {}
            ),
          }
        );

        if (!response.ok) {
          const err = await extractExamApiError(
            response,
            "Không thể nộp bài lúc này. Vui lòng thử lại."
          );
          if (mountedRef.current) {
            setSubmitError(err.message);
          }
          return null;
        }

        const result = (await response.json()) as SubmittedAttemptResultClientDto;
        if (!mountedRef.current) {
          return result;
        }

        if (jitterTimerRef.current !== null) {
          window.clearTimeout(jitterTimerRef.current);
          jitterTimerRef.current = null;
        }
        hydratedAttemptIdRef.current = null;
        essayMutationEpochRef.current = 0;
        essayPhotosRef.current = [];
        isUploadingEssayRef.current = false;
        setConfirmOpen(false);
        setIsAutoTransitioning(false);
        setAutoTransitionKind(null);
        setMcqDeadlinePassed(false);
        setActiveAttempt(null);
        setEssayPhotos([]);
        setIsUploadingEssay(false);
        setSubmittedResult(result);
        setAttemptSwitchError(null);
        syncAttemptUrlParam(null);
        await Promise.all([refreshAttemptsList(result), refreshExamAccess()]);
        return result;
      } catch {
        if (mountedRef.current) {
          setSubmitError(
            "Không thể kết nối máy chủ để nộp bài. Dữ liệu làm bài vẫn được lưu trên máy."
          );
        }
        return null;
      } finally {
        isSubmittingRef.current = false;
        if (mountedRef.current) {
          setIsSubmitting(false);
        }
      }
    },
    [refreshAttemptsList, refreshExamAccess, syncAttemptUrlParam]
  );

  const handleRestoreAnswers = useCallback((restored: StudentAnswersPayload) => {
    setAnswers(restored);
  }, []);

  const handleEssayPhotosChange = useCallback(
    (nextPhotos: EssayPhotoUrlClientDto[]) => {
      essayMutationEpochRef.current += 1;
      essayPhotosRef.current = nextPhotos;
      setEssayPhotos(nextPhotos);
      setActiveAttempt((prev) =>
        prev
          ? {
              ...prev,
              essayPhotoKeys: nextPhotos.map((item) => item.key),
              essayPhotoUrls: nextPhotos,
            }
          : null
      );
    },
    []
  );

  const handleEssayUploadingStateChange = useCallback((isMutating: boolean) => {
    isUploadingEssayRef.current = isMutating;
    setIsUploadingEssay(isMutating);
  }, []);

  const mergeServerAttemptWithEssayGuard = useCallback(
    (
      incoming: ExamAttemptSessionClientDto,
      epochAtRequestStart: number,
      forceHydrate = false
    ): ExamAttemptSessionClientDto => {
      const canApplyServerPhotos =
        forceHydrate ||
        shouldApplyServerEssayPhotosSnapshot({
          expectedAttemptId: hydratedAttemptIdRef.current,
          incomingAttemptId: incoming.id,
          epochAtRequestStart,
          currentEpoch: essayMutationEpochRef.current,
          isMutationInFlight: isUploadingEssayRef.current,
        });

      const resolvedPhotos = canApplyServerPhotos
        ? (incoming.essayPhotoUrls ?? [])
        : essayPhotosRef.current;

      if (canApplyServerPhotos) {
        essayPhotosRef.current = resolvedPhotos;
        setEssayPhotos(resolvedPhotos);
        return incoming;
      }

      return {
        ...incoming,
        essayPhotoKeys: resolvedPhotos.map((item) => item.key),
        essayPhotoUrls: resolvedPhotos,
      };
    },
    []
  );

  const activeAttemptId = activeAttempt?.id ?? null;
  const onMcqLockedHandlerRef = useRef<() => void>(() => {});

  const {
    syncState: draftSyncState,
    lastSyncedAt: draftLastSyncedAt,
    saveLocalDraft,
    flushDraftNow,
    clearLocalDraft,
    getDirtyAnswers,
  } = useTwoTierExamDraft({
    tenantSlug,
    attemptId: activeAttempt?.id ?? null,
    status: activeAttempt?.status ?? null,
    serverAnswers: activeAttempt?.answers ?? null,
    serverAnswersUpdatedAt: activeAttempt?.answersUpdatedAt ?? null,
    onRestoreAnswers: handleRestoreAnswers,
    onMcqLocked: () => onMcqLockedHandlerRef.current(),
  });

  const handleAutoSubmittedByTab = useCallback(
    (attemptId: string) => {
      if (
        !activeAttemptRef.current ||
        activeAttemptRef.current.id !== attemptId
      ) {
        return;
      }
      void (async () => {
        const submitted = await finalizeSubmitAttempt(attemptId, undefined);
        if (submitted) {
          clearLocalDraft(attemptId);
        }
      })();
    },
    [clearLocalDraft, finalizeSubmitAttempt]
  );

  const antiCheat = useAntiCheatMonitor({
    enabled: Boolean(activeAttempt) && activeAttempt?.mode === "TIMED_EXAM",
    attemptId: activeAttempt?.id ?? null,
    status: activeAttempt?.status ?? null,
    hasPart4:
      activeAttempt?.hasPart4 ?? access.questionsSchema.part4.length > 0,
    initialTabSwitchCount: activeAttempt?.tabSwitchCount ?? 0,
    maxTabSwitches:
      activeAttempt?.maxTabSwitches ?? attemptsList.maxTabSwitches,
    autoSubmitOnMaxTab:
      activeAttempt?.autoSubmitOnMaxTab ?? attemptsList.autoSubmitOnMaxTab,
    getDirtyAnswers,
    onAutoSubmitted: handleAutoSubmittedByTab,
  });

  // Execute Phase 1 -> Phase 2 lock or final submit after 0-8s jitter
  const executeDeadlineTransition = useCallback(
    async (
      attemptSnapshot: ExamAttemptSessionClientDto,
      phaseStatus: AttemptStatus
    ) => {
      if (
        !mountedRef.current ||
        isSubmittingRef.current ||
        isTransitioningRequestRef.current
      ) {
        return;
      }

      if (
        shouldUsePhase2LockTransition({
          status: phaseStatus,
          mcqDeadlinePassed: true,
          hasPart4: attemptSnapshot.hasPart4,
          essayUploadGraceMinutes: attemptSnapshot.essayUploadGraceMinutes,
        })
      ) {
        const epochAtLockStart = essayMutationEpochRef.current;

        const reconcileLockMcqFailure = async (
          fallbackErrorMessage: string
        ) => {
          const synced = await refreshAttemptsList();
          if (!mountedRef.current) {
            return;
          }
          if (
            synced?.activeAttempt &&
            synced.activeAttempt.id === attemptSnapshot.id &&
            synced.activeAttempt.status === "MCQ_LOCKED_UPLOADING_ESSAY"
          ) {
            const safeAttempt = mergeServerAttemptWithEssayGuard(
              synced.activeAttempt,
              epochAtLockStart
            );
            setIsAutoTransitioning(false);
            setAutoTransitionKind(null);
            setMcqDeadlinePassed(false);
            setSubmitError(null);
            setActiveAttempt(safeAttempt);
            setAnswers(safeAttempt.answers ?? answersRef.current);
            setShowMobilePdfInPhase2(false);
            return;
          }
          if (synced && !synced.activeAttempt) {
            setIsAutoTransitioning(false);
            setAutoTransitionKind(null);
            const submitted = await finalizeSubmitAttempt(
              attemptSnapshot.id,
              undefined
            );
            if (submitted) {
              clearLocalDraft(attemptSnapshot.id);
            }
            return;
          }
          setIsAutoTransitioning(false);
          setAutoTransitionKind(null);
          setMcqDeadlinePassed(true);
          setSubmitError(fallbackErrorMessage);
        };

        isTransitioningRequestRef.current = true;
        setConfirmOpen(false);
        setIsAutoTransitioning(true);
        setAutoTransitionKind("phase2_lock");
        setSubmitError(null);
        try {
          const response = await fetch(
            `/api/student/attempts/${attemptSnapshot.id}/lock-mcq`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              cache: "no-store",
              body: JSON.stringify({ answers: answersRef.current }),
            }
          );

          if (!response.ok) {
            const err = await extractExamApiError(
              response,
              "Không thể chuyển sang giai đoạn nộp Tự luận. Vui lòng bấm Thử khóa trắc nghiệm lại."
            );
            await reconcileLockMcqFailure(err.message);
            return;
          }

          const payload = (await response.json()) as ExamAttemptSessionClientDto & {
            submittedResult?: SubmittedAttemptResultClientDto;
          };

          if (!mountedRef.current) {
            return;
          }

          if (payload.submittedResult) {
            clearLocalDraft(attemptSnapshot.id);
            hydratedAttemptIdRef.current = null;
            essayMutationEpochRef.current = 0;
            essayPhotosRef.current = [];
            isUploadingEssayRef.current = false;
            setIsAutoTransitioning(false);
            setAutoTransitionKind(null);
            setMcqDeadlinePassed(false);
            setActiveAttempt(null);
            setEssayPhotos([]);
            setIsUploadingEssay(false);
            setSubmittedResult(payload.submittedResult);
            setAttemptSwitchError(null);
            syncAttemptUrlParam(null);
            await Promise.all([
              refreshAttemptsList(payload.submittedResult),
              refreshExamAccess(),
            ]);
            return;
          }

          const safeAttempt = mergeServerAttemptWithEssayGuard(
            payload,
            epochAtLockStart
          );
          if (safeAttempt.status === "MCQ_LOCKED_UPLOADING_ESSAY") {
            clearLocalDraft(attemptSnapshot.id);
          }
          setIsAutoTransitioning(false);
          setAutoTransitionKind(null);
          setMcqDeadlinePassed(false);
          setSubmitError(null);
          setActiveAttempt(safeAttempt);
          setAnswers(safeAttempt.answers ?? answersRef.current);
          setShowMobilePdfInPhase2(false);
          return;
        } catch {
          await reconcileLockMcqFailure(
            "Mất kết nối khi khóa phần Trắc nghiệm. Vui lòng thử khóa trắc nghiệm lại."
          );
          return;
        } finally {
          isTransitioningRequestRef.current = false;
        }
      }

      if (isAutoTransitioningRef.current) {
        setAutoTransitionKind("final_submit");
      }
      const submitted = await finalizeSubmitAttempt(
        attemptSnapshot.id,
        phaseStatus === "IN_PROGRESS" ? answersRef.current : undefined
      );
      if (submitted) {
        clearLocalDraft(attemptSnapshot.id);
      } else if (mountedRef.current) {
        setIsAutoTransitioning(false);
        setAutoTransitionKind(null);
        setMcqDeadlinePassed(true);
      }
    },
    [
      clearLocalDraft,
      finalizeSubmitAttempt,
      mergeServerAttemptWithEssayGuard,
      refreshAttemptsList,
      refreshExamAccess,
      syncAttemptUrlParam,
    ]
  );

  const handleMcqLockedFromSync = useCallback(() => {
    const epochAtSyncStart = essayMutationEpochRef.current;

    void (async () => {
      const latestList = await refreshAttemptsList();
      if (!mountedRef.current || !latestList) {
        return;
      }

      const action = resolveMcqLockedSyncAction({
        latestActiveAttempt: latestList.activeAttempt,
        previousAttemptId: activeAttemptId,
        isTransitioningOrSubmitting:
          isTransitioningRequestRef.current || isSubmittingRef.current,
      });

      if (action.kind === "apply_phase2_attempt") {
        const safeAttempt = mergeServerAttemptWithEssayGuard(
          action.attempt,
          epochAtSyncStart
        );
        setActiveAttempt(safeAttempt);
        setAnswers(safeAttempt.answers ?? {});
        setShowMobilePdfInPhase2(false);
        setMcqDeadlinePassed(false);
        setIsAutoTransitioning(false);
        setAutoTransitionKind(null);
        clearLocalDraft(safeAttempt.id);
        return;
      }

      if (action.kind === "trigger_deadline_transition") {
        const safeAttempt = mergeServerAttemptWithEssayGuard(
          action.attempt,
          epochAtSyncStart
        );
        setMcqDeadlinePassed(true);
        const kind = resolveAutoTransitionKind({
          status: "IN_PROGRESS",
          hasPart4: safeAttempt.hasPart4,
          essayUploadGraceMinutes: safeAttempt.essayUploadGraceMinutes,
        });
        setIsAutoTransitioning(true);
        setAutoTransitionKind(kind);
        await executeDeadlineTransition(safeAttempt, "IN_PROGRESS");
        return;
      }

      if (action.kind === "finalize_orphan_submit") {
        const submitted = await finalizeSubmitAttempt(
          action.attemptId,
          undefined
        );
        if (submitted) {
          clearLocalDraft(action.attemptId);
        }
      }
    })();
  }, [
    activeAttemptId,
    clearLocalDraft,
    executeDeadlineTransition,
    finalizeSubmitAttempt,
    mergeServerAttemptWithEssayGuard,
    refreshAttemptsList,
  ]);

  onMcqLockedHandlerRef.current = handleMcqLockedFromSync;

  const handleConfirmSubmit = useCallback(async () => {
    const current = activeAttemptRef.current;
    if (
      !current ||
      isAutoTransitioningRef.current ||
      isSubmittingRef.current ||
      isTransitioningRequestRef.current ||
      isUploadingEssayRef.current
    ) {
      return;
    }

    if (
      shouldUsePhase2LockTransition({
        status: current.status,
        mcqDeadlinePassed: mcqDeadlinePassedRef.current,
        hasPart4: current.hasPart4,
        essayUploadGraceMinutes: current.essayUploadGraceMinutes,
      })
    ) {
      setConfirmOpen(false);
      await executeDeadlineTransition(current, "IN_PROGRESS");
      return;
    }

    const answersToSend =
      current.status === "IN_PROGRESS" ? answersRef.current : undefined;
    const submitted = await finalizeSubmitAttempt(current.id, answersToSend);
    if (submitted) {
      clearLocalDraft(current.id);
    }
  }, [clearLocalDraft, executeDeadlineTransition, finalizeSubmitAttempt]);

  const activeAttemptStatus = activeAttempt?.status ?? null;
  const activeAttemptMode = activeAttempt?.mode ?? null;
  const activeDeadlineIso =
    activeAttemptMode === "TIMED_EXAM"
      ? activeAttemptStatus === "IN_PROGRESS"
        ? (activeAttempt?.mcqDeadlineAt ?? null)
        : activeAttemptStatus === "MCQ_LOCKED_UPLOADING_ESSAY"
          ? (activeAttempt?.essayDeadlineAt ?? null)
          : null
      : null;

  // 2-Phase Countdown Loop with 0-8s submit/lock jitter at 00:00
  useEffect(() => {
    if (
      !activeAttemptId ||
      !activeAttemptStatus ||
      activeAttemptMode !== "TIMED_EXAM" ||
      !activeDeadlineIso
    ) {
      setRemainingMs(null);
      return;
    }

    const deadlineMs = Date.parse(activeDeadlineIso);
    if (!Number.isFinite(deadlineMs)) {
      setRemainingMs(null);
      return;
    }

    const transitionKey = `${activeAttemptId}:${activeAttemptStatus}`;

    const triggerZeroTransition = () => {
      if (
        isSubmittingRef.current ||
        isTransitioningRequestRef.current ||
        autoTriggeredKeyRef.current === transitionKey
      ) {
        return;
      }
      autoTriggeredKeyRef.current = transitionKey;
      const snapshotForKind = activeAttemptRef.current;
      const transitionKind = resolveAutoTransitionKind({
        status: activeAttemptStatus,
        hasPart4: snapshotForKind?.hasPart4 ?? false,
        essayUploadGraceMinutes:
          snapshotForKind?.essayUploadGraceMinutes ?? 0,
      });
      setConfirmOpen(false);
      setMcqDeadlinePassed(true);
      setIsAutoTransitioning(true);
      setAutoTransitionKind(transitionKind);

      const jitterMs = Math.floor(Math.random() * 8_001);
      jitterTimerRef.current = window.setTimeout(() => {
        jitterTimerRef.current = null;
        const snapshot = activeAttemptRef.current;
        if (!snapshot || snapshot.id !== activeAttemptId) {
          return;
        }
        void executeDeadlineTransition(snapshot, activeAttemptStatus);
      }, jitterMs);
    };

    const tick = () => {
      const nextRemaining = Math.max(0, deadlineMs - Date.now());
      setRemainingMs(nextRemaining);
      if (nextRemaining <= 0) {
        triggerZeroTransition();
      }
    };

    tick();
    const intervalId = window.setInterval(tick, 500);

    return () => {
      window.clearInterval(intervalId);
      if (jitterTimerRef.current !== null) {
        window.clearTimeout(jitterTimerRef.current);
        jitterTimerRef.current = null;
        if (
          autoTriggeredKeyRef.current === transitionKey &&
          !isTransitioningRequestRef.current
        ) {
          autoTriggeredKeyRef.current = null;
        }
      }
    };
  }, [
    activeAttemptId,
    activeAttemptStatus,
    activeAttemptMode,
    activeDeadlineIso,
    executeDeadlineTransition,
  ]);

  // Modal Escape key handler
  useEffect(() => {
    if (!confirmOpen) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        event.key === "Escape" &&
        !isSubmittingRef.current &&
        !isAutoTransitioningRef.current
      ) {
        setConfirmOpen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [confirmOpen]);

  async function handleStartOrRetryExam() {
    if (isStartingRef.current) {
      return;
    }
    isStartingRef.current = true;
    setIsStarting(true);
    setStartError(null);
    const epochAtStart = essayMutationEpochRef.current;

    try {
      const response = await fetch(
        `/api/student/exams/${access.id}/attempts${classGroupQuery}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          cache: "no-store",
          body: JSON.stringify({ classGroupId }),
        }
      );

      if (!response.ok) {
        const err = await extractExamApiError(
          response,
          "Không thể mở lượt làm bài mới. Vui lòng thử lại."
        );
        if (mountedRef.current) {
          setStartError(err.message);
        }
        return;
      }

      const session = (await response.json()) as ExamAttemptSessionClientDto;
      if (!mountedRef.current) {
        return;
      }
      const isDifferentAttempt = hydratedAttemptIdRef.current !== session.id;
      if (isDifferentAttempt) {
        hydratedAttemptIdRef.current = session.id;
        essayMutationEpochRef.current = 0;
        isUploadingEssayRef.current = false;
        setIsUploadingEssay(false);
      }
      const safeSession = mergeServerAttemptWithEssayGuard(
        session,
        epochAtStart,
        isDifferentAttempt
      );

      autoTriggeredKeyRef.current = null;
      setMcqDeadlinePassed(false);
      setIsAutoTransitioning(false);
      setAutoTransitionKind(null);
      setSubmitError(null);
      setAttemptSwitchError(null);
      setSubmittedResult(null);
      syncAttemptUrlParam(null);
      setActiveAttempt(safeSession);
      setAnswers(safeSession.answers ?? {});
      setShowMobilePdfInPhase2(false);
    } catch {
      if (mountedRef.current) {
        setStartError("Không thể kết nối máy chủ để bắt đầu làm bài.");
      }
    } finally {
      isStartingRef.current = false;
      if (mountedRef.current) {
        setIsStarting(false);
      }
    }
  }

  function commitAnswerChange(next: StudentAnswersPayload) {
    answersRef.current = next;
    setAnswers(next);
    saveLocalDraft(next);
  }

  function handleChangePart1(questionNumber: number, choice: Part1Choice | null) {
    if (isMcqLocked) return;
    const prev = answersRef.current;
    const nextPart1 = { ...(prev.part1 ?? {}) };
    if (choice === null) {
      delete nextPart1[String(questionNumber)];
    } else {
      nextPart1[String(questionNumber)] = choice;
    }
    commitAnswerChange({ ...prev, part1: nextPart1 });
  }

  function handleChangePart2(
    questionNumber: number,
    subIndex: 0 | 1 | 2 | 3,
    value: boolean | null
  ) {
    if (isMcqLocked) return;
    const prev = answersRef.current;
    const key = String(questionNumber);
    const current = prev.part2?.[key] ?? [null, null, null, null];
    const updatedTuple: [
      boolean | null,
      boolean | null,
      boolean | null,
      boolean | null,
    ] = [current[0], current[1], current[2], current[3]];
    updatedTuple[subIndex] = value;

    commitAnswerChange({
      ...prev,
      part2: {
        ...(prev.part2 ?? {}),
        [key]: updatedTuple,
      },
    });
  }

  function handleChangePart3(questionNumber: number, value: string) {
    if (isMcqLocked) return;
    const prev = answersRef.current;
    const nextPart3 = { ...(prev.part3 ?? {}) };
    if (value === "") {
      delete nextPart3[String(questionNumber)];
    } else {
      nextPart3[String(questionNumber)] = value;
    }
    commitAnswerChange({ ...prev, part3: nextPart3 });
  }

  useEffect(() => {
    if (!isResizing) {
      return;
    }

    const handleMove = (moveEvent: PointerEvent) => {
      const container = splitContainerRef.current;
      if (!container) return;
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0) return;
      const pct = ((moveEvent.clientX - rect.left) / rect.width) * 100;
      setLeftPaneWidthPct(clampLeftPaneWidthPct(pct));
    };

    const handleUp = () => {
      setIsResizing(false);
    };

    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleUp);
    window.addEventListener("pointercancel", handleUp);

    return () => {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
      window.removeEventListener("pointercancel", handleUp);
    };
  }, [isResizing]);

  function handleSeparatorPointerDown(
    event: React.PointerEvent<HTMLDivElement>
  ) {
    event.preventDefault();
    setIsResizing(true);
  }

  function handleSeparatorKeyDown(
    event: React.KeyboardEvent<HTMLDivElement>
  ) {
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      setLeftPaneWidthPct((prev) => clampLeftPaneWidthPct(prev - 2));
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      setLeftPaneWidthPct((prev) => clampLeftPaneWidthPct(prev + 2));
    }
  }

  const objectiveProgress = useMemo(
    () => countAnsweredObjectiveQuestions(access.questionsSchema, answers),
    [access.questionsSchema, answers]
  );

  const isMcqLocked =
    !activeAttempt ||
    activeAttempt.status === "MCQ_LOCKED_UPLOADING_ESSAY" ||
    mcqDeadlinePassed ||
    isAutoTransitioning ||
    isSubmitting;

  const handleSelectAttempt = useCallback(
    async (targetAttemptId: string) => {
      if (loadingAttemptId !== null) {
        return;
      }
      setLoadingAttemptId(targetAttemptId);
      setAttemptSwitchError(null);

      try {
        const response = await fetch(`/api/student/attempts/${targetAttemptId}`, {
          cache: "no-store",
        });

        if (!response.ok) {
          const err = await extractExamApiError(
            response,
            "Không thể tải chi tiết lượt làm bài này. Vui lòng thử lại."
          );
          if (mountedRef.current) {
            setAttemptSwitchError(err.message);
          }
          return;
        }

        const data = (await response.json()) as
          | { kind: "SUBMITTED"; result: SubmittedAttemptResultClientDto }
          | { kind: "ACTIVE"; session: ExamAttemptSessionClientDto };

        if (!mountedRef.current) {
          return;
        }

        if (data.kind === "SUBMITTED") {
          setSubmittedResult(data.result);
          syncAttemptUrlParam(targetAttemptId);
        } else {
          setAttemptSwitchError("Lượt làm bài này hiện vẫn đang mở.");
        }
      } catch {
        if (mountedRef.current) {
          setAttemptSwitchError(
            "Không thể kết nối máy chủ để tải lượt làm bài. Vui lòng thử lại."
          );
        }
      } finally {
        if (mountedRef.current) {
          setLoadingAttemptId(null);
        }
      }
    },
    [loadingAttemptId, syncAttemptUrlParam]
  );

  const backHref = classGroupId
    ? `/student/classes/${classGroupId}`
    : "/student";
  const backLabel = classGroupId
    ? "Quay lại bài học"
    : "Quay lại lớp học của tôi";

  const handleExitExamRoom = useCallback(async () => {
    if (isExitingRef.current) {
      return;
    }
    isExitingRef.current = true;
    setIsExiting(true);

    try {
      if (activeAttemptRef.current?.status === "IN_PROGRESS") {
        await flushDraftNow();
      }
    } catch {
      // Best-effort server flush; localStorage still retains latest draft
    }

    router.push(backHref);
  }, [backHref, flushDraftNow, router]);

  const refreshActiveAttemptEssayPhotos = useCallback(async () => {
    const current = activeAttemptRef.current;
    if (!current || isUploadingEssayRef.current) {
      return;
    }
    const epochAtStart = essayMutationEpochRef.current;
    try {
      const response = await fetch(`/api/student/attempts/${current.id}`, {
        cache: "no-store",
      });
      if (!response.ok) {
        return;
      }
      const data = (await response.json()) as
        | { kind: "ACTIVE"; session: ExamAttemptSessionClientDto }
        | { kind: "SUBMITTED"; result: SubmittedAttemptResultClientDto };
      if (!mountedRef.current || data.kind !== "ACTIVE") {
        return;
      }
      const safeAttempt = mergeServerAttemptWithEssayGuard(
        data.session,
        epochAtStart
      );
      lastAssetRefreshAtRef.current = Date.now();
      setActiveAttempt((prev) =>
        prev && prev.id === safeAttempt.id
          ? {
              ...prev,
              essayPhotoKeys: safeAttempt.essayPhotoKeys,
              essayPhotoUrls: safeAttempt.essayPhotoUrls,
            }
          : prev
      );
    } catch {
      // Ignore non-fatal essay photo URL refresh failures
    }
  }, [mergeServerAttemptWithEssayGuard]);

  const refreshActiveRoomAssets = useCallback(async () => {
    await refreshExamAccess();
    if (
      activeAttemptRef.current &&
      essayPhotosRef.current.length > 0 &&
      !isUploadingEssayRef.current
    ) {
      await refreshActiveAttemptEssayPhotos();
    }
  }, [refreshActiveAttemptEssayPhotos, refreshExamAccess]);

  // Guarded RSC prop sync (preserves dirty local answers during IN_PROGRESS and in-flight essay mutations)
  useEffect(() => {
    if (prevInitialAccessRef.current === initialAccess) {
      return;
    }
    prevInitialAccessRef.current = initialAccess;
    lastAssetRefreshAtRef.current = Date.now();
    setAccess(initialAccess);
  }, [initialAccess]);

  useEffect(() => {
    if (prevInitialSubmittedResultRef.current === initialSubmittedResult) {
      return;
    }
    prevInitialSubmittedResultRef.current = initialSubmittedResult;
    setSubmittedResult(initialSubmittedResult);
  }, [initialSubmittedResult]);

  useEffect(() => {
    if (prevInitialAttemptsListRef.current === initialAttemptsList) {
      return;
    }
    prevInitialAttemptsListRef.current = initialAttemptsList;
    setAttemptsList(initialAttemptsList);

    const prevId = hydratedAttemptIdRef.current;
    const prevStatus = activeAttemptRef.current?.status ?? null;
    const reconciled = reconcileRscActiveAttemptSync({
      currentAttemptId: prevId,
      currentStatus: prevStatus,
      currentAnswers: answersRef.current,
      currentAnswersUpdatedAt: activeAttemptRef.current?.answersUpdatedAt ?? null,
      hasDirtyLocalAnswers: getDirtyAnswers() !== undefined,
      currentEssayPhotos: essayPhotosRef.current,
      essayMutationEpoch: essayMutationEpochRef.current,
      isEssayMutationInFlight: isUploadingEssayRef.current,
      incomingAttempt: initialAttemptsList.activeAttempt,
    });

    if (!reconciled.nextActiveAttempt) {
      if (reconciled.shouldResetHydration && prevId) {
        clearLocalDraft(prevId);
        hydratedAttemptIdRef.current = null;
      }
      if (reconciled.shouldClearEssayMutationState) {
        essayMutationEpochRef.current = 0;
        essayPhotosRef.current = [];
        isUploadingEssayRef.current = false;
        setIsUploadingEssay(false);
      }
      setActiveAttempt(null);
      setAnswers({});
      setEssayPhotos([]);
      setMcqDeadlinePassed(false);
      setIsAutoTransitioning(false);
      setAutoTransitionKind(null);
      return;
    }

    if (reconciled.shouldResetHydration) {
      hydratedAttemptIdRef.current = reconciled.nextActiveAttempt.id;
      autoTriggeredKeyRef.current = null;
      setMcqDeadlinePassed(false);
      setIsAutoTransitioning(false);
      setAutoTransitionKind(null);
    }
    if (reconciled.shouldClearEssayMutationState) {
      essayMutationEpochRef.current = 0;
      isUploadingEssayRef.current = false;
      setIsUploadingEssay(false);
    }
    if (
      prevStatus === "IN_PROGRESS" &&
      reconciled.nextActiveAttempt.status === "MCQ_LOCKED_UPLOADING_ESSAY"
    ) {
      clearLocalDraft(reconciled.nextActiveAttempt.id);
      setMcqDeadlinePassed(false);
      setIsAutoTransitioning(false);
      setAutoTransitionKind(null);
      setShowMobilePdfInPhase2(false);
    }
    essayPhotosRef.current = reconciled.nextEssayPhotos;
    setEssayPhotos(reconciled.nextEssayPhotos);
    answersRef.current = reconciled.nextAnswers;
    setAnswers(reconciled.nextAnswers);
    setActiveAttempt(reconciled.nextActiveAttempt);
    if (reconciled.shouldClearSubmittedResult) {
      setSubmittedResult(null);
    }
  }, [clearLocalDraft, getDirtyAnswers, initialAttemptsList]);

  // Proactive ~90m refresh for active exam PDF & essay photo presigned URLs while visible
  const hasActiveSignedAssets = Boolean(
    activeAttempt && (access.examPdfUrl || essayPhotos.length > 0)
  );
  useEffect(() => {
    if (!hasActiveSignedAssets) {
      return;
    }

    const maybeRefresh = () => {
      if (
        shouldProactivelyRefreshPresignedUrls({
          lastRefreshedAtMs: lastAssetRefreshAtRef.current,
          nowMs: Date.now(),
          visibilityState: document.visibilityState,
        })
      ) {
        void refreshActiveRoomAssets();
      }
    };

    const intervalId = window.setInterval(maybeRefresh, 60_000);
    document.addEventListener("visibilitychange", maybeRefresh);
    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener("visibilitychange", maybeRefresh);
    };
  }, [hasActiveSignedAssets, refreshActiveRoomAssets]);

  const lobbyExternalHandoffUrl = useMemo(() => {
    if (!lobbyPageHref) {
      return "";
    }
    return buildZaloExternalHandoffUrl(lobbyPageHref, {
      tenantSlug,
      isCookieTenant,
    });
  }, [lobbyPageHref, tenantSlug, isCookieTenant]);

  async function handleCopyLobbyLink() {
    const rawTarget = lobbyPageHref || window.location.href;
    const targetUrl = buildZaloExternalHandoffUrl(rawTarget, {
      tenantSlug,
      isCookieTenant,
    });
    try {
      if (!navigator.clipboard || typeof navigator.clipboard.writeText !== "function") {
        throw new Error("Clipboard unavailable");
      }
      await navigator.clipboard.writeText(targetUrl);
      setLobbyCopyError(null);
      setCopiedLobbyLink(true);
      if (lobbyCopyTimerRef.current !== null) {
        window.clearTimeout(lobbyCopyTimerRef.current);
      }
      lobbyCopyTimerRef.current = window.setTimeout(
        () => setCopiedLobbyLink(false),
        2000
      );
    } catch {
      setCopiedLobbyLink(false);
      setLobbyCopyError(
        "Trình duyệt không hỗ trợ sao chép tự động. Vui lòng chọn và sao chép đường dẫn bên dưới:"
      );
    }
  }

  if (!activeAttempt && submittedResult) {
    return (
      <ExamResultSummary
        access={access}
        submittedResult={submittedResult}
        attemptsList={attemptsList}
        classGroupId={classGroupId}
        tenantSlug={tenantSlug}
        isCookieTenant={isCookieTenant}
        isStartingRetry={isStarting}
        retryError={startError}
        loadingAttemptId={loadingAttemptId}
        attemptSwitchError={attemptSwitchError}
        onSelectAttempt={(attemptId) => void handleSelectAttempt(attemptId)}
        onRetry={handleStartOrRetryExam}
      />
    );
  }

  if (!activeAttempt) {
    const canStart =
      access.availability === "OPEN" && attemptsList.remainingAttempts > 0;
    const totalQuestions =
      access.questionsSchema.part1.length +
      access.questionsSchema.part2.length +
      access.questionsSchema.part3.length +
      access.questionsSchema.part4.length;

    return (
      <div className="space-y-5">
        <Link
          href={backHref}
          className="inline-flex min-h-[44px] items-center gap-2 text-sm font-medium text-[#52525B] transition-colors duration-150 hover:text-[#18181B] sm:min-h-[36px]"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>{backLabel}</span>
        </Link>

        <section className="wdh-card overflow-hidden">
          <div className="space-y-2 border-b border-[#E2E8F0] px-5 py-5 sm:px-6">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-bold tracking-[-0.025em] text-[#0F172A] sm:text-2xl">
                {access.title}
              </h1>
              <span
                className={`inline-flex items-center rounded-md border px-2.5 py-0.5 text-xs font-semibold ${
                  access.mode === "TIMED_EXAM"
                    ? "border-[#FCD34D] bg-[#FFFBEB] text-[#B45309]"
                    : "border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8]"
                }`}
              >
                {access.mode === "TIMED_EXAM"
                  ? "Kiểm tra có giờ"
                  : "Luyện tập"}
              </span>
              <span
                className={`inline-flex items-center rounded-md border px-2.5 py-0.5 text-xs font-semibold ${
                  access.availability === "OPEN"
                    ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]"
                    : access.availability === "BEFORE_OPEN"
                      ? "border-[#FCD34D] bg-[#FFFBEB] text-[#B45309]"
                      : "border-[#CBD5E1] bg-[#F1F5F9] text-[#475569]"
                }`}
              >
                {access.availability === "OPEN"
                  ? "Đang mở"
                  : access.availability === "BEFORE_OPEN"
                    ? "Chưa mở"
                    : "Đã đóng"}
              </span>
            </div>

            <p className="text-sm text-[#475569]">
              {REVEAL_RULE_LABELS[attemptsList.solutionRevealRule]}
            </p>
          </div>

          <div className="grid grid-cols-2 divide-x divide-y divide-[#E2E8F0] border-b border-[#E2E8F0] bg-[#F8FAFC] sm:grid-cols-4 sm:divide-y-0">
            <div className="px-5 py-3.5">
              <p className="text-xs font-medium text-[#475569]">Thời lượng</p>
              <p className="tabular-nums mt-0.5 text-base font-bold text-[#0F172A]">
                {access.mode === "TIMED_EXAM"
                  ? `${access.durationMinutes} phút`
                  : "Không giới hạn"}
              </p>
            </div>
            <div className="px-5 py-3.5">
              <p className="text-xs font-medium text-[#475569]">Cấu trúc đề</p>
              <p className="tabular-nums mt-0.5 text-base font-bold text-[#0F172A]">
                {totalQuestions} câu
              </p>
            </div>
            <div className="px-5 py-3.5">
              <p className="text-xs font-medium text-[#475569]">Thang điểm</p>
              <p className="tabular-nums mt-0.5 text-base font-bold text-[#1D4ED8]">
                {formatExamScore(access.totalMaxScore)} điểm
              </p>
            </div>
            <div className="px-5 py-3.5">
              <p className="text-xs font-medium text-[#475569]">Lượt làm bài</p>
              <p className="tabular-nums mt-0.5 text-base font-bold text-[#0F172A]">
                {attemptsList.attemptsUsed}/{attemptsList.maxAttempts} lượt
              </p>
            </div>
          </div>

          <div className="space-y-4 px-5 py-5 sm:px-6">
            <div className="space-y-2 text-sm text-[#52525B]">
              <div className="flex items-start gap-2">
                <ClipboardList className="mt-0.5 h-4 w-4 shrink-0 text-[#1D4ED8]" />
                <p className="tabular-nums">
                  Phần I: {access.questionsSchema.part1.length} câu · Phần II:{" "}
                  {access.questionsSchema.part2.length} câu · Phần III:{" "}
                  {access.questionsSchema.part3.length} câu · Phần IV:{" "}
                  {access.questionsSchema.part4.length} câu
                </p>
              </div>

              {access.mode === "TIMED_EXAM" &&
              access.questionsSchema.part4.length > 0 &&
              access.essayUploadGraceMinutes > 0 ? (
                <div className="flex items-start gap-2">
                  <Clock className="mt-0.5 h-4 w-4 shrink-0 text-[#B45309]" />
                  <p>
                    Khi hết giờ làm bài, hệ thống tự khóa Phần I–III và cộng thêm{" "}
                    <span className="tabular-nums font-semibold text-[#18181B]">
                      {access.essayUploadGraceMinutes} phút
                    </span>{" "}
                    để hoàn tất Phần IV Tự luận.
                  </p>
                </div>
              ) : null}

              {access.mode === "TIMED_EXAM" &&
              attemptsList.maxTabSwitches > 0 ? (
                <div className="flex items-start gap-2">
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[#B45309]" />
                  <p>
                    Hạn chế rời khỏi màn hình thi (tối đa{" "}
                    <span className="tabular-nums font-semibold text-[#18181B]">
                      {attemptsList.maxTabSwitches} lần
                    </span>
                    {attemptsList.autoSubmitOnMaxTab
                      ? ", vượt quá sẽ tự động nộp bài"
                      : ""}
                    ). Bài làm được tự động lưu nháp trên máy và đồng bộ mỗi 45 giây.
                  </p>
                </div>
              ) : null}
            </div>

            {isZaloWebView ? (
              <div className="space-y-2 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-3.5 py-3 text-xs font-medium text-[#92400E]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    {access.mode === "TIMED_EXAM"
                      ? "Đang mở bằng Zalo? Hãy chuyển sang Safari / Chrome trước khi bấm Bắt đầu làm bài để tránh bị tính chuyển tab khi rời màn hình thi."
                      : "Đang mở bằng Zalo? Mở bằng Safari / Chrome để hiển thị đề PDF ổn định hơn."}
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    <a
                      href={lobbyExternalHandoffUrl || "#"}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[#F59E0B]/40 bg-white px-3 py-1.5 text-xs font-semibold text-[#92400E] transition-colors hover:bg-[#FEF3C7] sm:min-h-[36px]"
                    >
                      <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                      <span>Mở bằng Safari / Chrome</span>
                    </a>
                    <button
                      type="button"
                      onClick={() => void handleCopyLobbyLink()}
                      className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#F59E0B]/40 bg-white px-3 py-1.5 text-xs font-semibold text-[#92400E] transition-colors hover:bg-[#FEF3C7] sm:min-h-[36px]"
                    >
                      {copiedLobbyLink ? (
                        <>
                          <Check className="h-3.5 w-3.5 shrink-0 text-[#047857]" />
                          <span>Đã sao chép</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5 shrink-0" />
                          <span>Sao chép link</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
                {lobbyCopyError ? (
                  <div
                    role="status"
                    className="space-y-1.5 rounded-lg border border-[#F59E0B]/30 bg-white p-2.5 text-xs text-[#92400E]"
                  >
                    <p>{lobbyCopyError}</p>
                    <input
                      type="text"
                      readOnly
                      value={lobbyExternalHandoffUrl || lobbyPageHref}
                      aria-label="Đường dẫn phòng thi để sao chép thủ công"
                      onFocus={(event) => event.currentTarget.select()}
                      onClick={(event) => event.currentTarget.select()}
                      className="w-full select-all rounded-md border border-[#D5DDE8] bg-[#F8FAFC] px-2.5 py-1.5 font-mono text-xs text-[#18181B]"
                    />
                  </div>
                ) : null}
              </div>
            ) : null}

            {startError ? (
              <div
                role="alert"
                className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-sm text-[#B91C1C]"
              >
                {startError}
              </div>
            ) : null}

            {canStart ? (
              <button
                type="button"
                disabled={isStarting}
                onClick={handleStartOrRetryExam}
                className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-[#1D4ED8] px-5 py-2.5 text-sm font-semibold text-white transition-colors duration-150 hover:bg-[#1E40AF] disabled:opacity-60 sm:w-auto"
              >
                {isStarting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <ArrowRight className="h-4 w-4" />
                )}
                <span>
                  {isStarting ? "Đang mở phòng thi..." : "Bắt đầu làm bài"}
                </span>
              </button>
            ) : (
              <div className="flex items-start gap-2.5 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-4 py-3 text-sm font-medium text-[#B45309]">
                <Lock className="mt-0.5 h-4 w-4 shrink-0" />
                <p>
                  {access.availability === "BEFORE_OPEN"
                    ? access.openAt
                      ? `Đề thi sẽ mở vào lúc ${formatViDateTime(access.openAt)}.`
                      : "Đề thi hiện chưa mở."
                    : access.availability === "CLOSED"
                      ? access.closeAt
                        ? `Đề thi đã đóng lúc ${formatViDateTime(access.closeAt)}.`
                        : "Đề thi đã hết thời gian làm bài."
                      : "Bạn đã sử dụng hết số lượt làm bài cho phép."}
                </p>
              </div>
            )}
          </div>
        </section>
      </div>
    );
  }

  const unansweredCount = Math.max(
    0,
    objectiveProgress.total - objectiveProgress.answered
  );
  const isPhase2Essay = activeAttempt.status === "MCQ_LOCKED_UPLOADING_ESSAY";
  const shouldRetryLockMcq = shouldUsePhase2LockTransition({
    status: activeAttempt.status,
    mcqDeadlinePassed,
    hasPart4: activeAttempt.hasPart4,
    essayUploadGraceMinutes: activeAttempt.essayUploadGraceMinutes,
  });
  const canManualLockMcq = shouldEnableManualPhase2Lock({
    status: activeAttempt.status,
    mode: activeAttempt.mode,
    hasPart4: activeAttempt.hasPart4,
    essayUploadGraceMinutes: activeAttempt.essayUploadGraceMinutes,
    shouldRetryLockMcq,
  });

  const handlePrimarySubmitTrigger = () => {
    if (isSubmitting || isAutoTransitioning) {
      return;
    }
    if (shouldRetryLockMcq) {
      void executeDeadlineTransition(activeAttempt, "IN_PROGRESS");
      return;
    }
    setConfirmAction("submit");
    setConfirmOpen(true);
  };

  const handleRequestManualLockMcq = () => {
    if (!canManualLockMcq || isSubmitting || isAutoTransitioning) {
      return;
    }
    setConfirmAction("lock_mcq");
    setConfirmOpen(true);
  };

  return (
    <div className="space-y-4 overscroll-y-contain pb-24 scroll-pb-24 lg:pb-0 lg:scroll-pb-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            disabled={isExiting}
            onClick={() => void handleExitExamRoom()}
            className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-lg border border-[#D5DDE8] bg-white px-3 py-1.5 text-xs font-medium text-[#52525B] transition-colors hover:text-[#18181B] disabled:opacity-60 lg:min-h-[36px]"
          >
            {isExiting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <ArrowLeft className="h-3.5 w-3.5" />
            )}
            <span>{isExiting ? "Đang lưu..." : "Thoát"}</span>
          </button>
          <h1 className="truncate text-base font-semibold tracking-[-0.01em] text-[#18181B] sm:text-lg">
            {access.title}
          </h1>
        </div>
      </div>

      <ExamTimerBar
        mode={activeAttempt.mode}
        status={activeAttempt.status}
        remainingMs={remainingMs}
        draftSyncState={draftSyncState}
        lastSyncedAt={draftLastSyncedAt}
        tabSwitchCount={antiCheat.tabSwitchCount}
        maxTabSwitches={activeAttempt.maxTabSwitches}
        autoSubmitOnMaxTab={activeAttempt.autoSubmitOnMaxTab}
        answeredCount={objectiveProgress.answered}
        totalObjectiveCount={objectiveProgress.total}
        isSubmitting={isSubmitting}
        isAutoTransitioning={isAutoTransitioning}
        autoTransitionKind={autoTransitionKind}
        isRetryLockMcq={shouldRetryLockMcq}
        canManualLockMcq={canManualLockMcq}
        onRequestManualLockMcq={handleRequestManualLockMcq}
        onRequestSubmit={handlePrimarySubmitTrigger}
      />

      {antiCheat.lastWarning ? (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-4 py-2.5 text-xs font-medium text-[#B45309] sm:text-sm"
        >
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>{antiCheat.lastWarning}</span>
          </div>
          <button
            type="button"
            onClick={antiCheat.dismissWarning}
            aria-label="Đóng cảnh báo chuyển tab"
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md text-[#B45309] hover:bg-[#FEF3C7] sm:min-h-[36px] sm:min-w-[36px]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      ) : null}

      {submitError ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-sm text-[#B91C1C]"
        >
          <span>{submitError}</span>
          <button
            type="button"
            disabled={
              isSubmitting ||
              isAutoTransitioning ||
              (!shouldRetryLockMcq && isUploadingEssay)
            }
            onClick={() => {
              if (shouldRetryLockMcq) {
                void executeDeadlineTransition(activeAttempt, "IN_PROGRESS");
              } else {
                void handleConfirmSubmit();
              }
            }}
            className="min-h-[44px] shrink-0 rounded-lg bg-[#B91C1C] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#991B1B] disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-[36px]"
          >
            {shouldRetryLockMcq
              ? isAutoTransitioning
                ? "Đang chuyển pha..."
                : "Thử khóa trắc nghiệm lại"
              : isUploadingEssay
                ? "Đang tải ảnh..."
                : isSubmitting
                  ? "Đang nộp..."
                  : "Thử nộp lại"}
          </button>
        </div>
      ) : null}

      <div
        ref={splitContainerRef}
        style={
          {
            "--exam-left-width": `${leftPaneWidthPct}%`,
          } as React.CSSProperties
        }
        className="flex flex-col gap-4 lg:flex-row lg:items-start lg:gap-0"
      >
        <div
          className={`w-full lg:w-[var(--exam-left-width)] lg:shrink-0 ${
            isPhase2Essay ? "order-2 lg:order-1" : ""
          }`}
        >
          {isPhase2Essay ? (
            <div className="mb-3 lg:hidden">
              <button
                type="button"
                onClick={() => setShowMobilePdfInPhase2((prev) => !prev)}
                aria-expanded={showMobilePdfInPhase2}
                className="flex min-h-[48px] w-full items-center justify-between gap-2 rounded-xl border border-[#D5DDE8] bg-white px-4 py-2.5 text-sm font-semibold text-[#18181B] transition-colors hover:bg-[#F1F5F9]"
              >
                <span className="flex items-center gap-2">
                  <FileText className="h-4 w-4 text-[#1D4ED8]" />
                  <span>
                    {showMobilePdfInPhase2
                      ? "Thu gọn đề thi"
                      : "Xem lại đề thi (Phần IV)"}
                  </span>
                </span>
                {showMobilePdfInPhase2 ? (
                  <ChevronUp className="h-4 w-4 text-[#52525B]" />
                ) : (
                  <ChevronDown className="h-4 w-4 text-[#52525B]" />
                )}
              </button>
            </div>
          ) : null}

          <div
            className={
              isPhase2Essay && !showMobilePdfInPhase2
                ? "hidden lg:block"
                : "block"
            }
          >
            <ExamPdfViewerPane
              title={access.title}
              examPdfUrl={access.examPdfUrl}
              availability={access.availability}
              openAt={access.openAt}
              isResizing={isResizing}
              tenantSlug={tenantSlug}
              isCookieTenant={isCookieTenant}
              isActiveTimedExam={activeAttempt.mode === "TIMED_EXAM"}
              isRefreshingAsset={isRefreshingExamAsset}
              onRefreshExamAsset={refreshExamAccess}
            />
          </div>
        </div>

        <div
          role="separator"
          tabIndex={0}
          aria-orientation="vertical"
          aria-label="Điều chỉnh tỷ lệ chiều rộng khung đề thi và phiếu trả lời"
          aria-valuemin={35}
          aria-valuemax={70}
          aria-valuenow={Math.round(leftPaneWidthPct)}
          onPointerDown={handleSeparatorPointerDown}
          onKeyDown={handleSeparatorKeyDown}
          className={`hidden lg:flex lg:w-3 lg:shrink-0 lg:cursor-col-resize lg:select-none lg:items-center lg:justify-center lg:self-stretch lg:rounded-md lg:text-[#52525B] hover:lg:bg-[#D5DDE8]/70 focus-visible:outline-2 focus-visible:outline-[#1D4ED8] ${
            isPhase2Essay ? "lg:order-2" : ""
          }`}
        >
          <GripVertical className="h-4 w-4" />
        </div>

        <div
          className={`w-full min-w-0 lg:flex-1 ${
            isPhase2Essay ? "order-1 lg:order-3" : ""
          }`}
        >
          <AnswerSheetPane
            questionsSchema={access.questionsSchema}
            answers={answers}
            isMcqLocked={isMcqLocked}
            onChangePart1={handleChangePart1}
            onChangePart2={handleChangePart2}
            onChangePart3={handleChangePart3}
            part4Slot={
              activeAttempt.hasPart4 &&
              (activeAttempt.status === "IN_PROGRESS" ||
                activeAttempt.status === "MCQ_LOCKED_UPLOADING_ESSAY") ? (
                <EssayPhotoUploader
                  attemptId={activeAttempt.id}
                  status={activeAttempt.status}
                  mode={activeAttempt.mode}
                  hasPhase2Grace={
                    activeAttempt.mode === "TIMED_EXAM" &&
                    activeAttempt.essayUploadGraceMinutes > 0
                  }
                  photos={essayPhotos}
                  isSubmitting={isSubmitting}
                  isAutoTransitioning={isAutoTransitioning}
                  autoTransitionKind={autoTransitionKind}
                  remainingMs={remainingMs}
                  canManualLockMcq={canManualLockMcq}
                  onRequestManualLockMcq={handleRequestManualLockMcq}
                  onPhotosChange={handleEssayPhotosChange}
                  onRefreshPhotoUrls={refreshActiveAttemptEssayPhotos}
                  onBeginCameraExemption={antiCheat.beginCameraExemption}
                  onEndCameraExemption={antiCheat.endCameraExemption}
                  onUploadingStateChange={handleEssayUploadingStateChange}
                  onRequestSubmit={handlePrimarySubmitTrigger}
                />
              ) : undefined
            }
          />
        </div>
      </div>

      {/* Sticky mobile bottom progress & submit bar */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-[#D5DDE8] bg-white/95 px-4 pt-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur-sm lg:hidden">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="tabular-nums text-sm font-semibold text-[#18181B]">
              {isPhase2Essay
                ? `Đã tải ${essayPhotos.length}/${MAX_ESSAY_PHOTOS} ảnh tự luận`
                : `Đã làm ${objectiveProgress.answered}/${objectiveProgress.total} câu`}
            </p>
            {activeAttempt.mode === "TIMED_EXAM" && remainingMs !== null ? (
              <p
                className={`tabular-nums font-sans text-xs font-semibold ${
                  remainingMs <= 60_000
                    ? "text-[#B91C1C]"
                    : remainingMs <= 5 * 60_000
                      ? "text-[#B45309]"
                      : "text-[#52525B]"
                }`}
              >
                {isPhase2Essay ? "Tự luận còn " : "Còn "}
                {formatCountdownMs(remainingMs)}
                {isUploadingEssay ? " · Đang tải ảnh..." : ""}
              </p>
            ) : (
              <p className="text-xs text-[#52525B]">
                {isUploadingEssay ? "Đang tải ảnh tự luận..." : "Luyện tập tự do"}
              </p>
            )}
          </div>

          <button
            type="button"
            disabled={isSubmitting || isAutoTransitioning}
            onClick={handlePrimarySubmitTrigger}
            className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-lg bg-[#1D4ED8] px-4 py-2 text-sm font-semibold text-white transition-colors duration-150 hover:bg-[#1E40AF] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isSubmitting || isAutoTransitioning ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Send className="h-4 w-4" />
            )}
            <span>
              {resolveExamSubmitButtonLabel({
                isAutoTransitioning,
                autoTransitionKind,
                isSubmitting,
                shouldRetryLockMcq,
                isPhase2Essay,
                variant: "mobile",
              })}
            </span>
          </button>
        </div>
      </div>

      {/* Confirmation dialog for manual submission or early Phase-2 MCQ lock */}
      {confirmOpen ? (
        <div
          className="wdh-modal-backdrop fixed inset-0 z-50 flex items-end justify-center p-4 sm:items-center"
          onClick={() => {
            if (!isSubmitting && !isAutoTransitioning) setConfirmOpen(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="submit-confirm-title"
            className="wdh-modal-shell w-full max-w-lg overflow-hidden"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="border-b border-[#E2E8F0] px-5 py-4">
              <h2
                id="submit-confirm-title"
                className="text-base font-bold tracking-[-0.015em] text-[#0F172A] sm:text-lg"
              >
                {confirmAction === "lock_mcq"
                  ? "Khóa Trắc nghiệm & Chuyển sang chụp Tự luận?"
                  : isPhase2Essay
                    ? "Hoàn tất nộp bài thi?"
                    : "Xác nhận nộp bài thi?"}
              </h2>
            </div>

            <div className="space-y-3 px-5 py-4 text-sm text-[#475569]">
              {confirmAction === "lock_mcq" ? (
                <>
                  <p className="tabular-nums">
                    Bạn đã hoàn thành{" "}
                    <span className="font-bold text-[#0F172A]">
                      {objectiveProgress.answered}/{objectiveProgress.total}
                    </span>{" "}
                    câu Trắc nghiệm.
                  </p>
                  <div className="flex items-start gap-2.5 rounded-xl border border-[#FCD34D] bg-[#FFFBEB] px-3.5 py-3 text-xs font-medium leading-relaxed text-[#92400E]">
                    <Lock className="mt-0.5 h-4 w-4 shrink-0" />
                    <p>
                      Sau khi khóa, đáp án Phần I–III sẽ được chốt &amp; chấm ngay và không thể chỉnh sửa nữa. Bạn sẽ chuyển sang pha chụp ảnh Tự luận (được cộng {activeAttempt.essayUploadGraceMinutes} phút bù giờ, miễn trừ cảnh báo chuyển tab khi dùng camera).
                    </p>
                  </div>
                </>
              ) : (
                <>
                  {isUploadingEssay ? (
                    <div
                      role="alert"
                      className="flex items-start gap-2.5 rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-3 text-xs font-medium text-[#B91C1C]"
                    >
                      <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin" />
                      <p>
                        Ảnh bài làm Tự luận đang được tải lên máy chủ. Vui lòng đợi quá trình tải hoàn tất trước khi xác nhận nộp bài.
                      </p>
                    </div>
                  ) : null}

                  {isPhase2Essay ? (
                    <>
                      <p className="tabular-nums">
                        Phần Trắc nghiệm đã được khóa và chấm. Bạn đã đính kèm{" "}
                        <span className="font-bold text-[#0F172A]">
                          {essayPhotos.length}/{MAX_ESSAY_PHOTOS}
                        </span>{" "}
                        ảnh bài làm Tự luận.
                      </p>
                      {essayPhotos.length === 0 ? (
                        <div className="flex items-start gap-2.5 rounded-xl border border-[#FCD34D] bg-[#FFFBEB] px-3.5 py-3 text-xs font-medium leading-relaxed text-[#92400E]">
                          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                          <p>
                            Bạn chưa đính kèm ảnh bài làm Tự luận nào. Sau khi nộp, bạn không thể tải bổ sung ảnh cho lượt làm bài này.
                          </p>
                        </div>
                      ) : (
                        <p>
                          Bạn chắc chắn muốn kết thúc lượt thi và nộp bài ngay bây giờ?
                        </p>
                      )}
                    </>
                  ) : (
                    <>
                      <p className="tabular-nums">
                        Bạn đã hoàn thành{" "}
                        <span className="font-bold text-[#0F172A]">
                          {objectiveProgress.answered}/{objectiveProgress.total}
                        </span>{" "}
                        câu Trắc nghiệm
                        {activeAttempt.hasPart4 ? (
                          <>
                            {" · "}
                            <span className="font-bold text-[#0F172A]">
                              {essayPhotos.length}/{MAX_ESSAY_PHOTOS}
                            </span>{" "}
                            ảnh Tự luận
                          </>
                        ) : null}
                        .
                      </p>
                      {unansweredCount > 0 ? (
                        <div className="flex items-start gap-2.5 rounded-xl border border-[#FCD34D] bg-[#FFFBEB] px-3.5 py-3 text-xs font-medium leading-relaxed text-[#92400E]">
                          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                          <p className="tabular-nums">
                            Còn {unansweredCount} câu chưa chọn đáp án (hoặc chưa chọn đủ 4 ý Đúng/Sai). Sau khi nộp, bạn không thể sửa lại lượt làm bài này.
                          </p>
                        </div>
                      ) : activeAttempt.hasPart4 && essayPhotos.length === 0 ? (
                        <div className="flex items-start gap-2.5 rounded-xl border border-[#FCD34D] bg-[#FFFBEB] px-3.5 py-3 text-xs font-medium leading-relaxed text-[#92400E]">
                          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                          <p>
                            Đề thi có Phần IV Tự luận nhưng bạn chưa tải ảnh bài làm nào. Nếu nộp ngay, phần Tự luận sẽ không có ảnh đính kèm.
                          </p>
                        </div>
                      ) : (
                        <p>
                          Sau khi nộp bài, kết quả Trắc nghiệm sẽ được chấm ngay.
                        </p>
                      )}

                      {/* Separated secondary option when Part IV phase-2 lock is available — avoids 3-button footer staircase */}
                      {canManualLockMcq ? (
                        <div className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB]/60 p-3">
                          <p className="text-xs text-[#78350F]">
                            Muốn chụp ảnh Phần IV Tự luận mà không bị trừ chuyển tab?
                          </p>
                          <button
                            type="button"
                            disabled={isSubmitting || isAutoTransitioning}
                            onClick={() => {
                              setConfirmOpen(false);
                              void executeDeadlineTransition(
                                activeAttempt,
                                "IN_PROGRESS"
                              );
                            }}
                            className="mt-2 inline-flex min-h-[44px] w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-[#F59E0B] bg-white px-3.5 py-2 text-xs font-semibold text-[#92400E] transition-colors hover:bg-[#FEF3C7] disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-[36px]"
                          >
                            <Lock className="h-3.5 w-3.5 shrink-0" />
                            <span>Khóa Trắc nghiệm &amp; Chuyển sang chụp Tự luận</span>
                          </button>
                        </div>
                      ) : null}
                    </>
                  )}
                </>
              )}
            </div>

            {/* Clean 2-button sticky footer — zero vertical staircase */}
            <div className="flex flex-col-reverse gap-2 border-t border-[#E2E8F0] bg-[#F8FAFC] px-5 py-3.5 sm:flex-row sm:items-center sm:justify-end">
              <button
                type="button"
                disabled={isSubmitting || isAutoTransitioning}
                onClick={() => setConfirmOpen(false)}
                className="min-h-[44px] cursor-pointer rounded-lg border border-[#CBD5E1] bg-white px-4 py-2 text-sm font-semibold text-[#334155] transition-colors hover:bg-[#F1F5F9] disabled:opacity-60 sm:min-h-[38px]"
              >
                Tiếp tục làm bài
              </button>

              {confirmAction === "lock_mcq" ? (
                <button
                  type="button"
                  disabled={isSubmitting || isAutoTransitioning}
                  onClick={() => {
                    setConfirmOpen(false);
                    void executeDeadlineTransition(activeAttempt, "IN_PROGRESS");
                  }}
                  className="inline-flex min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-lg bg-[#B45309] px-4 py-2 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-[#92400E] disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-[38px]"
                >
                  <Lock className="h-4 w-4 shrink-0" />
                  <span>Khóa Trắc nghiệm &amp; Chuyển sang chụp Tự luận</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={
                    isSubmitting || isAutoTransitioning || isUploadingEssay
                  }
                  onClick={() => void handleConfirmSubmit()}
                  className="inline-flex min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-lg bg-[#1D4ED8] px-5 py-2 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-[#1E40AF] disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-[38px]"
                >
                  {isSubmitting || isAutoTransitioning ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Send className="h-4 w-4" />
                  )}
                  <span>
                    {resolveExamSubmitButtonLabel({
                      isAutoTransitioning,
                      autoTransitionKind,
                      isSubmitting,
                      isPhase2Essay,
                      isUploadingEssay,
                      variant: "dialog",
                    })}
                  </span>
                </button>
              )}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
