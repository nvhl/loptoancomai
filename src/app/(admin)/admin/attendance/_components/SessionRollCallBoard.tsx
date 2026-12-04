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
      {/* Top sticky summary strip */}
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
        <div className="rounded-xl border border-[#E4E3DD] bg-white p-3">
          <div className="text-[11px] font-medium text-[#52525B]">Sĩ số</div>
          <div className="mt-0.5 font-mono text-lg font-bold text-[#18181B] tabular-nums">
            {liveCounts.totalSessions}
          </div>
        </div>
        <div className="rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] p-3">
          <div className="text-[11px] font-medium text-[#047857]">Có mặt</div>
          <div className="mt-0.5 font-mono text-lg font-bold text-[#047857] tabular-nums">
            {liveCounts.presentCount}
          </div>
        </div>
        <div className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] p-3">
          <div className="text-[11px] font-medium text-[#B91C1C]">Vắng KP</div>
          <div className="mt-0.5 font-mono text-lg font-bold text-[#B91C1C] tabular-nums">
            {liveCounts.absentCount}
          </div>
        </div>
        <div className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-3">
          <div className="text-[11px] font-medium text-[#B45309]">Vắng CP</div>
          <div className="mt-0.5 font-mono text-lg font-bold text-[#B45309] tabular-nums">
            {liveCounts.excusedCount}
          </div>
        </div>
        <div className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-3">
          <div className="text-[11px] font-medium text-[#B45309]">Đi muộn</div>
          <div className="mt-0.5 font-mono text-lg font-bold text-[#B45309] tabular-nums">
            {liveCounts.lateCount}
          </div>
        </div>
        <div className="rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] p-3">
          <div className="text-[11px] font-medium text-[#1D4ED8]">Học bù</div>
          <div className="mt-0.5 font-mono text-lg font-bold text-[#1D4ED8] tabular-nums">
            {liveCounts.makeupCount}
          </div>
        </div>
      </div>

      {errorMessage && (
        <div
          role="alert"
          className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-sm text-[#B91C1C]"
        >
          {errorMessage}
        </div>
      )}

      {/* Session Meta Toolbar: Makeup Lesson + Copy Zalo + Search */}
      <section className="rounded-xl border border-[#E4E3DD] bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E4E3DD] pb-3">
          <div>
            <h2 className="text-base font-semibold text-[#18181B]">
              Buổi học ngày {formatVnDisplayDate(session.sessionDate)} —{" "}
              {session.classGroupName}
            </h2>
            {session.scheduleText && (
              <p className="mt-0.5 text-xs text-[#52525B]">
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
                className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-3.5 py-2 text-sm font-semibold text-[#1D4ED8] transition-colors hover:bg-[#DBEAFE]"
              >
                <Users className="h-4 w-4" />
                <span>Mở nhóm Zalo lớp</span>
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            )}
            <button
              type="button"
              onClick={() => void handleCopyZalo()}
              className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-lg bg-[#1D4ED8] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#1E40AF]"
            >
              {copiedZalo ? (
                <>
                  <Check className="h-4 w-4" />
                  <span>Đã copy báo vắng Zalo!</span>
                </>
              ) : (
                <>
                  <Copy className="h-4 w-4" />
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
              className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#FECACA] bg-white px-3.5 py-2 text-xs font-semibold text-[#B91C1C] transition-colors hover:bg-[#FEF2F2] disabled:opacity-50"
            >
              <Trash2 className="h-4 w-4" />
              <span>Xóa buổi điểm danh</span>
            </button>
          </div>
        </div>

        <div className="mt-3 grid min-w-0 gap-3 md:grid-cols-2">
          <div className="min-w-0">
            <label
              htmlFor="makeup-lesson-select"
              className="flex items-center gap-1.5 text-xs font-semibold text-[#18181B]"
            >
              <BookOpen className="h-3.5 w-3.5 text-[#1D4ED8]" />
              <span>Gắn bài học bù cho học sinh vắng (tùy chọn)</span>
              {(savingMeta || isTransitioning) && (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              )}
            </label>
            <select
              id="makeup-lesson-select"
              disabled={isTransitioning || savingMeta}
              value={session.lesson?.id ?? ""}
              onChange={(e) => void handleChangeMakeupLesson(e.target.value)}
              className="mt-1.5 min-h-[44px] w-full min-w-0 max-w-full rounded-lg border border-[#E4E3DD] bg-white px-3 py-2 text-sm text-[#18181B] disabled:cursor-not-allowed disabled:opacity-60"
            >
              <option value="">-- Không gắn bài học bù --</option>
              {session.availableLessons.map((lesson) => (
                <option key={lesson.id} value={lesson.id}>
                  {lesson.termTitle} › {lesson.chapterTitle} › {lesson.title}
                  {!lesson.isPublished ? " (Chưa xuất bản)" : ""}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="rollcall-search-input"
              className="block text-xs font-semibold text-[#18181B]"
            >
              Tìm nhanh học sinh trong buổi
            </label>
            <div className="relative mt-1.5 flex items-center">
              <Search className="pointer-events-none absolute left-3 h-4 w-4 text-[#52525B]" />
              <input
                id="rollcall-search-input"
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Gõ tên hoặc SĐT học sinh..."
                className="min-h-[44px] w-full rounded-lg border border-[#E4E3DD] bg-white pl-9 pr-3 py-2 text-sm text-[#18181B]"
              />
            </div>
          </div>
        </div>

        <div className="mt-3 border-t border-[#E4E3DD] pt-3">
          <label
            htmlFor="session-note-input"
            className="flex items-center gap-1.5 text-xs font-semibold text-[#18181B]"
          >
            <FileText className="h-3.5 w-3.5 text-[#52525B]" />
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
              placeholder="VD: Ôn tập Tích phân từng phần & Chữa đề kiểm tra số 3..."
              className="min-h-[44px] flex-1 rounded-lg border border-[#E4E3DD] bg-white px-3 py-2 text-sm text-[#18181B] disabled:cursor-not-allowed disabled:opacity-60"
            />
            <button
              type="button"
              disabled={
                isTransitioning ||
                savingMeta ||
                sessionNoteDraft.trim() === (session.note ?? "").trim()
              }
              onClick={() => void handleSaveSessionNote()}
              className="inline-flex min-h-[44px] shrink-0 cursor-pointer items-center justify-center rounded-lg border border-[#E4E3DD] bg-[#F8F7F4] px-4 py-2 text-xs font-semibold text-[#18181B] hover:bg-[#F2F0EA] disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-[38px]"
            >
              Lưu nội dung buổi
            </button>
          </div>
        </div>
      </section>

      {/* One-handed mobile-first roll-call list */}
      {filteredRecords.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[#E4E3DD] bg-white px-6 py-10 text-center text-sm text-[#52525B]">
          Không có học sinh nào trong danh sách điểm danh của buổi này.
        </div>
      ) : (
        <div className="space-y-2.5">
          {filteredRecords.map((record, index) => {
            const isSaving = pendingStudentIds.includes(record.studentId);
            const isEditingNote = editingNoteStudentId === record.studentId;
            const meta = ATTENDANCE_STATUS_META[record.status];

            return (
              <article
                key={record.id}
                className={`rounded-xl border bg-white p-3.5 transition-colors sm:p-4 ${
                  record.hasConsecutiveAbsenceWarning
                    ? "border-[#FECACA] bg-[#FEF2F2]/30"
                    : "border-[#E4E3DD]"
                }`}
              >
                <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs text-[#52525B] tabular-nums">
                        {index + 1}.
                      </span>
                      <h3 className="text-sm font-semibold text-[#18181B]">
                        {record.studentName}
                      </h3>
                      <span
                        className={`inline-flex items-center rounded border px-2 py-0.5 text-[11px] font-semibold ${meta.badgeClass}`}
                      >
                        {meta.label}
                      </span>
                      {record.hasConsecutiveAbsenceWarning && (
                        <span className="inline-flex items-center gap-1 rounded border border-[#FECACA] bg-[#FEF2F2] px-2 py-0.5 text-[11px] font-semibold text-[#B91C1C]">
                          <AlertTriangle className="h-3 w-3" />
                          <span>
                            Vắng KP liên tiếp {record.consecutiveUnexcusedAbsences} buổi
                          </span>
                        </span>
                      )}
                      {isSaving && (
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-[#1D4ED8]" />
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-xs text-[#52525B]">
                      <span className="font-mono tabular-nums">
                        {record.studentPhone ?? "Chưa có SĐT"}
                      </span>
                      {record.schoolGrade && <span>· {record.schoolGrade}</span>}
                      {record.note && !isEditingNote && (
                        <span className="rounded bg-[#F8F7F4] px-2 py-0.5 text-[#18181B]">
                          Ghi chú: {record.note}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Large 1-tap status pills (color + text label, min-h 44px) */}
                  <div className="flex flex-wrap items-center gap-1.5">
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
                          className={`min-h-[44px] cursor-pointer rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-[38px] ${
                            selected
                              ? optMeta.activeClass
                              : "border-[#E4E3DD] bg-[#F8F7F4] text-[#18181B] hover:bg-[#F2F0EA]"
                          }`}
                        >
                          {optMeta.shortLabel}
                        </button>
                      );
                    })}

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
                      className="inline-flex min-h-[44px] cursor-pointer items-center gap-1 rounded-lg border border-[#E4E3DD] bg-white px-2.5 py-1.5 text-xs font-medium text-[#52525B] hover:bg-[#F2F0EA] disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-[38px]"
                    >
                      <MessageSquare className="h-3.5 w-3.5" />
                      <span>Ghi chú</span>
                    </button>
                  </div>
                </div>

                {isEditingNote && (
                  <div className="mt-3 flex flex-col gap-2 border-t border-[#E4E3DD] pt-3 sm:flex-row sm:items-center">
                    <input
                      type="text"
                      maxLength={MAX_ATTENDANCE_NOTE_LENGTH}
                      value={noteDraft}
                      onChange={(e) => setNoteDraft(e.target.value)}
                      placeholder="Nhập ghi chú ngắn (VD: Xin phép ốm, đến muộn 15p, học bù Ca B...)"
                      className="min-h-[44px] flex-1 rounded-lg border border-[#E4E3DD] bg-white px-3 py-2 text-sm text-[#18181B]"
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
                        className="min-h-[44px] cursor-pointer rounded-lg border border-[#E4E3DD] bg-white px-3 py-2 text-xs font-medium text-[#52525B] disabled:opacity-60 sm:min-h-[38px]"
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
      )}

      {/* Personalized Parent Zalo Messaging Panel */}
      {absentOrLateRecords.length > 0 && (
        <section className="overflow-hidden rounded-xl border border-[#FDE68A] bg-[#FFFBEB]/40 p-4 sm:p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-[#18181B]">
                Nhắn Zalo riêng từng phụ huynh ({absentOrLateRecords.length} em vắng / đi muộn)
              </h3>
              <p className="mt-0.5 text-xs text-[#52525B]">
                Hệ thống tự lấy SĐT phụ huynh (hoặc SĐT đăng ký của tài khoản) và soạn sẵn lời nhắn cá nhân hóa.
              </p>
            </div>
          </div>

          <div className="space-y-3">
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
                  className="rounded-lg border border-[#E4E3DD] bg-white p-3.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-[#18181B]">
                        {record.studentName}
                      </span>
                      <span
                        className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold ${meta.badgeClass}`}
                      >
                        {meta.label}
                      </span>
                      {targetPhone ? (
                        <span className="inline-flex items-center gap-1 font-mono text-xs text-[#52525B]">
                          <Phone className="h-3 w-3" />
                          {targetPhone}
                        </span>
                      ) : (
                        <span className="text-xs text-[#B45309]">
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
                        className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#E4E3DD] bg-[#F8F7F4] px-3 py-1.5 text-xs font-semibold text-[#18181B] hover:bg-[#F2F0EA] sm:min-h-[36px]"
                      >
                        {copiedParentStudentId === record.studentId ? (
                          <>
                            <Check className="h-3.5 w-3.5 text-[#047857]" />
                            <span className="text-[#047857]">Đã copy</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-3.5 w-3.5 text-[#52525B]" />
                            <span>Copy tin nhắn</span>
                          </>
                        )}
                      </button>

                      {zaloHref && (
                        <a
                          href={zaloHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-[#1D4ED8] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1E40AF] sm:min-h-[36px]"
                        >
                          <span>Mở Zalo phụ huynh</span>
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      )}
                    </div>
                  </div>

                  <p className="mt-2 whitespace-pre-line rounded-md bg-[#F8F7F4] px-3 py-2 text-xs leading-relaxed text-[#52525B]">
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
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => {
            if (!deletingSession) setConfirmDeleteOpen(false);
          }}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-[#E4E3DD] bg-white p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3
              id="delete-session-confirm-title"
              className="text-base font-bold text-[#18181B]"
            >
              Xác nhận xóa buổi điểm danh?
            </h3>
            <p className="mt-2 text-sm text-[#52525B]">
              Buổi học ngày{" "}
              <strong className="text-[#18181B]">
                {formatVnDisplayDate(session.sessionDate)}
              </strong>{" "}
              ({session.classGroupName}) cùng toàn bộ{" "}
              <strong className="text-[#18181B]">
                {session.records.length} bản ghi điểm danh
              </strong>{" "}
              sẽ bị xóa vĩnh viễn và không thể khôi phục.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                disabled={deletingSession}
                onClick={() => setConfirmDeleteOpen(false)}
                className="min-h-[44px] cursor-pointer rounded-lg border border-[#E4E3DD] bg-white px-4 py-2 text-xs font-semibold text-[#18181B] hover:bg-[#F2F0EA] disabled:opacity-50 sm:min-h-[38px]"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={deletingSession}
                onClick={() => void handleConfirmDeleteSession()}
                className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-lg bg-[#B91C1C] px-4 py-2 text-xs font-semibold text-white hover:bg-[#991B1B] disabled:opacity-50 sm:min-h-[38px]"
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
