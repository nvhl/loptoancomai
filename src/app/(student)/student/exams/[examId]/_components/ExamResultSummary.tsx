"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import type { AttemptStatus } from "@prisma/client";
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  FileText,
  Film,
  ImageDown,
  Loader2,
  Lock,
  MessageSquareText,
  RefreshCw,
  RotateCcw,
  XCircle,
  ZoomIn,
} from "lucide-react";
import type { ObjectiveGradingItemResult } from "@/modules/exams/grading";
import type {
  ExamAnswerKey,
  StudentAnswersPayload,
} from "@/modules/exams/schema";
import { buildZaloExternalHandoffUrl } from "@/modules/tenant/handoff-url";
import { EssayPhotoLightbox } from "@/app/(student)/student/exams/[examId]/_components/EssayPhotoUploader";
import {
  type AttemptsListClientDto,
  type SolutionRevealAccessClientDto,
  type StudentExamSafeAccessClientDto,
  type SubmittedAttemptResultClientDto,
  formatExamScore,
  formatViDateTime,
  isImageSheetUrl,
  shouldProactivelyRefreshPresignedUrls,
  shouldRetryAssetOnError,
  shouldShowZaloSolutionFallback,
} from "@/app/(student)/student/exams/[examId]/_components/types";

interface ExamResultSummaryProps {
  access: StudentExamSafeAccessClientDto;
  submittedResult: SubmittedAttemptResultClientDto;
  attemptsList: AttemptsListClientDto;
  classGroupId: string | null;
  tenantSlug?: string | null;
  isCookieTenant?: boolean;
  paywallLocked?: boolean;
  hideAttemptHistorySection?: boolean;
  hideTopBackLink?: boolean;
  hideHeaderActions?: boolean;
  isStartingRetry: boolean;
  retryError: string | null;
  loadingAttemptId?: string | null;
  attemptSwitchError?: string | null;
  onSelectAttempt?: (attemptId: string) => void;
  onRetry: () => void;
  onOpenScoreCard?: () => void;
}

const PART_LABELS: Record<1 | 2 | 3, string> = {
  1: "Phần I",
  2: "Phần II",
  3: "Phần III",
};

const ATTEMPT_STATUS_UI: Record<
  AttemptStatus,
  { label: string; badgeClass: string }
> = {
  IN_PROGRESS: {
    label: "Đang làm",
    badgeClass: "border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8]",
  },
  MCQ_LOCKED_UPLOADING_ESSAY: {
    label: "Đang tải Tự luận",
    badgeClass: "border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]",
  },
  SUBMITTED: {
    label: "Đã nộp",
    badgeClass: "border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]",
  },
  WAITING_ESSAY: {
    label: "Chờ chấm Tự luận",
    badgeClass: "border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]",
  },
  GRADED: {
    label: "Đã chấm điểm",
    badgeClass: "border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]",
  },
};

function describeRevealLockReason(
  reveal: SolutionRevealAccessClientDto,
  access: StudentExamSafeAccessClientDto,
  remainingAttempts: number,
  maxAttempts: number
): string {
  switch (reveal.reason) {
    case "PASS_OR_ATTEMPTS_REQUIRED": {
      const targetScore =
        access.passScore !== null
          ? `${formatExamScore(access.passScore)} điểm`
          : "điểm chuẩn";
      return `Đáp án và lời giải chỉ mở khi bạn đạt tối thiểu ${targetScore} hoặc hoàn thành hết ${maxAttempts} lượt làm bài (bạn còn ${remainingAttempts} lượt).`;
    }
    case "BEFORE_CLOSE_WINDOW":
      return reveal.revealAt
        ? `Đáp án và lời giải được bảo mật cho đến khi ca thi đóng lúc ${formatViDateTime(reveal.revealAt)}.`
        : "Đáp án và lời giải hiện chưa mở trước giờ đóng ca thi.";
    case "MISSING_CLOSE_TIME":
      return "Giáo viên chưa chốt thời điểm đóng đề cho toàn bộ các ca thi nên đáp án đang được tạm khóa.";
    case "MANUAL_LOCKED":
      return "Đáp án và lời giải hiện đang được giáo viên khóa thủ công và sẽ mở sau.";
    case "SUBMIT_REQUIRED":
      return "Hãy hoàn tất một lượt nộp bài để mở đáp án và lời giải.";
    case "UNPUBLISHED":
      return "Đề thi hiện chưa mở đáp án công khai.";
    default:
      return "Đáp án và lời giải hiện chưa được mở.";
  }
}

function formatTrueFalseTuple(
  tuple: ReadonlyArray<boolean | null | undefined> | undefined
): string {
  if (!tuple || tuple.length === 0) {
    return "Chưa chọn";
  }
  const labels = ["a", "b", "c", "d"] as const;
  return labels
    .map((label, idx) => {
      const value = tuple[idx];
      if (value === true) return `${label}:Đ`;
      if (value === false) return `${label}:S`;
      return `${label}:—`;
    })
    .join(" · ");
}

function formatItemComparison(
  item: ObjectiveGradingItemResult,
  studentAnswers: StudentAnswersPayload,
  revealedKey: ExamAnswerKey | null
): { studentText: string; keyText: string | null } {
  const key = String(item.questionNumber);
  if (item.part === 1) {
    const choice = studentAnswers.part1?.[key];
    return {
      studentText: choice ? `Bạn chọn: ${choice}` : "Bạn chọn: Chưa trả lời",
      keyText: revealedKey ? `Đáp án: ${revealedKey.part1[key] ?? "—"}` : null,
    };
  }
  if (item.part === 2) {
    const studentTuple = studentAnswers.part2?.[key];
    const expectedTuple = revealedKey?.part2[key];
    return {
      studentText: `Bạn chọn: ${formatTrueFalseTuple(studentTuple)}`,
      keyText: expectedTuple
        ? `Đáp án: ${formatTrueFalseTuple(expectedTuple)}`
        : null,
    };
  }
  const rawShort = studentAnswers.part3?.[key]?.trim();
  const keyVariants = revealedKey?.part3[key];
  return {
    studentText: rawShort ? `Bạn nhập: ${rawShort}` : "Bạn nhập: Trống",
    keyText:
      keyVariants && keyVariants.length > 0
        ? `Đáp án: ${keyVariants.join(" hoặc ")}`
        : null,
  };
}

export function ExamResultSummary({
  access,
  submittedResult,
  attemptsList,
  classGroupId,
  tenantSlug = null,
  isCookieTenant = false,
  paywallLocked = false,
  hideAttemptHistorySection = false,
  hideTopBackLink = false,
  hideHeaderActions = false,
  isStartingRetry,
  retryError,
  loadingAttemptId = null,
  attemptSwitchError = null,
  onSelectAttempt,
  onRetry,
  onOpenScoreCard,
}: ExamResultSummaryProps) {
  const [showSolutionPdf, setShowSolutionPdf] = useState(false);
  const [essayLightboxIndex, setEssayLightboxIndex] = useState<number | null>(
    null
  );
  const [pageHref, setPageHref] = useState("");
  const [isZaloWebView, setIsZaloWebView] = useState(false);
  const [copiedPageLink, setCopiedPageLink] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);
  const [refreshedResult, setRefreshedResult] =
    useState<SubmittedAttemptResultClientDto | null>(null);
  const [isRefreshingAssets, setIsRefreshingAssets] = useState(false);
  const [essayAssetError, setEssayAssetError] = useState(false);
  const [solutionAssetError, setSolutionAssetError] = useState(false);

  const mountedRef = useRef(true);
  const lastAssetRefreshAtRef = useRef<number>(Date.now());
  const lastErrorRetryAtRef = useRef<number | null>(null);
  const isRefreshingAssetsRef = useRef(false);
  const copyTimerRef = useRef<number | null>(null);

  const activeResult =
    refreshedResult && refreshedResult.attempt.id === submittedResult.attempt.id
      ? refreshedResult
      : submittedResult;
  const { attempt, grading, attemptProgress, reveal } = activeResult;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    setRefreshedResult(null);
    setEssayAssetError(false);
    setSolutionAssetError(false);
    lastAssetRefreshAtRef.current = Date.now();
  }, [submittedResult]);

  useEffect(() => {
    setPageHref(window.location.href);
    setIsZaloWebView(/Zalo/i.test(navigator.userAgent));
  }, [attempt.id]);

  const externalHandoffUrl = useMemo(() => {
    if (!pageHref) {
      return "";
    }
    return buildZaloExternalHandoffUrl(pageHref, {
      tenantSlug,
      isCookieTenant,
    });
  }, [pageHref, tenantSlug, isCookieTenant]);

  const refreshAttemptAssets = useCallback(async () => {
    if (isRefreshingAssetsRef.current) {
      return false;
    }
    isRefreshingAssetsRef.current = true;
    if (mountedRef.current) {
      setIsRefreshingAssets(true);
    }
    try {
      const response = await fetch(`/api/student/attempts/${attempt.id}`, {
        cache: "no-store",
      });
      if (!response.ok) {
        return false;
      }
      const data = (await response.json()) as
        | { kind: "SUBMITTED"; result: SubmittedAttemptResultClientDto }
        | { kind: "ACTIVE" };
      if (!mountedRef.current || data.kind !== "SUBMITTED") {
        return false;
      }
      lastAssetRefreshAtRef.current = Date.now();
      setRefreshedResult(data.result);
      setEssayAssetError(false);
      setSolutionAssetError(false);
      return true;
    } catch {
      return false;
    } finally {
      isRefreshingAssetsRef.current = false;
      if (mountedRef.current) {
        setIsRefreshingAssets(false);
      }
    }
  }, [attempt.id]);

  const hasSignedAssets =
    attempt.essayPhotoUrls.length > 0 ||
    (reveal.canReveal && Boolean(activeResult.solutionPdfUrl));

  useEffect(() => {
    if (!hasSignedAssets) {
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
        void refreshAttemptAssets();
      }
    };

    const intervalId = window.setInterval(maybeRefresh, 60_000);
    document.addEventListener("visibilitychange", maybeRefresh);
    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener("visibilitychange", maybeRefresh);
    };
  }, [hasSignedAssets, refreshAttemptAssets]);

  function handleEssayPhotoLoadError() {
    setEssayAssetError(true);
    const nowMs = Date.now();
    if (
      shouldRetryAssetOnError({
        lastErrorRetryAtMs: lastErrorRetryAtRef.current,
        nowMs,
      })
    ) {
      lastErrorRetryAtRef.current = nowMs;
      void refreshAttemptAssets();
    }
  }

  function handleSolutionAssetLoadError() {
    setSolutionAssetError(true);
    const nowMs = Date.now();
    if (
      shouldRetryAssetOnError({
        lastErrorRetryAtMs: lastErrorRetryAtRef.current,
        nowMs,
      })
    ) {
      lastErrorRetryAtRef.current = nowMs;
      void refreshAttemptAssets();
    }
  }

  async function handleCopyPageLink() {
    const rawTarget = pageHref || window.location.href;
    const targetUrl = buildZaloExternalHandoffUrl(rawTarget, {
      tenantSlug,
      isCookieTenant,
    });
    try {
      if (!navigator.clipboard || typeof navigator.clipboard.writeText !== "function") {
        throw new Error("Clipboard unavailable");
      }
      await navigator.clipboard.writeText(targetUrl);
      setCopyError(null);
      setCopiedPageLink(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => setCopiedPageLink(false), 2000);
    } catch {
      setCopiedPageLink(false);
      setCopyError(
        "Trình duyệt không hỗ trợ sao chép tự động. Vui lòng chọn và sao chép đường dẫn bên dưới:"
      );
    }
  }

  const isWaitingEssay = attempt.status === "WAITING_ESSAY";
  const isEssayGraded =
    attempt.status === "GRADED" ||
    (!isWaitingEssay && attempt.essayScore !== null);
  const remainingAttempts = Math.min(
    attemptsList.remainingAttempts,
    attemptProgress.remainingAttempts
  );
  const canRetry =
    !paywallLocked && remainingAttempts > 0 && access.availability === "OPEN";
  const backHref = classGroupId
    ? `/student/classes/${classGroupId}`
    : "/student";
  const backLabel = classGroupId
    ? "Quay lại bài học"
    : "Quay lại lớp học của tôi";

  const partMaxScores = useMemo(() => {
    let part1 = 0;
    let part2 = 0;
    let part3 = 0;
    for (const item of grading.itemResults) {
      if (item.part === 1) part1 += item.maxScore;
      if (item.part === 2) part2 += item.maxScore;
      if (item.part === 3) part3 += item.maxScore;
    }
    return { part1, part2, part3 };
  }, [grading.itemResults]);

  const revealedKey = reveal.canReveal ? activeResult.answerKey : null;
  const solutionPdfUrl = reveal.canReveal
    ? activeResult.solutionPdfUrl
    : null;
  const solutionYoutubeEmbedUrl = reveal.canReveal
    ? activeResult.solutionYoutubeEmbedUrl
    : null;
  const solutionPdfIsImage = isImageSheetUrl(solutionPdfUrl);

  return (
    <div className="space-y-5">
      {!hideTopBackLink ? (
        <Link
          href={backHref}
          className="inline-flex min-h-[44px] items-center gap-2 text-sm font-medium text-[#52525B] transition-colors duration-150 hover:text-[#18181B] sm:min-h-[36px]"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>{backLabel}</span>
        </Link>
      ) : null}

      <section className="wdh-card overflow-hidden">
        <div className="flex flex-col gap-4 px-5 py-5 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-bold tracking-[-0.025em] text-[#0F172A] sm:text-2xl">
                {access.title}
              </h1>
              <span
                className={`inline-flex items-center rounded-md border px-2.5 py-0.5 text-xs font-semibold ${ATTEMPT_STATUS_UI[attempt.status].badgeClass}`}
              >
                {ATTEMPT_STATUS_UI[attempt.status].label}
              </span>
            </div>

            {isWaitingEssay ? (
              <p className="text-sm font-medium text-[#B45309]">
                Đang chờ giáo viên chấm Tự luận · Điểm Trắc nghiệm tạm tính đã được ghi nhận.
              </p>
            ) : (
              <p className="tabular-nums text-sm text-[#475569]">
                Nộp bài lúc{" "}
                {formatViDateTime(attempt.submittedAt) || "Vừa xong"} · Lượt{" "}
                {attemptProgress.attemptsUsed}/{attemptProgress.maxAttempts} ·
                Chuyển tab: {attempt.tabSwitchCount} lần
              </p>
            )}
          </div>

          <div className="shrink-0 text-left sm:text-right">
            {isWaitingEssay ? (
              <div>
                <p className="text-xs font-semibold text-[#475569]">
                  Trắc nghiệm (Phần I–III)
                </p>
                <p className="tabular-nums font-sans text-2xl font-bold text-[#0F172A] sm:text-3xl">
                  {formatExamScore(grading.autoScore)}
                  <span className="text-base font-medium text-[#475569]">
                    /{formatExamScore(grading.maxAutoScore)}
                  </span>
                </p>
              </div>
            ) : (
              <div>
                <p className="text-xs font-semibold text-[#475569]">Tổng điểm</p>
                <p className="tabular-nums font-sans text-2xl font-bold text-[#1D4ED8] sm:text-3xl">
                  {formatExamScore(attempt.totalScore ?? grading.autoScore)}
                  <span className="text-base font-medium text-[#475569]">
                    /{formatExamScore(grading.totalMaxScore)}
                  </span>
                </p>
              </div>
            )}
          </div>
        </div>

        <div
          className={`grid grid-cols-2 divide-x divide-y divide-[#E2E8F0] border-t border-[#E2E8F0] bg-[#F8FAFC] sm:divide-y-0 ${
            grading.hasPart4 ? "sm:grid-cols-4" : "sm:grid-cols-3"
          }`}
        >
          <div className="px-4 py-3">
            <p className="text-xs font-medium text-[#475569]">Phần I · Nhiều lựa chọn</p>
            <p className="tabular-nums font-sans mt-0.5 text-base font-bold text-[#0F172A]">
              {formatExamScore(grading.part1Score)} /{" "}
              {formatExamScore(partMaxScores.part1)}
            </p>
          </div>
          <div className="px-4 py-3">
            <p className="text-xs font-medium text-[#475569]">Phần II · Đúng / Sai</p>
            <p className="tabular-nums font-sans mt-0.5 text-base font-bold text-[#0F172A]">
              {formatExamScore(grading.part2Score)} /{" "}
              {formatExamScore(partMaxScores.part2)}
            </p>
          </div>
          <div
            className={`px-4 py-3 ${
              grading.hasPart4 ? "" : "col-span-2 sm:col-span-1"
            }`}
          >
            <p className="text-xs font-medium text-[#475569]">Phần III · Trả lời ngắn</p>
            <p className="tabular-nums font-sans mt-0.5 text-base font-bold text-[#0F172A]">
              {formatExamScore(grading.part3Score)} /{" "}
              {formatExamScore(partMaxScores.part3)}
            </p>
          </div>
          {grading.hasPart4 ? (
            <div className="px-4 py-3">
              <p className="text-xs font-medium text-[#475569]">Phần IV · Tự luận</p>
              <p className="tabular-nums font-sans mt-0.5 text-base font-bold text-[#0F172A]">
                {attempt.essayScore !== null
                  ? `${formatExamScore(attempt.essayScore)} / ${formatExamScore(grading.maxEssayScore)}`
                  : `Chờ chấm / ${formatExamScore(grading.maxEssayScore)}`}
              </p>
            </div>
          ) : null}
        </div>

        {!hideHeaderActions ? (
          <div className="flex flex-col gap-3 border-t border-[#D5DDE8] px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="tabular-nums text-xs text-[#52525B]">
              {isWaitingEssay
                ? `Nộp lúc ${formatViDateTime(attempt.submittedAt) || "Vừa xong"} · Chuyển tab: ${attempt.tabSwitchCount} lần`
                : `Còn ${attemptProgress.remainingAttempts}/${attemptProgress.maxAttempts} lượt làm bài`}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {onOpenScoreCard ? (
                <button
                  type="button"
                  onClick={onOpenScoreCard}
                  className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-[#D5DDE8] bg-[#F8FAFC] px-3.5 py-2 text-sm font-semibold text-[#18181B] transition-colors hover:bg-[#F1F5F9] sm:min-h-[38px]"
                >
                  <ImageDown className="h-4 w-4 text-[#1D4ED8]" />
                  <span>Phiếu điểm</span>
                </button>
              ) : null}

              {canRetry ? (
                <button
                  type="button"
                  disabled={isStartingRetry}
                  onClick={onRetry}
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-[#1D4ED8] px-4 py-2 text-sm font-medium text-white transition-colors duration-150 hover:bg-[#1E40AF] disabled:opacity-60 sm:min-h-[38px]"
                >
                  {isStartingRetry ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <RotateCcw className="h-4 w-4" />
                  )}
                  <span>
                    {isStartingRetry
                      ? "Đang mở lượt mới..."
                      : `Làm lại (còn ${remainingAttempts} lượt)`}
                  </span>
                </button>
              ) : null}

              <Link
                href={backHref}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-[#D5DDE8] bg-white px-4 py-2 text-sm font-medium text-[#18181B] transition-colors duration-150 hover:bg-[#F1F5F9] sm:min-h-[38px]"
              >
                <span>{backLabel}</span>
              </Link>
            </div>
          </div>
        ) : null}

        {retryError ? (
          <div
            role="alert"
            className="border-t border-[#FECACA] bg-[#FEF2F2] px-5 py-3 text-sm text-[#B91C1C]"
          >
            {retryError}
          </div>
        ) : null}
      </section>

      {(attempt.teacherComment && attempt.teacherComment.trim()) ||
      (attempt.autoComment && attempt.autoComment.trim()) ? (
        <section className="overflow-hidden rounded-xl border border-[#D5DDE8] bg-white">
          <div className="flex items-center gap-2 border-b border-[#D5DDE8] px-5 py-3.5">
            <MessageSquareText className="h-4 w-4 shrink-0 text-[#1D4ED8]" />
            <h2 className="text-base font-semibold tracking-[-0.01em] text-[#18181B]">
              Nhận xét bài làm
            </h2>
          </div>

          <div className="space-y-3 p-5">
            {attempt.teacherComment && attempt.teacherComment.trim() ? (
              <div className="rounded-lg border border-[#BFDBFE] bg-[#EFF6FF]/60 p-4">
                <p className="text-xs font-semibold text-[#1D4ED8]">
                  Lời phê của giáo viên
                </p>
                <p className="mt-1.5 whitespace-pre-line text-sm leading-relaxed text-[#18181B]">
                  {attempt.teacherComment}
                </p>
              </div>
            ) : null}

            {attempt.autoComment && attempt.autoComment.trim() ? (
              <div className="rounded-lg border border-[#D5DDE8] bg-[#F8FAFC] p-4">
                <p className="text-xs font-semibold text-[#52525B]">
                  Nhận xét tự động của hệ thống
                </p>
                <p className="mt-1.5 whitespace-pre-line text-sm leading-relaxed text-[#18181B]">
                  {attempt.autoComment}
                </p>
              </div>
            ) : null}
          </div>
        </section>
      ) : null}

      {grading.hasPart4 ? (
        <section className="overflow-hidden rounded-xl border border-[#D5DDE8] bg-white">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#D5DDE8] px-5 py-3.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="text-base font-semibold tracking-[-0.01em] text-[#18181B]">
                Phần IV · Tự luận
              </h2>
              {isWaitingEssay || !isEssayGraded ? (
                <span className="inline-flex items-center gap-1 rounded-md border border-[#FDE68A] bg-[#FFFBEB] px-2.5 py-0.5 text-xs font-medium text-[#B45309]">
                  <Clock className="h-3.5 w-3.5" />
                  <span>Đang chờ giáo viên chấm tự luận</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-md border border-[#A7F3D0] bg-[#ECFDF5] px-2.5 py-0.5 text-xs font-medium text-[#047857]">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>Đã chấm tự luận</span>
                </span>
              )}
            </div>

            <span className="tabular-nums font-sans text-sm font-semibold text-[#18181B]">
              {attempt.essayScore !== null
                ? `${formatExamScore(attempt.essayScore)}/${formatExamScore(grading.maxEssayScore)}đ`
                : `—/${formatExamScore(grading.maxEssayScore)}đ`}
            </span>
          </div>

          <div className="space-y-4 p-5">
            {access.questionsSchema.part4.length > 0 ? (
              <div className="divide-y divide-[#E2E8F0] rounded-lg border border-[#D5DDE8] bg-[#F8FAFC]/60">
                {access.questionsSchema.part4.map((question) => {
                  const key = String(question.questionNumber);
                  const rawScore = attempt.essayScores?.[key];
                  const hasQuestionScore =
                    typeof rawScore === "number" && Number.isFinite(rawScore);

                  return (
                    <div
                      key={key}
                      className="flex flex-col gap-1.5 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-[#18181B]">
                          Câu {question.questionNumber}
                          {question.title ? `: ${question.title}` : ""}
                        </p>
                      </div>

                      <div className="tabular-nums shrink-0 font-sans text-sm font-semibold">
                        {hasQuestionScore ? (
                          <span className="text-[#18181B]">
                            {formatExamScore(rawScore)} /{" "}
                            {formatExamScore(question.maxScore)} đ
                          </span>
                        ) : (
                          <span className="font-sans text-xs font-medium text-[#B45309]">
                            Đang chờ chấm{" "}
                            <span className="text-[#52525B]">
                              (/ {formatExamScore(question.maxScore)} đ)
                            </span>
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : null}

            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-[#52525B]">
                  Ảnh bài làm đã nộp
                </h3>
                <span className="tabular-nums text-xs font-medium text-[#52525B]">
                  {attempt.essayPhotoUrls.length} ảnh
                </span>
              </div>

              {essayAssetError && attempt.essayPhotoUrls.length > 0 ? (
                <div
                  role="alert"
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-3.5 py-2.5 text-xs font-medium text-[#92400E]"
                >
                  <span>
                    Liên kết ảnh bài làm có thể đã hết hạn. Vui lòng làm mới để tải lại ảnh.
                  </span>
                  <button
                    type="button"
                    disabled={isRefreshingAssets}
                    onClick={() => void refreshAttemptAssets()}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[#F59E0B]/40 bg-white px-3 py-1.5 text-xs font-semibold text-[#92400E] transition-colors hover:bg-[#FEF3C7] disabled:opacity-60 sm:min-h-[34px]"
                  >
                    {isRefreshingAssets ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="h-3.5 w-3.5" />
                    )}
                    <span>{isRefreshingAssets ? "Đang làm mới..." : "Làm mới ảnh"}</span>
                  </button>
                </div>
              ) : null}

              {attempt.essayPhotoUrls.length === 0 ? (
                <p className="rounded-lg border border-[#D5DDE8] bg-[#F8FAFC] px-4 py-3 text-sm text-[#52525B]">
                  Bạn chưa tải lên ảnh bài làm tự luận cho lượt thi này.
                </p>
              ) : (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
                  {attempt.essayPhotoUrls.map((photo, index) => (
                    <button
                      key={photo.key}
                      type="button"
                      onClick={() => setEssayLightboxIndex(index)}
                      aria-label={`Xem phóng to ảnh bài làm tự luận ${index + 1}`}
                      className="group overflow-hidden rounded-lg border border-[#D5DDE8] bg-[#F8FAFC] text-left focus-visible:outline-2 focus-visible:outline-[#1D4ED8]"
                    >
                      <div className="relative aspect-[4/3] w-full overflow-hidden bg-white">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={photo.url}
                          alt={`Bài tự luận trang ${index + 1}`}
                          loading="lazy"
                          onLoad={() => setEssayAssetError(false)}
                          onError={handleEssayPhotoLoadError}
                          className="h-full w-full object-cover transition-transform duration-150 group-hover:scale-[1.02]"
                        />
                        <span className="pointer-events-none absolute right-2 bottom-2 inline-flex h-7 w-7 items-center justify-center rounded-md bg-[#18181B]/70 text-white opacity-90">
                          <ZoomIn className="h-3.5 w-3.5" />
                        </span>
                      </div>
                      <div className="border-t border-[#D5DDE8] bg-white px-2.5 py-1.5">
                        <span className="tabular-nums text-xs font-medium text-[#52525B]">
                          Ảnh {index + 1}
                        </span>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          <EssayPhotoLightbox
            photos={attempt.essayPhotoUrls}
            activeIndex={essayLightboxIndex}
            onChangeIndex={setEssayLightboxIndex}
            onClose={() => setEssayLightboxIndex(null)}
            onImageError={handleEssayPhotoLoadError}
            titlePrefix="Ảnh bài tự luận đã nộp"
          />
        </section>
      ) : null}

      <section className="wdh-card overflow-hidden">
        <div className="wdh-panel-head flex items-center justify-between">
          <h2 className="text-base font-bold tracking-[-0.01em] text-[#0F172A]">
            Đáp án &amp; Lời giải
          </h2>
          {reveal.canReveal ? (
            <span className="inline-flex items-center gap-1 rounded-md border border-[#A7F3D0] bg-[#ECFDF5] px-2.5 py-0.5 text-xs font-medium text-[#047857]">
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>Đã mở</span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-md border border-[#FDE68A] bg-[#FFFBEB] px-2.5 py-0.5 text-xs font-medium text-[#B45309]">
              <Lock className="h-3.5 w-3.5" />
              <span>Đang khóa</span>
            </span>
          )}
        </div>

        {!reveal.canReveal ? (
          <div className="flex items-start gap-3 px-5 py-4 text-sm text-[#52525B]">
            <Clock className="mt-0.5 h-4 w-4 shrink-0 text-[#B45309]" />
            <div className="space-y-1">
              <p className="font-medium text-[#18181B]">
                {describeRevealLockReason(
                  reveal,
                  access,
                  attemptProgress.remainingAttempts,
                  attemptProgress.maxAttempts
                )}
              </p>
              {access.isPublicTrial ? (
                <p className="text-xs text-[#52525B]">
                  Đề thi thử công khai tuân theo quy tắc mở đáp án do giáo viên thiết lập.
                </p>
              ) : null}
            </div>
          </div>
        ) : (
          <div className="space-y-4 p-5">
            {solutionPdfUrl ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-medium text-[#18181B]">
                    <FileText className="h-4 w-4 text-[#1D4ED8]" />
                    <span>Tài liệu lời giải chi tiết</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setShowSolutionPdf((prev) => !prev)}
                      className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-[#D5DDE8] bg-white px-3.5 py-2 text-xs font-medium text-[#18181B] transition-colors hover:bg-[#F1F5F9] sm:min-h-[36px]"
                    >
                      <span>
                        {showSolutionPdf
                          ? "Ẩn khung lời giải"
                          : "Xem trực tiếp"}
                      </span>
                    </button>
                    <button
                      type="button"
                      disabled={isRefreshingAssets}
                      onClick={() => void refreshAttemptAssets()}
                      aria-label="Làm mới liên kết lời giải"
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[#D5DDE8] bg-white px-3 py-2 text-xs font-medium text-[#18181B] transition-colors hover:bg-[#F1F5F9] disabled:opacity-60 sm:min-h-[36px]"
                    >
                      {isRefreshingAssets ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="h-3.5 w-3.5" />
                      )}
                      <span>{isRefreshingAssets ? "Đang làm mới..." : "Làm mới"}</span>
                    </button>
                    <a
                      href={solutionPdfUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-[#1D4ED8] px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-[#1E40AF] sm:min-h-[36px]"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      <span>Mở PDF lời giải</span>
                    </a>
                  </div>
                </div>

                {shouldShowZaloSolutionFallback(solutionPdfUrl) ? (
                  <div
                    className={`space-y-2 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-xs font-medium text-[#92400E] ${
                      isZaloWebView ? "" : "lg:hidden"
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span>
                        Đang xem trong Zalo? Mở bằng Safari / Chrome để hiển thị rõ tài liệu PDF lời giải.
                      </span>
                      <div className="flex flex-wrap items-center gap-2">
                        <a
                          href={externalHandoffUrl || "#"}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[#F59E0B]/40 bg-white px-3 py-1.5 text-xs font-semibold text-[#92400E] transition-colors hover:bg-[#FEF3C7] lg:min-h-[34px]"
                        >
                          <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                          <span>Mở bằng Safari / Chrome</span>
                        </a>
                        <button
                          type="button"
                          onClick={() => void handleCopyPageLink()}
                          className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#F59E0B]/40 bg-white px-3 py-1.5 text-xs font-semibold text-[#92400E] transition-colors hover:bg-[#FEF3C7] lg:min-h-[34px]"
                        >
                          {copiedPageLink ? (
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
                    {copyError ? (
                      <div
                        role="status"
                        className="space-y-1.5 rounded-lg border border-[#F59E0B]/30 bg-white p-2.5 text-xs text-[#92400E]"
                      >
                        <p>{copyError}</p>
                        <input
                          type="text"
                          readOnly
                          value={externalHandoffUrl || pageHref}
                          aria-label="Đường dẫn lời giải để sao chép thủ công"
                          onFocus={(event) => event.currentTarget.select()}
                          onClick={(event) => event.currentTarget.select()}
                          className="w-full select-all rounded-md border border-[#D5DDE8] bg-[#F8FAFC] px-2.5 py-1.5 font-mono text-xs text-[#18181B]"
                        />
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {solutionAssetError ? (
                  <div
                    role="alert"
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs font-medium text-[#B91C1C]"
                  >
                    <span>
                      Không thể tải tài liệu lời giải (liên kết có thể đã hết hạn).
                    </span>
                    <button
                      type="button"
                      disabled={isRefreshingAssets}
                      onClick={() => void refreshAttemptAssets()}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-[#B91C1C] px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#991B1B] disabled:opacity-60 sm:min-h-[34px]"
                    >
                      {isRefreshingAssets ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="h-3.5 w-3.5" />
                      )}
                      <span>Tải lại lời giải</span>
                    </button>
                  </div>
                ) : null}

                {showSolutionPdf ? (
                  solutionPdfIsImage ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={solutionPdfUrl}
                      alt="Lời giải chi tiết"
                      onLoad={() => setSolutionAssetError(false)}
                      onError={handleSolutionAssetLoadError}
                      className="max-h-[70vh] w-full rounded-lg border border-[#D5DDE8] bg-[#F8FAFC] object-contain"
                    />
                  ) : (
                    <iframe
                      src={solutionPdfUrl}
                      title="Lời giải chi tiết"
                      onLoad={() => setSolutionAssetError(false)}
                      onError={handleSolutionAssetLoadError}
                      className="h-[65vh] w-full rounded-lg border border-[#D5DDE8] bg-white"
                    />
                  )
                ) : null}
              </div>
            ) : null}

            {solutionYoutubeEmbedUrl ? (
              <div className="space-y-2.5">
                <div className="flex items-center gap-2 text-sm font-medium text-[#18181B]">
                  <Film className="h-4 w-4 text-[#1D4ED8]" />
                  <span>Video chữa đề</span>
                </div>
                <div className="aspect-video w-full overflow-hidden rounded-lg border border-[#D5DDE8] bg-[#18181B]">
                  <iframe
                    src={solutionYoutubeEmbedUrl}
                    title="Video chữa đề"
                    className="h-full w-full"
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                    allowFullScreen
                    referrerPolicy="strict-origin-when-cross-origin"
                  />
                </div>
              </div>
            ) : null}

            {!solutionPdfUrl && !solutionYoutubeEmbedUrl ? (
              <p className="text-sm text-[#52525B]">
                Đáp án đúng đã được hiển thị cùng từng câu ở bảng chi tiết bên dưới.
              </p>
            ) : null}
          </div>
        )}
      </section>

      <section className="overflow-hidden rounded-xl border border-[#D5DDE8] bg-white">
        <div className="flex items-center justify-between border-b border-[#D5DDE8] px-5 py-3.5">
          <h2 className="text-base font-semibold tracking-[-0.01em] text-[#18181B]">
            Chi tiết từng câu Trắc nghiệm
          </h2>
          <span className="tabular-nums text-xs font-medium text-[#52525B]">
            {grading.itemResults.length} câu
          </span>
        </div>

        <div className="divide-y divide-[#E2E8F0]">
          {grading.itemResults.map((item) => {
            const comparison = formatItemComparison(
              item,
              attempt.answers,
              revealedKey
            );
            const isPartialPart2 =
              item.part === 2 &&
              !item.isCorrect &&
              (item.correctSubCount ?? 0) > 0;

            return (
              <div
                key={`${item.part}-${item.questionNumber}`}
                className="flex flex-col gap-2 px-5 py-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded border border-[#D5DDE8] bg-[#F1F5F9] px-2 py-0.5 text-xs font-medium text-[#52525B]">
                      {PART_LABELS[item.part]}
                    </span>
                    <span className="tabular-nums text-sm font-semibold text-[#18181B]">
                      Câu {item.questionNumber}
                    </span>
                    {item.part === 2 ? (
                      <span className="tabular-nums text-xs font-medium text-[#52525B]">
                        · Đúng {item.correctSubCount ?? 0}/4 ý
                      </span>
                    ) : null}
                  </div>

                  <p className="tabular-nums text-xs text-[#52525B]">
                    <span>{comparison.studentText}</span>
                    {comparison.keyText ? (
                      <span className="font-medium text-[#047857]">
                        {" · "}
                        {comparison.keyText}
                      </span>
                    ) : null}
                  </p>
                </div>

                <div className="flex shrink-0 items-center gap-2.5">
                  <span
                    className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-medium ${
                      item.isCorrect
                        ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]"
                        : isPartialPart2
                          ? "border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]"
                          : "border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]"
                    }`}
                  >
                    {item.isCorrect ? (
                      <CheckCircle2 className="h-3.5 w-3.5" />
                    ) : isPartialPart2 ? (
                      <Clock className="h-3.5 w-3.5" />
                    ) : (
                      <XCircle className="h-3.5 w-3.5" />
                    )}
                    <span>
                      {item.isCorrect
                        ? "Đúng"
                        : isPartialPart2
                          ? "Đạt một phần"
                          : "Sai"}
                    </span>
                  </span>

                  <span className="tabular-nums font-sans min-w-[4.5rem] text-right text-sm font-semibold text-[#18181B]">
                    {formatExamScore(item.score)}/{formatExamScore(item.maxScore)}đ
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {!hideAttemptHistorySection && attemptsList.attempts.length > 0 ? (
        <section className="wdh-card overflow-hidden">
          <div className="wdh-panel-head flex items-center justify-between">
            <h2 className="text-base font-bold tracking-[-0.01em] text-[#0F172A]">
              Lịch sử các lượt làm bài
            </h2>
            <span className="tabular-nums rounded-md border border-[#CBD5E1] bg-white px-2.5 py-0.5 text-xs font-semibold text-[#334155]">
              {attemptsList.attemptsUsed}/{attemptsList.maxAttempts} lượt
            </span>
          </div>

          {attemptSwitchError ? (
            <div
              role="alert"
              className="border-b border-[#FECACA] bg-[#FEF2F2] px-5 py-3 text-sm text-[#B91C1C]"
            >
              {attemptSwitchError}
            </div>
          ) : null}

          <div className="divide-y divide-[#E2E8F0]">
            {attemptsList.attempts.map((entry, idx) => {
              const statusUi = ATTEMPT_STATUS_UI[entry.status];
              const isCurrent = entry.id === attempt.id;
              const isFinished =
                entry.status === "SUBMITTED" ||
                entry.status === "WAITING_ESSAY" ||
                entry.status === "GRADED";
              const isLoadingThis = loadingAttemptId === entry.id;
              const displayScore =
                entry.totalScore !== null
                  ? `${formatExamScore(entry.totalScore)}/${formatExamScore(attemptsList.totalMaxScore)} điểm`
                  : entry.autoScore !== null
                    ? `Trắc nghiệm ${formatExamScore(entry.autoScore)} điểm`
                    : "Chưa có điểm";

              const content = (
                <>
                  <div className="min-w-0 space-y-0.5 text-left">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="tabular-nums text-sm font-semibold text-[#18181B]">
                        Lần #{attemptsList.attempts.length - idx}
                      </span>
                      <span
                        className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium ${statusUi.badgeClass}`}
                      >
                        {statusUi.label}
                      </span>
                      {isCurrent ? (
                        <span className="inline-flex items-center rounded-md border border-[#BFDBFE] bg-[#EFF6FF] px-2 py-0.5 text-xs font-medium text-[#1D4ED8]">
                          Đang xem
                        </span>
                      ) : null}
                    </div>
                    <p className="tabular-nums text-xs text-[#52525B]">
                      Bắt đầu: {formatViDateTime(entry.startedAt)}
                      {entry.submittedAt
                        ? ` · Nộp lúc: ${formatViDateTime(entry.submittedAt)}`
                        : null}
                      {` · Chuyển tab: ${entry.tabSwitchCount}`}
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center gap-3">
                    <span className="tabular-nums font-sans text-sm font-semibold text-[#18181B]">
                      {displayScore}
                    </span>
                    {isFinished && onSelectAttempt && !isCurrent ? (
                      <span className="inline-flex items-center gap-1 rounded-md border border-[#D5DDE8] bg-white px-2.5 py-1 text-xs font-medium text-[#1D4ED8]">
                        {isLoadingThis ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : null}
                        <span>{isLoadingThis ? "Đang tải..." : "Xem chi tiết"}</span>
                      </span>
                    ) : null}
                  </div>
                </>
              );

              if (isFinished && onSelectAttempt) {
                return (
                  <button
                    key={entry.id}
                    type="button"
                    disabled={loadingAttemptId !== null}
                    aria-current={isCurrent ? "true" : undefined}
                    onClick={() => {
                      if (!isCurrent) {
                        onSelectAttempt(entry.id);
                      }
                    }}
                    className={`flex min-h-[44px] w-full flex-col gap-2 px-5 py-3 text-left transition-colors sm:flex-row sm:items-center sm:justify-between ${
                      isCurrent
                        ? "bg-[#EFF6FF]/45"
                        : "cursor-pointer hover:bg-[#F8FAFC]"
                    } disabled:cursor-not-allowed disabled:opacity-70`}
                  >
                    {content}
                  </button>
                );
              }

              return (
                <div
                  key={entry.id}
                  className="flex flex-col gap-2 px-5 py-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  {content}
                </div>
              );
            })}
          </div>
        </section>
      ) : null}
    </div>
  );
}
