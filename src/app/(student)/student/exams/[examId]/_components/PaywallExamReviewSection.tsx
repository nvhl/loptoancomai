"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AttemptStatus } from "@prisma/client";
import { ImageDown, Loader2 } from "lucide-react";
import { BrandedScoreCardModal } from "@/components/reports/BrandedScoreCardModal";
import { ExamResultSummary } from "@/app/(student)/student/exams/[examId]/_components/ExamResultSummary";
import {
  type AttemptsListClientDto,
  type StudentExamSafeAccessClientDto,
  type SubmittedAttemptResultClientDto,
  buildExamRoomAttemptUrl,
  extractExamApiError,
  formatExamScore,
  formatViDateTime,
} from "@/app/(student)/student/exams/[examId]/_components/types";

export interface PaywallScoreCardBrandContext {
  brandName: string;
  teacherName: string;
  primaryColor: string;
  studentName: string;
  classGroupName: string | null;
}

interface PaywallExamReviewSectionProps {
  paywallAccess: StudentExamSafeAccessClientDto;
  attemptsList: AttemptsListClientDto;
  initialSubmittedResult: SubmittedAttemptResultClientDto;
  classGroupId: string | null;
  tenantSlug: string;
  isCookieTenant: boolean;
  scoreCardContext: PaywallScoreCardBrandContext;
}

const FINISHED_STATUS_SET = new Set<AttemptStatus>([
  "SUBMITTED",
  "WAITING_ESSAY",
  "GRADED",
]);

const PAYWALL_STATUS_LABELS: Record<AttemptStatus, string> = {
  IN_PROGRESS: "Đang làm",
  MCQ_LOCKED_UPLOADING_ESSAY: "Đang tải Tự luận",
  SUBMITTED: "Đã nộp",
  WAITING_ESSAY: "Chờ chấm Tự luận",
  GRADED: "Đã chấm điểm",
};

export function PaywallExamReviewSection({
  paywallAccess,
  attemptsList,
  initialSubmittedResult,
  classGroupId,
  tenantSlug,
  isCookieTenant,
  scoreCardContext,
}: PaywallExamReviewSectionProps) {
  const [selectedResult, setSelectedResult] =
    useState<SubmittedAttemptResultClientDto>(initialSubmittedResult);
  const [loadingAttemptId, setLoadingAttemptId] = useState<string | null>(null);
  const [attemptSwitchError, setAttemptSwitchError] = useState<string | null>(
    null
  );
  const [scoreCardOpen, setScoreCardOpen] = useState(false);

  const mountedRef = useRef(true);
  const prevInitialResultRef = useRef(initialSubmittedResult);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (prevInitialResultRef.current !== initialSubmittedResult) {
      prevInitialResultRef.current = initialSubmittedResult;
      setSelectedResult(initialSubmittedResult);
      setAttemptSwitchError(null);
    }
  }, [initialSubmittedResult]);

  const finishedAttempts = useMemo(
    () =>
      attemptsList.attempts.filter((item) =>
        FINISHED_STATUS_SET.has(item.status)
      ),
    [attemptsList.attempts]
  );

  const bestScore = useMemo(
    () =>
      finishedAttempts.reduce<number | null>((best, item) => {
        const score = item.totalScore ?? item.autoScore;
        if (score === null || !Number.isFinite(score)) return best;
        return best === null ? score : Math.max(best, score);
      }, null),
    [finishedAttempts]
  );

  const handleSelectAttempt = useCallback(
    async (targetAttemptId: string) => {
      if (
        loadingAttemptId !== null ||
        targetAttemptId === selectedResult.attempt.id
      ) {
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
          | { kind: "ACTIVE" };

        if (!mountedRef.current) {
          return;
        }

        if (data.kind === "SUBMITTED") {
          setSelectedResult(data.result);
          if (typeof window !== "undefined") {
            const nextHref = buildExamRoomAttemptUrl(
              window.location.pathname,
              window.location.search,
              targetAttemptId
            );
            const currentHref = `${window.location.pathname}${window.location.search}`;
            if (nextHref !== currentHref) {
              window.history.replaceState(window.history.state, "", nextHref);
            }
          }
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
    [loadingAttemptId, selectedResult.attempt.id]
  );

  const scoreCardPayload = useMemo(() => {
    if (!scoreCardOpen) {
      return null;
    }
    return {
      brandName: scoreCardContext.brandName,
      teacherName: scoreCardContext.teacherName,
      primaryColor: scoreCardContext.primaryColor,
      studentName: scoreCardContext.studentName,
      classGroupName: scoreCardContext.classGroupName,
      examTitle: paywallAccess.title,
      totalScore: selectedResult.attempt.totalScore,
      autoScore: selectedResult.attempt.autoScore,
      essayScore: selectedResult.attempt.essayScore,
      totalMaxScore: selectedResult.grading.totalMaxScore,
      teacherComment: selectedResult.attempt.teacherComment,
      autoComment: selectedResult.attempt.autoComment,
      submittedAt:
        selectedResult.attempt.submittedAt ?? selectedResult.attempt.startedAt,
    };
  }, [paywallAccess.title, scoreCardContext, scoreCardOpen, selectedResult]);

  return (
    <div className="space-y-5">
      <section className="overflow-hidden rounded-xl border border-[#E4E3DD] bg-white">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E4E3DD] px-5 py-3.5">
          <h2 className="text-base font-semibold text-[#18181B]">
            Lịch sử bài đã nộp ({finishedAttempts.length})
          </h2>
          <div className="flex flex-wrap items-center gap-2.5">
            {bestScore !== null ? (
              <span className="tabular-nums text-sm font-semibold text-[#1D4ED8]">
                Điểm cao nhất: {formatExamScore(bestScore)}/
                {formatExamScore(attemptsList.totalMaxScore)}
              </span>
            ) : null}
            <button
              type="button"
              onClick={() => setScoreCardOpen(true)}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[#E4E3DD] bg-[#F8F7F4] px-3 py-1.5 text-xs font-semibold text-[#18181B] transition-colors hover:bg-[#F2F0EA] sm:min-h-[36px]"
            >
              <ImageDown className="h-3.5 w-3.5 text-[#1D4ED8]" />
              <span>Phiếu điểm</span>
            </button>
          </div>
        </div>

        {attemptSwitchError ? (
          <div
            role="alert"
            className="border-b border-[#FECACA] bg-[#FEF2F2] px-5 py-3 text-sm text-[#B91C1C]"
          >
            {attemptSwitchError}
          </div>
        ) : null}

        <div className="divide-y divide-[#E4E3DD]">
          {finishedAttempts.map((item, idx) => {
            const isCurrent = item.id === selectedResult.attempt.id;
            const isLoadingThis = loadingAttemptId === item.id;

            return (
              <button
                key={item.id}
                type="button"
                disabled={loadingAttemptId !== null}
                aria-current={isCurrent ? "true" : undefined}
                onClick={() => void handleSelectAttempt(item.id)}
                className={`flex min-h-[44px] w-full flex-col gap-2 px-5 py-4 text-left transition-colors sm:flex-row sm:items-center sm:justify-between ${
                  isCurrent
                    ? "bg-[#EFF6FF]/45"
                    : "cursor-pointer hover:bg-[#F8F7F4]"
                } disabled:cursor-not-allowed disabled:opacity-70`}
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-[#18181B]">
                      Lần {finishedAttempts.length - idx}
                    </span>
                    <span className="inline-flex items-center rounded border border-[#E4E3DD] bg-[#F8F7F4] px-2 py-0.5 text-xs font-medium text-[#52525B]">
                      {PAYWALL_STATUS_LABELS[item.status]}
                    </span>
                    {isCurrent ? (
                      <span className="inline-flex items-center rounded-md border border-[#BFDBFE] bg-[#EFF6FF] px-2 py-0.5 text-xs font-medium text-[#1D4ED8]">
                        Đang xem
                      </span>
                    ) : null}
                  </div>
                  <p className="tabular-nums text-xs text-[#52525B]">
                    Nộp bài: {formatViDateTime(item.submittedAt) || "—"}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-3 tabular-nums text-sm">
                  <span className="text-xs text-[#52525B]">
                    Trắc nghiệm:{" "}
                    <strong className="text-[#18181B]">
                      {formatExamScore(item.autoScore)}
                    </strong>
                  </span>
                  {attemptsList.hasPart4 ? (
                    <span className="text-xs text-[#52525B]">
                      Tự luận:{" "}
                      <strong className="text-[#18181B]">
                        {formatExamScore(item.essayScore)}
                      </strong>
                    </span>
                  ) : null}
                  <span className="rounded-md bg-[#EFF6FF] px-2.5 py-1 text-sm font-semibold text-[#1D4ED8]">
                    Tổng: {formatExamScore(item.totalScore)}/
                    {formatExamScore(attemptsList.totalMaxScore)}
                  </span>
                  {!isCurrent ? (
                    <span className="inline-flex items-center gap-1 rounded-md border border-[#E4E3DD] bg-white px-2.5 py-1 text-xs font-medium text-[#1D4ED8]">
                      {isLoadingThis ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : null}
                      <span>{isLoadingThis ? "Đang tải..." : "Xem chi tiết"}</span>
                    </span>
                  ) : null}
                </div>
              </button>
            );
          })}
        </div>
      </section>

      <ExamResultSummary
        access={paywallAccess}
        submittedResult={selectedResult}
        attemptsList={attemptsList}
        classGroupId={classGroupId}
        tenantSlug={tenantSlug}
        isCookieTenant={isCookieTenant}
        paywallLocked={true}
        hideAttemptHistorySection={true}
        hideTopBackLink={true}
        isStartingRetry={false}
        retryError={null}
        onRetry={() => {}}
        onOpenScoreCard={() => setScoreCardOpen(true)}
      />

      <BrandedScoreCardModal
        payload={scoreCardPayload}
        onClose={() => setScoreCardOpen(false)}
      />
    </div>
  );
}
