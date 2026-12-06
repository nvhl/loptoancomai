"use client";

import type { AttemptStatus, ExamMode } from "@prisma/client";
import {
  AlertTriangle,
  Check,
  Clock,
  Loader2,
  Lock,
  Send,
  WifiOff,
} from "lucide-react";
import type { DraftSyncState } from "@/app/(student)/student/exams/[examId]/_hooks/useTwoTierExamDraft";
import {
  type AutoTransitionKind,
  formatCountdownMs,
  resolveExamSubmitButtonLabel,
} from "@/app/(student)/student/exams/[examId]/_components/types";

interface ExamTimerBarProps {
  mode: ExamMode;
  status: AttemptStatus;
  remainingMs: number | null;
  draftSyncState: DraftSyncState;
  lastSyncedAt: string | null;
  tabSwitchCount: number;
  maxTabSwitches: number;
  autoSubmitOnMaxTab: boolean;
  answeredCount: number;
  totalObjectiveCount: number;
  isSubmitting: boolean;
  isAutoTransitioning: boolean;
  autoTransitionKind?: AutoTransitionKind;
  isRetryLockMcq?: boolean;
  canManualLockMcq?: boolean;
  onRequestManualLockMcq?: () => void;
  onRequestSubmit: () => void;
}

function formatSyncTime(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString("vi-VN", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function renderDraftIndicator(
  syncState: DraftSyncState,
  lastSyncedAt: string | null
) {
  switch (syncState) {
    case "saving":
      return (
        <span className="inline-flex items-center gap-1.5 rounded-md border border-[#BFDBFE] bg-[#EFF6FF] px-2.5 py-1 text-xs font-medium text-[#1D4ED8]">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          <span>Đang lưu nháp...</span>
        </span>
      );
    case "saved": {
      const timeLabel = formatSyncTime(lastSyncedAt);
      return (
        <span className="inline-flex items-center gap-1.5 rounded-md border border-[#A7F3D0] bg-[#ECFDF5] px-2.5 py-1 text-xs font-medium text-[#047857]">
          <Check className="h-3.5 w-3.5" />
          <span>{timeLabel ? `Đã lưu ${timeLabel}` : "Đã lưu nháp"}</span>
        </span>
      );
    }
    case "offline":
      return (
        <span className="inline-flex items-center gap-1.5 rounded-md border border-[#FDE68A] bg-[#FFFBEB] px-2.5 py-1 text-xs font-medium text-[#B45309]">
          <WifiOff className="h-3.5 w-3.5" />
          <span>Mất mạng · Đã lưu trên máy</span>
        </span>
      );
    case "error":
      return (
        <span className="inline-flex items-center gap-1.5 rounded-md border border-[#FECACA] bg-[#FEF2F2] px-2.5 py-1 text-xs font-medium text-[#B91C1C]">
          <AlertTriangle className="h-3.5 w-3.5" />
          <span>Chưa đồng bộ máy chủ (đã lưu trên máy)</span>
        </span>
      );
    case "locked":
      return (
        <span className="inline-flex items-center gap-1.5 rounded-md border border-[#FDE68A] bg-[#FFFBEB] px-2.5 py-1 text-xs font-medium text-[#B45309]">
          <Lock className="h-3.5 w-3.5" />
          <span>Trắc nghiệm đã khóa</span>
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1.5 rounded-md border border-[#D5DDE8] bg-[#F1F5F9] px-2.5 py-1 text-xs font-medium text-[#52525B]">
          <span>Lưu nháp trên máy · Tự đồng bộ 45s</span>
        </span>
      );
  }
}

export function ExamTimerBar({
  mode,
  status,
  remainingMs,
  draftSyncState,
  lastSyncedAt,
  tabSwitchCount,
  maxTabSwitches,
  autoSubmitOnMaxTab,
  answeredCount,
  totalObjectiveCount,
  isSubmitting,
  isAutoTransitioning,
  autoTransitionKind = null,
  isRetryLockMcq = false,
  canManualLockMcq = false,
  onRequestManualLockMcq,
  onRequestSubmit,
}: ExamTimerBarProps) {
  const isPhase2Essay = status === "MCQ_LOCKED_UPLOADING_ESSAY";
  const isTimed = mode === "TIMED_EXAM" && remainingMs !== null;
  const countdownText = isTimed ? formatCountdownMs(remainingMs) : "";

  let timerToneClass =
    "border-[#0F172A] bg-[#0F172A] text-white shadow-xs";
  if (isTimed && remainingMs <= 60_000) {
    timerToneClass = "border-[#DC2626] bg-[#DC2626] text-white shadow-xs";
  } else if (isTimed && remainingMs <= 5 * 60_000) {
    timerToneClass = "border-[#F59E0B] bg-[#FEF3C7] text-[#92400E]";
  }

  return (
    <div className="space-y-2.5">
      <div className="wdh-card flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div className="flex flex-wrap items-center gap-2.5">
          {mode === "PRACTICE" ? (
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-3 py-1.5 text-sm font-semibold text-[#1D4ED8]">
              <Clock className="h-4 w-4" />
              <span>Luyện tập tự do</span>
            </span>
          ) : (
            <div
              aria-live="off"
              className={`inline-flex items-center gap-2 rounded-lg border px-3.5 py-1.5 ${timerToneClass}`}
            >
              <Clock className="h-4 w-4 shrink-0" />
              <span className="text-xs font-medium opacity-85">
                {isPhase2Essay ? "Hạn nộp Tự luận" : "Còn lại"}
              </span>
              <span className="tabular-nums font-mono text-base font-bold tracking-tight sm:text-lg">
                {countdownText || "--:--"}
              </span>
            </div>
          )}

          <span className="tabular-nums rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] px-2.5 py-1 text-xs font-semibold text-[#0F172A]">
            Đã làm {answeredCount}/{totalObjectiveCount} câu
          </span>

          {renderDraftIndicator(draftSyncState, lastSyncedAt)}

          {mode === "TIMED_EXAM" && tabSwitchCount > 0 ? (
            <span className="tabular-nums inline-flex items-center gap-1.5 rounded-md border border-[#FECACA] bg-[#FEF2F2] px-2.5 py-1 text-xs font-semibold text-[#B91C1C]">
              <AlertTriangle className="h-3.5 w-3.5" />
              <span>
                Chuyển tab: {tabSwitchCount}
                {autoSubmitOnMaxTab && maxTabSwitches > 0
                  ? `/${maxTabSwitches}`
                  : " lần"}
              </span>
            </span>
          ) : null}
        </div>

        <div className="hidden shrink-0 items-center gap-2 lg:flex">
          {canManualLockMcq && onRequestManualLockMcq ? (
            <button
              type="button"
              onClick={onRequestManualLockMcq}
              disabled={isSubmitting || isAutoTransitioning}
              className="inline-flex min-h-[38px] shrink-0 items-center justify-center gap-1.5 rounded-lg border border-[#F59E0B] bg-[#FFFBEB] px-3 py-2 text-xs font-semibold text-[#92400E] transition-colors duration-150 hover:bg-[#FEF3C7] disabled:cursor-not-allowed disabled:opacity-60"
            >
              <Lock className="h-3.5 w-3.5 shrink-0" />
              <span>Khóa Trắc nghiệm &amp; Chuyển sang chụp Tự luận</span>
            </button>
          ) : null}

          <button
            type="button"
            onClick={onRequestSubmit}
            disabled={isSubmitting || isAutoTransitioning}
            className="inline-flex min-h-[38px] shrink-0 items-center justify-center gap-2 rounded-lg bg-[#1D4ED8] px-4 py-2 text-sm font-medium text-white transition-colors duration-150 hover:bg-[#1E40AF] disabled:cursor-not-allowed disabled:opacity-60"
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
                shouldRetryLockMcq: isRetryLockMcq,
                isPhase2Essay,
                variant: "bar",
              })}
            </span>
          </button>
        </div>
      </div>

      {isPhase2Essay ? (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-4 py-3 text-sm font-medium text-[#B45309]"
        >
          <Lock className="mt-0.5 h-4 w-4 shrink-0" />
          <p className="tabular-nums">
            Đã khóa phần Trắc nghiệm — Bạn còn{" "}
            <span className="font-sans font-bold tabular-nums">
              {countdownText || "00:00"}
            </span>{" "}
            để chụp &amp; tải ảnh bài Tự luận
          </p>
        </div>
      ) : null}
    </div>
  );
}
