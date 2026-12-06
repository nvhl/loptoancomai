"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AttendanceStatus } from "@prisma/client";
import {
  AlertTriangle,
  BookOpen,
  Check,
  Copy,
  ExternalLink,
  FileText,
  Loader2,
  MessageSquare,
  Phone,
  Search,
  Trash2,
  Users,
} from "lucide-react";
import { Select } from "@/components/ui/Select";
import { formatVnDisplayDate } from "@/modules/attendance/dates";
import {
  MAX_ATTENDANCE_NOTE_LENGTH,
  MAX_SESSION_NOTE_LENGTH,
  buildZaloDirectLink,
  formatIndividualParentZaloMessage,
  formatZaloAttendanceReport,
  resolveParentZaloPhone,
  summarizeMonthlyAttendance,
} from "@/modules/attendance/helpers";
import {
  ATTENDANCE_STATUS_META,
  ATTENDANCE_STATUS_ORDER,
  type SessionDetailDto,
  extractApiError,
} from "./types";

interface SessionRollCallBoardProps {
  session: SessionDetailDto;
  isTransitioning?: boolean;
  onSessionUpdated: (next: SessionDetailDto) => void;
  onDeleteSession: (sessionId: string) => Promise<void>;
}

export function SessionRollCallBoard({
  session,
  isTransitioning = false,
  onSessionUpdated,
  onDeleteSession,
}: SessionRollCallBoardProps) {
  const [search, setSearch] = useState("");
  const [pendingStudentIds, setPendingStudentIds] = useState<string[]>([]);
  const [optimisticOverrides, setOptimisticOverrides] = useState<
    Record<string, { status?: AttendanceStatus; note?: string | null }>
  >({});
  const [editingNoteStudentId, setEditingNoteStudentId] = useState<string | null>(
    null
  );
  const [noteDraft, setNoteDraft] = useState("");
  const [sessionNoteDraft, setSessionNoteDraft] = useState(session.note ?? "");
  const [savingMeta, setSavingMeta] = useState(false);
  const [copiedZalo, setCopiedZalo] = useState(false);
  const [copiedParentStudentId, setCopiedParentStudentId] = useState<
    string | null
  >(null);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deletingSession, setDeletingSession] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const mutationSeqRef = useRef(0);
  const mutationQueueRef = useRef<Promise<void>>(Promise.resolve());
  const pendingStudentIdsRef = useRef<Set<string>>(new Set());
  const savingMetaRef = useRef(false);
  const activeSessionIdRef = useRef(session.id);
  activeSessionIdRef.current = session.id;

  useEffect(() => {
    setSessionNoteDraft(session.note ?? "");
  }, [session.id, session.note]);

  useEffect(() => {
    // Invalidate any in-flight mutation responses belonging to a previously open session.
    mutationSeqRef.current += 1;
    pendingStudentIdsRef.current.clear();
    savingMetaRef.current = false;
    setOptimisticOverrides({});
    setPendingStudentIds([]);
    setSavingMeta(false);
    setEditingNoteStudentId(null);
    setNoteDraft("");
    setConfirmDeleteOpen(false);
    setDeletingSession(false);
    setErrorMessage(null);
  }, [session.id]);

  useEffect(() => {
    if (!confirmDeleteOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !deletingSession) {
        setConfirmDeleteOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [confirmDeleteOpen, deletingSession]);

  async function handleConfirmDeleteSession() {
    if (isTransitioning || deletingSession) return;
    setDeletingSession(true);
    setErrorMessage(null);
    try {
      await onDeleteSession(session.id);
      setConfirmDeleteOpen(false);
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Không thể xóa buổi điểm danh này."
      );
      setConfirmDeleteOpen(false);
    } finally {
      setDeletingSession(false);
    }
  }

  const effectiveRecords = useMemo(() => {
    return session.records.map((rec) => {
      const override = optimisticOverrides[rec.studentId];
      if (!override) return rec;
      return {
        ...rec,
        ...(override.status !== undefined ? { status: override.status } : {}),
        ...(override.note !== undefined ? { note: override.note } : {}),
      };
    });
  }, [session.records, optimisticOverrides]);

  const filteredRecords = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return effectiveRecords;
    return effectiveRecords.filter(
      (r) =>
        r.studentName.toLowerCase().includes(q) ||
        (r.studentPhone ?? "").includes(q)
    );
  }, [effectiveRecords, search]);

  function enqueueRecordPatch(input: {
    studentId: string;
    status: AttendanceStatus;
    note?: string | null;
    closeNoteEditor?: boolean;
  }) {
    if (isTransitioning || pendingStudentIdsRef.current.has(input.studentId)) {
      return;
    }
    pendingStudentIdsRef.current.add(input.studentId);
    const targetSessionId = session.id;
    const seq = ++mutationSeqRef.current;

    setErrorMessage(null);
    setPendingStudentIds((prev) =>
      prev.includes(input.studentId) ? prev : [...prev, input.studentId]
    );
    setOptimisticOverrides((prev) => ({
      ...prev,
      [input.studentId]: {
        status: input.status,
        ...(input.note !== undefined
          ? { note: input.note }
          : { note: prev[input.studentId]?.note }),
      },
    }));

    mutationQueueRef.current = mutationQueueRef.current.then(async () => {
      try {
        const res = await fetch(
          `/api/admin/attendance/sessions/${targetSessionId}`,
          {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              updates: [
                {
                  studentId: input.studentId,
                  status: input.status,
                  ...(input.note !== undefined ? { note: input.note } : {}),
                },
              ],
            }),
          }
        );

        if (!res.ok) {
          const message = await extractApiError(
            res,
            "Không thể lưu cập nhật điểm danh."
          );
          if (activeSessionIdRef.current === targetSessionId) {
            setErrorMessage(message);
            setOptimisticOverrides((prev) => {
              const next = { ...prev };
              delete next[input.studentId];
              return next;
            });
          }
          return;
        }

        const data = (await res.json()) as { session: SessionDetailDto };
        if (activeSessionIdRef.current === targetSessionId) {
          setOptimisticOverrides((prev) => {
            const next = { ...prev };
            delete next[input.studentId];
            return next;
          });
          onSessionUpdated(data.session);
        }
        if (
          input.closeNoteEditor &&
          activeSessionIdRef.current === targetSessionId
        ) {
          setEditingNoteStudentId((cur) =>
            cur === input.studentId ? null : cur
          );
          setNoteDraft("");
        }
      } catch (err) {
        if (activeSessionIdRef.current === targetSessionId) {
          setErrorMessage(
            err instanceof Error ? err.message : "Lỗi kết nối khi lưu điểm danh."
          );
          setOptimisticOverrides((prev) => {
            const next = { ...prev };
            delete next[input.studentId];
            return next;
          });
        }
      } finally {
        if (activeSessionIdRef.current === targetSessionId) {
          pendingStudentIdsRef.current.delete(input.studentId);
          setPendingStudentIds((prev) =>
            prev.filter((id) => id !== input.studentId)
          );
        }
      }
    });
  }

  function handleSelectStatus(studentId: string, status: AttendanceStatus) {
    enqueueRecordPatch({ studentId, status });
  }

  function handleSaveNote(studentId: string, currentStatus: AttendanceStatus) {
    enqueueRecordPatch({
      studentId,
      status: currentStatus,
      note: noteDraft.trim() || null,
      closeNoteEditor: true,
    });
  }

  async function handleSaveSessionMeta(payload: {
    lessonId?: string | null;
    note?: string | null;
  }) {
    if (isTransitioning || savingMeta || savingMetaRef.current) return;
    savingMetaRef.current = true;
    const targetSessionId = session.id;
    const seq = ++mutationSeqRef.current;
    setErrorMessage(null);
    setSavingMeta(true);

    mutationQueueRef.current = mutationQueueRef.current.then(async () => {
      try {
        const res = await fetch(
          `/api/admin/attendance/sessions/${targetSessionId}`,
          {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          }
        );
        if (!res.ok) {
          const message = await extractApiError(
            res,
            "Không thể cập nhật thông tin buổi học."
          );
          if (activeSessionIdRef.current === targetSessionId) {
            setErrorMessage(message);
          }
          return;
        }
        const data = (await res.json()) as { session: SessionDetailDto };
        if (activeSessionIdRef.current === targetSessionId) {
          onSessionUpdated(data.session);
        }
      } catch (err) {
        if (activeSessionIdRef.current === targetSessionId) {
          setErrorMessage(
            err instanceof Error ? err.message : "Lỗi cập nhật thông tin buổi học."
          );
        }
      } finally {
        if (activeSessionIdRef.current === targetSessionId) {
          savingMetaRef.current = false;
          setSavingMeta(false);
        }
      }
    });

    await mutationQueueRef.current;
  }

  async function handleChangeMakeupLesson(lessonId: string) {
    await handleSaveSessionMeta({ lessonId: lessonId || null });
  }

  async function handleSaveSessionNote() {
    await handleSaveSessionMeta({ note: sessionNoteDraft.trim() || null });
  }

  async function handleCopyZalo() {
    const report = formatZaloAttendanceReport({
      classGroupName: session.classGroupName,
      courseTitle: session.courseTitle,
      sessionDate: session.sessionDate,
      lessonTitle: session.lesson?.title ?? null,
      sessionNote: session.note,
      records: effectiveRecords.map((r) => ({
        studentName: r.studentName,
        status: r.status,
        note: r.note,
      })),
    });

    try {
      await navigator.clipboard.writeText(report);
      setCopiedZalo(true);
      setTimeout(() => setCopiedZalo(false), 2500);
    } catch {
      setErrorMessage("Trình duyệt không hỗ trợ sao chép clipboard tự động.");
    }
  }

  async function handleCopyParentMessage(studentId: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedParentStudentId(studentId);
      setTimeout(() => {
        setCopiedParentStudentId((cur) => (cur === studentId ? null : cur));
      }, 2500);
    } catch {
      setErrorMessage("Trình duyệt không hỗ trợ sao chép clipboard tự động.");
    }
  }

  const liveCounts = useMemo(
    () => summarizeMonthlyAttendance(effectiveRecords),
    [effectiveRecords]
  );

  const absentOrLateRecords = useMemo(
    () =>
      effectiveRecords.filter(
        (r) =>
          r.status === AttendanceStatus.ABSENT ||
          r.status === AttendanceStatus.EXCUSED ||
          r.status === AttendanceStatus.LATE
      ),
    [effectiveRecords]
  );

  return (
    <div className="space-y-4" aria-busy={isTransitioning}>
      {/* Unified 6-metric attendance ribbon */}
      <div className="wdh-card grid grid-cols-3 divide-x divide-y divide-[#E2E8F0] overflow-hidden sm:grid-cols-6 sm:divide-y-0">
        <div className="flex flex-col justify-between px-3.5 py-3">
          <div className="flex items-center gap-1.5 text-xs font-medium text-[#475569]">
            <span className="h-2 w-2 shrink-0 rounded-full bg-[#64748B]" aria-hidden="true" />
            <span>Sĩ số</span>
          </div>
          <div className="mt-1 font-sans text-xl font-bold text-[#0F172A] tabular-nums">
            {liveCounts.totalSessions}
          </div>
        </div>
        <div className="flex flex-col justify-between px-3.5 py-3">
          <div className="flex items-center gap-1.5 text-xs font-medium text-[#047857]">
            <span className="h-2 w-2 shrink-0 rounded-full bg-[#059669]" aria-hidden="true" />
            <span>Có mặt</span>
          </div>
          <div className="mt-1 font-sans text-xl font-bold text-[#047857] tabular-nums">
            {liveCounts.presentCount}
          </div>
        </div>
        <div className="flex flex-col justify-between px-3.5 py-3">
          <div className="flex items-center gap-1.5 text-xs font-medium text-[#B91C1C]">
            <span className="h-2 w-2 shrink-0 rounded-full bg-[#DC2626]" aria-hidden="true" />
            <span>Vắng KP</span>
          </div>
          <div className="mt-1 font-sans text-xl font-bold text-[#B91C1C] tabular-nums">
            {liveCounts.absentCount}
          </div>
        </div>
        <div className="flex flex-col justify-between px-3.5 py-3">
          <div className="flex items-center gap-1.5 text-xs font-medium text-[#6D28D9]">
            <span className="h-2 w-2 shrink-0 rounded-full bg-[#7C3AED]" aria-hidden="true" />
            <span>Vắng CP</span>
          </div>
          <div className="mt-1 font-sans text-xl font-bold text-[#6D28D9] tabular-nums">
            {liveCounts.excusedCount}
          </div>
        </div>
        <div className="flex flex-col justify-between px-3.5 py-3">
          <div className="flex items-center gap-1.5 text-xs font-medium text-[#B45309]">
            <span className="h-2 w-2 shrink-0 rounded-full bg-[#F59E0B]" aria-hidden="true" />
            <span>Đi muộn</span>
          </div>
          <div className="mt-1 font-sans text-xl font-bold text-[#B45309] tabular-nums">
            {liveCounts.lateCount}
          </div>
        </div>
        <div className="flex flex-col justify-between px-3.5 py-3">
          <div className="flex items-center gap-1.5 text-xs font-medium text-[#1D4ED8]">
            <span className="h-2 w-2 shrink-0 rounded-full bg-[#2563EB]" aria-hidden="true" />
            <span>Học bù</span>
          </div>
          <div className="mt-1 font-sans text-xl font-bold text-[#1D4ED8] tabular-nums">
            {liveCounts.makeupCount}
          </div>
        </div>
      </div>

      {errorMessage && (
        <div
          role="alert"
          className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-sm font-medium text-[#B91C1C]"
        >
          {errorMessage}
        </div>
      )}

      {/* Session Meta Toolbar: Makeup Lesson + Copy Zalo + Search */}
      <section className="wdh-card overflow-hidden">
        <div className="wdh-panel-head flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-[#0F172A]">
              Buổi học ngày {formatVnDisplayDate(session.sessionDate)} —{" "}
              {session.classGroupName}
            </h2>
            {session.scheduleText && (
              <p className="mt-0.5 text-xs text-[#475569]">
                Lịch cố định: {session.scheduleText}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {session.zaloGroupUrl && (
              <a
                href={session.zaloGroupUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-semibold text-[#334155] transition-colors hover:bg-[#F8FAFC] sm:min-h-[36px]"
              >
                <Users className="h-3.5 w-3.5 text-[#1D4ED8]" />
                <span>Mở nhóm Zalo lớp</span>
                <ExternalLink className="h-3.5 w-3.5 text-[#475569]" />
              </a>
            )}
            <button
              type="button"
              onClick={() => void handleCopyZalo()}
              className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#93C5FD] bg-[#EFF6FF] px-3.5 py-1.5 text-xs font-semibold text-[#1D4ED8] transition-colors hover:bg-[#DBEAFE] sm:min-h-[36px]"
            >
              {copiedZalo ? (
                <>
                  <Check className="h-3.5 w-3.5" />
                  <span>Đã copy báo vắng Zalo!</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  <span>Copy báo vắng / đi muộn Zalo</span>
                </>
              )}
            </button>
            <button
              type="button"
              disabled={isTransitioning || deletingSession}
              onClick={() => {
                setErrorMessage(null);
                setConfirmDeleteOpen(true);
              }}
              className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#FECACA] bg-white px-3 py-1.5 text-xs font-semibold text-[#B91C1C] transition-colors hover:bg-[#FEF2F2] disabled:opacity-50 sm:min-h-[36px]"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Xóa buổi điểm danh</span>
            </button>
          </div>
        </div>

        <div className="space-y-3.5 p-4">
          <div className="grid min-w-0 gap-3 lg:grid-cols-2">
            <div className="min-w-0">
              <label
                htmlFor="makeup-lesson-select"
                className="flex items-center gap-1.5 text-xs font-semibold text-[#334155]"
              >
                <BookOpen className="h-3.5 w-3.5 shrink-0 text-[#1D4ED8]" />
                <span>Gắn bài học bù cho học sinh vắng (tùy chọn)</span>
                {(savingMeta || isTransitioning) && (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                )}
              </label>
              <Select
                id="makeup-lesson-select"
                disabled={isTransitioning || savingMeta}
                value={session.lesson?.id ?? ""}
                onChange={(e) => void handleChangeMakeupLesson(e.target.value)}
                className="wdh-input mt-1.5 min-h-[44px] w-full min-w-0 max-w-full px-3 py-2 text-sm sm:min-h-[40px]"
              >
                <option value="">-- Không gắn bài học bù --</option>
                {session.availableLessons.map((lesson) => (
                  <option key={lesson.id} value={lesson.id}>
                    {lesson.termTitle} › {lesson.chapterTitle} › {lesson.title}
                    {!lesson.isPublished ? " (Chưa xuất bản)" : ""}
                  </option>
                ))}
              </Select>
            </div>

            <div className="min-w-0">
              <label
                htmlFor="rollcall-search-input"
                className="block text-xs font-semibold text-[#334155]"
              >
                Tìm nhanh học sinh trong buổi
              </label>
              <div className="relative mt-1.5 flex items-center">
                <Search className="pointer-events-none absolute left-3 h-4 w-4 text-[#475569]" />
                <input
                  id="rollcall-search-input"
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Gõ tên hoặc SĐT học sinh..."
                  className="wdh-input min-h-[44px] w-full py-2 pl-9 pr-3 text-sm sm:min-h-[40px]"
                />
              </div>
            </div>
          </div>

          <div className="border-t border-[#E2E8F0] pt-3">
            <label
              htmlFor="session-note-input"
              className="flex items-center gap-1.5 text-xs font-semibold text-[#334155]"
            >
              <FileText className="h-3.5 w-3.5 shrink-0 text-[#475569]" />
              <span>Ghi chú nội dung buổi dạy (hiển thị cho học sinh &amp; Zalo)</span>
            </label>
            <div className="mt-1.5 flex flex-col gap-2 sm:flex-row sm:items-center">
              <input
                id="session-note-input"
                type="text"
                maxLength={MAX_SESSION_NOTE_LENGTH}
                disabled={isTransitioning || savingMeta}
                value={sessionNoteDraft}
                onChange={(e) => setSessionNoteDraft(e.target.value)}
                placeholder="VD: Ôn tập cực trị & chữa đề số 3..."
                className="wdh-input min-h-[44px] min-w-0 flex-1 px-3 py-2 text-sm disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-[40px]"
              />
              <button
                type="button"
                disabled={
                  isTransitioning ||
                  savingMeta ||
                  sessionNoteDraft.trim() === (session.note ?? "").trim()
                }
                onClick={() => void handleSaveSessionNote()}
                className="inline-flex min-h-[44px] shrink-0 cursor-pointer items-center justify-center whitespace-nowrap rounded-lg border border-[#CBD5E1] bg-white px-4 py-2 text-xs font-semibold text-[#0F172A] transition-colors hover:bg-[#F8FAFC] disabled:cursor-not-allowed disabled:border-[#D5DDE8] disabled:bg-[#F8FAFC] disabled:text-[#475569] disabled:opacity-75 sm:min-h-[40px]"
              >
                Lưu nội dung buổi
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Consolidated one-handed roll-call roster */}
      {filteredRecords.length === 0 ? (
        <div className="wdh-card border-dashed px-6 py-10 text-center text-sm text-[#475569]">
          Không có học sinh nào trong danh sách điểm danh của buổi này.
        </div>
      ) : (
        <section className="wdh-card overflow-hidden">
          <div className="wdh-panel-head flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-[#0F172A]">
              Danh sách điểm danh ({filteredRecords.length} học sinh)
            </h3>
            <span className="text-xs text-[#475569]">
              Chạm trạng thái để lưu tự động
            </span>
          </div>

          <div className="divide-y divide-[#E2E8F0]">
            {filteredRecords.map((record, index) => {
              const isSaving = pendingStudentIds.includes(record.studentId);
              const isEditingNote = editingNoteStudentId === record.studentId;
              const meta = ATTENDANCE_STATUS_META[record.status];

              return (
                <article
                  key={record.id}
                  className={`px-4 py-3.5 transition-colors ${
                    record.hasConsecutiveAbsenceWarning
                      ? "bg-[#FEF2F2]/45"
                      : "hover:bg-[#F8FAFC]/80"
                  }`}
                >
                  <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-sans text-xs font-semibold text-[#475569] tabular-nums">
                          {index + 1}.
                        </span>
                        <h4 className="text-sm font-semibold text-[#0F172A]">
                          {record.studentName}
                        </h4>
                        <span
                          className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-semibold ${meta.badgeClass}`}
                        >
                          {meta.label}
                        </span>
                        {record.hasConsecutiveAbsenceWarning && (
                          <span className="inline-flex items-center gap-1 rounded-md border border-[#FECACA] bg-[#FEF2F2] px-2 py-0.5 text-[11px] font-semibold text-[#B91C1C]">
                            <AlertTriangle className="h-3 w-3 shrink-0" />
                            <span>
                              Vắng KP liên tiếp {record.consecutiveUnexcusedAbsences} buổi
                            </span>
                          </span>
                        )}
                        {isSaving && (
                          <Loader2 className="h-3.5 w-3.5 animate-spin text-[#1D4ED8]" />
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#475569]">
                        <span className="font-sans tabular-nums">
                          {record.studentPhone ?? "Chưa có SĐT"}
                        </span>
                        {record.schoolGrade && <span>· {record.schoolGrade}</span>}
                      </div>
                      {record.note && !isEditingNote && (
                        <p className="inline-block max-w-full break-words rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-1 text-xs text-[#334155]">
                          Ghi chú: {record.note}
                        </p>
                      )}
                    </div>

                    {/* Grouped 5-state segmented status bar + separated Note trigger */}
                    <div className="grid w-full grid-cols-3 gap-1.5 rounded-xl bg-[#E5EBF3] p-1.5 sm:flex sm:w-auto sm:flex-wrap sm:items-center sm:gap-2 sm:rounded-none sm:bg-transparent sm:p-0 lg:shrink-0 lg:flex-nowrap">
                      <div className="contents sm:inline-flex sm:flex-wrap sm:items-center sm:gap-1 sm:rounded-lg sm:bg-[#E5EBF3] sm:p-1 lg:flex-nowrap">
                        {ATTENDANCE_STATUS_ORDER.map((statusOption) => {
                          const optMeta = ATTENDANCE_STATUS_META[statusOption];
                          const selected = record.status === statusOption;
                          return (
                            <button
                              key={statusOption}
                              type="button"
                              disabled={isTransitioning || isSaving}
                              aria-pressed={selected}
                              onClick={() =>
                                void handleSelectStatus(record.studentId, statusOption)
                              }
                              className={`inline-flex min-h-[44px] shrink-0 cursor-pointer items-center justify-center whitespace-nowrap rounded-md border px-2 py-1 text-center text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-[34px] sm:px-2.5 ${
                                selected
                                  ? `${optMeta.activeClass} shadow-xs`
                                  : "border-transparent bg-transparent text-[#334155] hover:bg-white/80 hover:text-[#0F172A]"
                              }`}
                            >
                              {optMeta.shortLabel}
                            </button>
                          );
                        })}
                      </div>

                      <button
                        type="button"
                        disabled={isTransitioning}
                        onClick={() => {
                          if (isEditingNote) {
                            setEditingNoteStudentId(null);
                          } else {
                            setNoteDraft(record.note ?? "");
                            setEditingNoteStudentId(record.studentId);
                          }
                        }}
                        aria-label={`Ghi chú cho ${record.studentName}`}
                        className={`inline-flex min-h-[44px] shrink-0 cursor-pointer items-center justify-center gap-1 whitespace-nowrap rounded-md border px-2 py-1.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-[36px] sm:rounded-lg sm:px-2.5 ${
                          isEditingNote || record.note
                            ? "border-[#93C5FD] bg-[#EFF6FF] text-[#1D4ED8]"
                            : "border-[#CBD5E1] bg-white text-[#475569] hover:bg-[#F8FAFC] hover:text-[#0F172A]"
                        }`}
                      >
                        <MessageSquare className="h-3.5 w-3.5 shrink-0" />
                        <span>Ghi chú</span>
                      </button>
                    </div>
                  </div>

                  {isEditingNote && (
                    <div className="mt-3 flex flex-col gap-2 border-t border-[#E2E8F0] pt-3 sm:flex-row sm:items-center">
                      <input
                        type="text"
                        maxLength={MAX_ATTENDANCE_NOTE_LENGTH}
                        value={noteDraft}
                        onChange={(e) => setNoteDraft(e.target.value)}
                        placeholder="Nhập ghi chú ngắn (VD: Xin phép ốm, đến muộn 15p, học bù Ca B...)"
                        className="wdh-input min-h-[44px] flex-1 px-3 py-2 text-sm sm:min-h-[38px]"
                      />
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={isTransitioning || isSaving}
                          onClick={() =>
                            void handleSaveNote(record.studentId, record.status)
                          }
                          className="min-h-[44px] cursor-pointer rounded-lg bg-[#1D4ED8] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1E40AF] disabled:opacity-60 sm:min-h-[38px]"
                        >
                          Lưu ghi chú
                        </button>
                        <button
                          type="button"
                          disabled={isTransitioning || isSaving}
                          onClick={() => setEditingNoteStudentId(null)}
                          className="min-h-[44px] cursor-pointer rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs font-semibold text-[#475569] hover:bg-[#F8FAFC] disabled:opacity-60 sm:min-h-[38px]"
                        >
                          Hủy
                        </button>
                      </div>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        </section>
      )}

      {/* Personalized Parent Zalo Messaging Panel */}
      {absentOrLateRecords.length > 0 && (
        <section className="wdh-card overflow-hidden">
          <div className="border-b border-[#FDE68A] bg-[#FFFBEB] px-4 py-3 sm:px-5">
            <h3 className="text-sm font-bold text-[#92400E]">
              Nhắn Zalo riêng từng phụ huynh ({absentOrLateRecords.length} em vắng / đi muộn)
            </h3>
            <p className="mt-0.5 text-xs text-[#78350F]">
              Hệ thống tự lấy SĐT phụ huynh (hoặc SĐT đăng ký của tài khoản) và soạn sẵn lời nhắn cá nhân hóa.
            </p>
          </div>

          <div className="divide-y divide-[#E2E8F0]">
            {absentOrLateRecords.map((record) => {
              const targetPhone = resolveParentZaloPhone(
                record.studentPhone,
                record.studentParentPhone
              );
              const zaloHref = buildZaloDirectLink(targetPhone);
              const message = formatIndividualParentZaloMessage({
                studentName: record.studentName,
                classGroupName: session.classGroupName,
                courseTitle: session.courseTitle,
                sessionDate: session.sessionDate,
                status: record.status,
                lessonTitle: session.lesson?.title ?? null,
                sessionNote: session.note,
                studentNote: record.note,
              });
              const meta = ATTENDANCE_STATUS_META[record.status];

              return (
                <div
                  key={`zalo-${record.studentId}`}
                  className="bg-white p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-[#0F172A]">
                        {record.studentName}
                      </span>
                      <span
                        className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold ${meta.badgeClass}`}
                      >
                        {meta.label}
                      </span>
                      {targetPhone ? (
                        <span className="inline-flex items-center gap-1 font-sans text-xs tabular-nums text-[#475569]">
                          <Phone className="h-3 w-3" />
                          {targetPhone}
                        </span>
                      ) : (
                        <span className="text-xs font-medium text-[#B45309]">
                          Chưa có SĐT phụ huynh
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          void handleCopyParentMessage(
                            record.studentId,
                            message
                          )
                        }
                        className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-semibold text-[#334155] hover:bg-[#F8FAFC] sm:min-h-[34px]"
                      >
                        {copiedParentStudentId === record.studentId ? (
                          <>
                            <Check className="h-3.5 w-3.5 text-[#047857]" />
                            <span className="text-[#047857]">Đã copy</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-3.5 w-3.5 text-[#475569]" />
                            <span>Copy tin nhắn</span>
                          </>
                        )}
                      </button>

                      {zaloHref && (
                        <a
                          href={zaloHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[#93C5FD] bg-[#EFF6FF] px-3 py-1.5 text-xs font-semibold text-[#1D4ED8] hover:bg-[#DBEAFE] sm:min-h-[34px]"
                        >
                          <span>Mở Zalo phụ huynh</span>
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      )}
                    </div>
                  </div>

                  <p className="mt-2.5 whitespace-pre-line rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-xs leading-relaxed text-[#334155]">
                    {message}
                  </p>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {confirmDeleteOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-session-confirm-title"
          className="wdh-modal-backdrop fixed inset-0 z-50 flex items-center justify-center p-4"
          onClick={() => {
            if (!deletingSession) setConfirmDeleteOpen(false);
          }}
        >
          <div
            className="wdh-modal-shell w-full max-w-md overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="border-b border-[#E2E8F0] px-5 py-4">
              <h3
                id="delete-session-confirm-title"
                className="text-base font-bold text-[#0F172A]"
              >
                Xác nhận xóa buổi điểm danh?
              </h3>
            </div>
            <div className="px-5 py-4">
              <p className="text-sm leading-relaxed text-[#475569]">
                Buổi học ngày{" "}
                <strong className="text-[#0F172A]">
                  {formatVnDisplayDate(session.sessionDate)}
                </strong>{" "}
                ({session.classGroupName}) cùng toàn bộ{" "}
                <strong className="text-[#0F172A]">
                  {session.records.length} bản ghi điểm danh
                </strong>{" "}
                sẽ bị xóa vĩnh viễn và không thể khôi phục.
              </p>
            </div>
            <div className="flex justify-end gap-2 border-t border-[#E2E8F0] bg-[#F8FAFC] px-5 py-3">
              <button
                type="button"
                disabled={deletingSession}
                onClick={() => setConfirmDeleteOpen(false)}
                className="min-h-[44px] cursor-pointer rounded-lg border border-[#CBD5E1] bg-white px-4 py-2 text-xs font-semibold text-[#334155] hover:bg-[#F8FAFC] disabled:opacity-50 sm:min-h-[36px]"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={deletingSession}
                onClick={() => void handleConfirmDeleteSession()}
                className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-lg bg-[#B91C1C] px-4 py-2 text-xs font-semibold text-white hover:bg-[#991B1B] disabled:opacity-50 sm:min-h-[36px]"
              >
                {deletingSession && (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                )}
                <span>Xác nhận xóa</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
