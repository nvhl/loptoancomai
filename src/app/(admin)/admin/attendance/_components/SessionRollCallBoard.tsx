"use client";

import { useMemo, useState } from "react";
import { AttendanceStatus } from "@prisma/client";
import {
  AlertTriangle,
  BookOpen,
  Check,
  Copy,
  Loader2,
  MessageSquare,
  Search,
} from "lucide-react";
import { formatVnDisplayDate } from "@/modules/attendance/dates";
import {
  MAX_ATTENDANCE_NOTE_LENGTH,
  formatZaloAttendanceReport,
} from "@/modules/attendance/helpers";
import {
  ATTENDANCE_STATUS_META,
  ATTENDANCE_STATUS_ORDER,
  type SessionDetailDto,
  extractApiError,
} from "./types";

interface SessionRollCallBoardProps {
  session: SessionDetailDto;
  onSessionUpdated: (next: SessionDetailDto) => void;
}

export function SessionRollCallBoard({
  session,
  onSessionUpdated,
}: SessionRollCallBoardProps) {
  const [search, setSearch] = useState("");
  const [savingStudentId, setSavingStudentId] = useState<string | null>(null);
  const [editingNoteStudentId, setEditingNoteStudentId] = useState<string | null>(
    null
  );
  const [noteDraft, setNoteDraft] = useState("");
  const [savingMeta, setSavingMeta] = useState(false);
  const [copiedZalo, setCopiedZalo] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const filteredRecords = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return session.records;
    return session.records.filter(
      (r) =>
        r.studentName.toLowerCase().includes(q) ||
        (r.studentPhone ?? "").includes(q)
    );
  }, [session.records, search]);

  async function handleSelectStatus(
    studentId: string,
    status: AttendanceStatus
  ) {
    if (savingStudentId === studentId) return;
    setErrorMessage(null);
    setSavingStudentId(studentId);

    try {
      const res = await fetch(`/api/admin/attendance/sessions/${session.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          updates: [{ studentId, status }],
        }),
      });
      if (!res.ok) {
        setErrorMessage(
          await extractApiError(res, "Không thể lưu trạng thái điểm danh.")
        );
        return;
      }
      const data = (await res.json()) as { session: SessionDetailDto };
      onSessionUpdated(data.session);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Lỗi kết nối khi lưu điểm danh."
      );
    } finally {
      setSavingStudentId(null);
    }
  }

  async function handleSaveNote(studentId: string, currentStatus: AttendanceStatus) {
    if (savingStudentId === studentId) return;
    setErrorMessage(null);
    setSavingStudentId(studentId);

    try {
      const res = await fetch(`/api/admin/attendance/sessions/${session.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          updates: [
            {
              studentId,
              status: currentStatus,
              note: noteDraft.trim() || null,
            },
          ],
        }),
      });
      if (!res.ok) {
        setErrorMessage(
          await extractApiError(res, "Không thể lưu ghi chú điểm danh.")
        );
        return;
      }
      const data = (await res.json()) as { session: SessionDetailDto };
      onSessionUpdated(data.session);
      setEditingNoteStudentId(null);
      setNoteDraft("");
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Lỗi kết nối khi lưu ghi chú."
      );
    } finally {
      setSavingStudentId(null);
    }
  }

  async function handleChangeMakeupLesson(lessonId: string) {
    setErrorMessage(null);
    setSavingMeta(true);

    try {
      const res = await fetch(`/api/admin/attendance/sessions/${session.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          lessonId: lessonId || null,
        }),
      });
      if (!res.ok) {
        setErrorMessage(
          await extractApiError(res, "Không thể gắn bài học bù cho buổi này.")
        );
        return;
      }
      const data = (await res.json()) as { session: SessionDetailDto };
      onSessionUpdated(data.session);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Lỗi cập nhật bài học bù."
      );
    } finally {
      setSavingMeta(false);
    }
  }

  async function handleCopyZalo() {
    const report = formatZaloAttendanceReport({
      classGroupName: session.classGroupName,
      courseTitle: session.courseTitle,
      sessionDate: session.sessionDate,
      lessonTitle: session.lesson?.title ?? null,
      records: session.records.map((r) => ({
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

  return (
    <div className="space-y-4">
      {/* Top sticky summary strip */}
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
        <div className="rounded-xl border border-[#E4E3DD] bg-white p-3">
          <div className="text-[11px] font-medium text-[#52525B]">Sĩ số</div>
          <div className="mt-0.5 font-mono text-lg font-bold text-[#18181B] tabular-nums">
            {session.counts.totalSessions}
          </div>
        </div>
        <div className="rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] p-3">
          <div className="text-[11px] font-medium text-[#047857]">Có mặt</div>
          <div className="mt-0.5 font-mono text-lg font-bold text-[#047857] tabular-nums">
            {session.counts.presentCount}
          </div>
        </div>
        <div className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] p-3">
          <div className="text-[11px] font-medium text-[#B91C1C]">Vắng KP</div>
          <div className="mt-0.5 font-mono text-lg font-bold text-[#B91C1C] tabular-nums">
            {session.counts.absentCount}
          </div>
        </div>
        <div className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-3">
          <div className="text-[11px] font-medium text-[#B45309]">Vắng CP</div>
          <div className="mt-0.5 font-mono text-lg font-bold text-[#B45309] tabular-nums">
            {session.counts.excusedCount}
          </div>
        </div>
        <div className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-3">
          <div className="text-[11px] font-medium text-[#B45309]">Đi muộn</div>
          <div className="mt-0.5 font-mono text-lg font-bold text-[#B45309] tabular-nums">
            {session.counts.lateCount}
          </div>
        </div>
        <div className="rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] p-3">
          <div className="text-[11px] font-medium text-[#1D4ED8]">Học bù</div>
          <div className="mt-0.5 font-mono text-lg font-bold text-[#1D4ED8] tabular-nums">
            {session.counts.makeupCount}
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
        </div>

        <div className="mt-3 grid gap-3 md:grid-cols-2">
          <div>
            <label
              htmlFor="makeup-lesson-select"
              className="flex items-center gap-1.5 text-xs font-semibold text-[#18181B]"
            >
              <BookOpen className="h-3.5 w-3.5 text-[#1D4ED8]" />
              <span>Gắn bài học bù cho học sinh vắng (tùy chọn)</span>
              {savingMeta && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            </label>
            <select
              id="makeup-lesson-select"
              disabled={savingMeta}
              value={session.lesson?.id ?? ""}
              onChange={(e) => void handleChangeMakeupLesson(e.target.value)}
              className="mt-1.5 min-h-[44px] w-full rounded-lg border border-[#E4E3DD] bg-white px-3 py-2 text-sm text-[#18181B]"
            >
              <option value="">-- Không gắn bài học bù --</option>
              {session.availableLessons.map((lesson) => (
                <option key={lesson.id} value={lesson.id}>
                  {lesson.chapterTitle} › {lesson.title}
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
      </section>

      {/* One-handed mobile-first roll-call list */}
      {filteredRecords.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[#E4E3DD] bg-white px-6 py-10 text-center text-sm text-[#52525B]">
          Không có học sinh nào trong danh sách điểm danh của buổi này.
        </div>
      ) : (
        <div className="space-y-2.5">
          {filteredRecords.map((record, index) => {
            const isSaving = savingStudentId === record.studentId;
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
                          disabled={isSaving}
                          aria-pressed={selected}
                          onClick={() =>
                            void handleSelectStatus(record.studentId, statusOption)
                          }
                          className={`min-h-[44px] cursor-pointer rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors disabled:opacity-60 sm:min-h-[38px] ${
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
                      onClick={() => {
                        if (isEditingNote) {
                          setEditingNoteStudentId(null);
                        } else {
                          setNoteDraft(record.note ?? "");
                          setEditingNoteStudentId(record.studentId);
                        }
                      }}
                      aria-label={`Ghi chú cho ${record.studentName}`}
                      className="inline-flex min-h-[44px] cursor-pointer items-center gap-1 rounded-lg border border-[#E4E3DD] bg-white px-2.5 py-1.5 text-xs font-medium text-[#52525B] hover:bg-[#F2F0EA] sm:min-h-[38px]"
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
                        disabled={isSaving}
                        onClick={() =>
                          void handleSaveNote(record.studentId, record.status)
                        }
                        className="min-h-[44px] cursor-pointer rounded-lg bg-[#1D4ED8] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1E40AF] disabled:opacity-60 sm:min-h-[38px]"
                      >
                        Lưu ghi chú
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingNoteStudentId(null)}
                        className="min-h-[44px] cursor-pointer rounded-lg border border-[#E4E3DD] bg-white px-3 py-2 text-xs font-medium text-[#52525B] sm:min-h-[38px]"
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
    </div>
  );
}
