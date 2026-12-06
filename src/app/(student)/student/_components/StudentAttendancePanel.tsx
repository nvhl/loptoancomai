"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import type { AttendanceStatus } from "@prisma/client";
import {
  ArrowRight,
  BookOpen,
  CalendarDays,
  Loader2,
  RefreshCw,
} from "lucide-react";
import { formatVnDisplayDate } from "@/modules/attendance/dates";
import type { StudentAttendanceHistoryDto } from "@/modules/attendance/service";
import {
  reconcileAttendancePropSync,
  resolveAttendancePanelBodyState,
} from "@/app/(student)/student/_lib/portal-helpers";

interface StudentAttendancePanelProps {
  initialHistory: StudentAttendanceHistoryDto;
}

const STUDENT_STATUS_UI: Record<
  AttendanceStatus,
  { label: string; badgeClass: string }
> = {
  PRESENT: {
    label: "Có mặt",
    badgeClass: "border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]",
  },
  ABSENT: {
    label: "Vắng không phép",
    badgeClass: "border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]",
  },
  EXCUSED: {
    label: "Vắng có phép",
    badgeClass: "border-[#DDD6FE] bg-[#F5F3FF] text-[#6D28D9]",
  },
  LATE: {
    label: "Đi muộn",
    badgeClass: "border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]",
  },
  MAKEUP: {
    label: "Học bù ca khác",
    badgeClass: "border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8]",
  },
};

export function StudentAttendancePanel({
  initialHistory,
}: StudentAttendancePanelProps) {
  const [month, setMonth] = useState(initialHistory.month);
  const [history, setHistory] =
    useState<StudentAttendanceHistoryDto>(initialHistory);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);

  const reqSeqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const isFirstRef = useRef(true);
  const prevInitialHistoryRef = useRef(initialHistory);
  const skipNextFetchRef = useRef(false);

  useEffect(() => {
    if (prevInitialHistoryRef.current === initialHistory) {
      return;
    }
    const previousInitialMonth = prevInitialHistoryRef.current.month;
    prevInitialHistoryRef.current = initialHistory;

    const reconciled = reconcileAttendancePropSync({
      currentMonth: month,
      currentHistory: history,
      previousInitialMonth,
      nextInitialHistory: initialHistory,
    });

    if (reconciled.shouldSync) {
      if (reconciled.nextMonth !== month) {
        skipNextFetchRef.current = true;
        setMonth(reconciled.nextMonth);
      }
      setHistory(reconciled.nextHistory);
      setError(null);
    }
  }, [initialHistory, month, history]);

  useEffect(() => {
    if (isFirstRef.current) {
      isFirstRef.current = false;
      return;
    }
    if (skipNextFetchRef.current) {
      skipNextFetchRef.current = false;
      return;
    }

    const seq = ++reqSeqRef.current;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setError(null);
    fetch(`/api/student/attendance?month=${encodeURIComponent(month)}`, {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (res) => {
        if (seq !== reqSeqRef.current) return;
        if (!res.ok) {
          const payload = (await res.json().catch(() => null)) as {
            error?: unknown;
          } | null;
          const message =
            typeof payload?.error === "string" && payload.error.trim()
              ? payload.error
              : "Không thể tải lịch sử chuyên cần lúc này. Vui lòng thử lại.";
          setError(message);
          return;
        }
        const data = (await res.json()) as {
          history: StudentAttendanceHistoryDto;
        };
        if (seq === reqSeqRef.current && data.history) {
          setHistory(data.history);
          setError(null);
        }
      })
      .catch((err) => {
        if (err instanceof Error && err.name === "AbortError") {
          return;
        }
        if (seq === reqSeqRef.current) {
          setError("Không thể kết nối máy chủ để tải lịch sử chuyên cần.");
        }
      })
      .finally(() => {
        if (seq === reqSeqRef.current) {
          setLoading(false);
        }
      });

    return () => {
      reqSeqRef.current += 1;
      controller.abort();
    };
  }, [month, retryNonce]);

  const bodyState = resolveAttendancePanelBodyState({
    loading,
    error,
    recordCount: history.records.length,
  });

  return (
    <div className="space-y-5">
      {/* Prominent Makeup Lessons Banner when student was ABSENT/EXCUSED */}
      {history.pendingMakeupLessons.length > 0 && (
        <section
          aria-labelledby="makeup-lessons-heading"
          className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-5"
        >
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white text-[#B45309] ring-1 ring-[#FDE68A]">
              <BookOpen className="h-4 w-4" />
            </div>
            <div className="min-w-0 flex-1 space-y-3">
              <div>
                <h2
                  id="makeup-lessons-heading"
                  className="text-base font-semibold text-[#92400E]"
                >
                  Bài giảng cần xem bù ({history.pendingMakeupLessons.length})
                </h2>
                <p className="mt-0.5 text-xs text-[#B45309]">
                  Các buổi bạn vắng mặt đã được giáo viên gắn bài giảng tương ứng để tự ôn tập bù kiến thức.
                </p>
              </div>

              <div className="grid gap-2.5 sm:grid-cols-2">
                {history.pendingMakeupLessons.map((item) => {
                  const statusUi = STUDENT_STATUS_UI[item.status];
                  return (
                    <div
                      key={item.lessonId}
                      className="flex flex-col justify-between gap-2.5 rounded-lg border border-[#FDE68A] bg-white p-3.5"
                    >
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5 text-xs">
                          <span className="font-sans font-semibold text-[#18181B] tabular-nums">
                            Ngày {formatVnDisplayDate(item.sessionDate)}
                          </span>
                          <span
                            className={`inline-flex items-center rounded border px-1.5 py-0.5 font-medium ${statusUi.badgeClass}`}
                          >
                            {statusUi.label}
                          </span>
                        </div>
                        <p className="text-sm font-semibold text-[#18181B]">
                          {item.lessonTitle}
                        </p>
                        <p className="text-xs text-[#52525B]">
                          {item.classGroupName} · {item.chapterTitle}
                        </p>
                      </div>

                      <Link
                        href={item.href}
                        className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg bg-[#1D4ED8] px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#1E40AF] sm:min-h-[38px]"
                      >
                        <span>Xem bài học bù</span>
                        <ArrowRight className="h-3.5 w-3.5" />
                      </Link>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Attendance History Section */}
      <section
        aria-labelledby="student-attendance-heading"
        className="wdh-card overflow-hidden"
      >
        <div className="wdh-panel-head flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <CalendarDays className="h-4 w-4 text-[#1D4ED8]" />
            <div>
              <h2
                id="student-attendance-heading"
                className="text-base font-bold tracking-[-0.01em] text-[#0F172A]"
              >
                Lịch sử chuyên cần theo tháng
              </h2>
              <p className="text-xs text-[#475569]">
                Theo dõi số buổi đi học, đi muộn và nghỉ học của bạn.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <label
              htmlFor="student-attendance-month"
              className="text-xs font-semibold text-[#334155]"
            >
              Tháng:
            </label>
            <input
              id="student-attendance-month"
              type="month"
              value={month}
              onChange={(e) => setMonth(e.target.value)}
              className="wdh-input min-h-[44px] px-3 py-1.5 font-sans text-sm tabular-nums sm:min-h-[36px]"
            />
          </div>
        </div>

        {/* Monthly counts summary */}
        <div className="grid grid-cols-3 divide-x divide-y divide-[#E2E8F0] border-b border-[#E2E8F0] bg-[#F8FAFC] sm:grid-cols-6 sm:divide-y-0">
          <div className="px-4 py-3">
            <div className="text-xs font-medium text-[#475569]">Buổi đi học</div>
            <div
              className={`mt-0.5 font-sans text-lg tabular-nums ${
                history.summary.attendedCount > 0
                  ? "font-bold text-[#1D4ED8]"
                  : "font-normal text-[#64748B]"
              }`}
            >
              {history.summary.attendedCount}
            </div>
          </div>
          <div className="px-4 py-3">
            <div className="text-xs font-medium text-[#475569]">Có mặt</div>
            <div
              className={`mt-0.5 font-sans text-lg tabular-nums ${
                history.summary.presentCount > 0
                  ? "font-bold text-[#047857]"
                  : "font-normal text-[#64748B]"
              }`}
            >
              {history.summary.presentCount}
            </div>
          </div>
          <div className="px-4 py-3">
            <div className="text-xs font-medium text-[#475569]">Đi muộn</div>
            <div
              className={`mt-0.5 font-sans text-lg tabular-nums ${
                history.summary.lateCount > 0
                  ? "font-bold text-[#B45309]"
                  : "font-normal text-[#64748B]"
              }`}
            >
              {history.summary.lateCount}
            </div>
          </div>
          <div className="px-4 py-3">
            <div className="text-xs font-medium text-[#475569]">Học bù</div>
            <div
              className={`mt-0.5 font-sans text-lg tabular-nums ${
                history.summary.makeupCount > 0
                  ? "font-bold text-[#1D4ED8]"
                  : "font-normal text-[#64748B]"
              }`}
            >
              {history.summary.makeupCount}
            </div>
          </div>
          <div className="px-4 py-3">
            <div className="text-xs font-medium text-[#475569]">Vắng CP</div>
            <div
              className={`mt-0.5 font-sans text-lg tabular-nums ${
                history.summary.excusedCount > 0
                  ? "font-bold text-[#6D28D9]"
                  : "font-normal text-[#64748B]"
              }`}
            >
              {history.summary.excusedCount}
            </div>
          </div>
          <div className="px-4 py-3">
            <div className="text-xs font-medium text-[#475569]">Vắng KP</div>
            <div
              className={`mt-0.5 font-sans text-lg tabular-nums ${
                history.summary.absentCount > 0
                  ? "font-bold text-[#B91C1C]"
                  : "font-normal text-[#64748B]"
              }`}
            >
              {history.summary.absentCount}
            </div>
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className={`flex flex-wrap items-center justify-between gap-3 bg-[#FEF2F2] px-5 py-3 text-sm text-[#B91C1C] ${
              bodyState === "error" ? "" : "border-b border-[#FECACA]"
            }`}
          >
            <span>{error}</span>
            <button
              type="button"
              disabled={loading}
              onClick={() => setRetryNonce((n) => n + 1)}
              className="inline-flex min-h-[44px] shrink-0 cursor-pointer items-center gap-1.5 rounded-lg bg-[#B91C1C] px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#991B1B] disabled:opacity-60 sm:min-h-[36px]"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`}
              />
              <span>Thử lại</span>
            </button>
          </div>
        )}

        {bodyState === "loading" ? (
          <div className="flex items-center justify-center gap-2 px-5 py-10 text-sm text-[#475569]">
            <Loader2 className="h-4 w-4 animate-spin text-[#1D4ED8]" />
            <span>Đang tải lịch sử chuyên cần...</span>
          </div>
        ) : bodyState === "error" ? null : bodyState === "empty" ? (
          <div className="px-5 py-10 text-center text-sm text-[#475569]">
            Chưa có bản ghi điểm danh nào trong tháng {history.month}.
          </div>
        ) : (
          <div className="divide-y divide-[#E2E8F0]">
            {history.records.map((rec) => {
              const statusUi = STUDENT_STATUS_UI[rec.status];
              return (
                <div
                  key={rec.id}
                  className="flex flex-col gap-2 px-5 py-3.5 hover:bg-[#F8FAFC]/80 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-sans text-sm font-semibold text-[#0F172A] tabular-nums">
                        {formatVnDisplayDate(rec.sessionDate)}
                      </span>
                      <span
                        className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-semibold ${statusUi.badgeClass}`}
                      >
                        {statusUi.label}
                      </span>
                      <span className="text-xs text-[#475569]">
                        {rec.courseTitle} · {rec.classGroupName}
                      </span>
                    </div>
                    {rec.sessionNote && (
                      <p className="text-xs text-[#475569]">
                        Nội dung buổi học: {rec.sessionNote}
                      </p>
                    )}
                    {rec.note && (
                      <p className="text-xs text-[#475569]">
                        Ghi chú của giáo viên: {rec.note}
                      </p>
                    )}
                  </div>

                  {rec.makeupLesson && (
                    <Link
                      href={rec.makeupLesson.href}
                      className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-lg border border-[#93C5FD] bg-[#EFF6FF] px-3 py-1.5 text-xs font-semibold text-[#1D4ED8] hover:bg-[#DBEAFE] sm:min-h-[34px]"
                    >
                      <BookOpen className="h-3.5 w-3.5" />
                      <span>Xem bù: {rec.makeupLesson.lessonTitle}</span>
                    </Link>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
