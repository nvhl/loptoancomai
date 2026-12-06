"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Image as ImageIcon,
  Loader2,
  MessageSquareText,
  Save,
  Search,
  Settings2,
  ShieldAlert,
  UserCheck,
} from "lucide-react";
import { EssayImageCanvas } from "@/app/(admin)/admin/exams/[examId]/grading/_components/EssayImageCanvas";
import { Select } from "@/components/ui/Select";
import {
  ATTEMPT_STATUS_META,
  BADGE_CLASSES,
  GRADING_SUBMISSIONS_PAGE_SIZE,
  MAX_TEACHER_COMMENT_LENGTH,
  type TeacherExamSubmissionsListClientDto,
  type TeacherSubmissionDetailClientDto,
  type TeacherSubmissionStatusFilter,
  type TeacherSubmissionSummaryClientDto,
  applyOptimisticGradingCounts,
  applyOptimisticSubmissionGrade,
  areGradingInputsDirty,
  buildInitialPart4Inputs,
  extractApiError,
  findNextSubmissionAttemptId,
  formatExamScore,
  formatViDateTime,
  getPageForAttemptId,
  paginateSubmissions,
  validatePart4ScoreInputs,
} from "@/app/(admin)/admin/exams/[examId]/grading/_components/types";
import { EXAM_MODE_LABELS } from "@/app/(admin)/admin/exams/_components/types";
import { roundScore } from "@/modules/exams/schema";

interface EssayGradingWorkspaceProps {
  initialList: TeacherExamSubmissionsListClientDto;
  initialDetail: TeacherSubmissionDetailClientDto | null;
  initialDetailError?: string | null;
}

type MobileTab = "list" | "canvas" | "grade";

type PendingGradingSwitchAction =
  | { type: "select"; attemptId: string }
  | {
      type: "filter";
      status: TeacherSubmissionStatusFilter;
      classGroupId: string;
    }
  | null;

function filterBySearchQuery(
  list: TeacherSubmissionSummaryClientDto[],
  query: string
): TeacherSubmissionSummaryClientDto[] {
  const q = query.trim().toLowerCase();
  if (!q) {
    return list;
  }
  return list.filter((item) => {
    const nameMatch = item.student.fullName.toLowerCase().includes(q);
    const phoneMatch = item.student.phone?.toLowerCase().includes(q) ?? false;
    return nameMatch || phoneMatch;
  });
}

function filterInitialSubmissions(
  submissions: TeacherSubmissionSummaryClientDto[],
  statusFilter: TeacherSubmissionStatusFilter
): TeacherSubmissionSummaryClientDto[] {
  if (statusFilter === "ALL") {
    return submissions;
  }
  if (statusFilter === "WAITING_ESSAY") {
    return submissions.filter((item) => item.status === "WAITING_ESSAY");
  }
  return submissions.filter((item) => item.status === "GRADED");
}

export function EssayGradingWorkspace({
  initialList,
  initialDetail,
  initialDetailError = null,
}: EssayGradingWorkspaceProps) {
  const exam = initialList.exam;
  const classGroups = initialList.classGroups;

  const initialStatusFilter: TeacherSubmissionStatusFilter =
    initialList.counts.waitingEssay > 0 ? "WAITING_ESSAY" : "ALL";
  const initialSubmissions = filterInitialSubmissions(
    initialList.submissions,
    initialStatusFilter
  );

  const [counts, setCounts] = useState(initialList.counts);
  const [statusFilter, setStatusFilter] =
    useState<TeacherSubmissionStatusFilter>(initialStatusFilter);
  const [classGroupFilter, setClassGroupFilter] = useState<string>("");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [submissions, setSubmissions] =
    useState<TeacherSubmissionSummaryClientDto[]>(initialSubmissions);

  const [listLoading, setListLoading] = useState(false);
  const [listError, setListError] = useState<string | null>(null);

  const [selectedAttemptId, setSelectedAttemptId] = useState<string | null>(
    initialDetail?.attemptId ?? initialSubmissions[0]?.attemptId ?? null
  );
  const [detail, setDetail] = useState<TeacherSubmissionDetailClientDto | null>(
    initialDetail
  );
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(
    initialDetailError
  );

  const [rawScores, setRawScores] = useState<Record<string, string>>(() =>
    buildInitialPart4Inputs(
      initialDetail?.part4Questions ?? exam.part4Questions,
      initialDetail?.essayScores
    )
  );
  const [teacherComment, setTeacherComment] = useState<string>(
    initialDetail?.teacherComment ?? ""
  );
  const [touchedFields, setTouchedFields] = useState<Record<string, boolean>>(
    {}
  );
  const [submitAttempted, setSubmitAttempted] = useState(false);

  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveStatus, setSaveStatus] = useState<string | null>(null);

  const [mobileTab, setMobileTab] = useState<MobileTab>("list");
  const [currentPage, setCurrentPage] = useState(1);
  const [pendingSwitchAction, setPendingSwitchAction] =
    useState<PendingGradingSwitchAction>(null);

  const listSeqRef = useRef(0);
  const listAbortRef = useRef<AbortController | null>(null);
  const detailSeqRef = useRef(0);
  const detailAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      listAbortRef.current?.abort();
      detailAbortRef.current?.abort();
    };
  }, []);

  const filteredSubmissions = useMemo(
    () => filterBySearchQuery(submissions, searchQuery),
    [submissions, searchQuery]
  );

  const pagination = useMemo(
    () =>
      paginateSubmissions(
        filteredSubmissions,
        currentPage,
        GRADING_SUBMISSIONS_PAGE_SIZE
      ),
    [filteredSubmissions, currentPage]
  );

  const isDirty = useMemo(
    () => areGradingInputsDirty(detail, rawScores, teacherComment),
    [detail, rawScores, teacherComment]
  );

  useEffect(() => {
    if (!isDirty) return;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [isDirty]);

  useEffect(() => {
    if (pendingSwitchAction === null) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setPendingSwitchAction(null);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [pendingSwitchAction]);

  const activeQuestions = detail?.part4Questions ?? exam.part4Questions;
  const part4Validation = useMemo(
    () => validatePart4ScoreInputs(activeQuestions, rawScores),
    [activeQuestions, rawScores]
  );

  const isAttemptOpen =
    detail !== null &&
    (detail.status === "IN_PROGRESS" ||
      detail.status === "MCQ_LOCKED_UPLOADING_ESSAY");

  const liveEssayScore = detail
    ? detail.hasPart4
      ? part4Validation.essayScore
      : detail.essayScore ?? 0
    : 0;
  const liveTotalScore = detail
    ? roundScore((detail.autoScore ?? 0) + liveEssayScore)
    : 0;

  function applyLoadedDetail(nextDetail: TeacherSubmissionDetailClientDto) {
    setDetail(nextDetail);
    setDetailError(null);
    setRawScores(
      buildInitialPart4Inputs(nextDetail.part4Questions, nextDetail.essayScores)
    );
    setTeacherComment(nextDetail.teacherComment ?? "");
    setTouchedFields({});
    setSubmitAttempted(false);
    setSaveError(null);
  }

  async function fetchSubmissionsList(
    nextStatus: TeacherSubmissionStatusFilter,
    nextClassGroupId: string
  ): Promise<TeacherExamSubmissionsListClientDto | null> {
    const seq = ++listSeqRef.current;
    listAbortRef.current?.abort();
    const controller = new AbortController();
    listAbortRef.current = controller;

    setListLoading(true);
    setListError(null);

    const params = new URLSearchParams();
    params.set("status", nextStatus);
    if (nextClassGroupId) {
      params.set("classGroupId", nextClassGroupId);
    }

    try {
      const res = await fetch(
        `/api/admin/exams/${exam.id}/submissions?${params.toString()}`,
        {
          cache: "no-store",
          signal: controller.signal,
        }
      );
      if (!res.ok) {
        const message = await extractApiError(
          res,
          "Không thể tải danh sách bài nộp."
        );
        if (seq === listSeqRef.current && !controller.signal.aborted) {
          setListError(message);
        }
        return null;
      }

      const data = (await res.json()) as TeacherExamSubmissionsListClientDto;
      if (seq !== listSeqRef.current || controller.signal.aborted) {
        return null;
      }
      setCounts(data.counts);
      setSubmissions(data.submissions);
      return data;
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        return null;
      }
      if (seq === listSeqRef.current && !controller.signal.aborted) {
        setListError(
          error instanceof Error
            ? error.message
            : "Mất kết nối khi tải danh sách bài nộp."
        );
      }
      return null;
    } finally {
      if (seq === listSeqRef.current) {
        setListLoading(false);
      }
    }
  }

  async function loadSubmissionDetail(
    attemptId: string
  ): Promise<TeacherSubmissionDetailClientDto | null> {
    const seq = ++detailSeqRef.current;
    detailAbortRef.current?.abort();
    const controller = new AbortController();
    detailAbortRef.current = controller;

    setSelectedAttemptId(attemptId);
    setDetailLoading(true);
    setDetailError(null);
    setSaveError(null);

    try {
      const res = await fetch(
        `/api/admin/exams/${exam.id}/submissions/${attemptId}/grade`,
        {
          cache: "no-store",
          signal: controller.signal,
        }
      );
      if (!res.ok) {
        const message = await extractApiError(
          res,
          "Không thể tải chi tiết bài nộp."
        );
        if (seq === detailSeqRef.current && !controller.signal.aborted) {
          setDetail(null);
          setDetailError(message);
        }
        return null;
      }

      const data = (await res.json()) as TeacherSubmissionDetailClientDto;
      if (seq !== detailSeqRef.current || controller.signal.aborted) {
        return null;
      }
      applyLoadedDetail(data);
      return data;
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        return null;
      }
      if (seq === detailSeqRef.current && !controller.signal.aborted) {
        setDetail(null);
        setDetailError(
          error instanceof Error
            ? error.message
            : "Mất kết nối khi tải chi tiết bài nộp."
        );
      }
      return null;
    } finally {
      if (seq === detailSeqRef.current) {
        setDetailLoading(false);
      }
    }
  }

  async function executeFilterChange(
    nextStatus: TeacherSubmissionStatusFilter,
    nextClassGroupId: string
  ) {
    const data = await fetchSubmissionsList(nextStatus, nextClassGroupId);
    if (!data) {
      return;
    }

    setStatusFilter(nextStatus);
    setClassGroupFilter(nextClassGroupId);
    setSaveStatus(null);
    setSaveError(null);

    if (data.submissions.length === 0) {
      setCurrentPage(1);
      detailSeqRef.current += 1;
      detailAbortRef.current?.abort();
      setDetailLoading(false);
      setSelectedAttemptId(null);
      setDetail(null);
      setDetailError(null);
      return;
    }

    const visibleSubmissions = filterBySearchQuery(
      data.submissions,
      searchQuery
    );
    const stillVisible =
      selectedAttemptId !== null &&
      data.submissions.some((item) => item.attemptId === selectedAttemptId);
    if (stillVisible && selectedAttemptId !== null) {
      setCurrentPage(
        getPageForAttemptId(
          visibleSubmissions,
          selectedAttemptId,
          GRADING_SUBMISSIONS_PAGE_SIZE
        )
      );
    } else {
      setCurrentPage(1);
      await loadSubmissionDetail(data.submissions[0].attemptId);
    }
  }

  async function handleFilterChange(
    nextStatus: TeacherSubmissionStatusFilter,
    nextClassGroupId: string
  ) {
    if (saving) return;
    if (
      (nextStatus !== statusFilter || nextClassGroupId !== classGroupFilter) &&
      isDirty
    ) {
      setPendingSwitchAction({
        type: "filter",
        status: nextStatus,
        classGroupId: nextClassGroupId,
      });
      return;
    }
    await executeFilterChange(nextStatus, nextClassGroupId);
  }

  async function executeSelectSubmission(attemptId: string) {
    if (saving) return;
    setSaveStatus(null);
    setMobileTab("canvas");
    if (attemptId === selectedAttemptId && detail && !detailError) {
      return;
    }
    await loadSubmissionDetail(attemptId);
  }

  async function handleSelectSubmission(attemptId: string) {
    if (saving) return;
    if (attemptId !== selectedAttemptId && isDirty) {
      setPendingSwitchAction({ type: "select", attemptId });
      return;
    }
    await executeSelectSubmission(attemptId);
  }

  async function handleSaveGrade(advanceToNext: boolean) {
    if (saving || detailLoading || !detail || isAttemptOpen) {
      return;
    }

    setSubmitAttempted(true);
    setSaveError(null);
    setSaveStatus(null);

    const requiresPart4Scores = detail.hasPart4 && detail.part4Questions.length > 0;
    if (requiresPart4Scores && (!part4Validation.isValid || !part4Validation.scores)) {
      const firstInvalidQuestion = detail.part4Questions.find((q) =>
        Boolean(part4Validation.errors[String(q.questionNumber)])
      );
      if (firstInvalidQuestion) {
        const inputEl = document.getElementById(
          `part4-score-${firstInvalidQuestion.questionNumber}`
        );
        inputEl?.focus();
      }
      setSaveError(
        "Vui lòng nhập đầy đủ và đúng định dạng điểm cho các câu Phần IV."
      );
      return;
    }

    if (teacherComment.length > MAX_TEACHER_COMMENT_LENGTH) {
      setSaveError(
        `Lời phê tối đa ${MAX_TEACHER_COMMENT_LENGTH} ký tự.`
      );
      return;
    }

    const trimmedComment = teacherComment.trim();
    const previousStatus = detail.status;
    const savedAttemptId = detail.attemptId;
    const preferredNextId = advanceToNext
      ? findNextSubmissionAttemptId(
          filteredSubmissions,
          savedAttemptId,
          statusFilter
        )
      : null;

    setSaving(true);
    try {
      const res = await fetch(
        `/api/admin/exams/${exam.id}/submissions/${savedAttemptId}/grade`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            essayScores: requiresPart4Scores ? part4Validation.scores : {},
            teacherComment: trimmedComment.length > 0 ? trimmedComment : null,
          }),
        }
      );

      if (!res.ok) {
        setSaveError(
          await extractApiError(
            res,
            "Không thể lưu điểm tự luận. Vui lòng thử lại."
          )
        );
        return;
      }

      const updatedDetail = (await res.json()) as TeacherSubmissionDetailClientDto;

      if (!advanceToNext) {
        applyLoadedDetail(updatedDetail);
        setSubmissions((prev) =>
          applyOptimisticSubmissionGrade(prev, updatedDetail)
        );
        setCounts((prev) => applyOptimisticGradingCounts(prev, previousStatus));
        setSaveStatus(
          `Đã lưu điểm cho ${updatedDetail.student.fullName} (${formatExamScore(
            updatedDetail.totalScore
          )}/${formatExamScore(updatedDetail.totalMaxScore)} điểm).`
        );
        return;
      }

      const refreshed = await fetchSubmissionsList(
        statusFilter,
        classGroupFilter
      );
      let nextList: TeacherSubmissionSummaryClientDto[];
      if (refreshed) {
        nextList = refreshed.submissions;
      } else {
        nextList = applyOptimisticSubmissionGrade(submissions, updatedDetail);
        setSubmissions(nextList);
        setCounts((prev) => applyOptimisticGradingCounts(prev, previousStatus));
      }

      const visibleNextList = filterBySearchQuery(nextList, searchQuery);
      const canUsePreferred =
        preferredNextId !== null &&
        visibleNextList.some(
          (item) =>
            item.attemptId === preferredNextId &&
            (statusFilter !== "WAITING_ESSAY" || item.status === "WAITING_ESSAY")
        );
      const nextAttemptId = canUsePreferred
        ? preferredNextId
        : findNextSubmissionAttemptId(
            visibleNextList,
            updatedDetail.attemptId,
            statusFilter
          );

      if (nextAttemptId) {
        setCurrentPage(
          getPageForAttemptId(
            visibleNextList,
            nextAttemptId,
            GRADING_SUBMISSIONS_PAGE_SIZE
          )
        );
        setMobileTab("canvas");
        const nextDetail = await loadSubmissionDetail(nextAttemptId);
        if (nextDetail) {
          setSaveStatus(
            `Đã lưu điểm cho ${updatedDetail.student.fullName}. Đang mở bài kế tiếp: ${nextDetail.student.fullName}.`
          );
        }
        return;
      }

      if (statusFilter === "WAITING_ESSAY" && nextList.length === 0) {
        detailSeqRef.current += 1;
        detailAbortRef.current?.abort();
        setDetailLoading(false);
        setSelectedAttemptId(null);
        setDetail(null);
        setDetailError(null);
        setSaveStatus(
          `Đã lưu điểm cho ${updatedDetail.student.fullName}. Hoàn tất chấm toàn bộ bài chờ!`
        );
        return;
      }

      applyLoadedDetail(updatedDetail);
      setSaveStatus(
        `Đã lưu điểm cho ${updatedDetail.student.fullName}. Đã đến bài cuối cùng trong danh sách.`
      );
    } catch (error) {
      setSaveError(
        error instanceof Error
          ? error.message
          : "Không thể kết nối máy chủ khi lưu điểm."
      );
    } finally {
      setSaving(false);
    }
  }

  const statusTabs: ReadonlyArray<{
    value: TeacherSubmissionStatusFilter;
    label: string;
    count: number;
  }> = [
    {
      value: "WAITING_ESSAY",
      label: "Chờ chấm tự luận",
      count: counts.waitingEssay,
    },
    { value: "GRADED", label: "Đã chấm", count: counts.graded },
    { value: "ALL", label: "Tất cả", count: counts.total },
  ];

  const isCompletedWaitingQueue =
    statusFilter === "WAITING_ESSAY" &&
    submissions.length === 0 &&
    counts.waitingEssay === 0 &&
    counts.total > 0;

  const submittedOnlyCount = Math.max(
    0,
    counts.total - counts.waitingEssay - counts.graded
  );
  const headerQueueStatus =
    counts.total === 0
      ? { label: "Chưa có bài nộp", badgeClass: BADGE_CLASSES.draft }
      : counts.waitingEssay > 0
        ? {
            label: `${counts.waitingEssay} chờ chấm`,
            badgeClass: BADGE_CLASSES.pending,
          }
        : counts.graded === counts.total
          ? { label: "Đã chấm xong", badgeClass: BADGE_CLASSES.active }
          : !exam.hasPart4
            ? {
                label: `Trắc nghiệm tự động (${submittedOnlyCount})`,
                badgeClass: BADGE_CLASSES.accent,
              }
            : {
                label: `Chờ rà soát (${submittedOnlyCount})`,
                badgeClass: BADGE_CLASSES.accent,
              };

  return (
    <div className="space-y-3">
      {/* Compact Anchored Top Bar */}
      <div className="wdh-card flex flex-wrap items-center justify-between gap-3 px-4 py-2.5">
        <div className="min-w-0 space-y-0.5">
          <div className="flex flex-wrap items-center gap-2 text-xs text-[#475569]">
            <Link
              href="/admin/exams"
              className="inline-flex min-h-[44px] items-center gap-1 font-semibold text-[#1D4ED8] hover:text-[#1E40AF] sm:min-h-[26px]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Ngân hàng đề</span>
            </Link>
            <span aria-hidden="true">/</span>
            <Link
              href={`/admin/exams/${exam.id}`}
              className="inline-flex min-h-[44px] items-center gap-1 font-medium text-[#475569] hover:text-[#0F172A] sm:min-h-[26px]"
            >
              <Settings2 className="h-3.5 w-3.5" />
              <span>Cấu hình đề</span>
            </Link>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <h1 className="truncate text-base font-bold tracking-[-0.02em] text-[#0F172A] sm:text-lg">
              {exam.title}
            </h1>
            <span
              className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
                exam.mode === "TIMED_EXAM"
                  ? BADGE_CLASSES.pending
                  : BADGE_CLASSES.accent
              }`}
            >
              {EXAM_MODE_LABELS[exam.mode]}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`rounded-full border px-2.5 py-1 text-xs font-semibold tabular-nums ${headerQueueStatus.badgeClass}`}
          >
            {headerQueueStatus.label}
          </span>

          <span className="rounded-lg border border-[#D5DDE8] bg-[#F8FAFC] px-2.5 py-1 font-sans text-xs font-semibold text-[#0F172A] tabular-nums">
            Đã chấm {counts.graded}/{counts.total}
          </span>

          <span className="hidden rounded-lg border border-[#D5DDE8] bg-[#F8FAFC] px-2.5 py-1 font-sans text-xs text-[#475569] tabular-nums sm:inline-block">
            TN {formatExamScore(exam.maxAutoScore)} · TL{" "}
            {formatExamScore(exam.maxEssayScore)} · Tổng{" "}
            {formatExamScore(exam.totalMaxScore)}
          </span>
        </div>
      </div>

      {/* Mobile / Tablet Tab Switcher (< lg) */}
      <div
        role="tablist"
        aria-label="Chuyển khu vực chấm bài"
        className="grid grid-cols-3 gap-1 rounded-xl bg-[#E5EBF3] p-1 lg:hidden"
      >
        <button
          type="button"
          role="tab"
          aria-selected={mobileTab === "list"}
          onClick={() => setMobileTab("list")}
          className={`min-h-[44px] cursor-pointer whitespace-nowrap rounded-lg px-1.5 py-2 font-sans text-xs font-medium tabular-nums transition-colors sm:px-2 ${
            mobileTab === "list"
              ? "bg-white font-semibold text-[#1D4ED8] shadow-xs"
              : "text-[#475569] hover:text-[#0F172A]"
          }`}
        >
          Danh sách ({filteredSubmissions.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mobileTab === "canvas"}
          onClick={() => setMobileTab("canvas")}
          className={`min-h-[44px] cursor-pointer whitespace-nowrap rounded-lg px-1.5 py-2 font-sans text-xs font-medium tabular-nums transition-colors sm:px-2 ${
            mobileTab === "canvas"
              ? "bg-white font-semibold text-[#1D4ED8] shadow-xs"
              : "text-[#475569] hover:text-[#0F172A]"
          }`}
        >
          Ảnh bài làm ({detail?.essayPhotoUrls.length ?? 0})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mobileTab === "grade"}
          onClick={() => setMobileTab("grade")}
          className={`min-h-[44px] cursor-pointer whitespace-nowrap rounded-lg px-1.5 py-2 font-sans text-xs font-medium transition-colors sm:px-2 ${
            mobileTab === "grade"
              ? "bg-white font-semibold text-[#1D4ED8] shadow-xs"
              : "text-[#475569] hover:text-[#0F172A]"
          }`}
        >
          Nhập điểm
        </button>
      </div>

      {/* 3-Column Desktop Grading Workspace */}
      <div className="grid gap-3.5 lg:grid-cols-[268px_minmax(0,1fr)_320px] lg:items-start xl:grid-cols-[292px_minmax(0,1fr)_350px]">
        {/* COLUMN 1: Submissions Queue */}
        <section
          aria-label="Danh sách bài nộp của học sinh"
          className={`${
            mobileTab === "list" ? "flex" : "hidden lg:flex"
          } wdh-card flex-col overflow-hidden lg:h-[calc(100vh-11.25rem)] lg:min-h-[520px]`}
        >
          <div className="space-y-2.5 border-b border-[#E2E8F0] bg-[#F8FAFC] p-3">
            {/* Single-row crisp 3-segment status filter */}
            <div className="grid grid-cols-3 gap-1 rounded-lg bg-[#E5EBF3] p-1">
              {statusTabs.map((tab) => {
                const active = statusFilter === tab.value;
                const shortLabel =
                  tab.value === "WAITING_ESSAY" ? "Chờ chấm" : tab.label;
                return (
                  <button
                    key={tab.value}
                    type="button"
                    disabled={listLoading || saving}
                    onClick={() => handleFilterChange(tab.value, classGroupFilter)}
                    aria-pressed={active}
                    aria-label={`${tab.label} ${tab.count}`}
                    className={`inline-flex min-h-[44px] cursor-pointer items-center justify-center gap-1 whitespace-nowrap rounded-md px-1.5 py-1 text-[11px] transition-all disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-[32px] ${
                      active
                        ? "bg-white font-semibold text-[#0F172A] shadow-xs"
                        : "font-medium text-[#475569] hover:text-[#0F172A]"
                    }`}
                  >
                    <span>{shortLabel}</span>
                    <span
                      className={`font-sans text-[10px] font-bold leading-none tabular-nums ${
                        active ? "text-[#1D4ED8]" : "text-[#475569]"
                      }`}
                    >
                      ({tab.count})
                    </span>
                  </button>
                );
              })}
            </div>

            {classGroups.length > 0 && (
              <div className="min-w-0">
                <label htmlFor="grading-class-filter" className="sr-only">
                  Lọc theo lớp hoặc ca học
                </label>
                <Select
                  id="grading-class-filter"
                  value={classGroupFilter}
                  disabled={listLoading || saving}
                  onChange={(e) =>
                    handleFilterChange(statusFilter, e.target.value)
                  }
                  className="wdh-input min-h-[44px] w-full px-2.5 py-1.5 text-xs sm:min-h-[36px]"
                  chevronClassName="h-3.5 w-3.5"
                >
                  <option value="">Tất cả lớp / ca học</option>
                  {classGroups.map((group) => (
                    <option key={group.id} value={group.id}>
                      {group.name} ({group.joinCode})
                    </option>
                  ))}
                </Select>
              </div>
            )}

            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#52525B]" />
              <label htmlFor="grading-student-search" className="sr-only">
                Tìm học sinh theo tên hoặc số điện thoại
              </label>
              <input
                id="grading-student-search"
                type="search"
                value={searchQuery}
                onChange={(e) => {
                  setCurrentPage(1);
                  setSearchQuery(e.target.value);
                }}
                placeholder="Tìm tên hoặc SĐT..."
                className="w-full min-h-[44px] sm:min-h-[36px] rounded-lg border border-[#D5DDE8] bg-white pl-8 pr-2.5 py-1.5 text-xs text-[#18181B] placeholder:text-[#52525B]"
              />
            </div>
          </div>

          {listError && (
            <div
              role="alert"
              className="m-3 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#B91C1C]"
            >
              {listError}
            </div>
          )}

          <div className="relative flex-1 overflow-y-auto overscroll-contain">
            {listLoading && (
              <div className="flex items-center justify-center gap-2 border-b border-[#D5DDE8] bg-[#F8FAFC] px-3 py-2 text-xs text-[#52525B]">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#1D4ED8]" />
                <span>Đang cập nhật danh sách...</span>
              </div>
            )}

            {filteredSubmissions.length === 0 ? (
              <div className="flex flex-col items-center justify-center px-4 py-10 text-center">
                <ClipboardCheck className="h-7 w-7 text-[#52525B]" />
                <p className="mt-2.5 text-xs font-semibold text-[#18181B]">
                  {searchQuery.trim()
                    ? "Không tìm thấy học sinh khớp từ khóa"
                    : isCompletedWaitingQueue
                      ? "Đã hoàn tất chấm bài đang chờ"
                      : "Chưa có bài nộp phù hợp"}
                </p>
                <p className="mt-1 text-xs text-[#52525B]">
                  {searchQuery.trim()
                    ? "Thử xóa từ khóa tìm kiếm để xem toàn bộ danh sách."
                    : isCompletedWaitingQueue
                      ? "Chuyển sang mục Đã chấm hoặc Tất cả để xem lại điểm."
                      : "Học sinh sau khi nộp bài sẽ hiển thị tại đây."}
                </p>

                {searchQuery.trim() ? (
                  <button
                    type="button"
                    onClick={() => {
                      setCurrentPage(1);
                      setSearchQuery("");
                    }}
                    className="mt-3 min-h-[44px] sm:min-h-[34px] cursor-pointer rounded-lg border border-[#D5DDE8] bg-white px-3 py-1.5 text-xs font-medium text-[#18181B] hover:bg-[#F1F5F9]"
                  >
                    Xóa tìm kiếm
                  </button>
                ) : isCompletedWaitingQueue ? (
                  <div className="mt-3 flex flex-wrap justify-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        handleFilterChange("GRADED", classGroupFilter)
                      }
                      className="min-h-[44px] sm:min-h-[34px] cursor-pointer rounded-lg border border-[#D5DDE8] bg-white px-3 py-1.5 text-xs font-medium text-[#18181B] hover:bg-[#F1F5F9]"
                    >
                      Xem Đã chấm
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        handleFilterChange("ALL", classGroupFilter)
                      }
                      className="min-h-[44px] sm:min-h-[34px] cursor-pointer rounded-lg bg-[#1D4ED8] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#1E40AF]"
                    >
                      Xem Tất cả
                    </button>
                  </div>
                ) : null}
              </div>
            ) : (
              <ul role="list" className="divide-y divide-[#E2E8F0]">
                {pagination.items.map((item) => {
                  const selected = item.attemptId === selectedAttemptId;
                  const meta = ATTEMPT_STATUS_META[item.status];
                  return (
                    <li key={item.attemptId}>
                      <button
                        type="button"
                        disabled={saving}
                        aria-current={selected ? "true" : undefined}
                        onClick={() => handleSelectSubmission(item.attemptId)}
                        className={`w-full cursor-pointer px-3.5 py-3 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
                          selected
                            ? "bg-[#EFF6FF]"
                            : "bg-white hover:bg-[#F8FAFC]"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p
                              className={`text-sm font-semibold ${
                                selected ? "text-[#1D4ED8]" : "text-[#18181B]"
                              }`}
                            >
                              {item.student.fullName}
                            </p>
                            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#52525B]">
                              <span>
                                {item.classGroup?.name ?? "Thi tự do / Ngoài lớp"}
                              </span>
                              {item.student.phone && (
                                <span className="font-sans tabular-nums text-[#18181B]/80">
                                  {item.student.phone}
                                </span>
                              )}
                            </div>
                          </div>

                          <span
                            className={`shrink-0 rounded border px-1.5 py-0.5 text-xs font-medium ${meta.badgeClass}`}
                          >
                            {meta.label}
                          </span>
                        </div>

                        <div className="font-sans tabular-nums mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[#52525B]">
                          <span>
                            TN:{" "}
                            <strong className="font-semibold text-[#18181B]">
                              {formatExamScore(item.autoScore)}
                            </strong>
                          </span>
                          <span>
                            Tổng:{" "}
                            <strong className="font-semibold text-[#18181B]">
                              {formatExamScore(item.totalScore)}
                            </strong>
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <ImageIcon className="h-3 w-3" />
                            <span>{item.essayPhotoCount} ảnh</span>
                          </span>
                          {item.hasTeacherComment && (
                            <span
                              title="Đã có lời phê"
                              className="inline-flex items-center gap-1 text-[#047857]"
                            >
                              <MessageSquareText className="h-3 w-3" />
                            </span>
                          )}
                        </div>

                        {item.tabSwitchCount > 0 && (
                          <div className="mt-2 inline-flex items-center gap-1 rounded border border-[#FDE68A] bg-[#FFFBEB] px-1.5 py-0.5 text-xs font-medium text-[#B45309]">
                            <AlertTriangle className="h-3 w-3 shrink-0" />
                            <span className="font-sans tabular-nums">
                              {item.tabSwitchCount} lần chuyển tab
                            </span>
                          </div>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {pagination.totalPages > 1 && (
            <nav
              aria-label="Phân trang danh sách bài nộp"
              className="flex items-center justify-between gap-2 border-t border-[#D5DDE8] bg-[#F8FAFC] px-3 py-2 text-xs text-[#52525B]"
            >
              <button
                type="button"
                disabled={pagination.currentPage <= 1}
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                aria-label="Trang trước"
                className="inline-flex min-h-[44px] sm:min-h-[32px] cursor-pointer items-center gap-1 rounded border border-[#D5DDE8] bg-white px-2 py-1 font-medium text-[#18181B] hover:bg-[#F1F5F9] disabled:cursor-not-allowed disabled:opacity-45"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                <span>Trước</span>
              </button>
              <span className="tabular-nums font-medium text-[#18181B]">
                Trang {pagination.currentPage}/{pagination.totalPages}
              </span>
              <button
                type="button"
                disabled={pagination.currentPage >= pagination.totalPages}
                onClick={() =>
                  setCurrentPage((p) => Math.min(pagination.totalPages, p + 1))
                }
                aria-label="Trang sau"
                className="inline-flex min-h-[44px] sm:min-h-[32px] cursor-pointer items-center gap-1 rounded border border-[#D5DDE8] bg-white px-2 py-1 font-medium text-[#18181B] hover:bg-[#F1F5F9] disabled:cursor-not-allowed disabled:opacity-45"
              >
                <span>Sau</span>
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </nav>
          )}
        </section>

        {/* COLUMN 2: Essay Image Canvas (or Empty / Completed State) */}
        <div className={mobileTab === "canvas" ? "block" : "hidden lg:block"}>
          {!selectedAttemptId && !detailLoading && !detail ? (
            <section
              aria-label="Trạng thái danh sách bài nộp"
              className="wdh-card flex min-h-[460px] flex-col items-center justify-center px-6 py-12 text-center lg:h-[calc(100vh-11.25rem)] lg:min-h-[520px]"
            >
              <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]">
                <CheckCircle2 className="h-6 w-6" />
              </div>
              <h2 className="mt-4 text-base font-semibold text-[#18181B]">
                {isCompletedWaitingQueue
                  ? "Đã hoàn tất chấm toàn bộ bài Tự luận đang chờ"
                  : counts.total === 0
                    ? "Chưa có học sinh nào nộp bài"
                    : "Không có bài nộp trong bộ lọc hiện tại"}
              </h2>
              <p className="mt-1.5 max-w-[46ch] text-sm text-[#52525B]">
                {isCompletedWaitingQueue
                  ? "Tất cả bài thi cần chấm Phần IV trong bộ lọc này đã có điểm và được cập nhật trạng thái Đã chấm."
                  : counts.total === 0
                    ? "Khi học sinh hoàn thành bài làm, bài nộp và ảnh tự luận sẽ xuất hiện ở cột danh sách bên trái."
                    : "Hãy chuyển bộ lọc lớp học hoặc trạng thái ở cột trái để tiếp tục xem bài làm."}
              </p>

              {saveStatus && (
                <div
                  role="status"
                  className="mt-4 w-full max-w-[46ch] rounded-lg border border-[#A7F3D0] bg-[#ECFDF5] px-3.5 py-2 text-xs font-medium text-[#047857]"
                >
                  {saveStatus}
                </div>
              )}

              {isCompletedWaitingQueue && (
                <div className="mt-5 flex flex-wrap justify-center gap-2.5">
                  <button
                    type="button"
                    onClick={() =>
                      handleFilterChange("GRADED", classGroupFilter)
                    }
                    className="inline-flex min-h-[44px] cursor-pointer items-center rounded-lg border border-[#D5DDE8] bg-white px-4 py-2 text-sm font-medium text-[#18181B] hover:bg-[#F1F5F9]"
                  >
                    Xem bài Đã chấm ({counts.graded})
                  </button>
                  <button
                    type="button"
                    onClick={() => handleFilterChange("ALL", classGroupFilter)}
                    className="inline-flex min-h-[44px] cursor-pointer items-center rounded-lg bg-[#1D4ED8] px-4 py-2 text-sm font-medium text-white hover:bg-[#1E40AF]"
                  >
                    Xem Tất cả ({counts.total})
                  </button>
                </div>
              )}
            </section>
          ) : (
            <EssayImageCanvas
              attemptId={detail?.attemptId ?? selectedAttemptId}
              studentName={detail?.student.fullName ?? "Học sinh"}
              photos={detail?.essayPhotoUrls ?? []}
              hasPart4={detail?.hasPart4 ?? exam.hasPart4}
              loading={detailLoading}
              loadError={detailError}
            />
          )}
        </div>

        {/* COLUMN 3: Part IV Score Inputs & Teacher Comment */}
        <section
          aria-label="Bảng nhập điểm Phần IV và lời phê"
          className={`${
            mobileTab === "grade" ? "flex" : "hidden lg:flex"
          } wdh-card flex-col overflow-hidden lg:h-[calc(100vh-11.25rem)] lg:min-h-[520px]`}
        >
          {detailLoading && !detail ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
              <Loader2 className="h-5 w-5 animate-spin text-[#1D4ED8]" />
              <p className="text-xs font-medium text-[#52525B]">
                Đang tải thông tin bài nộp...
              </p>
            </div>
          ) : !detail ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
              {saveStatus && (
                <div
                  role="status"
                  className="w-full rounded-lg border border-[#A7F3D0] bg-[#ECFDF5] px-3 py-2 text-xs font-medium text-[#047857]"
                >
                  {saveStatus}
                </div>
              )}
              <div className="flex flex-col items-center gap-2">
                <UserCheck className="h-7 w-7 text-[#52525B]" />
                <p className="text-sm font-semibold text-[#18181B]">
                  {detailError
                    ? "Không thể mở bài làm này"
                    : isCompletedWaitingQueue
                      ? "Đã hoàn tất hàng đợi chấm"
                      : "Chọn một bài nộp để chấm điểm"}
                </p>
                <p className="text-xs text-[#52525B]">
                  {detailError ??
                    (isCompletedWaitingQueue
                      ? "Chuyển sang mục Đã chấm hoặc Tất cả ở cột trái để xem lại bài làm."
                      : "Danh sách bài làm ở cột trái cho phép lọc theo trạng thái và lớp học.")}
                </p>
              </div>
            </div>
          ) : (
            <>
              <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain p-3.5">
                {/* Compact Student Header */}
                <div className="space-y-1.5 border-b border-[#E2E8F0] pb-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h2 className="truncate text-sm font-bold text-[#0F172A]">
                        {detail.student.fullName}
                      </h2>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[#475569]">
                        <span>{detail.classGroup?.name ?? "Thi tự do"}</span>
                        {detail.student.phone && (
                          <span className="font-sans text-[#475569] tabular-nums">
                            {detail.student.phone}
                          </span>
                        )}
                        {detail.student.schoolGrade && (
                          <span>{detail.student.schoolGrade}</span>
                        )}
                      </div>
                    </div>
                    <span
                      className={`shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
                        ATTEMPT_STATUS_META[detail.status].badgeClass
                      }`}
                    >
                      {ATTEMPT_STATUS_META[detail.status].label}
                    </span>
                  </div>

                  <p className="text-[11px] text-[#475569] tabular-nums">
                    {detail.submittedAt
                      ? `Nộp lúc: ${formatViDateTime(detail.submittedAt)}`
                      : `Bắt đầu lúc: ${formatViDateTime(detail.startedAt)}`}
                  </p>

                  {detail.tabSwitchCount > 0 && (
                    <div className="flex items-center gap-1.5 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-2.5 py-1.5 text-[11px] font-medium text-[#B45309]">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      <span className="tabular-nums">
                        Chuyển tab {detail.tabSwitchCount} lần trong lúc làm bài.
                      </span>
                    </div>
                  )}

                  {isAttemptOpen && (
                    <div
                      role="alert"
                      className="flex items-start gap-2 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-2.5 py-1.5 text-xs font-medium text-[#B45309]"
                    >
                      <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span>
                        Học sinh chưa nộp bài. Các ô nhập điểm được khóa cho đến khi bài thi hoàn tất.
                      </span>
                    </div>
                  )}
                </div>

                {/* Compact 3-Column Score Breakdown Strip */}
                <div className="grid grid-cols-3 divide-x divide-[#E2E8F0] overflow-hidden rounded-lg border border-[#D5DDE8] bg-[#F8FAFC] text-center">
                  <div className="px-2 py-2">
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-[#475569]">
                      Trắc nghiệm
                    </div>
                    <div className="mt-0.5 font-sans text-xs font-bold text-[#0F172A] tabular-nums">
                      {formatExamScore(detail.autoScore)}/{formatExamScore(detail.maxAutoScore)}
                    </div>
                  </div>
                  <div className="px-2 py-2">
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-[#475569]">
                      Tự luận
                    </div>
                    <div className="mt-0.5 font-sans text-xs font-bold text-[#1D4ED8] tabular-nums">
                      {formatExamScore(liveEssayScore)}/{formatExamScore(detail.maxEssayScore)}
                    </div>
                  </div>
                  <div className="bg-[#EFF6FF]/60 px-2 py-2">
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-[#1D4ED8]">
                      Tổng điểm
                    </div>
                    <div className="mt-0.5 font-sans text-sm font-bold text-[#0F172A] tabular-nums">
                      {formatExamScore(liveTotalScore)}/{formatExamScore(detail.totalMaxScore)}
                    </div>
                  </div>
                </div>

                {/* Part IV Per-Question Inputs */}
                {!detail.hasPart4 || detail.part4Questions.length === 0 ? (
                  <div className="rounded-lg border border-[#D5DDE8] bg-[#F8FAFC] px-3.5 py-3 text-xs text-[#52525B]">
                    Đề thi này không có câu Tự luận (Phần IV). Điểm tổng được
                    tính hoàn toàn từ kết quả chấm tự động Phần I–III.
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <h3 className="text-xs font-semibold text-[#18181B]">
                        Điểm từng câu Phần IV
                      </h3>
                      <span className="text-xs text-[#52525B]">
                        Hỗ trợ dấu . hoặc ,
                      </span>
                    </div>

                    <div className="space-y-2.5">
                      {detail.part4Questions.map((question) => {
                        const key = String(question.questionNumber);
                        const rawVal = rawScores[key] ?? "";
                        const fieldError = part4Validation.errors[key];
                        const isTouched = Boolean(touchedFields[key]);
                        const showError =
                          Boolean(fieldError) &&
                          (submitAttempted ||
                            isTouched ||
                            rawVal.trim() !== "");

                        return (
                          <div key={key} className="space-y-1">
                            <div className="flex items-baseline justify-between gap-2">
                              <label
                                htmlFor={`part4-score-${question.questionNumber}`}
                                className="text-xs font-medium text-[#18181B]"
                              >
                                Câu {question.questionNumber}
                                {question.title ? ` — ${question.title}` : ""}
                              </label>
                              <span className="font-sans tabular-nums shrink-0 text-xs text-[#52525B]">
                                Tối đa {formatExamScore(question.maxScore)}đ
                              </span>
                            </div>

                            <input
                              id={`part4-score-${question.questionNumber}`}
                              type="text"
                              inputMode="decimal"
                              disabled={saving || detailLoading || isAttemptOpen}
                              value={rawVal}
                              onChange={(e) => {
                                const nextValue = e.target.value;
                                setRawScores((prev) => ({
                                  ...prev,
                                  [key]: nextValue,
                                }));
                                setSaveError(null);
                                setSaveStatus(null);
                              }}
                              onBlur={() =>
                                setTouchedFields((prev) => ({
                                  ...prev,
                                  [key]: true,
                                }))
                              }
                              aria-invalid={showError ? "true" : undefined}
                              aria-describedby={
                                showError
                                  ? `part4-score-error-${question.questionNumber}`
                                  : undefined
                              }
                              placeholder={`0 – ${formatExamScore(
                                question.maxScore
                              )}`}
                              className={`font-sans tabular-nums w-full min-h-[44px] rounded-lg border bg-white px-3 py-2 text-right text-sm font-medium text-[#18181B] placeholder:text-[#52525B] disabled:cursor-not-allowed disabled:bg-[#F1F5F9] disabled:opacity-70 ${
                                showError
                                  ? "border-[#B91C1C] bg-[#FEF2F2]/40"
                                  : "border-[#D5DDE8]"
                              }`}
                            />

                            {showError && (
                              <p
                                id={`part4-score-error-${question.questionNumber}`}
                                className="text-xs font-medium text-[#B91C1C]"
                              >
                                {fieldError}
                              </p>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Auto-generated System Feedback + Manual Teacher Comment (all exams) */}
                {detail.autoComment && (
                  <div className="space-y-2 rounded-lg border border-[#D5DDE8] bg-[#F8FAFC] p-3">
                    <div className="flex flex-col items-start gap-1.5">
                      <span className="text-xs font-semibold text-[#18181B]">
                        Nhận xét tự động của hệ thống
                      </span>
                      <button
                        type="button"
                        disabled={saving || detailLoading || isAttemptOpen}
                        onClick={() => {
                          setTeacherComment((prev) =>
                            prev.trim().length > 0
                              ? `${prev.trim()}\n${detail.autoComment}`
                              : detail.autoComment ?? ""
                          );
                          setSaveError(null);
                          setSaveStatus(null);
                        }}
                        className="inline-flex min-h-[44px] cursor-pointer items-center whitespace-nowrap rounded-md border border-[#BFDBFE] bg-[#EFF6FF] px-2.5 py-1 text-xs font-semibold text-[#1D4ED8] transition-colors hover:bg-[#DBEAFE] disabled:opacity-50 sm:min-h-[32px]"
                      >
                        Chèn vào lời phê để sửa
                      </button>
                    </div>
                    <p className="whitespace-pre-line text-xs leading-relaxed text-[#52525B]">
                      {detail.autoComment}
                    </p>
                  </div>
                )}

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="teacher-comment-input"
                      className="text-xs font-semibold text-[#18181B]"
                    >
                      Lời phê thủ công của cô
                    </label>
                    <span className="font-sans tabular-nums text-xs text-[#52525B]">
                      {teacherComment.length}/{MAX_TEACHER_COMMENT_LENGTH}
                    </span>
                  </div>

                  <textarea
                    id="teacher-comment-input"
                    rows={3}
                    maxLength={MAX_TEACHER_COMMENT_LENGTH}
                    disabled={saving || detailLoading || isAttemptOpen}
                    value={teacherComment}
                    onChange={(e) => {
                      setTeacherComment(e.target.value);
                      setSaveError(null);
                      setSaveStatus(null);
                    }}
                    placeholder="Ghi nhận xét về hướng làm, bước biến đổi hoặc lỗi cần lưu ý..."
                    className="wdh-input w-full rounded-lg px-3 py-2 text-sm placeholder:text-[#64748B] disabled:cursor-not-allowed disabled:bg-[#F1F5F9] disabled:opacity-70"
                  />
                </div>
              </div>

              {/* Compact Pinned Action Bar */}
              <div className="space-y-2 border-t border-[#E2E8F0] bg-[#F8FAFC] p-3">
                {saveError && (
                  <div
                    role="alert"
                    className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs font-medium text-[#B91C1C]"
                  >
                    {saveError}
                  </div>
                )}

                {saveStatus && (
                  <div
                    role="status"
                    className="rounded-lg border border-[#A7F3D0] bg-[#ECFDF5] px-3 py-2 text-xs font-medium text-[#047857]"
                  >
                    {saveStatus}
                  </div>
                )}

                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-[1fr_auto]">
                  <button
                    type="button"
                    disabled={saving || detailLoading || isAttemptOpen}
                    onClick={() => handleSaveGrade(true)}
                    className="inline-flex min-h-[44px] w-full cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-[#1D4ED8] px-3 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[#1E40AF] disabled:cursor-not-allowed disabled:opacity-50 lg:min-h-[38px]"
                  >
                    {saving ? (
                      <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                    ) : (
                      <ArrowRight className="h-3.5 w-3.5 shrink-0" />
                    )}
                    <span>Lưu &amp; Chuyển bài tiếp</span>
                  </button>

                  <button
                    type="button"
                    disabled={saving || detailLoading || isAttemptOpen}
                    onClick={() => handleSaveGrade(false)}
                    className="inline-flex min-h-[44px] w-full cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-xs font-semibold text-[#0F172A] transition-colors hover:border-[#94A3B8] hover:bg-[#F1F5F9] disabled:cursor-not-allowed disabled:opacity-50 lg:min-h-[38px]"
                  >
                    {saving ? (
                      <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                    ) : (
                      <Save className="h-3.5 w-3.5 shrink-0 text-[#475569]" />
                    )}
                    <span>{detail.hasPart4 ? "Lưu điểm" : "Lưu nhận xét"}</span>
                  </button>
                </div>
              </div>
            </>
          )}
        </section>
      </div>

      {pendingSwitchAction !== null && (
        <div
          className="wdh-modal-backdrop fixed inset-0 z-50 flex items-center justify-center p-4"
          onClick={() => setPendingSwitchAction(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="grading-dirty-dialog-title"
            onClick={(e) => e.stopPropagation()}
            className="wdh-modal-shell w-full max-w-md overflow-hidden"
          >
            <div className="flex items-start gap-3 border-b border-[#E2E8F0] px-5 py-4">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-[#B45309]" />
              <div className="space-y-1">
                <h2
                  id="grading-dirty-dialog-title"
                  className="text-base font-bold text-[#0F172A]"
                >
                  Chưa lưu điểm hoặc lời phê
                </h2>
              </div>
            </div>
            <div className="px-5 py-4">
              <p className="text-sm leading-relaxed text-[#475569]">
                Bạn có điểm hoặc lời phê chưa lưu cho{" "}
                <strong className="font-semibold text-[#0F172A]">{detail?.student.fullName ?? "học sinh này"}</strong>. Nếu chuyển ngay, các thay đổi chưa lưu sẽ bị mất.
              </p>
            </div>
            <div className="flex flex-wrap justify-end gap-2 border-t border-[#E2E8F0] bg-[#F8FAFC] px-5 py-3.5">
              <button
                type="button"
                onClick={() => setPendingSwitchAction(null)}
                className="inline-flex min-h-[44px] cursor-pointer items-center rounded-lg border border-[#CBD5E1] bg-white px-4 py-2 text-sm font-semibold text-[#334155] hover:bg-[#F1F5F9] sm:min-h-[38px]"
              >
                Ở lại sửa tiếp
              </button>
              <button
                type="button"
                onClick={() => {
                  const action = pendingSwitchAction;
                  setPendingSwitchAction(null);
                  if (action.type === "select") {
                    void executeSelectSubmission(action.attemptId);
                  } else {
                    void executeFilterChange(
                      action.status,
                      action.classGroupId
                    );
                  }
                }}
                className="inline-flex min-h-[44px] cursor-pointer items-center rounded-lg bg-[#B91C1C] px-4 py-2 text-sm font-semibold text-white shadow-xs hover:bg-[#991B1B] sm:min-h-[38px]"
              >
                Bỏ thay đổi
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
