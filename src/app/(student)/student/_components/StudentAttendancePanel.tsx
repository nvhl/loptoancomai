"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import type { AttendanceStatus } from "@prisma/client";
import {
  ArrowRight,
  BookOpen,
  CalendarDays,
  Loader2,
} from "lucide-react";
import { formatVnDisplayDate } from "@/modules/attendance/dates";
import type { StudentAttendanceHistoryDto } from "@/modules/attendance/service";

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
    badgeClass: "border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]",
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

  const reqSeqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const isFirstRef = useRef(true);

  useEffect(() => {
    if (isFirstRef.current) {
      isFirstRef.current = false;
      return;
    }

    const seq = ++reqSeqRef.current;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    fetch(`/api/student/attendance?month=${encodeURIComponent(month)}`, {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (res) => {
        if (seq !== reqSeqRef.current || !res.ok) return;
        const data = (await res.json()) as {
          history: StudentAttendanceHistoryDto;
        };
        if (seq === reqSeqRef.current && data.history) {
          setHistory(data.history);
        }
      })
      .catch(() => {
        // Ignore aborted fetches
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
  }, [month]);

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
                  Các buổi bạn vắng mặt đã được cô giáo gắn bài giảng tương ứng để tự ôn tập bù kiến thức.
                </p>
              </div>

              <div className="grid gap-2.5 sm:grid-cols-2">
                {history.pendingMakeupLessons.map((item) => {
                  const statusUi = STUDENT_STATUS_UI[item.status];
                  return (
                    <div
                      key={`${item.sessionDate}-${item.lessonId}-${item.classGroupId}`}
                      className="flex flex-col justify-between gap-2.5 rounded-lg border border-[#FDE68A] bg-white p-3.5"
                    >
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                          <span className="font-mono font-semibold text-[#18181B] tabular-nums">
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
                        className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg bg-[#1D4ED8] px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#1E40AF] sm:min-h-[36px]"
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
        className="overflow-hidden rounded-xl border border-[#E4E3DD] bg-white"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E4E3DD] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <CalendarDays className="h-5 w-5 text-[#1D4ED8]" />
            <div>
              <h2
                id="student-attendance-heading"
                className="text-base font-semibold tracking-[-0.01em] text-[#18181B]"
              >
                Lịch sử chuyên cần theo tháng
              </h2>
              <p className="text-xs text-[#52525B]">
                Theo dõi số buổi đi học, đi muộn và nghỉ học của bạn.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <label
              htmlFor="student-attendance-month"
              className="text-xs font-medium text-[#52525B]"
            >
              Tháng:
            </label>
            <input
              id="student-attendance-month"
              type="month"
              value={month}
              onChange={(e) => setMonth(e.target.value)}
              className="min-h-[44px] rounded-lg border border-[#E4E3DD] bg-white px-3 py-1.5 font-mono text-sm text-[#18181B] sm:min-h-[36px]"
            />
          </div>
        </div>

        {/* Monthly counts summary */}
        <div className="grid grid-cols-3 gap-2 border-b border-[#E4E3DD] bg-[#F8F7F4]/70 px-5 py-3.5 sm:grid-cols-6">
          <div>
            <div className="text-[11px] text-[#52525B]">Buổi đi học</div>
            <div className="font-mono text-base font-bold text-[#1D4ED8] tabular-nums">
              {history.summary.attendedCount}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-[#52525B]">Có mặt</div>
            <div className="font-mono text-base font-bold text-[#047857] tabular-nums">
              {history.summary.presentCount}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-[#52525B]">Đi muộn</div>
            <div className="font-mono text-base font-bold text-[#B45309] tabular-nums">
              {history.summary.lateCount}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-[#52525B]">Học bù</div>
            <div className="font-mono text-base font-bold text-[#1D4ED8] tabular-nums">
              {history.summary.makeupCount}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-[#52525B]">Vắng CP</div>
            <div className="font-mono text-base font-bold text-[#B45309] tabular-nums">
              {history.summary.excusedCount}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-[#52525B]">Vắng KP</div>
            <div className="font-mono text-base font-bold text-[#B91C1C] tabular-nums">
              {history.summary.absentCount}
            </div>
          </div>
        </div>

        {loading ? (
          <div className="flex items-center justify-center gap-2 px-5 py-10 text-sm text-[#52525B]">
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>Đang tải lịch sử chuyên cần...</span>
          </div>
        ) : history.records.length === 0 ? (
          <div className="px-5 py-10 text-center text-sm text-[#52525B]">
            Chưa có bản ghi điểm danh nào trong tháng {history.month}.
          </div>
        ) : (
          <div className="divide-y divide-[#E4E3DD]">
            {history.records.map((rec) => {
              const statusUi = STUDENT_STATUS_UI[rec.status];
              return (
                <div
                  key={rec.id}
                  className="flex flex-col gap-2 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-sm font-semibold text-[#18181B] tabular-nums">
                        {formatVnDisplayDate(rec.sessionDate)}
                      </span>
                      <span
                        className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-semibold ${statusUi.badgeClass}`}
                      >
                        {statusUi.label}
                      </span>
                      <span className="text-xs text-[#52525B]">
                        {rec.courseTitle} · {rec.classGroupName}
                      </span>
                    </div>
                    {rec.sessionNote && (
                      <p className="text-xs text-[#52525B]">
                        Nội dung buổi học: {rec.sessionNote}
                      </p>
                    )}
                    {rec.note && (
                      <p className="text-xs text-[#52525B]">
                        Ghi chú của cô: {rec.note}
                      </p>
                    )}
                  </div>

                  {rec.makeupLesson && (
                    <Link
                      href={rec.makeupLesson.href}
                      className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-3 py-1.5 text-xs font-semibold text-[#1D4ED8] hover:bg-[#DBEAFE] sm:min-h-[36px]"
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
