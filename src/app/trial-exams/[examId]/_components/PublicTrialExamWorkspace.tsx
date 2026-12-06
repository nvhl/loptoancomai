"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  FileText,
  Info,
  Loader2,
  Lock,
  Maximize2,
  Minimize2,
  RefreshCw,
  RotateCcw,
  Send,
  Unlock,
  XCircle,
  Youtube,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  getAccessibleForegroundColor,
  getHexContrastRatio,
  MIN_PRIMARY_COLOR_CONTRAST_RATIO,
} from "@/modules/branding/sanitize";
import {
  MAX_SHORT_ANSWER_LENGTH,
  type ExamAnswerKey,
  type ExamQuestionsSchema,
  type StudentAnswersPayload,
} from "@/modules/exams/schema";
import type { ObjectiveGradingItemResult } from "@/modules/exams/grading";
import { buildZaloExternalHandoffUrl } from "@/modules/tenant/handoff-url";
import {
  TRIAL_PDF_REFRESH_INTERVAL_MS,
  buildTrialHandoffUrl,
  countTrialAnsweredQuestions,
  formatTrialDurationMs,
  formatTrialStudentAnswerLabel,
  getTrialQuestionBreakdown,
  getTrialStorageKey,
  isImageSheetUrl,
  parseTrialHandoffFromLocation,
  parseTrialPersistedState,
  serializeTrialPersistedState,
  stripTrialHandoffFromUrl,
  toggleShortAnswerSign,
} from "./helpers";

type MultipleChoiceOption = "A" | "B" | "C" | "D";
type TrueFalseQuadNullable = [
  boolean | null,
  boolean | null,
  boolean | null,
  boolean | null,
];

interface PublicTrialExamProps {
  exam: {
    id: string;
    title: string;
    durationMinutes: number;
    totalMaxScore: number;
    examPdfUrl: string | null;
    questionsSchema: ExamQuestionsSchema;
    questionCount: number;
    hasSolutionMaterials: boolean;
  };
  brand: {
    brandName: string;
    teacherName: string;
    primaryColor: string;
    zaloPhone: string | null;
  };
  tenantSlug?: string;
  isCookieTenant?: boolean;
}

interface SubmissionResultState {
  submissionId: string;
  locked: boolean;
  autoScore: number;
  maxAutoScore: number;
  totalMaxScore: number;
  part1Score: number;
  part2Score: number;
  part3Score: number;
  answers?: StudentAnswersPayload;
  itemResults: ObjectiveGradingItemResult[];
  hasSolutionMaterials?: boolean;
  answerKey?: ExamAnswerKey;
  solutionPdfUrl?: string | null;
  solutionYoutubeEmbedUrl?: string | null;
}

const MCQ_OPTIONS: MultipleChoiceOption[] = ["A", "B", "C", "D"];
const TF_LABELS = ["a", "b", "c", "d"] as const;
const MIN_ZOOM_PCT = 60;
const MAX_ZOOM_PCT = 200;
const ZOOM_STEP_PCT = 20;

export function PublicTrialExamWorkspace({
  exam,
  brand,
  tenantSlug,
  isCookieTenant = false,
}: PublicTrialExamProps) {
  const [mobilePane, setMobilePane] = useState<"pdf" | "sheet">("pdf");
  const [isDesktopLg, setIsDesktopLg] = useState(true);
  const [part1, setPart1] = useState<Record<string, MultipleChoiceOption | null>>({});
  const [part2, setPart2] = useState<Record<string, TrueFalseQuadNullable>>({});
  const [part3, setPart3] = useState<Record<string, string | null>>({});

  const [startedAtMs, setStartedAtMs] = useState<number>(() => Date.now());
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitConfirmOpen, setSubmitConfirmOpen] = useState(false);
  const [retakeConfirmOpen, setRetakeConfirmOpen] = useState(false);

  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [result, setResult] = useState<SubmissionResultState | null>(null);
  const [hydratingResult, setHydratingResult] = useState(false);
  const [hydrateError, setHydrateError] = useState<string | null>(null);
  const [pendingRecovery, setPendingRecovery] = useState<{
    submissionId: string;
    accessToken: string;
  } | null>(null);
  const hydratedRef = useRef(false);

  // PDF / Image viewer UX state + presigned URL refresh
  const [examPdfUrl, setExamPdfUrl] = useState<string | null>(exam.examPdfUrl);
  const [refreshingPdf, setRefreshingPdf] = useState(false);
  const [pdfRefreshError, setPdfRefreshError] = useState<string | null>(null);
  const lastPdfRefreshAtRef = useRef<number>(Date.now());
  const pdfAutoRetryRef = useRef(false);
  const [mobileExpanded, setMobileExpanded] = useState(false);
  const [zoomPct, setZoomPct] = useState(100);
  const [pageHref, setPageHref] = useState<string>("");
  const [isZaloWebView, setIsZaloWebView] = useState(false);
  const [copiedPageLink, setCopiedPageLink] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);
  const [manualCopyUrl, setManualCopyUrl] = useState<string | null>(null);

  // Lead unlock form
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [schoolGrade, setSchoolGrade] = useState("");
  const [consentAccepted, setConsentAccepted] = useState(true);
  const [honeypot, setHoneypot] = useState("");
  const [unlocking, setUnlocking] = useState(false);
  const [unlockError, setUnlockError] = useState<string | null>(null);

  const accentColor = /^#[0-9A-Fa-f]{6}$/.test(brand.primaryColor.trim())
    ? brand.primaryColor.trim()
    : "#1d4ed8";
  const accentForeground = getAccessibleForegroundColor(accentColor);
  const accentTextOnLight = (() => {
    try {
      return getHexContrastRatio(accentColor, "#ffffff") >=
        MIN_PRIMARY_COLOR_CONTRAST_RATIO
        ? accentColor
        : "#1D4ED8";
    } catch {
      return "#1D4ED8";
    }
  })();

  const storageKey = getTrialStorageKey(exam.id);
  const { objectiveCount, part4Count, maxAutoScore, part4MaxScore } =
    getTrialQuestionBreakdown(exam.questionsSchema);
  const { answered: answeredCount, total: totalObjectiveCount } =
    countTrialAnsweredQuestions(exam.questionsSchema, { part1, part2, part3 });
  const isExamImage = isImageSheetUrl(examPdfUrl);

  useEffect(() => {
    setExamPdfUrl(exam.examPdfUrl);
    lastPdfRefreshAtRef.current = Date.now();
    pdfAutoRetryRef.current = false;
    setPdfRefreshError(null);
  }, [exam.examPdfUrl]);

  const refreshExamPdfUrl = useCallback(async () => {
    setRefreshingPdf(true);
    setPdfRefreshError(null);
    try {
      const res = await fetch(
        `/api/public/trial-exams/${encodeURIComponent(exam.id)}`,
        {
          method: "GET",
          cache: "no-store",
        }
      );
      const body = (await res.json().catch(() => null)) as {
        exam?: { examPdfUrl?: string | null };
        error?: string;
      } | null;
      if (!res.ok || !body?.exam) {
        throw new Error(
          body?.error ?? "Không thể làm mới liên kết đề thi thử."
        );
      }
      setExamPdfUrl(body.exam.examPdfUrl ?? null);
      lastPdfRefreshAtRef.current = Date.now();
    } catch (err) {
      setPdfRefreshError(
        err instanceof Error
          ? err.message
          : "Không thể làm mới liên kết đề thi thử."
      );
    } finally {
      setRefreshingPdf(false);
    }
  }, [exam.id]);

  // Proactive presigned PDF URL refresh (~90m timer while tab is visible)
  useEffect(() => {
    if (!examPdfUrl) return;
    const intervalId = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void refreshExamPdfUrl();
      }
    }, TRIAL_PDF_REFRESH_INTERVAL_MS);

    const handleVisibility = () => {
      if (
        document.visibilityState === "visible" &&
        Date.now() - lastPdfRefreshAtRef.current >= TRIAL_PDF_REFRESH_INTERVAL_MS
      ) {
        void refreshExamPdfUrl();
      }
    };
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [examPdfUrl, refreshExamPdfUrl]);

  // Close confirmation dialogs on Escape
  useEffect(() => {
    if (!submitConfirmOpen && !retakeConfirmOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (submitConfirmOpen && !submitting) {
        setSubmitConfirmOpen(false);
      }
      if (retakeConfirmOpen) {
        setRetakeConfirmOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [retakeConfirmOpen, submitConfirmOpen, submitting]);

  const fetchSubmissionResult = useCallback(
    async (submissionId: string, token: string) => {
      setHydratingResult(true);
      setHydrateError(null);
      setPendingRecovery({ submissionId, accessToken: token });
      try {
        const res = await fetch(
          `/api/public/trial-submissions/${encodeURIComponent(submissionId)}`,
          {
            method: "GET",
            headers: {
              "x-trial-access-token": token,
            },
            cache: "no-store",
          }
        );

        if (res.status === 403 || res.status === 404) {
          setPendingRecovery(null);
          setAccessToken(null);
          setResult(null);
          try {
            const existing = parseTrialPersistedState(
              window.sessionStorage.getItem(storageKey)
            );
            if (existing) {
              window.sessionStorage.setItem(
                storageKey,
                serializeTrialPersistedState({
                  startedAtMs: existing.startedAtMs,
                  answers: existing.answers,
                })
              );
            }
          } catch {
            // Ignore sessionStorage restrictions
          }
          return;
        }

        const body = (await res.json().catch(() => null)) as {
          result?: SubmissionResultState;
          error?: string;
        } | null;

        if (!res.ok || !body?.result) {
          throw new Error(
            body?.error ?? "Không thể khôi phục kết quả bài thi thử."
          );
        }

        setAccessToken(token);
        setResult(body.result);
        setPendingRecovery(null);
        setMobilePane("sheet");
      } catch (err) {
        setHydrateError(
          err instanceof Error
            ? err.message
            : "Không thể kết nối để khôi phục kết quả bài thi thử."
        );
      } finally {
        setHydratingResult(false);
      }
    },
    [storageKey]
  );

  // Hydrate answers, timer, and any persisted/Zalo-handoff submission on mount
  useEffect(() => {
    const currentHref = window.location.href;
    setPageHref(stripTrialHandoffFromUrl(currentHref));
    setIsZaloWebView(/Zalo/i.test(navigator.userAgent));

    const handoff = parseTrialHandoffFromLocation(currentHref);
    let persisted = null;
    try {
      persisted = parseTrialPersistedState(
        window.sessionStorage.getItem(storageKey)
      );
    } catch {
      persisted = null;
    }

    const effectiveStartedAt = persisted?.startedAtMs ?? Date.now();
    setStartedAtMs(effectiveStartedAt);
    setNowMs(Date.now());

    if (!handoff && persisted?.answers) {
      setPart1(persisted.answers.part1 ?? {});
      setPart2(persisted.answers.part2 ?? {});
      setPart3(persisted.answers.part3 ?? {});
    }

    if (handoff) {
      try {
        window.sessionStorage.setItem(
          storageKey,
          serializeTrialPersistedState({
            submissionId: handoff.submissionId,
            accessToken: handoff.accessToken,
            startedAtMs: effectiveStartedAt,
            answers: persisted?.answers ?? {},
          })
        );
      } catch {
        // Ignore sessionStorage restrictions
      }
      const cleanUrl = stripTrialHandoffFromUrl(currentHref);
      if (cleanUrl !== currentHref) {
        window.history.replaceState(null, "", cleanUrl);
      }
    }

    const activeRecovery =
      handoff ??
      (persisted?.submissionId && persisted?.accessToken
        ? {
            submissionId: persisted.submissionId,
            accessToken: persisted.accessToken,
          }
        : null);

    hydratedRef.current = true;

    if (activeRecovery) {
      void fetchSubmissionResult(
        activeRecovery.submissionId,
        activeRecovery.accessToken
      );
    }
  }, [fetchSubmissionResult, storageKey]);

  // Persist current draft & submission credentials in sessionStorage
  useEffect(() => {
    if (!hydratedRef.current) return;
    try {
      window.sessionStorage.setItem(
        storageKey,
        serializeTrialPersistedState({
          ...(result?.submissionId && accessToken
            ? { submissionId: result.submissionId, accessToken }
            : pendingRecovery
              ? {
                  submissionId: pendingRecovery.submissionId,
                  accessToken: pendingRecovery.accessToken,
                }
              : {}),
          startedAtMs,
          answers: { part1, part2, part3 },
        })
      );
    } catch {
      // Ignore sessionStorage restrictions
    }
  }, [
    accessToken,
    part1,
    part2,
    part3,
    pendingRecovery,
    result?.submissionId,
    startedAtMs,
    storageKey,
  ]);

  // Track lg breakpoint so hidden mobile PDF iframes unmount cleanly (prevents PDFium compositor bleed)
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const mq = window.matchMedia("(min-width: 1024px)");
    const sync = () => setIsDesktopLg(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  // 1-second timer tick while taking the trial exam
  useEffect(() => {
    if (result) return;
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [result]);

  const externalBaseHref = buildZaloExternalHandoffUrl(pageHref, {
    tenantSlug,
    isCookieTenant,
  });
  const handoffHref = buildTrialHandoffUrl(
    externalBaseHref,
    result?.submissionId ?? pendingRecovery?.submissionId,
    accessToken ?? pendingRecovery?.accessToken
  );

  async function handleCopyPageLink() {
    setCopyError(null);
    setManualCopyUrl(null);
    const fallbackUrl = buildZaloExternalHandoffUrl(
      stripTrialHandoffFromUrl(window.location.href),
      { tenantSlug, isCookieTenant }
    );
    const targetUrl =
      handoffHref ||
      externalBaseHref ||
      buildTrialHandoffUrl(
        fallbackUrl,
        result?.submissionId ?? pendingRecovery?.submissionId,
        accessToken ?? pendingRecovery?.accessToken
      );
    try {
      await navigator.clipboard.writeText(targetUrl);
      setCopiedPageLink(true);
      window.setTimeout(() => setCopiedPageLink(false), 2000);
    } catch {
      setCopyError(
        "Không thể tự động sao chép liên kết. Vui lòng chọn và sao chép đường dẫn bên dưới."
      );
      setManualCopyUrl(targetUrl);
    }
  }

  function setPart2Item(qNum: number, subIndex: number, value: boolean) {
    const key = String(qNum);
    setPart2((prev) => {
      const current: TrueFalseQuadNullable = prev[key]
        ? ([...prev[key]] as TrueFalseQuadNullable)
        : [null, null, null, null];
      current[subIndex] = current[subIndex] === value ? null : value;
      return { ...prev, [key]: current };
    });
  }

  function handleRetryExam() {
    const freshStart = Date.now();
    setResult(null);
    setAccessToken(null);
    setPendingRecovery(null);
    setHydrateError(null);
    setSubmitError(null);
    setUnlockError(null);
    setPart1({});
    setPart2({});
    setPart3({});
    setStartedAtMs(freshStart);
    setNowMs(freshStart);
    try {
      window.sessionStorage.setItem(
        storageKey,
        serializeTrialPersistedState({
          startedAtMs: freshStart,
          answers: {},
        })
      );
    } catch {
      // Ignore
    }
    const cleanUrl = stripTrialHandoffFromUrl(window.location.href);
    if (cleanUrl !== window.location.href) {
      window.history.replaceState(null, "", cleanUrl);
    }
  }

  async function handleSubmitTrial() {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    setSubmitError(null);

    try {
      const payload: StudentAnswersPayload = { part1, part2, part3 };
      const res = await fetch(`/api/public/trial-exams/${exam.id}/submit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ answers: payload, website: honeypot }),
      });
      const body = (await res.json()) as {
        accessToken?: string;
        result?: SubmissionResultState;
        error?: string;
      };
      if (!res.ok || !body.result || !body.accessToken) {
        throw new Error(body.error ?? "Không thể chấm điểm bài thi thử.");
      }
      setAccessToken(body.accessToken);
      setResult(body.result);
      setPendingRecovery(null);
      setHydrateError(null);
      setMobilePane("sheet");
    } catch (err) {
      setSubmitError(
        err instanceof Error ? err.message : "Nộp bài thất bại, vui lòng thử lại."
      );
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  async function handleUnlockSolution(e: React.FormEvent) {
    e.preventDefault();
    if (!result || !accessToken || unlocking) return;

    setUnlocking(true);
    setUnlockError(null);
    try {
      const res = await fetch(
        `/api/public/trial-submissions/${result.submissionId}/unlock`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            accessToken,
            fullName: fullName.trim(),
            phone: phone.trim(),
            schoolGrade: schoolGrade.trim() || null,
            consentAccepted,
            website: honeypot,
          }),
        }
      );
      const body = (await res.json()) as {
        result?: SubmissionResultState;
        error?: string;
      };
      if (!res.ok || !body.result) {
        throw new Error(body.error ?? "Không thể mở khóa đáp án chi tiết.");
      }
      setResult(body.result);
    } catch (err) {
      setUnlockError(
        err instanceof Error ? err.message : "Đăng ký mở khóa thất bại."
      );
    } finally {
      setUnlocking(false);
    }
  }

  const elapsedMs = Math.max(0, nowMs - startedAtMs);
  const totalDurationMs =
    exam.durationMinutes > 0 ? exam.durationMinutes * 60_000 : 0;
  const remainingMs =
    totalDurationMs > 0 ? Math.max(0, totalDurationMs - elapsedMs) : 0;
  const isLowRemaining = totalDurationMs > 0 && remainingMs <= 5 * 60_000;
  const isOverSuggestedTime = totalDurationMs > 0 && remainingMs === 0;

  const hasSolutionMaterials =
    result?.hasSolutionMaterials ?? exam.hasSolutionMaterials;

  return (
    <div className="min-h-screen bg-[#EEF2F7] text-[#0F172A]">
      {/* Top Identity Row (scrolls away cleanly on mobile so sticky bar stays ~88px compact) */}
      <div className="border-b border-[#E2E8F0] bg-white">
        <div className="mx-auto flex max-w-7xl items-center gap-3 px-4 py-2 sm:py-2.5">
          <Link
            href="/"
            className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#CBD5E1] bg-white px-3 text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC] sm:min-h-[38px]"
          >
            <ArrowLeft className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Trang chủ</span>
          </Link>
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs font-medium text-[#475569]">
              {brand.brandName} · Thi thử miễn phí
            </p>
            <h1 className="truncate text-sm font-bold text-[#0F172A] sm:text-base">
              {exam.title}
            </h1>
          </div>
        </div>
      </div>

      {/* Compact Sticky Timer + Mobile Pane Switcher */}
      <header className="sticky top-0 z-20 border-b border-[#D5DDE8] bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 px-4 py-1.5 text-xs font-medium text-[#475569] sm:py-2">
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            {!result && totalDurationMs > 0 ? (
              <>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 font-sans font-bold tabular-nums shadow-xs sm:px-3 sm:py-1.5 ${
                    isOverSuggestedTime
                      ? "border-[#DC2626] bg-[#DC2626] text-white"
                      : isLowRemaining
                        ? "border-[#F59E0B] bg-[#FEF3C7] text-[#92400E]"
                        : "border-[#0F172A] bg-[#0F172A] text-white"
                  }`}
                >
                  <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>
                    {isOverSuggestedTime ? (
                      "Hết giờ gợi ý"
                    ) : (
                      <>
                        Còn lại{" "}
                        <span className="tabular-nums">
                          {formatTrialDurationMs(remainingMs, "ceil")}
                        </span>
                      </>
                    )}
                  </span>
                </span>
                <span className="hidden items-center gap-1 rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] px-2.5 py-1.5 font-sans tabular-nums text-[#334155] sm:inline-flex">
                  Đã làm {formatTrialDurationMs(elapsedMs, "floor")}
                </span>
              </>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] px-2.5 py-1 tabular-nums text-[#334155] sm:py-1.5">
                <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{exam.durationMinutes} phút</span>
              </span>
            )}
            <span className="hidden items-center gap-1 rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] px-2.5 py-1.5 tabular-nums text-[#334155] sm:inline-flex">
              {part4Count > 0
                ? `${objectiveCount} câu TN + ${part4Count} tự luận`
                : `${exam.questionCount} câu`}
            </span>
          </div>

          {!result && (
            <span
              className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 font-semibold tabular-nums sm:py-1.5"
              style={{
                borderColor: `${accentTextOnLight}33`,
                backgroundColor: `${accentTextOnLight}10`,
                color: accentTextOnLight,
              }}
            >
              Đã chọn {answeredCount} / {totalObjectiveCount} câu
            </span>
          )}
        </div>

        {/* Mobile pane switcher */}
        <div className="grid grid-cols-2 border-t border-[#E2E8F0] bg-[#F8FAFC] lg:hidden">
          <button
            type="button"
            onClick={() => setMobilePane("pdf")}
            className={`min-h-[44px] cursor-pointer text-sm font-semibold ${
              mobilePane === "pdf" ? "border-b-2 bg-white" : "text-[#52525B]"
            }`}
            style={
              mobilePane === "pdf"
                ? { borderBottomColor: accentTextOnLight, color: accentTextOnLight }
                : undefined
            }
          >
            Đề bài PDF
          </button>
          <button
            type="button"
            onClick={() => setMobilePane("sheet")}
            className={`min-h-[44px] cursor-pointer text-sm font-semibold ${
              mobilePane === "sheet" ? "border-b-2 bg-white" : "text-[#52525B]"
            }`}
            style={
              mobilePane === "sheet"
                ? { borderBottomColor: accentTextOnLight, color: accentTextOnLight }
                : undefined
            }
          >
            {result ? "Kết quả & Đáp án" : "Phiếu trả lời"}
          </button>
        </div>
      </header>

      <main className="mx-auto grid max-w-7xl grid-cols-1 gap-6 p-4 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)] lg:p-6">
        {/* Left: Exam PDF / Image Sheet */}
        <section
          className={`${
            mobilePane === "pdf" ? "block" : "hidden lg:block"
          } overflow-hidden rounded-2xl border border-[#D5DDE8] bg-white`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#D5DDE8] bg-[#F1F5F9] px-4 py-2.5">
            <span className="flex items-center gap-2 text-sm font-semibold text-[#18181B]">
              <FileText
                className="h-4 w-4"
                style={{ color: accentTextOnLight }}
                aria-hidden="true"
              />
              <span>{isExamImage ? "Đề thi thử (Ảnh)" : "Đề thi thử (PDF)"}</span>
            </span>

            <div className="flex flex-wrap items-center gap-2">
              {examPdfUrl && isExamImage ? (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    aria-label="Thu nhỏ ảnh đề thi"
                    onClick={() =>
                      setZoomPct((prev) =>
                        Math.max(MIN_ZOOM_PCT, prev - ZOOM_STEP_PCT)
                      )
                    }
                    disabled={zoomPct <= MIN_ZOOM_PCT}
                    className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-[#D5DDE8] bg-white px-2 text-[#18181B] transition-colors hover:bg-[#F8FAFC] disabled:opacity-40 lg:min-h-[34px] lg:min-w-[34px]"
                  >
                    <ZoomOut className="h-4 w-4" aria-hidden="true" />
                  </button>
                  <span className="min-w-[3rem] text-center font-sans text-xs font-medium tabular-nums text-[#18181B]">
                    {zoomPct}%
                  </span>
                  <button
                    type="button"
                    aria-label="Phóng to ảnh đề thi"
                    onClick={() =>
                      setZoomPct((prev) =>
                        Math.min(MAX_ZOOM_PCT, prev + ZOOM_STEP_PCT)
                      )
                    }
                    disabled={zoomPct >= MAX_ZOOM_PCT}
                    className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-[#D5DDE8] bg-white px-2 text-[#18181B] transition-colors hover:bg-[#F8FAFC] disabled:opacity-40 lg:min-h-[34px] lg:min-w-[34px]"
                  >
                    <ZoomIn className="h-4 w-4" aria-hidden="true" />
                  </button>
                  {zoomPct !== 100 && (
                    <button
                      type="button"
                      aria-label="Đặt lại tỷ lệ 100%"
                      onClick={() => setZoomPct(100)}
                      className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-[#D5DDE8] bg-white px-2 text-[#52525B] transition-colors hover:bg-[#F8FAFC] lg:min-h-[34px] lg:min-w-[34px]"
                    >
                      <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>
              ) : null}

              {examPdfUrl ? (
                <button
                  type="button"
                  onClick={() => setMobileExpanded((prev) => !prev)}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[#D5DDE8] bg-white px-3 py-1.5 text-xs font-medium text-[#18181B] transition-colors hover:bg-[#F8FAFC] lg:hidden"
                >
                  {mobileExpanded ? (
                    <>
                      <Minimize2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Thu gọn đề</span>
                    </>
                  ) : (
                    <>
                      <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Mở rộng đề</span>
                    </>
                  )}
                </button>
              ) : null}

              {examPdfUrl && (
                <a
                  href={examPdfUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-[44px] items-center gap-1 rounded-lg px-2 text-xs font-semibold hover:underline lg:min-h-[34px]"
                  style={{ color: accentTextOnLight }}
                >
                  <span>Mở tab mới</span>
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                </a>
              )}
            </div>
          </div>

          {pdfRefreshError && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2 border-b border-[#FECACA] bg-[#FEF2F2] px-4 py-2 text-xs font-medium text-[#B91C1C]"
            >
              <span>{pdfRefreshError}</span>
              <button
                type="button"
                disabled={refreshingPdf}
                onClick={() => void refreshExamPdfUrl()}
                className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-[#FECACA] bg-white px-2.5 text-xs font-semibold text-[#B91C1C] hover:bg-[#FEF2F2] disabled:opacity-60 sm:min-h-[36px]"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${refreshingPdf ? "animate-spin" : ""}`}
                  aria-hidden="true"
                />
                <span>Làm mới liên kết đề</span>
              </button>
            </div>
          )}

          {!examPdfUrl ? (
            <div className="flex h-64 items-center justify-center p-6 text-sm text-[#52525B]">
              Đề thi chưa có tệp PDF đính kèm.
            </div>
          ) : isExamImage ? (
            <div
              className={`overflow-auto overscroll-contain bg-[#F8FAFC] p-3 transition-[height] duration-150 lg:h-[calc(100vh-170px)] ${
                mobileExpanded ? "h-[74vh]" : "h-[46vh]"
              }`}
            >
              <div className="mx-auto flex justify-center">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={examPdfUrl}
                  alt={`Đề thi ${exam.title}`}
                  style={{ width: `${zoomPct}%`, maxWidth: "none" }}
                  onError={() => {
                    if (!pdfAutoRetryRef.current) {
                      pdfAutoRetryRef.current = true;
                      void refreshExamPdfUrl();
                    } else {
                      setPdfRefreshError(
                        "Liên kết ảnh đề thi đã hết hạn. Vui lòng nhấn làm mới."
                      );
                    }
                  }}
                  className="rounded-lg border border-[#D5DDE8] bg-white object-contain"
                />
              </div>
            </div>
          ) : (
            <div
              className={`flex flex-col bg-[#F1F5F9] transition-[height] duration-150 lg:h-[calc(100vh-170px)] ${
                mobileExpanded ? "h-[74vh]" : "h-[46vh]"
              }`}
            >
              <div
                className={`flex flex-wrap items-center justify-between gap-2 border-b border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-xs font-medium text-[#92400E] ${
                  isZaloWebView ? "" : "lg:hidden"
                }`}
              >
                <span>
                  Đang xem trong Zalo? Mở bằng Safari / Chrome để hiển thị rõ
                  đề PDF.
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <a
                    href={handoffHref || externalBaseHref || pageHref || "#"}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[#F59E0B]/40 bg-white px-3 py-1.5 text-xs font-semibold text-[#92400E] transition-colors hover:bg-[#FEF3C7] lg:min-h-[34px]"
                  >
                    <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>Mở bằng Safari / Chrome</span>
                  </a>
                  <button
                    type="button"
                    onClick={() => void handleCopyPageLink()}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[#F59E0B]/40 bg-white px-3 py-1.5 text-xs font-semibold text-[#92400E] transition-colors hover:bg-[#FEF3C7] lg:min-h-[34px]"
                  >
                    {copiedPageLink ? (
                      <>
                        <Check
                          className="h-3.5 w-3.5 shrink-0 text-[#047857]"
                          aria-hidden="true"
                        />
                        <span>Đã sao chép</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>Sao chép link</span>
                      </>
                    )}
                  </button>
                </div>
                {copyError && (
                  <div
                    role="alert"
                    className="w-full space-y-1.5 rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-2.5 text-xs text-[#B91C1C]"
                  >
                    <p className="font-medium">{copyError}</p>
                    {manualCopyUrl && (
                      <input
                        type="text"
                        readOnly
                        value={manualCopyUrl}
                        onFocus={(e) => e.currentTarget.select()}
                        aria-label="Đường dẫn sao chép thủ công"
                        className="min-h-[44px] w-full rounded-md border border-[#FECACA] bg-white px-2.5 font-mono text-[11px] text-[#18181B] sm:min-h-[36px]"
                      />
                    )}
                  </div>
                )}
              </div>
              {mobilePane === "pdf" || isDesktopLg ? (
                <iframe
                  src={examPdfUrl}
                  title={`Đề thi ${exam.title}`}
                  onError={() => {
                    if (!pdfAutoRetryRef.current) {
                      pdfAutoRetryRef.current = true;
                      void refreshExamPdfUrl();
                    }
                  }}
                  className="min-h-0 w-full flex-1 bg-white"
                />
              ) : null}
            </div>
          )}
        </section>

        {/* Right: Answer Sheet OR Graded Result */}
        <section
          className={`${
            mobilePane === "sheet" ? "block" : "hidden lg:block"
          } space-y-5`}
        >
          {hydratingResult ? (
            <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-[#D5DDE8] bg-white p-10 text-center">
              <Loader2
                className="h-6 w-6 animate-spin"
                style={{ color: accentTextOnLight }}
              />
              <p className="text-sm font-medium text-[#52525B]">
                Đang khôi phục kết quả bài thi thử...
              </p>
            </div>
          ) : hydrateError && pendingRecovery ? (
            <div className="space-y-4 rounded-2xl border border-[#FECACA] bg-white p-5">
              <div className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-sm text-[#B91C1C]">
                {hydrateError}
              </div>
              <div className="flex flex-wrap gap-2.5">
                <button
                  type="button"
                  onClick={() =>
                    void fetchSubmissionResult(
                      pendingRecovery.submissionId,
                      pendingRecovery.accessToken
                    )
                  }
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold transition-opacity hover:opacity-90"
                  style={{ backgroundColor: accentColor, color: accentForeground }}
                >
                  Thử tải lại kết quả
                </button>
                <button
                  type="button"
                  onClick={() => setRetakeConfirmOpen(true)}
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-[#D5DDE8] bg-white px-4 text-sm font-semibold text-[#18181B] hover:bg-[#F1F5F9]"
                >
                  <RotateCcw className="h-4 w-4" aria-hidden="true" />
                  <span>Làm lại đề này</span>
                </button>
              </div>
            </div>
          ) : !result ? (
            <div className="wdh-card overflow-hidden">
              <div className="wdh-panel-head">
                <h2 className="text-base font-bold text-[#0F172A]">
                  Phiếu trả lời trắc nghiệm (GDPT 2018)
                </h2>
                <p className="mt-0.5 text-xs text-[#475569]">
                  Chấm điểm ngay lập tức không cần tạo tài khoản trước.
                </p>
              </div>
              <div className="space-y-5 p-5">

              {part4Count > 0 && (
                <div className="flex items-start gap-2.5 rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] px-3.5 py-3 text-xs leading-relaxed text-[#1E3A8A]">
                  <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#1D4ED8]" aria-hidden="true" />
                  <span>
                    Đề gốc có <strong>{part4Count} câu Tự luận</strong> (Phần IV
                    · {part4MaxScore} điểm). Bài thi thử trực tuyến chấm tự
                    động Phần I–III (tối đa{" "}
                    <strong className="tabular-nums">{maxAutoScore} điểm</strong>
                    ).
                  </span>
                </div>
              )}

              {/* Hidden anti-spam honeypot */}
              <input
                type="text"
                tabIndex={-1}
                autoComplete="off"
                value={honeypot}
                onChange={(e) => setHoneypot(e.target.value)}
                className="hidden"
                aria-hidden="true"
              />

              {/* Part 1 */}
              {exam.questionsSchema.part1.length > 0 && (
                <div className="space-y-3">
                  <h3 className="text-xs font-semibold text-[#52525B]">
                    Phần I · Trắc nghiệm 4 lựa chọn
                  </h3>
                  <div className="space-y-2">
                    {exam.questionsSchema.part1.map((q) => {
                      const key = String(q.questionNumber);
                      const chosen = part1[key] ?? null;
                      return (
                        <div
                          key={key}
                          className="flex items-center justify-between gap-2 rounded-xl border border-[#D5DDE8] bg-[#F8FAFC] px-3 py-2"
                        >
                          <span className="text-sm font-semibold tabular-nums">
                            Câu {q.questionNumber}
                          </span>
                          <div className="flex gap-1.5">
                            {MCQ_OPTIONS.map((opt) => (
                              <button
                                key={opt}
                                type="button"
                                aria-pressed={chosen === opt}
                                onClick={() =>
                                  setPart1((prev) => ({
                                    ...prev,
                                    [key]: prev[key] === opt ? null : opt,
                                  }))
                                }
                                className={`min-h-[44px] min-w-[44px] rounded-lg border text-sm font-semibold transition sm:h-10 sm:w-10 sm:min-h-[40px] sm:min-w-[40px] ${
                                  chosen === opt
                                    ? ""
                                    : "border-[#D5DDE8] bg-white text-[#18181B] hover:bg-[#F1F5F9]"
                                }`}
                                style={
                                  chosen === opt
                                    ? {
                                        borderColor: accentColor,
                                        backgroundColor: accentColor,
                                        color: accentForeground,
                                      }
                                    : undefined
                                }
                              >
                                {opt}
                              </button>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Part 2 */}
              {exam.questionsSchema.part2.length > 0 && (
                <div className="space-y-3">
                  <h3 className="text-xs font-semibold text-[#52525B]">
                    Phần II · Đúng / Sai (4 ý a, b, c, d)
                  </h3>
                  <div className="space-y-2.5">
                    {exam.questionsSchema.part2.map((q) => {
                      const key = String(q.questionNumber);
                      const quad = part2[key] ?? [null, null, null, null];
                      return (
                        <div
                          key={key}
                          className="rounded-xl border border-[#D5DDE8] bg-[#F8FAFC] p-3"
                        >
                          <p className="mb-2 text-sm font-semibold tabular-nums">
                            Câu {q.questionNumber}
                          </p>
                          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                            {TF_LABELS.map((lbl, idx) => (
                              <div
                                key={lbl}
                                className="flex items-center justify-between rounded-lg border border-[#D5DDE8] bg-white px-2.5 py-1.5"
                              >
                                <span className="text-xs font-semibold text-[#18181B]">
                                  {lbl})
                                </span>
                                <div className="flex gap-1">
                                  <button
                                    type="button"
                                    aria-pressed={quad[idx] === true}
                                    onClick={() =>
                                      setPart2Item(q.questionNumber, idx, true)
                                    }
                                    className={`min-h-[44px] min-w-[44px] rounded-md px-2.5 text-xs font-semibold sm:h-8 sm:min-h-[32px] sm:min-w-[36px] ${
                                      quad[idx] === true
                                        ? "bg-[#047857] text-white"
                                        : "bg-[#F8FAFC] text-[#52525B]"
                                    }`}
                                  >
                                    Đ
                                  </button>
                                  <button
                                    type="button"
                                    aria-pressed={quad[idx] === false}
                                    onClick={() =>
                                      setPart2Item(q.questionNumber, idx, false)
                                    }
                                    className={`min-h-[44px] min-w-[44px] rounded-md px-2.5 text-xs font-semibold sm:h-8 sm:min-h-[32px] sm:min-w-[36px] ${
                                      quad[idx] === false
                                        ? "bg-[#B91C1C] text-white"
                                        : "bg-[#F8FAFC] text-[#52525B]"
                                    }`}
                                  >
                                    S
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Part 3 */}
              {exam.questionsSchema.part3.length > 0 && (
                <div className="space-y-3">
                  <h3 className="text-xs font-semibold text-[#52525B]">
                    Phần III · Trả lời ngắn
                  </h3>
                  <div className="space-y-2">
                    {exam.questionsSchema.part3.map((q) => {
                      const key = String(q.questionNumber);
                      const currentVal = part3[key] ?? "";
                      return (
                        <div
                          key={key}
                          className="flex flex-col gap-1.5 rounded-xl border border-[#D5DDE8] bg-[#F8FAFC] px-3 py-2.5 sm:flex-row sm:items-center sm:gap-2 sm:py-2"
                        >
                          <label
                            htmlFor={`trial-part3-${key}`}
                            className="shrink-0 text-sm font-semibold tabular-nums text-[#18181B] sm:w-14"
                          >
                            Câu {q.questionNumber}
                          </label>
                          <div className="flex min-w-0 flex-1 items-center gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                setPart3((prev) => ({
                                  ...prev,
                                  [key]: toggleShortAnswerSign(prev[key] ?? ""),
                                }))
                              }
                              aria-label={`Đổi dấu âm dương câu ${q.questionNumber} Phần III`}
                              className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg border border-[#D5DDE8] bg-white font-sans text-base font-semibold text-[#18181B] transition-colors hover:bg-[#F1F5F9]"
                            >
                              ±
                            </button>
                            <input
                              id={`trial-part3-${key}`}
                              type="text"
                              inputMode="decimal"
                              value={currentVal}
                              onChange={(e) =>
                                setPart3((prev) => ({
                                  ...prev,
                                  [key]: e.target.value,
                                }))
                              }
                              placeholder="Nhập đáp số (VD: 12.5)"
                              maxLength={MAX_SHORT_ANSWER_LENGTH}
                              className="min-h-[44px] min-w-0 flex-1 rounded-lg border border-[#D5DDE8] bg-white px-3 text-sm tabular-nums placeholder:text-xs placeholder:text-[#52525B]/80 focus:border-[#1D4ED8] focus:outline-none sm:placeholder:text-sm"
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {submitError && (
                <div
                  role="alert"
                  className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-xs font-medium text-[#B91C1C]"
                >
                  {submitError}
                </div>
              )}

              <button
                type="button"
                onClick={() => setSubmitConfirmOpen(true)}
                disabled={submitting}
                className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl px-5 text-sm font-semibold shadow-sm transition-opacity hover:opacity-90 disabled:opacity-60"
                style={{ backgroundColor: accentColor, color: accentForeground }}
              >
                {submitting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Send className="h-4 w-4" />
                )}
                Nộp bài &amp; Xem điểm ngay
              </button>
              </div>
            </div>
          ) : (
            <div className="space-y-5">
              {/* Score Summary Card */}
              <div className="rounded-2xl border border-[#D5DDE8] bg-white p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-[#52525B]">
                    Kết quả chấm tự động
                  </p>
                  <button
                    type="button"
                    onClick={() => setRetakeConfirmOpen(true)}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[#D5DDE8] bg-[#F8FAFC] px-3 py-1.5 text-xs font-semibold text-[#18181B] hover:bg-[#F1F5F9] sm:min-h-[34px]"
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Làm lại đề này</span>
                  </button>
                </div>

                <div className="mt-2 flex items-baseline gap-2">
                  <span
                    className="text-3xl font-bold tabular-nums sm:text-4xl"
                    style={{ color: accentTextOnLight }}
                  >
                    {result.autoScore}
                  </span>
                  <span className="text-base font-semibold tabular-nums text-[#52525B]">
                    / {result.maxAutoScore} điểm trắc nghiệm
                  </span>
                </div>

                {part4Count > 0 && (
                  <p className="mt-2 text-xs text-[#52525B]">
                    Đề gốc gồm thêm {part4Count} câu Tự luận (Phần IV ·{" "}
                    {part4MaxScore}đ), không tính trong điểm tự động này.
                  </p>
                )}

                <div className="mt-3 flex flex-wrap gap-2 text-xs font-medium tabular-nums text-[#52525B]">
                  <span className="rounded-lg bg-[#F1F5F9] px-2.5 py-1">
                    Phần I: {result.part1Score}đ
                  </span>
                  <span className="rounded-lg bg-[#F1F5F9] px-2.5 py-1">
                    Phần II: {result.part2Score}đ
                  </span>
                  <span className="rounded-lg bg-[#F1F5F9] px-2.5 py-1">
                    Phần III: {result.part3Score}đ
                  </span>
                </div>

                {/* Per-question right/wrong + student answer */}
                <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {result.itemResults.map((item) => {
                    const chosenLabel = formatTrialStudentAnswerLabel(
                      item.part,
                      item.questionNumber,
                      result.answers
                    );
                    return (
                      <div
                        key={`${item.part}-${item.questionNumber}`}
                        className={`rounded-xl border px-3 py-2 text-xs ${
                          item.isCorrect
                            ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]"
                            : "border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 font-semibold">
                          <span className="tabular-nums">
                            P{item.part}·C{item.questionNumber}
                          </span>
                          <span className="inline-flex items-center gap-1 tabular-nums">
                            {item.isCorrect ? (
                              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                            ) : (
                              <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                            )}
                            {item.score}/{item.maxScore}
                          </span>
                        </div>
                        <p className="mt-1 truncate text-xs font-medium tabular-nums">
                          Bạn chọn: {chosenLabel}
                        </p>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* LOCKED Solution Gate OR UNLOCKED Answer Key & Solutions */}
              {result.locked ? (
                <form
                  onSubmit={handleUnlockSolution}
                  className="space-y-4 rounded-2xl border bg-white p-5"
                  style={{ borderColor: `${accentTextOnLight}4D` }}
                >
                  <div className="flex items-start gap-3">
                    <div
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
                      style={{
                        backgroundColor: `${accentTextOnLight}14`,
                        color: accentTextOnLight,
                      }}
                    >
                      <Lock className="h-5 w-5" aria-hidden="true" />
                    </div>
                    <div>
                      <h3 className="text-base font-bold text-[#18181B]">
                        {hasSolutionMaterials
                          ? "Mở khóa Đáp án chi tiết & Video chữa bài"
                          : "Mở khóa Đáp án chi tiết từng câu"}
                      </h3>
                      <p className="mt-1 text-xs text-[#52525B]">
                        {hasSolutionMaterials
                          ? `Để lại thông tin ngắn để xem ngay đáp án từng câu, file lời giải PDF và video chữa đề của ${brand.teacherName}.`
                          : `Để lại thông tin ngắn để xem ngay đáp án từng câu của ${brand.teacherName}. (Đề này chưa đính kèm file PDF hoặc video chữa bài.)`}
                      </p>
                    </div>
                  </div>

                  <div className="space-y-3">
                    <div>
                      <label
                        htmlFor="trial-lead-fullname"
                        className="text-xs font-medium text-[#52525B]"
                      >
                        Họ và tên học sinh *
                      </label>
                      <input
                        id="trial-lead-fullname"
                        type="text"
                        required
                        minLength={2}
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        placeholder="VD: Nguyễn Minh Anh"
                        className="mt-1 min-h-[44px] w-full rounded-xl border border-[#D5DDE8] bg-[#F8FAFC] px-3.5 text-sm focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
                      />
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div>
                        <label
                          htmlFor="trial-lead-phone"
                          className="text-xs font-medium text-[#52525B]"
                        >
                          Số điện thoại (Zalo) *
                        </label>
                        <input
                          id="trial-lead-phone"
                          type="tel"
                          required
                          value={phone}
                          onChange={(e) => setPhone(e.target.value)}
                          placeholder="0912345678"
                          className="mt-1 min-h-[44px] w-full rounded-xl border border-[#D5DDE8] bg-[#F8FAFC] px-3.5 text-sm tabular-nums focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor="trial-lead-grade"
                          className="text-xs font-medium text-[#52525B]"
                        >
                          Khối / Lớp hiện tại
                        </label>
                        <input
                          id="trial-lead-grade"
                          type="text"
                          value={schoolGrade}
                          onChange={(e) => setSchoolGrade(e.target.value)}
                          placeholder="VD: Lớp 9"
                          className="mt-1 min-h-[44px] w-full rounded-xl border border-[#D5DDE8] bg-[#F8FAFC] px-3.5 text-sm focus:border-[#1D4ED8] focus:bg-white focus:outline-none"
                        />
                      </div>
                    </div>

                    <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-[#D5DDE8] bg-[#F8FAFC] p-3 text-xs text-[#52525B]">
                      <input
                        type="checkbox"
                        checked={consentAccepted}
                        onChange={(e) => setConsentAccepted(e.target.checked)}
                        className="mt-0.5 h-4 w-4 accent-[#1D4ED8]"
                      />
                      <span>
                        Em / phụ huynh đồng ý cung cấp số điện thoại để{" "}
                        {brand.teacherName} gửi tài liệu và tư vấn lộ trình học
                        phù hợp.
                      </span>
                    </label>
                  </div>

                  {unlockError && (
                    <div
                      role="alert"
                      className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-xs font-medium text-[#B91C1C]"
                    >
                      {unlockError}
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={unlocking}
                    className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#047857] px-5 text-sm font-semibold text-white hover:bg-[#065F46] disabled:opacity-60"
                  >
                    {unlocking ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Unlock className="h-4 w-4" />
                    )}
                    Mở khóa đáp án &amp; lời giải ngay
                  </button>
                </form>
              ) : (
                <div className="space-y-4 rounded-2xl border border-[#A7F3D0] bg-white p-5">
                  <div className="flex items-center gap-2 text-sm font-bold text-[#047857]">
                    <Unlock className="h-4 w-4" aria-hidden="true" />
                    <span>Đã mở khóa Đáp án chi tiết &amp; Lời giải</span>
                  </div>

                  {/* Answer key table */}
                  {result.answerKey && (
                    <div className="space-y-3 rounded-xl border border-[#D5DDE8] bg-[#F8FAFC] p-4 text-xs">
                      {Object.keys(result.answerKey.part1).length > 0 && (
                        <div>
                          <p className="font-bold text-[#18181B]">
                            Đáp án Phần I:
                          </p>
                          <div className="mt-1.5 flex flex-wrap gap-2 tabular-nums">
                            {Object.entries(result.answerKey.part1).map(
                              ([q, ans]) => (
                                <span
                                  key={q}
                                  className="rounded-md border border-[#D5DDE8] bg-white px-2 py-1 font-semibold"
                                >
                                  Câu {q}: {ans}
                                  <span className="ml-1 font-normal text-[#52525B]">
                                    (Bạn chọn:{" "}
                                    {formatTrialStudentAnswerLabel(
                                      1,
                                      Number(q),
                                      result.answers
                                    )}
                                    )
                                  </span>
                                </span>
                              )
                            )}
                          </div>
                        </div>
                      )}
                      {Object.keys(result.answerKey.part2).length > 0 && (
                        <div>
                          <p className="font-bold text-[#18181B]">
                            Đáp án Phần II:
                          </p>
                          <div className="mt-1.5 space-y-1 tabular-nums">
                            {Object.entries(result.answerKey.part2).map(
                              ([q, quad]) => (
                                <div key={q}>
                                  <strong>Câu {q}:</strong>{" "}
                                  {quad
                                    .map((v, i) => `${TF_LABELS[i]}-${v ? "Đ" : "S"}`)
                                    .join(" · ")}{" "}
                                  <span className="text-[#52525B]">
                                    (Bạn chọn:{" "}
                                    {formatTrialStudentAnswerLabel(
                                      2,
                                      Number(q),
                                      result.answers
                                    )}
                                    )
                                  </span>
                                </div>
                              )
                            )}
                          </div>
                        </div>
                      )}
                      {Object.keys(result.answerKey.part3).length > 0 && (
                        <div>
                          <p className="font-bold text-[#18181B]">
                            Đáp án Phần III:
                          </p>
                          <div className="mt-1.5 flex flex-wrap gap-2 tabular-nums">
                            {Object.entries(result.answerKey.part3).map(
                              ([q, vals]) => (
                                <span
                                  key={q}
                                  className="rounded-md border border-[#D5DDE8] bg-white px-2 py-1 font-semibold"
                                >
                                  Câu {q}: {vals.join(" / ")}
                                  <span className="ml-1 font-normal text-[#52525B]">
                                    (Bạn chọn:{" "}
                                    {formatTrialStudentAnswerLabel(
                                      3,
                                      Number(q),
                                      result.answers
                                    )}
                                    )
                                  </span>
                                </span>
                              )
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {result.solutionPdfUrl ? (
                    <div className="space-y-3">
                      {isImageSheetUrl(result.solutionPdfUrl) && (
                        <div className="overflow-hidden rounded-xl border border-[#D5DDE8] bg-[#F8FAFC] p-2">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={result.solutionPdfUrl}
                            alt={`Lời giải chi tiết: ${exam.title}`}
                            className="mx-auto max-h-[540px] w-auto rounded-lg object-contain"
                          />
                        </div>
                      )}
                      <a
                        href={result.solutionPdfUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold transition-opacity hover:opacity-90"
                        style={{
                          backgroundColor: accentColor,
                          color: accentForeground,
                        }}
                      >
                        <FileText className="h-4 w-4" aria-hidden="true" />
                        <span>Xem / Tải file Lời giải chi tiết (PDF)</span>
                      </a>
                      {isZaloWebView && !isImageSheetUrl(result.solutionPdfUrl) && (
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-xs text-[#92400E]">
                          <span>
                            Nếu Zalo không mở được file PDF lời giải, hãy mở
                            trang này bằng Safari / Chrome:
                          </span>
                          <a
                            href={handoffHref || externalBaseHref || pageHref || "#"}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-[#F59E0B]/40 bg-white px-3 py-1.5 font-semibold text-[#92400E] hover:bg-[#FEF3C7] lg:min-h-[34px]"
                          >
                            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Mở bằng Safari / Chrome</span>
                          </a>
                        </div>
                      )}
                    </div>
                  ) : null}

                  {result.solutionYoutubeEmbedUrl && (
                    <div className="space-y-2">
                      <p className="flex items-center gap-1.5 text-xs font-semibold text-[#18181B]">
                        <Youtube className="h-4 w-4 text-[#B91C1C]" aria-hidden="true" />
                        Video chữa đề chi tiết
                      </p>
                      <div className="aspect-video overflow-hidden rounded-xl border border-[#D5DDE8]">
                        <iframe
                          src={result.solutionYoutubeEmbedUrl}
                          title="Video chữa đề"
                          className="h-full w-full"
                          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                          allowFullScreen
                        />
                      </div>
                    </div>
                  )}

                  {!result.solutionPdfUrl && !result.solutionYoutubeEmbedUrl && (
                    <p className="rounded-xl border border-[#D5DDE8] bg-[#F8FAFC] px-3.5 py-2.5 text-xs text-[#52525B]">
                      Đề thi thử này chỉ cung cấp bảng đáp án chi tiết ở trên
                      (chưa có file PDF hoặc video chữa bài).
                    </p>
                  )}
                </div>
              )}
            </div>
          )}
        </section>
      </main>

      {/* Submit confirmation modal */}
      {submitConfirmOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="trial-submit-confirm-title"
          className="wdh-modal-backdrop fixed inset-0 z-50 flex items-center justify-center p-4"
          onClick={() => {
            if (!submitting) setSubmitConfirmOpen(false);
          }}
        >
          <div
            className="wdh-modal-shell w-full max-w-md overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="border-b border-[#E2E8F0] px-5 py-4">
              <h3
                id="trial-submit-confirm-title"
                className="text-base font-bold text-[#0F172A]"
              >
                Xác nhận nộp bài thi thử?
              </h3>
            </div>
            <div className="space-y-3 px-5 py-4 text-sm text-[#475569]">
              <p className="tabular-nums">
                Bạn đã chọn{" "}
                <strong className="text-[#0F172A]">
                  {answeredCount} / {totalObjectiveCount}
                </strong>{" "}
                câu trắc nghiệm.
              </p>
              {answeredCount < totalObjectiveCount && (
                <div className="flex items-start gap-2.5 rounded-xl border border-[#FCD34D] bg-[#FFFBEB] px-3.5 py-2.5 text-xs font-medium leading-relaxed text-[#92400E]">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <p className="tabular-nums">
                    Còn {totalObjectiveCount - answeredCount} câu chưa chọn đáp án
                    (hoặc chưa chọn đủ 4 ý Đúng/Sai). Bạn vẫn có thể quay lại
                    kiểm tra trước khi chấm điểm.
                  </p>
                </div>
              )}
            </div>
            <div className="flex flex-col-reverse gap-2 border-t border-[#E2E8F0] bg-[#F8FAFC] px-5 py-3.5 sm:flex-row sm:justify-end">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setSubmitConfirmOpen(false)}
                className="min-h-[44px] cursor-pointer rounded-lg border border-[#CBD5E1] bg-white px-4 py-2 text-sm font-semibold text-[#334155] hover:bg-[#F1F5F9] disabled:opacity-60 sm:min-h-[38px]"
              >
                Quay lại làm tiếp
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => {
                  setSubmitConfirmOpen(false);
                  void handleSubmitTrial();
                }}
                className="inline-flex min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold shadow-xs transition-opacity hover:opacity-90 disabled:opacity-60 sm:min-h-[38px]"
                style={{ backgroundColor: accentColor, color: accentForeground }}
              >
                {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                <span>Xác nhận nộp bài</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Retake confirmation modal */}
      {retakeConfirmOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="trial-retake-confirm-title"
          className="wdh-modal-backdrop fixed inset-0 z-50 flex items-center justify-center p-4"
          onClick={() => setRetakeConfirmOpen(false)}
        >
          <div
            className="wdh-modal-shell w-full max-w-md overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="border-b border-[#E2E8F0] px-5 py-4">
              <h3
                id="trial-retake-confirm-title"
                className="text-base font-bold text-[#0F172A]"
              >
                Làm lại đề thi thử này?
              </h3>
            </div>
            <div className="px-5 py-4">
              <p className="text-sm leading-relaxed text-[#475569]">
                Các đáp án đã chọn và kết quả hiện tại trên trình duyệt sẽ được
                đặt lại để bạn bắt đầu lượt thi thử mới từ đầu.
              </p>
            </div>
            <div className="flex flex-col-reverse gap-2 border-t border-[#E2E8F0] bg-[#F8FAFC] px-5 py-3.5 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={() => setRetakeConfirmOpen(false)}
                className="min-h-[44px] cursor-pointer rounded-lg border border-[#CBD5E1] bg-white px-4 py-2 text-sm font-semibold text-[#334155] hover:bg-[#F1F5F9] sm:min-h-[38px]"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={() => {
                  setRetakeConfirmOpen(false);
                  handleRetryExam();
                }}
                className="inline-flex min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-lg bg-[#B91C1C] px-4 py-2 text-sm font-semibold text-white shadow-xs hover:bg-[#991B1B] sm:min-h-[38px]"
              >
                <RotateCcw className="h-4 w-4" aria-hidden="true" />
                <span>Xác nhận làm lại</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
