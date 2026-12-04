"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  BarChart2,
  CalendarCheck2,
  CalendarPlus,
  Loader2,
} from "lucide-react";
import { formatVnDisplayDate } from "@/modules/attendance/dates";
import { MonthlySummaryPanel } from "./MonthlySummaryPanel";
import { SessionRollCallBoard } from "./SessionRollCallBoard";
import {
  type AttendanceClassOptionDto,
  type ClassMonthlySummaryDto,
  type SessionDetailDto,
  type SessionSummaryDto,
  extractApiError,
} from "./types";

interface AttendanceAdminWorkspaceProps {
  classGroups: AttendanceClassOptionDto[];
  todayVnDate: string;
  currentVnMonth: string;
  initialSessions: SessionSummaryDto[];
  initialActiveSession: SessionDetailDto | null;
}

type AttendanceTab = "rollcall" | "monthly";

export function AttendanceAdminWorkspace({
  classGroups,
  todayVnDate,
  currentVnMonth,
  initialSessions,
  initialActiveSession,
}: AttendanceAdminWorkspaceProps) {
  const [activeTab, setActiveTab] = useState<AttendanceTab>("rollcall");
  const [selectedClassId, setSelectedClassId] = useState(
    classGroups[0]?.id ?? ""
  );
  const [selectedDate, setSelectedDate] = useState(todayVnDate);
  const [sessions, setSessions] = useState<SessionSummaryDto[]>(initialSessions);
  const [activeSession, setActiveSession] = useState<SessionDetailDto | null>(
    initialActiveSession
  );

  const [openingSession, setOpeningSession] = useState(false);
  const [loadingSession, setLoadingSession] = useState(false);
  const [visibleSessionsLimit, setVisibleSessionsLimit] = useState(12);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Monthly summary state
  const [summaryMonth, setSummaryMonth] = useState(currentVnMonth);
  const [monthlySummary, setMonthlySummary] =
    useState<ClassMonthlySummaryDto | null>(null);
  const [loadingSummary, setLoadingSummary] = useState(false);

  const sessionsSeqRef = useRef(0);
  const sessionsAbortRef = useRef<AbortController | null>(null);
  const summarySeqRef = useRef(0);
  const summaryAbortRef = useRef<AbortController | null>(null);
  const isFirstClassRef = useRef(true);

  const selectedClass =
    classGroups.find((c) => c.id === selectedClassId) ?? null;

  const loadSessionsForClass = useCallback(async (classGroupId: string) => {
    if (!classGroupId) {
      sessionsSeqRef.current += 1;
      sessionsAbortRef.current?.abort();
      sessionsAbortRef.current = null;
      setSessions([]);
      setActiveSession(null);
      setLoadingSession(false);
      return;
    }

    const seq = ++sessionsSeqRef.current;
    sessionsAbortRef.current?.abort();
    const controller = new AbortController();
    sessionsAbortRef.current = controller;

    setSessions([]);
    setActiveSession(null);
    setVisibleSessionsLimit(12);
    setLoadingSession(true);
    setErrorMessage(null);

    try {
      const res = await fetch(
        `/api/admin/class-groups/${classGroupId}/sessions`,
        { cache: "no-store", signal: controller.signal }
      );
      if (seq !== sessionsSeqRef.current) return;
      if (!res.ok) {
        setErrorMessage(
          await extractApiError(res, "Không thể tải danh sách buổi học.")
        );
        return;
      }
      const data = (await res.json()) as { sessions: SessionSummaryDto[] };
      if (seq !== sessionsSeqRef.current) return;
      const list = data.sessions ?? [];
      setSessions(list);

      if (list.length > 0) {
        const detailRes = await fetch(
          `/api/admin/attendance/sessions/${list[0].id}`,
          { cache: "no-store", signal: controller.signal }
        );
        if (seq !== sessionsSeqRef.current) return;
        if (!detailRes.ok) {
          setErrorMessage(
            await extractApiError(detailRes, "Không thể tải chi tiết buổi điểm danh.")
          );
          return;
        }
        const detailData = (await detailRes.json()) as {
          session: SessionDetailDto;
        };
        if (seq !== sessionsSeqRef.current) return;
        setActiveSession(detailData.session);
        setSelectedDate(detailData.session.sessionDate);
      } else {
        setActiveSession(null);
        setSelectedDate(todayVnDate);
      }
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") {
        return;
      }
      if (seq === sessionsSeqRef.current) {
        setErrorMessage("Không thể kết nối máy chủ để tải buổi học.");
      }
    } finally {
      if (sessionsAbortRef.current === controller) {
        sessionsAbortRef.current = null;
      }
      if (seq === sessionsSeqRef.current) {
        setLoadingSession(false);
      }
    }
  }, []);

  const loadMonthlySummary = useCallback(
    async (classGroupId: string, month: string) => {
      if (!classGroupId) {
        summarySeqRef.current += 1;
        summaryAbortRef.current?.abort();
        summaryAbortRef.current = null;
        setMonthlySummary(null);
        setLoadingSummary(false);
        return;
      }
      const seq = ++summarySeqRef.current;
      summaryAbortRef.current?.abort();
      const controller = new AbortController();
      summaryAbortRef.current = controller;

      setLoadingSummary(true);
      setErrorMessage(null);
      try {
        const res = await fetch(
          `/api/admin/class-groups/${classGroupId}/attendance-summary?month=${encodeURIComponent(
            month
          )}`,
          { cache: "no-store", signal: controller.signal }
        );
        if (seq !== summarySeqRef.current) return;
        if (!res.ok) {
          setErrorMessage(
            await extractApiError(res, "Không thể tải bảng tổng hợp chuyên cần tháng.")
          );
          return;
        }
        const data = (await res.json()) as { summary: ClassMonthlySummaryDto };
        if (seq !== summarySeqRef.current) return;
        setMonthlySummary(data.summary);
      } catch (err) {
        if (err instanceof Error && err.name === "AbortError") {
          return;
        }
        if (seq === summarySeqRef.current) {
          setErrorMessage("Không thể kết nối máy chủ để tải tổng hợp tháng.");
        }
      } finally {
        if (summaryAbortRef.current === controller) {
          summaryAbortRef.current = null;
        }
        if (seq === summarySeqRef.current) {
          setLoadingSummary(false);
        }
      }
    },
    []
  );

  useEffect(() => {
    if (isFirstClassRef.current) {
      isFirstClassRef.current = false;
      return;
    }
    void loadSessionsForClass(selectedClassId);
  }, [selectedClassId, loadSessionsForClass]);

  useEffect(() => {
    if (activeTab === "monthly" && selectedClassId) {
      void loadMonthlySummary(selectedClassId, summaryMonth);
    }
  }, [activeTab, selectedClassId, summaryMonth, loadMonthlySummary]);

  useEffect(() => {
    return () => {
      sessionsSeqRef.current += 1;
      sessionsAbortRef.current?.abort();
      summarySeqRef.current += 1;
      summaryAbortRef.current?.abort();
    };
  }, []);

  async function handleOpenSession(dateOverride?: string) {
    if (!selectedClassId || openingSession) return;
    const targetClassId = selectedClassId;
    const seq = ++sessionsSeqRef.current;
    sessionsAbortRef.current?.abort();
    const controller = new AbortController();
    sessionsAbortRef.current = controller;

    setErrorMessage(null);
    setOpeningSession(true);

    try {
      const targetDate = dateOverride ?? selectedDate;
      const res = await fetch(
        `/api/admin/class-groups/${targetClassId}/sessions`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sessionDate: targetDate }),
          signal: controller.signal,
        }
      );
      if (seq !== sessionsSeqRef.current) return;
      if (!res.ok) {
        setErrorMessage(
          await extractApiError(res, "Không thể mở buổi điểm danh.")
        );
        return;
      }
      const data = (await res.json()) as { session: SessionDetailDto };
      if (seq !== sessionsSeqRef.current) return;
      setActiveSession(data.session);
      setSelectedDate(data.session.sessionDate);
      setActiveTab("rollcall");

      // Refresh recent sessions strip
      const listRes = await fetch(
        `/api/admin/class-groups/${targetClassId}/sessions`,
        { cache: "no-store", signal: controller.signal }
      );
      if (seq !== sessionsSeqRef.current) return;
      if (listRes.ok) {
        const listData = (await listRes.json()) as {
          sessions: SessionSummaryDto[];
        };
        if (seq !== sessionsSeqRef.current) return;
        setSessions(listData.sessions ?? []);
      }
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") {
        return;
      }
      if (seq === sessionsSeqRef.current) {
        setErrorMessage(
          err instanceof Error ? err.message : "Lỗi khi mở buổi điểm danh."
        );
      }
    } finally {
      if (sessionsAbortRef.current === controller) {
        sessionsAbortRef.current = null;
      }
      setOpeningSession(false);
    }
  }

  async function handleSelectExistingSession(sessionId: string) {
    const seq = ++sessionsSeqRef.current;
    sessionsAbortRef.current?.abort();
    const controller = new AbortController();
    sessionsAbortRef.current = controller;

    setErrorMessage(null);
    setLoadingSession(true);
    try {
      const res = await fetch(`/api/admin/attendance/sessions/${sessionId}`, {
        cache: "no-store",
        signal: controller.signal,
      });
      if (seq !== sessionsSeqRef.current) return;
      if (!res.ok) {
        setErrorMessage(
          await extractApiError(res, "Không thể tải buổi điểm danh.")
        );
        return;
      }
      const data = (await res.json()) as { session: SessionDetailDto };
      if (seq !== sessionsSeqRef.current) return;
      setActiveSession(data.session);
      setSelectedDate(data.session.sessionDate);
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") {
        return;
      }
      if (seq === sessionsSeqRef.current) {
        setErrorMessage("Không thể kết nối máy chủ để tải buổi điểm danh.");
      }
    } finally {
      if (sessionsAbortRef.current === controller) {
        sessionsAbortRef.current = null;
      }
      if (seq === sessionsSeqRef.current) {
        setLoadingSession(false);
      }
    }
  }

  function handleSessionUpdated(updated: SessionDetailDto) {
    setActiveSession(updated);
    setSessions((prev) =>
      prev.map((item) =>
        item.id === updated.id
          ? {
              ...item,
              note: updated.note,
              lesson: updated.lesson
                ? { id: updated.lesson.id, title: updated.lesson.title }
                : null,
              counts: updated.counts,
            }
          : item
      )
    );
  }

  async function handleDeleteSession(sessionId: string) {
    setErrorMessage(null);
    const res = await fetch(`/api/admin/attendance/sessions/${sessionId}`, {
      method: "DELETE",
    });
    if (!res.ok) {
      const msg = await extractApiError(
        res,
        "Không thể xóa buổi điểm danh này."
      );
      setErrorMessage(msg);
      throw new Error(msg);
    }

    const remaining = sessions.filter((s) => s.id !== sessionId);
    setSessions(remaining);
    setMonthlySummary(null);

    if (remaining.length > 0) {
      await handleSelectExistingSession(remaining[0]!.id);
    } else {
      setActiveSession(null);
      setSelectedDate(todayVnDate);
    }
  }

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold tracking-[-0.02em] text-[#18181B]">
          Điểm danh lớp offline &amp; Chuyên cần
        </h1>
        <p className="mt-1 text-sm text-[#52525B]">
          Mở buổi điểm danh 1 chạm (mặc định Có mặt cho toàn bộ học sinh đang học), gắn bài học bù, copy báo vắng Zalo và tổng hợp số buổi theo tháng.
        </p>
      </header>

      {classGroups.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[#E4E3DD] bg-white px-6 py-12 text-center text-sm text-[#52525B]">
          Chưa có lớp học nào. Vào mục <strong>Khóa &amp; Lớp học</strong> để tạo lớp trước khi điểm danh.
        </div>
      ) : (
        <>
          {/* Class selector & Open Session control bar */}
          <section className="rounded-xl border border-[#E4E3DD] bg-white p-4">
            <div className="grid min-w-0 gap-3 md:grid-cols-[1fr_180px_auto] md:items-end">
              <div className="min-w-0">
                <label
                  htmlFor="attendance-class-select"
                  className="block text-xs font-semibold text-[#18181B]"
                >
                  Chọn lớp / ca học
                </label>
                <select
                  id="attendance-class-select"
                  value={selectedClassId}
                  onChange={(e) => setSelectedClassId(e.target.value)}
                  className="mt-1.5 min-h-[44px] w-full min-w-0 max-w-full rounded-lg border border-[#E4E3DD] bg-white px-3 py-2 text-sm text-[#18181B]"
                >
                  {classGroups.map((group) => (
                    <option key={group.id} value={group.id}>
                      {group.courseTitle} — {group.name} ({group.activeCount} HS)
                    </option>
                  ))}
                </select>
                {selectedClass?.scheduleText && (
                  <p className="mt-1 text-xs font-medium text-[#1D4ED8]">
                    Lịch học tuần: {selectedClass.scheduleText}
                  </p>
                )}
              </div>

              <div>
                <label
                  htmlFor="attendance-date-input"
                  className="block text-xs font-semibold text-[#18181B]"
                >
                  Ngày học
                </label>
                <input
                  id="attendance-date-input"
                  type="date"
                  value={selectedDate}
                  onChange={(e) => setSelectedDate(e.target.value)}
                  className="mt-1.5 min-h-[44px] w-full rounded-lg border border-[#E4E3DD] bg-white px-3 py-2 font-mono text-sm text-[#18181B]"
                />
              </div>

              <button
                type="button"
                disabled={openingSession || !selectedClassId}
                onClick={() => void handleOpenSession()}
                className="inline-flex min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-lg bg-[#1D4ED8] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#1E40AF] disabled:opacity-60"
              >
                {openingSession ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <CalendarPlus className="h-4 w-4" />
                )}
                <span>Mở điểm danh</span>
              </button>
            </div>
          </section>

          {errorMessage && (
            <div
              role="alert"
              className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-sm text-[#B91C1C]"
            >
              {errorMessage}
            </div>
          )}

          {/* Tab switcher */}
          <div className="flex flex-wrap gap-2 border-b border-[#E4E3DD] pb-3">
            <button
              type="button"
              onClick={() => setActiveTab("rollcall")}
              className={`inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-colors ${
                activeTab === "rollcall"
                  ? "bg-[#1D4ED8] text-white"
                  : "border border-[#E4E3DD] bg-white text-[#18181B] hover:bg-[#F2F0EA]"
              }`}
            >
              <CalendarCheck2 className="h-4 w-4" />
              <span>Điểm danh theo buổi</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab("monthly")}
              className={`inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-colors ${
                activeTab === "monthly"
                  ? "bg-[#1D4ED8] text-white"
                  : "border border-[#E4E3DD] bg-white text-[#18181B] hover:bg-[#F2F0EA]"
              }`}
            >
              <BarChart2 className="h-4 w-4" />
              <span>Tổng hợp chuyên cần tháng</span>
            </button>
          </div>

          {activeTab === "rollcall" ? (
            <div className="space-y-4">
              {sessions.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 pb-1">
                  <span className="shrink-0 text-xs font-medium text-[#52525B]">
                    Buổi gần đây:
                  </span>
                  {sessions.slice(0, visibleSessionsLimit).map((s) => {
                    const isCurrent = activeSession?.id === s.id;
                    return (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => void handleSelectExistingSession(s.id)}
                        className={`inline-flex min-h-[44px] shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-1 text-xs font-medium tabular-nums sm:min-h-[36px] ${
                          isCurrent
                            ? "border-[#1D4ED8] bg-[#EFF6FF] font-semibold text-[#1D4ED8]"
                            : "border-[#E4E3DD] bg-white text-[#18181B] hover:bg-[#F2F0EA]"
                        }`}
                      >
                        <span>{formatVnDisplayDate(s.sessionDate)}</span>
                        {s.counts.absentCount > 0 && (
                          <span className="rounded bg-[#FEF2F2] px-1.5 py-0.5 text-[10px] font-semibold text-[#B91C1C]">
                            -{s.counts.absentCount}
                          </span>
                        )}
                      </button>
                    );
                  })}
                  {sessions.length > visibleSessionsLimit && (
                    <button
                      type="button"
                      onClick={() =>
                        setVisibleSessionsLimit((prev) => prev + 12)
                      }
                      className="inline-flex min-h-[44px] shrink-0 cursor-pointer items-center rounded-lg border border-dashed border-[#BFDBFE] bg-[#EFF6FF]/60 px-3 py-1 text-xs font-semibold text-[#1D4ED8] hover:bg-[#EFF6FF] sm:min-h-[36px]"
                    >
                      Xem thêm buổi cũ ({sessions.length - visibleSessionsLimit})
                    </button>
                  )}
                  {visibleSessionsLimit > 12 && sessions.length > 12 && (
                    <button
                      type="button"
                      onClick={() => setVisibleSessionsLimit(12)}
                      className="inline-flex min-h-[44px] shrink-0 cursor-pointer items-center rounded-lg border border-[#E4E3DD] bg-white px-3 py-1 text-xs font-medium text-[#52525B] hover:bg-[#F2F0EA] sm:min-h-[36px]"
                    >
                      Thu gọn
                    </button>
                  )}
                </div>
              )}

              {loadingSession ? (
                <div className="flex items-center justify-center gap-2 rounded-xl border border-[#E4E3DD] bg-white py-12 text-sm text-[#52525B]">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Đang tải danh sách điểm danh...</span>
                </div>
              ) : activeSession ? (
                <SessionRollCallBoard
                  session={activeSession}
                  isTransitioning={openingSession || loadingSession}
                  onSessionUpdated={handleSessionUpdated}
                  onDeleteSession={handleDeleteSession}
                />
              ) : (
                <div className="rounded-xl border border-dashed border-[#E4E3DD] bg-white px-6 py-12 text-center">
                  <p className="text-sm font-medium text-[#18181B]">
                    Chưa có buổi điểm danh nào được mở cho lớp này.
                  </p>
                  <p className="mt-1 text-xs text-[#52525B]">
                    Chọn ngày học phía trên rồi nhấn <strong>&ldquo;Mở điểm danh&rdquo;</strong> để khởi tạo nhanh danh sách học sinh Có mặt.
                  </p>
                </div>
              )}
            </div>
          ) : (
            <MonthlySummaryPanel
              month={summaryMonth}
              onMonthChange={setSummaryMonth}
              summary={monthlySummary}
              loading={loadingSummary}
            />
          )}
        </>
      )}
    </div>
  );
}
