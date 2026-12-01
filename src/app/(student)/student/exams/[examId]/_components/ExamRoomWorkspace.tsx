"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import type { AttemptStatus } from "@prisma/client";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  Clock,
  FileText,
  GripVertical,
  Loader2,
  Lock,
  Send,
  ShieldAlert,
  X,
} from "lucide-react";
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
  DEFAULT_LEFT_PANE_WIDTH_PCT,
  type EssayPhotoUrlClientDto,
  type ExamAttemptSessionClientDto,
  type StudentExamSafeAccessClientDto,
  type SubmittedAttemptResultClientDto,
  clampLeftPaneWidthPct,
  countAnsweredObjectiveQuestions,
  extractExamApiError,
  formatCountdownMs,
  formatExamScore,
  formatViDateTime,
  shouldApplyServerEssayPhotosSnapshot,
  shouldUsePhase2LockTransition,
} from "@/app/(student)/student/exams/[examId]/_components/types";
import { useAntiCheatMonitor } from "@/app/(student)/student/exams/[examId]/_hooks/useAntiCheatMonitor";
import { useTwoTierExamDraft } from "@/app/(student)/student/exams/[examId]/_hooks/useTwoTierExamDraft";

interface ExamRoomWorkspaceProps {
  tenantSlug: string;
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
  classGroupId,
  initialAccess,
  initialAttemptsList,
  initialSubmittedResult,
}: ExamRoomWorkspaceProps) {
  const [access] = useState<StudentExamSafeAccessClientDto>(initialAccess);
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

  const [isAutoTransitioning, setIsAutoTransitioning] = useState(false);
  const [mcqDeadlinePassed, setMcqDeadlinePassed] = useState(false);
  const [remainingMs, setRemainingMs] = useState<number | null>(null);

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
  const activeAttemptRef = useRef(activeAttempt);
  activeAttemptRef.current = activeAttempt;
  const isAutoTransitioningRef = useRef(isAutoTransitioning);
  isAutoTransitioningRef.current = isAutoTransitioning;
  const mcqDeadlinePassedRef = useRef(mcqDeadlinePassed);
  mcqDeadlinePassedRef.current = mcqDeadlinePassed;
  const autoTriggeredKeyRef = useRef<string | null>(null);
  const jitterTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (jitterTimerRef.current !== null) {
        window.clearTimeout(jitterTimerRef.current);
        jitterTimerRef.current = null;
      }
    };
  }, []);

  const classGroupQuery = classGroupId
    ? `?classGroupId=${encodeURIComponent(classGroupId)}`
    : "";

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
        setMcqDeadlinePassed(false);
        setActiveAttempt(null);
        setEssayPhotos([]);
        setIsUploadingEssay(false);
        setSubmittedResult(result);
        await refreshAttemptsList(result);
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
    [refreshAttemptsList]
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

  const handleMcqLockedFromSync = useCallback(() => {
    const epochAtSyncStart = essayMutationEpochRef.current;

    void (async () => {
      const latestList = await refreshAttemptsList();
      if (!mountedRef.current || !latestList) {
        return;
      }
      if (latestList.activeAttempt) {
        const safeAttempt = mergeServerAttemptWithEssayGuard(
          latestList.activeAttempt,
          epochAtSyncStart
        );
        if (safeAttempt.status === "MCQ_LOCKED_UPLOADING_ESSAY") {
          setActiveAttempt(safeAttempt);
          setAnswers(safeAttempt.answers ?? {});
          setShowMobilePdfInPhase2(false);
          setMcqDeadlinePassed(false);
          setIsAutoTransitioning(false);
        } else {
          setMcqDeadlinePassed(true);
        }
        return;
      }
      if (activeAttemptId) {
        await finalizeSubmitAttempt(activeAttemptId, undefined);
      }
    })();
  }, [
    activeAttemptId,
    finalizeSubmitAttempt,
    mergeServerAttemptWithEssayGuard,
    refreshAttemptsList,
  ]);

  const {
    syncState: draftSyncState,
    lastSyncedAt: draftLastSyncedAt,
    saveLocalDraft,
    clearLocalDraft,
  } = useTwoTierExamDraft({
    tenantSlug,
    attemptId: activeAttempt?.id ?? null,
    status: activeAttempt?.status ?? null,
    serverAnswers: activeAttempt?.answers ?? null,
    serverUpdatedAt: activeAttempt?.updatedAt ?? null,
    onRestoreAnswers: handleRestoreAnswers,
    onMcqLocked: handleMcqLockedFromSync,
  });

  const handleAutoSubmittedByTab = useCallback(
    (attemptId: string) => {
      if (
        !activeAttemptRef.current ||
        activeAttemptRef.current.id !== attemptId
      ) {
        return;
      }
      clearLocalDraft(attemptId);
      void finalizeSubmitAttempt(attemptId, undefined);
    },
    [clearLocalDraft, finalizeSubmitAttempt]
  );

  const antiCheat = useAntiCheatMonitor({
    attemptId: activeAttempt?.id ?? null,
    status: activeAttempt?.status ?? null,
    hasPart4:
      activeAttempt?.hasPart4 ?? access.questionsSchema.part4.length > 0,
    initialTabSwitchCount: activeAttempt?.tabSwitchCount ?? 0,
    maxTabSwitches:
      activeAttempt?.maxTabSwitches ?? attemptsList.maxTabSwitches,
    autoSubmitOnMaxTab:
      activeAttempt?.autoSubmitOnMaxTab ?? attemptsList.autoSubmitOnMaxTab,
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
            setMcqDeadlinePassed(false);
            setSubmitError(null);
            setActiveAttempt(safeAttempt);
            setAnswers(safeAttempt.answers ?? answersRef.current);
            setShowMobilePdfInPhase2(false);
            return;
          }
          if (synced && !synced.activeAttempt) {
            setIsAutoTransitioning(false);
            await finalizeSubmitAttempt(attemptSnapshot.id, undefined);
            return;
          }
          setIsAutoTransitioning(false);
          setMcqDeadlinePassed(true);
          setSubmitError(fallbackErrorMessage);
        };

        isTransitioningRequestRef.current = true;
        setConfirmOpen(false);
        setIsAutoTransitioning(true);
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
            setMcqDeadlinePassed(false);
            setActiveAttempt(null);
            setEssayPhotos([]);
            setIsUploadingEssay(false);
            setSubmittedResult(payload.submittedResult);
            await refreshAttemptsList(payload.submittedResult);
            return;
          }

          const safeAttempt = mergeServerAttemptWithEssayGuard(
            payload,
            epochAtLockStart
          );
          setIsAutoTransitioning(false);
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

      const submitted = await finalizeSubmitAttempt(
        attemptSnapshot.id,
        phaseStatus === "IN_PROGRESS" ? answersRef.current : undefined
      );
      if (submitted) {
        clearLocalDraft(attemptSnapshot.id);
      } else if (mountedRef.current) {
        setIsAutoTransitioning(false);
        setMcqDeadlinePassed(true);
      }
    },
    [
      clearLocalDraft,
      finalizeSubmitAttempt,
      mergeServerAttemptWithEssayGuard,
      refreshAttemptsList,
    ]
  );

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
      setConfirmOpen(false);
      setMcqDeadlinePassed(true);
      setIsAutoTransitioning(true);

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
      setSubmitError(null);
      setSubmittedResult(null);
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

  const backHref = classGroupId
    ? `/student/classes/${classGroupId}`
    : "/student";
  const backLabel = classGroupId
    ? "Quay lại bài học"
    : "Quay lại lớp học của tôi";

  if (!activeAttempt && submittedResult) {
    return (
      <ExamResultSummary
        access={access}
        submittedResult={submittedResult}
        attemptsList={attemptsList}
        classGroupId={classGroupId}
        isStartingRetry={isStarting}
        retryError={startError}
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

        <section className="overflow-hidden rounded-xl border border-[#E4E3DD] bg-white">
          <div className="space-y-2 border-b border-[#E4E3DD] px-5 py-5 sm:px-6">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-semibold tracking-[-0.02em] text-[#18181B] sm:text-2xl">
                {access.title}
              </h1>
              <span
                className={`inline-flex items-center rounded-md border px-2.5 py-0.5 text-xs font-medium ${
                  access.mode === "TIMED_EXAM"
                    ? "border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]"
                    : "border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8]"
                }`}
              >
                {access.mode === "TIMED_EXAM"
                  ? "Kiểm tra có giờ"
                  : "Luyện tập"}
              </span>
              <span
                className={`inline-flex items-center rounded-md border px-2.5 py-0.5 text-xs font-medium ${
                  access.availability === "OPEN"
                    ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]"
                    : access.availability === "BEFORE_OPEN"
                      ? "border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]"
                      : "border-[#E4E3DD] bg-[#F4F4F0] text-[#52525B]"
                }`}
              >
                {access.availability === "OPEN"
                  ? "Đang mở"
                  : access.availability === "BEFORE_OPEN"
                    ? "Chưa mở"
                    : "Đã đóng"}
              </span>
            </div>

            <p className="text-sm text-[#52525B]">
              {REVEAL_RULE_LABELS[attemptsList.solutionRevealRule]}
            </p>
          </div>

          <div className="grid grid-cols-2 divide-y divide-[#E4E3DD] bg-[#F8F7F4] sm:grid-cols-4 sm:divide-y-0 sm:divide-x">
            <div className="px-5 py-3.5">
              <p className="text-xs text-[#52525B]">Thời lượng</p>
              <p className="tabular-nums mt-0.5 text-base font-semibold text-[#18181B]">
                {access.mode === "TIMED_EXAM"
                  ? `${access.durationMinutes} phút`
                  : "Không giới hạn"}
              </p>
            </div>
            <div className="px-5 py-3.5">
              <p className="text-xs text-[#52525B]">Cấu trúc đề</p>
              <p className="tabular-nums mt-0.5 text-base font-semibold text-[#18181B]">
                {totalQuestions} câu
              </p>
            </div>
            <div className="px-5 py-3.5">
              <p className="text-xs text-[#52525B]">Thang điểm</p>
              <p className="tabular-nums mt-0.5 text-base font-semibold text-[#18181B]">
                {formatExamScore(access.totalMaxScore)} điểm
              </p>
            </div>
            <div className="px-5 py-3.5">
              <p className="text-xs text-[#52525B]">Lượt làm bài</p>
              <p className="tabular-nums mt-0.5 text-base font-semibold text-[#18181B]">
                {attemptsList.attemptsUsed}/{attemptsList.maxAttempts} lượt
              </p>
            </div>
          </div>

          <div className="space-y-4 border-t border-[#E4E3DD] px-5 py-5 sm:px-6">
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

  const handlePrimarySubmitTrigger = () => {
    if (isSubmitting || isAutoTransitioning) {
      return;
    }
    if (shouldRetryLockMcq) {
      void executeDeadlineTransition(activeAttempt, "IN_PROGRESS");
      return;
    }
    setConfirmOpen(true);
  };

  return (
    <div className="space-y-4 overscroll-y-contain pb-24 scroll-pb-24 lg:pb-0 lg:scroll-pb-0">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-3">
          <Link
            href={backHref}
            className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-lg border border-[#E4E3DD] bg-white px-3 py-1.5 text-xs font-medium text-[#52525B] transition-colors hover:text-[#18181B] lg:min-h-[36px]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Thoát</span>
          </Link>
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
        isRetryLockMcq={shouldRetryLockMcq}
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
                className="flex min-h-[48px] w-full items-center justify-between gap-2 rounded-xl border border-[#E4E3DD] bg-white px-4 py-2.5 text-sm font-semibold text-[#18181B] transition-colors hover:bg-[#F2F0EA]"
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
          className={`hidden lg:flex lg:w-3 lg:shrink-0 lg:cursor-col-resize lg:select-none lg:items-center lg:justify-center lg:self-stretch lg:rounded-md lg:text-[#52525B] hover:lg:bg-[#E4E3DD]/70 focus-visible:outline-2 focus-visible:outline-[#1D4ED8] ${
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
                  photos={essayPhotos}
                  isSubmitting={isSubmitting}
                  isAutoTransitioning={isAutoTransitioning}
                  remainingMs={remainingMs}
                  onPhotosChange={handleEssayPhotosChange}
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
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-[#E4E3DD] bg-white/95 px-4 pt-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur-sm lg:hidden">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="tabular-nums text-sm font-semibold text-[#18181B]">
              {isPhase2Essay
                ? `Đã tải ${essayPhotos.length}/${MAX_ESSAY_PHOTOS} ảnh tự luận`
                : `Đã làm ${objectiveProgress.answered}/${objectiveProgress.total} câu`}
            </p>
            {activeAttempt.mode === "TIMED_EXAM" && remainingMs !== null ? (
              <p
                className={`tabular-nums font-mono text-xs font-semibold ${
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
              {isAutoTransitioning
                ? "Đang chuyển pha..."
                : isSubmitting
                  ? "Đang nộp..."
                  : shouldRetryLockMcq
                    ? "Thử khóa trắc nghiệm"
                    : isPhase2Essay
                      ? "Hoàn tất nộp bài"
                      : "Nộp bài"}
            </span>
          </button>
        </div>
      </div>

      {/* Confirmation dialog for manual submission */}
      {confirmOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-[#18181B]/45 p-4 sm:items-center"
          onClick={() => {
            if (!isSubmitting && !isAutoTransitioning) setConfirmOpen(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="submit-confirm-title"
            className="w-full max-w-md rounded-xl border border-[#E4E3DD] bg-white p-5 shadow-lg"
            onClick={(event) => event.stopPropagation()}
          >
            <h2
              id="submit-confirm-title"
              className="text-lg font-semibold tracking-[-0.01em] text-[#18181B]"
            >
              {isPhase2Essay
                ? "Hoàn tất nộp bài thi?"
                : "Xác nhận nộp bài thi?"}
            </h2>

            <div className="mt-2.5 space-y-2.5 text-sm text-[#52525B]">
              {isUploadingEssay ? (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2.5 text-xs font-medium text-[#B91C1C]"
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
                    <span className="font-semibold text-[#18181B]">
                      {essayPhotos.length}/{MAX_ESSAY_PHOTOS}
                    </span>{" "}
                    ảnh bài làm Tự luận.
                  </p>
                  {essayPhotos.length === 0 ? (
                    <div className="flex items-start gap-2 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2.5 text-xs font-medium text-[#B45309]">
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
                    <span className="font-semibold text-[#18181B]">
                      {objectiveProgress.answered}/{objectiveProgress.total}
                    </span>{" "}
                    câu Trắc nghiệm
                    {activeAttempt.hasPart4 ? (
                      <>
                        {" · "}
                        <span className="font-semibold text-[#18181B]">
                          {essayPhotos.length}/{MAX_ESSAY_PHOTOS}
                        </span>{" "}
                        ảnh Tự luận
                      </>
                    ) : null}
                    .
                  </p>
                  {unansweredCount > 0 ? (
                    <div className="flex items-start gap-2 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2.5 text-xs font-medium text-[#B45309]">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                      <p className="tabular-nums">
                        Còn {unansweredCount} câu chưa chọn đáp án (hoặc chưa chọn đủ 4 ý Đúng/Sai). Sau khi nộp, bạn không thể sửa lại lượt làm bài này.
                      </p>
                    </div>
                  ) : activeAttempt.hasPart4 && essayPhotos.length === 0 ? (
                    <div className="flex items-start gap-2 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2.5 text-xs font-medium text-[#B45309]">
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
                </>
              )}
            </div>

            <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                disabled={isSubmitting || isAutoTransitioning}
                onClick={() => setConfirmOpen(false)}
                className="min-h-[44px] rounded-lg border border-[#E4E3DD] bg-white px-4 py-2 text-sm font-medium text-[#18181B] transition-colors hover:bg-[#F2F0EA] disabled:opacity-60 sm:min-h-[38px]"
              >
                Tiếp tục làm bài
              </button>
              <button
                type="button"
                disabled={isSubmitting || isAutoTransitioning || isUploadingEssay}
                onClick={() => void handleConfirmSubmit()}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-[#1D4ED8] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#1E40AF] disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-[38px]"
              >
                {isSubmitting || isAutoTransitioning ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Send className="h-4 w-4" />
                )}
                <span>
                  {isUploadingEssay
                    ? "Đang tải ảnh..."
                    : isAutoTransitioning
                      ? "Đang chuyển pha..."
                      : isSubmitting
                        ? "Đang nộp bài..."
                        : "Xác nhận nộp bài"}
                </span>
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
