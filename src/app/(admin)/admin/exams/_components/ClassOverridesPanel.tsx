"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { ExamMode, SolutionRevealRule } from "@prisma/client";
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  EyeOff,
  Loader2,
  RotateCcw,
  Save,
  ShieldCheck,
} from "lucide-react";
import {
  BADGE_CLASSES,
  type ClassExamOverrideDto,
  type CourseClassGroupOptionDto,
  datetimeLocalToIso,
  extractApiError,
  formatViDateTime,
  isoToDatetimeLocal,
} from "@/app/(admin)/admin/exams/_components/types";
import { evaluateSolutionRevealAccess } from "@/modules/exams/schedule";

interface OverrideRowDraft {
  classGroupId: string;
  openAtLocal: string;
  closeAtLocal: string;
  isHidden: boolean;
}

interface ClassOverridesPanelProps {
  examId: string;
  examState: {
    isPublished: boolean;
    mode: ExamMode;
    openAt: string | null;
    closeAt: string | null;
    essayUploadGraceMinutes: number;
    hasPart4: boolean;
    solutionRevealRule: SolutionRevealRule;
    passScore: number | null;
    maxAttempts: number;
  };
  courseClassGroups: CourseClassGroupOptionDto[];
  initialOverrides: ClassExamOverrideDto[];
  hasUnsavedExamChanges: boolean;
  hasUnsavedSchedule?: boolean;
  onOverridesSaved: (saved: ClassExamOverrideDto[]) => void;
}

function buildDraftRows(
  groups: CourseClassGroupOptionDto[],
  overrides: ClassExamOverrideDto[]
): Record<string, OverrideRowDraft> {
  const byGroupId = new Map(overrides.map((o) => [o.classGroupId, o]));
  const result: Record<string, OverrideRowDraft> = {};
  for (const group of groups) {
    const existing = byGroupId.get(group.id);
    result[group.id] = {
      classGroupId: group.id,
      openAtLocal: isoToDatetimeLocal(existing?.openAt),
      closeAtLocal: isoToDatetimeLocal(existing?.closeAt),
      isHidden: existing?.isHidden ?? false,
    };
  }
  return result;
}

export function ClassOverridesPanel({
  examId,
  examState,
  courseClassGroups,
  initialOverrides,
  hasUnsavedExamChanges,
  hasUnsavedSchedule = false,
  onOverridesSaved,
}: ClassOverridesPanelProps) {
  const [rowsByGroupId, setRowsByGroupId] = useState<
    Record<string, OverrideRowDraft>
  >(() => buildDraftRows(courseClassGroups, initialOverrides));
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [feedbackMessage, setFeedbackMessage] = useState<string | null>(null);
  const isScheduleBlocked = hasUnsavedSchedule || hasUnsavedExamChanges;

  const syncKey = useMemo(() => {
    const groupsKey = courseClassGroups.map((g) => g.id).join(",");
    const overridesKey = initialOverrides
      .map(
        (o) =>
          `${o.classGroupId}|${o.openAt ?? ""}|${o.closeAt ?? ""}|${o.isHidden}`
      )
      .sort()
      .join(";");
    return `${examId}::${groupsKey}::${overridesKey}`;
  }, [examId, courseClassGroups, initialOverrides]);

  const lastSyncKeyRef = useRef(syncKey);

  useEffect(() => {
    if (lastSyncKeyRef.current !== syncKey) {
      lastSyncKeyRef.current = syncKey;
      setRowsByGroupId(buildDraftRows(courseClassGroups, initialOverrides));
    }
  }, [syncKey, courseClassGroups, initialOverrides]);

  const classGroupSnapshots = useMemo(() => {
    return courseClassGroups.map((group) => {
      const draft = rowsByGroupId[group.id];
      const overrideOpenIso = draft
        ? datetimeLocalToIso(draft.openAtLocal)
        : null;
      const overrideCloseIso = draft
        ? datetimeLocalToIso(draft.closeAtLocal)
        : null;
      return {
        classGroupId: group.id,
        isActive: group.isActive,
        overrideOpenAt: overrideOpenIso ? new Date(overrideOpenIso) : null,
        overrideCloseAt: overrideCloseIso ? new Date(overrideCloseIso) : null,
        isHidden: draft?.isHidden ?? false,
      };
    });
  }, [courseClassGroups, rowsByGroupId]);

  const scheduleRevealPreview = useMemo(() => {
    return evaluateSolutionRevealAccess({
      exam: {
        isPublished: true,
        mode: examState.mode,
        openAt: examState.openAt ? new Date(examState.openAt) : null,
        closeAt: examState.closeAt ? new Date(examState.closeAt) : null,
        essayUploadGraceMinutes: examState.essayUploadGraceMinutes,
        hasPart4: examState.hasPart4,
        solutionRevealRule: examState.solutionRevealRule,
        passScore: examState.passScore,
        maxAttempts: examState.maxAttempts,
      },
      classGroupSnapshots,
      now: new Date(),
    });
  }, [examState, classGroupSnapshots]);

  function updateRow(
    classGroupId: string,
    patch: Partial<Omit<OverrideRowDraft, "classGroupId">>
  ) {
    setErrorMessage(null);
    setFeedbackMessage(null);
    setRowsByGroupId((prev) => {
      const current = prev[classGroupId] ?? {
        classGroupId,
        openAtLocal: "",
        closeAtLocal: "",
        isHidden: false,
      };
      return {
        ...prev,
        [classGroupId]: { ...current, ...patch },
      };
    });
  }

  function resetRow(classGroupId: string) {
    updateRow(classGroupId, {
      openAtLocal: "",
      closeAtLocal: "",
      isHidden: false,
    });
  }

  async function handleSaveOverrides() {
    if (saving) return;
    setErrorMessage(null);
    setFeedbackMessage(null);

    if (isScheduleBlocked) {
      setErrorMessage("Lưu đề thi trước khi lưu lịch riêng theo ca học.");
      return;
    }

    const payloadOverrides: Array<{
      classGroupId: string;
      openAt: string | null;
      closeAt: string | null;
      isHidden: boolean;
    }> = [];

    for (const group of courseClassGroups) {
      const draft = rowsByGroupId[group.id];
      if (!draft) continue;

      const openIso = datetimeLocalToIso(draft.openAtLocal);
      const closeIso = datetimeLocalToIso(draft.closeAtLocal);
      const effectiveOpen =
        openIso ?? examState.openAt;
      const effectiveClose =
        closeIso ?? examState.closeAt;

      if (
        effectiveOpen &&
        effectiveClose &&
        new Date(effectiveOpen).getTime() >= new Date(effectiveClose).getTime()
      ) {
        setErrorMessage(
          `Lớp "${group.name}": thời gian mở đề phải sớm hơn thời gian đóng đề.`
        );
        return;
      }

      if (openIso !== null || closeIso !== null || draft.isHidden) {
        payloadOverrides.push({
          classGroupId: group.id,
          openAt: openIso,
          closeAt: closeIso,
          isHidden: draft.isHidden,
        });
      }
    }

    setSaving(true);
    try {
      const res = await fetch(`/api/admin/exams/${examId}/overrides`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ overrides: payloadOverrides }),
      });

      if (!res.ok) {
        setErrorMessage(
          await extractApiError(
            res,
            "Không thể lưu lịch mở/đóng theo ca học."
          )
        );
        return;
      }

      const data = (await res.json()) as {
        overrides: ClassExamOverrideDto[];
      };
      onOverridesSaved(data.overrides);
      setFeedbackMessage("Đã lưu cấu hình lịch thi theo từng ca học.");
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Không thể kết nối máy chủ khi lưu lịch theo ca."
      );
    } finally {
      setSaving(false);
    }
  }

  const graceSuffix =
    examState.hasPart4 && examState.essayUploadGraceMinutes > 0
      ? ` (đã cộng ${examState.essayUploadGraceMinutes} phút bù giờ nộp ảnh Phần IV)`
      : "";

  return (
    <section
      aria-label="Ghi đè lịch thi theo ca học"
      className="wdh-card overflow-hidden"
    >
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void handleSaveOverrides();
        }}
      >
        <div className="wdh-panel-head flex flex-col gap-3 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-bold tracking-[-0.01em] text-[#0F172A]">
              Lịch mở/đóng riêng theo từng Ca học
            </h2>
            <p className="mt-0.5 text-xs text-[#475569]">
              Để trống để dùng lịch chung của đề, hoặc đặt giờ riêng / ẩn đề cho từng lớp.
            </p>
          </div>

          <button
            type="submit"
            disabled={saving || isScheduleBlocked}
            className="inline-flex min-h-[44px] w-full shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-[#1D4ED8] px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs transition-colors duration-150 hover:bg-[#1E40AF] disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-[36px] sm:w-auto"
          >
            {saving ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Save className="h-3.5 w-3.5" />
            )}
            <span>Lưu lịch theo ca</span>
          </button>
        </div>

        <div className="space-y-4 p-5">

      {isScheduleBlocked ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-xs text-[#B91C1C]"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            Lưu đề thi trước khi lưu lịch riêng: cấu hình lịch mở/đóng, khóa học hoặc quy tắc mở lời giải của đề vừa thay đổi chưa được lưu lên máy chủ.
          </span>
        </div>
      ) : null}

      {examState.solutionRevealRule === "AFTER_ALL_GROUPS_CLOSE" && (
        <div
          className={`flex items-start gap-2.5 rounded-lg border px-3.5 py-3 text-xs ${
            scheduleRevealPreview.reason === "MISSING_CLOSE_TIME"
              ? "border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]"
              : "border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8]"
          }`}
        >
          {scheduleRevealPreview.reason === "MISSING_CLOSE_TIME" ? (
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          ) : (
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />
          )}
          <div className="space-y-0.5">
            <p className="font-semibold">
              {scheduleRevealPreview.reason === "MISSING_CLOSE_TIME"
                ? "Đang khóa đáp án chéo ca (thiếu giờ đóng đề)"
                : "Mốc mở đáp án & lời giải chung cho toàn khóa"}
            </p>
            {scheduleRevealPreview.reason === "MISSING_CLOSE_TIME" ? (
              <p>
                Ít nhất 1 ca học đang hoạt động (không bị ẩn) chưa có giờ đóng đề. Hệ thống sẽ giữ kín đáp án và lời giải cho mọi ca cho tới khi tất cả ca đều có giờ đóng hợp lệ.
              </p>
            ) : scheduleRevealPreview.revealAt ? (
              <p className="tabular-nums">
                Đáp án, PDF lời giải và video chữa bài sẽ mở đồng loạt từ{" "}
                <strong className="font-semibold">
                  {formatViDateTime(scheduleRevealPreview.revealAt)}
                </strong>
                {graceSuffix}.
                {!examState.isPublished &&
                  " (Đề đang là Bản nháp — chỉ có hiệu lực sau khi phát hành.)"}
              </p>
            ) : null}
          </div>
        </div>
      )}

      {examState.solutionRevealRule === "AFTER_OWN_GROUP_CLOSE" && (
        <div className="flex items-start gap-2.5 rounded-lg border border-[#D5DDE8] bg-[#F8FAFC] px-3.5 py-2.5 text-xs text-[#52525B]">
          <CalendarClock className="mt-0.5 h-4 w-4 shrink-0 text-[#1D4ED8]" />
          <p>
            Quy tắc hiện tại: mỗi lớp sẽ mở đáp án sau giờ đóng riêng của lớp đó
            {graceSuffix}.
          </p>
        </div>
      )}

      {errorMessage && (
        <div
          role="alert"
          className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-sm text-[#B91C1C]"
        >
          {errorMessage}
        </div>
      )}

      {feedbackMessage && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-lg border border-[#A7F3D0] bg-[#ECFDF5] px-3.5 py-2.5 text-sm text-[#047857]"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{feedbackMessage}</span>
        </div>
      )}

      {courseClassGroups.length === 0 ? (
        <div className="rounded-lg border border-dashed border-[#D5DDE8] bg-[#F8FAFC]/60 px-4 py-6 text-center text-xs text-[#52525B]">
          Khóa học này chưa có lớp học nào để cấu hình lịch riêng.
        </div>
      ) : (
        <div className="divide-y divide-[#E2E8F0] overflow-hidden rounded-lg border border-[#D5DDE8]">
          {courseClassGroups.map((group) => {
            const draft = rowsByGroupId[group.id] ?? {
              classGroupId: group.id,
              openAtLocal: "",
              closeAtLocal: "",
              isHidden: false,
            };
            const hasOverride =
              draft.openAtLocal !== "" ||
              draft.closeAtLocal !== "" ||
              draft.isHidden;

            return (
              <div key={group.id} className="space-y-3 bg-white p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-[#18181B]">
                      {group.name}
                    </span>
                    <span className="font-mono tabular-nums rounded border border-[#D5DDE8] bg-[#F8FAFC] px-1.5 py-0.5 text-xs font-medium text-[#18181B]">
                      {group.joinCode}
                    </span>
                    {!group.isActive && (
                      <span
                        className={`rounded border px-1.5 py-0.5 text-xs font-medium ${BADGE_CLASSES.draft}`}
                      >
                        Lớp tạm đóng
                      </span>
                    )}
                    {draft.isHidden ? (
                      <span
                        className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-xs font-medium ${BADGE_CLASSES.suspended}`}
                      >
                        <EyeOff className="h-3 w-3" />
                        Đang ẩn đề
                      </span>
                    ) : hasOverride ? (
                      <span
                        className={`rounded border px-1.5 py-0.5 text-xs font-medium ${BADGE_CLASSES.pending}`}
                      >
                        Lịch riêng
                      </span>
                    ) : (
                      <span
                        className={`rounded border px-1.5 py-0.5 text-xs font-medium ${BADGE_CLASSES.active}`}
                      >
                        Theo lịch chung
                      </span>
                    )}
                  </div>

                  {hasOverride && (
                    <button
                      type="button"
                      onClick={() => resetRow(group.id)}
                      className="inline-flex min-h-[44px] sm:min-h-[32px] cursor-pointer items-center gap-1 rounded-md border border-[#D5DDE8] bg-white px-2.5 py-1 text-xs font-medium text-[#52525B] hover:bg-[#F1F5F9] hover:text-[#18181B]"
                    >
                      <RotateCcw className="h-3 w-3" />
                      <span>Về mặc định</span>
                    </button>
                  )}
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor={`override-open-${group.id}`}
                      className="block text-xs font-medium text-[#18181B]"
                    >
                      Mở riêng cho lớp này
                    </label>
                    <input
                      id={`override-open-${group.id}`}
                      type="datetime-local"
                      value={draft.openAtLocal}
                      onChange={(e) =>
                        updateRow(group.id, { openAtLocal: e.target.value })
                      }
                      className="font-sans tabular-nums mt-1 w-full min-h-[44px] sm:min-h-[40px] rounded-lg border border-[#D5DDE8] bg-white px-2.5 py-1.5 text-xs text-[#18181B]"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor={`override-close-${group.id}`}
                      className="block text-xs font-medium text-[#18181B]"
                    >
                      Đóng riêng cho lớp này
                    </label>
                    <input
                      id={`override-close-${group.id}`}
                      type="datetime-local"
                      value={draft.closeAtLocal}
                      onChange={(e) =>
                        updateRow(group.id, { closeAtLocal: e.target.value })
                      }
                      className="font-sans tabular-nums mt-1 w-full min-h-[44px] sm:min-h-[40px] rounded-lg border border-[#D5DDE8] bg-white px-2.5 py-1.5 text-xs text-[#18181B]"
                    />
                  </div>
                </div>

                <label
                  htmlFor={`override-hidden-${group.id}`}
                  className="inline-flex min-h-[44px] sm:min-h-[34px] cursor-pointer items-center gap-2 text-xs text-[#18181B]"
                >
                  <input
                    id={`override-hidden-${group.id}`}
                    type="checkbox"
                    checked={draft.isHidden}
                    onChange={(e) =>
                      updateRow(group.id, { isHidden: e.target.checked })
                    }
                    className="h-4 w-4 rounded border-[#D5DDE8] accent-[#1D4ED8]"
                  />
                  <span>Ẩn đề thi này đối với học sinh lớp {group.name}</span>
                </label>
              </div>
            );
          })}
        </div>
      )}
        </div>
      </form>
    </section>
  );
}
