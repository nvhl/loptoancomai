"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  BarChart3,
  Check,
  Copy,
  Download,
  FileSpreadsheet,
  ImageDown,
  Loader2,
  Search,
  Table2,
  UserCheck,
  UserX,
} from "lucide-react";
import {
  BrandedScoreCardModal,
  type ScoreCardPayload,
} from "@/components/reports/BrandedScoreCardModal";
import { Select } from "@/components/ui/Select";
import type { ExamProgressMatrixDto } from "@/modules/reports/matrix";
import { ExamProgressMatrixPanel } from "./ExamProgressMatrixPanel";
import {
  TRIAL_LEADS_PAGE_SIZE,
  buildReportExcelExportUrl,
  buildTrialLeadsCsvUrl,
  extractDownloadFilename,
  paginateLeadItems,
} from "./helpers";

interface ReportCatalogDto {
  courses: Array<{
    id: string;
    title: string;
    gradeLevel: string | null;
  }>;
  exams: Array<{
    id: string;
    title: string;
    courseId: string | null;
    totalMaxScore: number;
    isPublished: boolean;
    isPublicTrial: boolean;
  }>;
  classGroups: Array<{
    id: string;
    name: string;
    courseId: string;
    courseTitle: string;
  }>;
  terms: Array<{ id: string; courseId: string; title: string }>;
  chapters: Array<{ id: string; courseId: string; termId: string; title: string }>;
}

interface ExamAnalyticsDto {
  exam: {
    id: string;
    title: string;
    totalMaxScore: number;
    courseId: string | null;
  };
  brand: {
    brandName: string;
    teacherName: string;
    primaryColor: string;
  };
  classGroup: { id: string; name: string } | null;
  summary: {
    submittedCount: number;
    missingCount: number;
    averageScore: number | null;
    highestScore: number | null;
    lowestScore: number | null;
  };
  histogram: Array<{
    label: string;
    count: number;
    percentage: number;
  }>;
  questionAccuracy: Array<{
    part: 1 | 2 | 3;
    questionNumber: number;
    label: string;
    correctCount: number;
    totalAttempts: number;
    accuracyPercent: number;
  }>;
  submissions: Array<{
    attemptId: string;
    studentId: string;
    studentName: string;
    studentPhone: string | null;
    schoolGrade: string | null;
    classGroupName: string | null;
    status: string;
    autoScore: number | null;
    essayScore: number | null;
    totalScore: number | null;
    totalMaxScore: number;
    teacherComment: string | null;
    autoComment: string | null;
    submittedAt: string;
  }>;
  missingStudents: Array<{
    studentId: string;
    fullName: string;
    phone: string | null;
    schoolGrade: string | null;
    classGroupName: string;
  }>;
  zaloReminderText: string;
}

type LeadStatusValue = "NEW" | "CONTACTED" | "ENROLLED" | "ARCHIVED";

interface TrialLeadDto {
  id: string;
  fullName: string;
  phone: string;
  schoolGrade: string | null;
  status: LeadStatusValue;
  teacherNote: string | null;
  createdAt: string;
  submissionCount: number;
  bestScore: number | null;
  latestExamTitle: string | null;
}

type ReportTab = "analytics" | "matrix" | "excel" | "leads";

const LEAD_STATUS_LABELS: Record<LeadStatusValue, { label: string; cls: string }> = {
  NEW: {
    label: "Mới đăng ký",
    cls: "border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8]",
  },
  CONTACTED: {
    label: "Đã liên hệ",
    cls: "border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]",
  },
  ENROLLED: {
    label: "Đã nhập học",
    cls: "border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]",
  },
  ARCHIVED: {
    label: "Lưu trữ",
    cls: "border-[#D5DDE8] bg-[#F8FAFC] text-[#52525B]",
  },
};

export function ReportsAdminWorkspace({
  catalog,
  initialAnalytics,
  initialMatrix,
  initialLeads,
  defaultMonth,
}: {
  catalog: ReportCatalogDto;
  initialAnalytics: ExamAnalyticsDto | null;
  initialMatrix: ExamProgressMatrixDto | null;
  initialLeads: TrialLeadDto[];
  defaultMonth: string;
}) {
  const [activeTab, setActiveTab] = useState<ReportTab>("analytics");

  // Analytics state with AbortController + seq ref
  const [selectedExamId, setSelectedExamId] = useState(
    initialAnalytics?.exam.id ?? catalog.exams[0]?.id ?? ""
  );
  const [selectedClassId, setSelectedClassId] = useState("");
  const [analytics, setAnalytics] = useState<ExamAnalyticsDto | null>(
    initialAnalytics
  );
  const [loadingAnalytics, setLoadingAnalytics] = useState(false);
  const [showMissingOnly, setShowMissingOnly] = useState(false);
  const [copiedZalo, setCopiedZalo] = useState(false);
  const [scoreCardPayload, setScoreCardPayload] =
    useState<ScoreCardPayload | null>(null);
  const analyticsAbortRef = useRef<AbortController | null>(null);
  const analyticsSeqRef = useRef(0);

  // Excel export state
  const [exportScope, setExportScope] = useState<"EXAM" | "CHAPTER" | "TERM">(
    "EXAM"
  );
  const [exportTargetId, setExportTargetId] = useState(
    catalog.exams[0]?.id ?? ""
  );
  const [exportClassId, setExportClassId] = useState("");
  const [includeAttendance, setIncludeAttendance] = useState(true);
  const [attendanceMonth, setAttendanceMonth] = useState(defaultMonth);

  // Trial Leads state
  const [leads, setLeads] = useState<TrialLeadDto[]>(initialLeads);
  const [leadSearch, setLeadSearch] = useState("");
  const [leadStatusFilter, setLeadStatusFilter] = useState<string>("ALL");
  const [leadPage, setLeadPage] = useState(1);
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>(() =>
    Object.fromEntries(initialLeads.map((l) => [l.id, l.teacherNote ?? ""]))
  );
  const [savedLeadId, setSavedLeadId] = useState<string | null>(null);
  const [copiedPhoneId, setCopiedPhoneId] = useState<string | null>(null);
  const [savingLeadId, setSavingLeadId] = useState<string | null>(null);
  const [downloadingKey, setDownloadingKey] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  useEffect(() => {
    setLeadPage(1);
  }, [leadSearch, leadStatusFilter]);

  const selectedAnalyticsExam = useMemo(
    () => catalog.exams.find((e) => e.id === selectedExamId) ?? null,
    [catalog.exams, selectedExamId]
  );

  const analyticsClassOptions = useMemo(() => {
    const courseId = selectedAnalyticsExam?.courseId;
    if (!courseId) return catalog.classGroups;
    return catalog.classGroups.filter((g) => g.courseId === courseId);
  }, [catalog.classGroups, selectedAnalyticsExam]);

  const exportCourseId = useMemo(() => {
    if (!exportTargetId) return null;
    if (exportScope === "EXAM") {
      return catalog.exams.find((e) => e.id === exportTargetId)?.courseId ?? null;
    }
    if (exportScope === "CHAPTER") {
      return (
        catalog.chapters.find((c) => c.id === exportTargetId)?.courseId ?? null
      );
    }
    return catalog.terms.find((t) => t.id === exportTargetId)?.courseId ?? null;
  }, [catalog.exams, catalog.chapters, catalog.terms, exportScope, exportTargetId]);

  const exportClassOptions = useMemo(() => {
    if (!exportCourseId) return catalog.classGroups;
    return catalog.classGroups.filter((g) => g.courseId === exportCourseId);
  }, [catalog.classGroups, exportCourseId]);

  function resolveTargetCourseId(
    scope: "EXAM" | "CHAPTER" | "TERM",
    targetId: string
  ): string | null {
    if (!targetId) return null;
    if (scope === "EXAM") {
      return catalog.exams.find((e) => e.id === targetId)?.courseId ?? null;
    }
    if (scope === "CHAPTER") {
      return catalog.chapters.find((c) => c.id === targetId)?.courseId ?? null;
    }
    return catalog.terms.find((t) => t.id === targetId)?.courseId ?? null;
  }

  async function fetchExamAnalytics(examId: string, classGroupId: string) {
    if (!examId) return;
    analyticsAbortRef.current?.abort();
    const controller = new AbortController();
    analyticsAbortRef.current = controller;
    const seq = ++analyticsSeqRef.current;

    setLoadingAnalytics(true);
    setErrorBanner(null);
    try {
      const params = new URLSearchParams();
      if (classGroupId) params.set("classGroupId", classGroupId);
      const res = await fetch(
        `/api/admin/reports/exams/${examId}?${params.toString()}`,
        { signal: controller.signal }
      );
      const body = (await res.json()) as ExamAnalyticsDto & { error?: string };
      if (seq !== analyticsSeqRef.current) return;
      if (!res.ok) {
        throw new Error(body.error ?? "Không thể tải thống kê đề thi.");
      }
      setAnalytics(body);
    } catch (err) {
      if ((err as Error).name === "AbortError") return;
      setErrorBanner(
        err instanceof Error ? err.message : "Tải thống kê thất bại."
      );
    } finally {
      if (seq === analyticsSeqRef.current) setLoadingAnalytics(false);
    }
  }

  async function handleCopyZalo() {
    if (!analytics) return;
    try {
      await navigator.clipboard.writeText(analytics.zaloReminderText);
      setCopiedZalo(true);
      setTimeout(() => setCopiedZalo(false), 2000);
    } catch {
      setErrorBanner("Không thể sao chép tự động. Vui lòng chọn thủ công.");
    }
  }

  async function handleCopyPhone(leadId: string, phone: string) {
    try {
      await navigator.clipboard.writeText(phone);
      setCopiedPhoneId(leadId);
      setTimeout(() => setCopiedPhoneId(null), 1500);
    } catch {
      setErrorBanner(
        "Không thể sao chép số điện thoại vào bộ nhớ tạm. Vui lòng sao chép thủ công."
      );
    }
  }

  async function handleUpdateLead(
    leadId: string,
    patch: { status?: LeadStatusValue; teacherNote?: string }
  ) {
    setSavingLeadId(leadId);
    setErrorBanner(null);
    try {
      const res = await fetch(`/api/admin/trial-leads/${leadId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      const body = (await res.json()) as {
        lead?: { status: LeadStatusValue; teacherNote: string | null };
        error?: string;
      };
      if (!res.ok || !body.lead) {
        throw new Error(body.error ?? "Cập nhật học sinh tiềm năng thất bại.");
      }
      setLeads((prev) =>
        prev.map((l) =>
          l.id === leadId
            ? {
                ...l,
                status: body.lead!.status,
                teacherNote: body.lead!.teacherNote,
              }
            : l
        )
      );
      if (patch.teacherNote !== undefined) {
        const synced = body.lead.teacherNote ?? "";
        setNoteDrafts((prev) => ({ ...prev, [leadId]: synced }));
        setSavedLeadId(leadId);
        setTimeout(() => {
          setSavedLeadId((cur) => (cur === leadId ? null : cur));
        }, 2500);
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Cập nhật thất bại.");
    } finally {
      setSavingLeadId(null);
    }
  }

  async function handleSaveLeadNote(lead: TrialLeadDto) {
    const draft = noteDrafts[lead.id] ?? lead.teacherNote ?? "";
    if (draft === (lead.teacherNote ?? "") || savingLeadId === lead.id) {
      return;
    }
    await handleUpdateLead(lead.id, { teacherNote: draft });
  }

  async function handleDownloadWithFetch(
    key: "excel" | "csv",
    url: string,
    fallbackFilename: string,
    fallbackError: string
  ) {
    if (downloadingKey !== null) return;
    setDownloadingKey(key);
    setErrorBanner(null);

    try {
      const res = await fetch(url, { cache: "no-store" });
      if (!res.ok) {
        let message = fallbackError;
        try {
          const data = (await res.json()) as { error?: unknown };
          if (typeof data?.error === "string" && data.error.trim()) {
            message = data.error;
          }
        } catch {
          // ignore non-JSON
        }
        setErrorBanner(message);
        return;
      }

      const blob = await res.blob();
      const filename = extractDownloadFilename(
        res.headers.get("content-disposition"),
        fallbackFilename
      );
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = objectUrl;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : fallbackError);
    } finally {
      setDownloadingKey(null);
    }
  }

  function handleScopeChange(nextScope: "EXAM" | "CHAPTER" | "TERM") {
    setExportScope(nextScope);
    const nextTargetId =
      nextScope === "EXAM"
        ? (catalog.exams[0]?.id ?? "")
        : nextScope === "CHAPTER"
          ? (catalog.chapters[0]?.id ?? "")
          : (catalog.terms[0]?.id ?? "");
    setExportTargetId(nextTargetId);

    const nextCourseId = resolveTargetCourseId(nextScope, nextTargetId);
    if (
      nextCourseId &&
      exportClassId &&
      !catalog.classGroups.some(
        (g) => g.id === exportClassId && g.courseId === nextCourseId
      )
    ) {
      setExportClassId("");
    }
  }

  function handleExportTargetChange(nextTargetId: string) {
    setExportTargetId(nextTargetId);
    const nextCourseId = resolveTargetCourseId(exportScope, nextTargetId);
    if (
      nextCourseId &&
      exportClassId &&
      !catalog.classGroups.some(
        (g) => g.id === exportClassId && g.courseId === nextCourseId
      )
    ) {
      setExportClassId("");
    }
  }

  const exportUrl = buildReportExcelExportUrl({
    scope: exportScope,
    targetId: exportTargetId,
    classGroupId: exportClassId,
    includeAttendance,
    attendanceMonth,
  });

  const csvExportUrl = buildTrialLeadsCsvUrl(leadStatusFilter, leadSearch);

  const filteredLeads = leads.filter((lead) => {
    if (leadStatusFilter !== "ALL" && lead.status !== leadStatusFilter) {
      return false;
    }
    if (leadSearch.trim()) {
      const q = leadSearch.trim().toLowerCase();
      return (
        lead.fullName.toLowerCase().includes(q) ||
        lead.phone.toLowerCase().includes(q) ||
        (lead.schoolGrade?.toLowerCase().includes(q) ?? false)
      );
    }
    return true;
  });

  const paginatedLeads = paginateLeadItems(
    filteredLeads,
    leadPage,
    TRIAL_LEADS_PAGE_SIZE
  );

  const maxHistCount = Math.max(
    1,
    ...(analytics?.histogram.map((b) => b.count) ?? [1])
  );

  return (
    <div className="space-y-6 pb-16">
      <header>
        <h1 className="text-2xl font-bold tracking-[-0.025em] text-[#0F172A]">
          Báo cáo Học tập, Xuất Excel &amp; Học sinh Thi thử
        </h1>
        <p className="mt-1 text-sm text-[#475569]">
          Phân tích phổ điểm, nhắc học sinh chưa làm bài qua Zalo, xuất bảng điểm Excel kèm chuyên cần và chăm sóc học sinh thi thử.
        </p>
      </header>

      {errorBanner && (
        <div
          role="alert"
          className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-sm font-medium text-[#B91C1C]"
        >
          {errorBanner}
        </div>
      )}

      {/* Unified underline Tabs */}
      <nav className="wdh-tabs" aria-label="Báo cáo và Thống kê">
        <button
          type="button"
          aria-pressed={activeTab === "analytics"}
          data-active={activeTab === "analytics" ? "true" : undefined}
          onClick={() => setActiveTab("analytics")}
          className="wdh-tab"
        >
          <BarChart3 className="h-4 w-4 shrink-0" />
          <span>Phân tích Đề &amp; Chưa nộp</span>
        </button>
        <button
          type="button"
          aria-pressed={activeTab === "matrix"}
          data-active={activeTab === "matrix" ? "true" : undefined}
          onClick={() => setActiveTab("matrix")}
          className="wdh-tab"
        >
          <Table2 className="h-4 w-4 shrink-0" />
          <span>Bảng tổng hợp làm bài</span>
        </button>
        <button
          type="button"
          aria-pressed={activeTab === "excel"}
          data-active={activeTab === "excel" ? "true" : undefined}
          onClick={() => setActiveTab("excel")}
          className="wdh-tab"
        >
          <FileSpreadsheet className="h-4 w-4 shrink-0" />
          <span>Xuất Excel Bảng điểm</span>
        </button>
        <button
          type="button"
          aria-pressed={activeTab === "leads"}
          data-active={activeTab === "leads" ? "true" : undefined}
          onClick={() => setActiveTab("leads")}
          className="wdh-tab"
        >
          <UserCheck className="h-4 w-4 shrink-0" />
          <span>Học sinh thi thử ({leads.length})</span>
        </button>
      </nav>

      {/* TAB: BRANDED EXAM PROGRESS MATRIX */}
      {activeTab === "matrix" && (
        <ExamProgressMatrixPanel
          catalog={catalog}
          initialMatrix={initialMatrix}
        />
      )}

      {/* TAB 1: ANALYTICS & MISSING STUDENTS */}
      {activeTab === "analytics" && (
        <div className="space-y-5">
          <div className="wdh-card grid min-w-0 gap-3 p-4 sm:grid-cols-2 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_auto]">
            <Select
              aria-label="Chọn đề thi để phân tích"
              value={selectedExamId}
              onChange={(e) => {
                const nextExamId = e.target.value;
                setSelectedExamId(nextExamId);
                const nextExam = catalog.exams.find((ex) => ex.id === nextExamId);
                const nextClassId =
                  nextExam?.courseId &&
                  selectedClassId &&
                  !catalog.classGroups.some(
                    (g) =>
                      g.id === selectedClassId && g.courseId === nextExam.courseId
                  )
                    ? ""
                    : selectedClassId;
                if (nextClassId !== selectedClassId) {
                  setSelectedClassId("");
                }
                void fetchExamAnalytics(nextExamId, nextClassId);
              }}
              className="wdh-input min-h-[44px] w-full min-w-0 max-w-full px-3 text-sm font-medium sm:min-h-[40px]"
            >
              {catalog.exams.length === 0 && (
                <option value="">Chưa có đề thi nào</option>
              )}
              {catalog.exams.map((ex) => (
                <option key={ex.id} value={ex.id}>
                  {ex.title} (Thang {ex.totalMaxScore}đ)
                </option>
              ))}
            </Select>

            <Select
              aria-label="Lọc phân tích theo lớp học"
              value={selectedClassId}
              onChange={(e) => {
                setSelectedClassId(e.target.value);
                void fetchExamAnalytics(selectedExamId, e.target.value);
              }}
              className="wdh-input min-h-[44px] w-full min-w-0 max-w-full px-3 text-sm sm:min-h-[40px]"
            >
              <option value="">Tất cả các lớp</option>
              {analyticsClassOptions.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name} · {g.courseTitle}
                </option>
              ))}
            </Select>

            <button
              type="button"
              onClick={() => setShowMissingOnly((v) => !v)}
              className={`inline-flex min-h-[44px] shrink-0 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-lg border px-4 text-sm font-semibold transition sm:min-h-[40px] ${
                showMissingOnly
                  ? "border-[#D97706] bg-[#FFFBEB] text-[#B45309] shadow-xs"
                  : "border-[#CBD5E1] bg-white text-[#334155] hover:bg-[#F8FAFC]"
              }`}
            >
              <UserX className="h-4 w-4" />
              Chưa làm bài ({analytics?.summary.missingCount ?? 0})
            </button>
          </div>

          {loadingAnalytics && (
            <div className="wdh-card flex items-center justify-center gap-2 p-10 text-sm text-[#475569]">
              <Loader2 className="h-4 w-4 animate-spin text-[#1D4ED8]" />
              Đang tải phân tích đề thi...
            </div>
          )}

          {!loadingAnalytics && analytics && (
            <>
              {/* Unified 4-metric KPI ribbon */}
              <div className="wdh-card grid grid-cols-2 divide-x divide-y divide-[#E2E8F0] overflow-hidden lg:grid-cols-4 lg:divide-y-0">
                <div className="flex flex-col justify-between p-4">
                  <p className="flex items-center gap-1.5 text-xs font-medium text-[#475569]">
                    <span className="h-2 w-2 shrink-0 rounded-full bg-[#059669]" aria-hidden="true" />
                    <span>Đã nộp bài</span>
                  </p>
                  <p className="mt-1 text-2xl font-bold text-[#047857] tabular-nums">
                    {analytics.summary.submittedCount}
                  </p>
                </div>
                <div className="flex flex-col justify-between p-4">
                  <p className="flex items-center gap-1.5 text-xs font-medium text-[#475569]">
                    <span className="h-2 w-2 shrink-0 rounded-full bg-[#D97706]" aria-hidden="true" />
                    <span>Chưa nộp bài</span>
                  </p>
                  <p className="mt-1 text-2xl font-bold text-[#B45309] tabular-nums">
                    {analytics.summary.missingCount}
                  </p>
                </div>
                <div className="flex flex-col justify-between p-4">
                  <p className="flex items-center gap-1.5 text-xs font-medium text-[#475569]">
                    <span className="h-2 w-2 shrink-0 rounded-full bg-[#2563EB]" aria-hidden="true" />
                    <span>Điểm trung bình</span>
                  </p>
                  <p className="mt-1 text-2xl font-bold text-[#1D4ED8] tabular-nums">
                    {analytics.summary.averageScore ?? "—"}
                  </p>
                </div>
                <div className="flex flex-col justify-between p-4">
                  <p className="flex items-center gap-1.5 text-xs font-medium text-[#475569]">
                    <span className="h-2 w-2 shrink-0 rounded-full bg-[#64748B]" aria-hidden="true" />
                    <span>Cao nhất / Thấp nhất</span>
                  </p>
                  <p className="mt-1 text-2xl font-bold text-[#0F172A] tabular-nums">
                    {analytics.summary.highestScore ?? "—"}
                    <span className="mx-1 text-base font-normal text-[#475569]">/</span>
                    {analytics.summary.lowestScore ?? "—"}
                  </p>
                </div>
              </div>

              {/* Missing Students + Copy Zalo Reminder */}
              {(showMissingOnly || analytics.missingStudents.length > 0) && (
                <section className="wdh-card overflow-hidden border-[#FCD34D]">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#FDE68A] bg-[#FFFBEB] px-5 py-3.5">
                    <div>
                      <h2 className="text-base font-bold text-[#92400E]">
                        Học sinh chưa làm bài ({analytics.missingStudents.length})
                      </h2>
                      <p className="mt-0.5 text-xs text-[#78350F]">
                        Lọc từ học sinh đang học trong lớp / khóa học chưa có lượt nộp.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={handleCopyZalo}
                      className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-lg bg-[#1D4ED8] px-4 text-xs font-semibold text-white shadow-xs hover:bg-[#1E40AF] sm:min-h-[36px]"
                    >
                      {copiedZalo ? (
                        <>
                          <Check className="h-4 w-4" /> Đã copy gửi Zalo
                        </>
                      ) : (
                        <>
                          <Copy className="h-4 w-4" /> Copy danh sách nhắc bài Zalo
                        </>
                      )}
                    </button>
                  </div>

                  <div className="p-4">
                    {analytics.missingStudents.length === 0 ? (
                      <p className="text-sm font-medium text-[#047857]">
                        Tất cả học sinh trong phạm vi lọc đã hoàn thành bài này!
                      </p>
                    ) : (
                      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                        {analytics.missingStudents.map((s) => (
                          <div
                            key={s.studentId}
                            className="flex items-center justify-between rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3.5 py-2.5 text-sm"
                          >
                            <div>
                              <p className="font-semibold text-[#0F172A]">
                                {s.fullName}
                              </p>
                              <p className="text-xs text-[#475569] tabular-nums">
                                {s.classGroupName}
                                {s.phone ? ` · ${s.phone}` : ""}
                              </p>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </section>
              )}

              {!showMissingOnly && (
                <>
                  {/* Score Histogram & Question Accuracy */}
                  <div className="grid gap-5 lg:grid-cols-2">
                    <section className="wdh-card overflow-hidden">
                      <div className="wdh-panel-head">
                        <h2 className="text-base font-bold text-[#0F172A]">
                          Phổ điểm bài thi
                        </h2>
                      </div>
                      <div className="space-y-3 p-5">
                        {analytics.histogram.map((bin) => (
                          <div key={bin.label} className="space-y-1">
                            <div className="flex justify-between text-xs font-medium text-[#475569] tabular-nums">
                              <span className="font-semibold text-[#0F172A]">{bin.label} điểm</span>
                              <span>
                                {bin.count} HS ({bin.percentage}%)
                              </span>
                            </div>
                            <div className="h-2.5 w-full overflow-hidden rounded-full bg-[#E5EBF3]">
                              <div
                                className="h-full rounded-full bg-[#1D4ED8] transition-all"
                                style={{
                                  width: `${Math.round((bin.count / maxHistCount) * 100)}%`,
                                }}
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    </section>

                    <section className="wdh-card overflow-hidden">
                      <div className="wdh-panel-head">
                        <h2 className="text-base font-bold text-[#0F172A]">
                          Tỷ lệ làm đúng từng câu (Trắc nghiệm)
                        </h2>
                      </div>
                      <div className="p-5">
                        {analytics.questionAccuracy.length === 0 ? (
                          <p className="text-xs text-[#475569]">
                            Đề thi này không có câu trắc nghiệm tự động.
                          </p>
                        ) : (
                          <div className="max-h-72 space-y-2.5 overflow-y-auto pr-1">
                            {analytics.questionAccuracy.map((q) => (
                              <div
                                key={`${q.part}-${q.questionNumber}`}
                                className="flex items-center gap-3 text-xs"
                              >
                                <span className="w-24 shrink-0 font-semibold text-[#0F172A] tabular-nums">
                                  {q.label}
                                </span>
                                <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-[#E5EBF3]">
                                  <div
                                    className="h-full rounded-full"
                                    style={{
                                      width: `${q.accuracyPercent}%`,
                                      backgroundColor:
                                        q.accuracyPercent >= 70
                                          ? "#047857"
                                          : q.accuracyPercent >= 40
                                            ? "#B45309"
                                            : "#B91C1C",
                                    }}
                                  />
                                </div>
                                <span className="w-20 text-right font-semibold tabular-nums text-[#475569]">
                                  {q.accuracyPercent}% ({q.correctCount}/
                                  {q.totalAttempts})
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </section>
                  </div>

                  {/* Submitted Students + Score Card PNG */}
                  <section className="wdh-card overflow-hidden">
                    <div className="wdh-panel-head">
                      <h2 className="text-base font-bold text-[#0F172A]">
                        Bảng điểm học sinh đã nộp ({analytics.submissions.length})
                      </h2>
                    </div>
                    {analytics.submissions.length === 0 ? (
                      <p className="p-5 text-sm text-[#475569]">
                        Chưa có học sinh nào nộp đề thi này.
                      </p>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-sm">
                          <thead className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-xs font-semibold text-[#475569]">
                            <tr>
                              <th className="px-4 py-3">Học sinh</th>
                              <th className="px-4 py-3">Lớp</th>
                              <th className="px-4 py-3 text-right">Điểm</th>
                              <th className="px-4 py-3">Nhận xét</th>
                              <th className="px-4 py-3 text-right">Phiếu Zalo</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#E2E8F0]">
                            {analytics.submissions.map((row) => (
                              <tr key={row.attemptId} className="hover:bg-[#F8FAFC]">
                                <td className="px-4 py-3 font-semibold text-[#0F172A]">
                                  {row.studentName}
                                </td>
                                <td className="px-4 py-3 text-xs text-[#475569]">
                                  {row.classGroupName ?? "—"}
                                </td>
                                <td className="px-4 py-3 text-right font-bold text-[#1D4ED8] tabular-nums">
                                  {row.totalScore ?? row.autoScore ?? "—"}/
                                  {row.totalMaxScore}
                                </td>
                                <td className="max-w-xs truncate px-4 py-3 text-xs text-[#475569]">
                                  {row.teacherComment || row.autoComment || "—"}
                                </td>
                                <td className="px-4 py-3 text-right">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setScoreCardPayload({
                                        brandName: analytics.brand.brandName,
                                        teacherName: analytics.brand.teacherName,
                                        primaryColor:
                                          analytics.brand.primaryColor,
                                        studentName: row.studentName,
                                        classGroupName: row.classGroupName,
                                        examTitle: analytics.exam.title,
                                        totalScore: row.totalScore,
                                        autoScore: row.autoScore,
                                        essayScore: row.essayScore,
                                        totalMaxScore: row.totalMaxScore,
                                        teacherComment: row.teacherComment,
                                        autoComment: row.autoComment,
                                        submittedAt: row.submittedAt,
                                      })
                                    }
                                    className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-3 text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC] sm:min-h-[34px]"
                                  >
                                    <ImageDown className="h-3.5 w-3.5 text-[#1D4ED8]" />
                                    PNG
                                  </button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </section>
                </>
              )}
            </>
          )}
        </div>
      )}

      {/* TAB 2: EXCEL EXPORT */}
      {activeTab === "excel" && (
        <section className="wdh-card overflow-hidden">
          <div className="wdh-panel-head">
            <h2 className="text-base font-bold text-[#0F172A]">
              Xuất Bảng điểm &amp; Chuyên cần ra file Excel (.xlsx)
            </h2>
            <p className="mt-0.5 text-xs text-[#475569]">
              Hỗ trợ xuất theo Đề thi, theo Chương hoặc theo Học kỳ, kèm tùy chọn đối chiếu chuyên cần tháng.
            </p>
          </div>

          <div className="grid gap-6 p-5 sm:p-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] lg:items-start">
            <div className="min-w-0 space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-[#334155]">
                  Phạm vi bảng điểm
                </label>
                <div className="wdh-seg-tray grid grid-cols-1 gap-1 sm:grid-cols-3">
                  {(
                    [
                      { id: "EXAM", label: "Theo Đề thi" },
                      { id: "CHAPTER", label: "Theo Chương" },
                      { id: "TERM", label: "Theo Học kỳ" },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleScopeChange(item.id)}
                      className={`min-h-[44px] cursor-pointer whitespace-nowrap rounded-lg px-3 text-sm font-semibold transition sm:min-h-[36px] ${
                        exportScope === item.id
                          ? "bg-white text-[#1D4ED8] shadow-xs"
                          : "text-[#475569] hover:text-[#0F172A]"
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="min-w-0 space-y-1.5">
                  <label
                    htmlFor="excel-export-target"
                    className="text-xs font-semibold text-[#334155]"
                  >
                    Chọn {exportScope === "EXAM" ? "Đề thi" : exportScope === "CHAPTER" ? "Chương" : "Học kỳ"}
                  </label>
                  <Select
                    id="excel-export-target"
                    value={exportTargetId}
                    onChange={(e) => handleExportTargetChange(e.target.value)}
                    className="wdh-input min-h-[44px] w-full min-w-0 px-3 text-sm sm:min-h-[40px]"
                  >
                    {exportScope === "EXAM" &&
                      catalog.exams.map((ex) => (
                        <option key={ex.id} value={ex.id}>
                          {ex.title}
                        </option>
                      ))}
                    {exportScope === "CHAPTER" &&
                      catalog.chapters.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.title}
                        </option>
                      ))}
                    {exportScope === "TERM" &&
                      catalog.terms.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.title}
                        </option>
                      ))}
                  </Select>
                </div>

                <div className="min-w-0 space-y-1.5">
                  <label
                    htmlFor="excel-export-class"
                    className="text-xs font-semibold text-[#334155]"
                  >
                    Lọc theo Lớp học (tùy chọn)
                  </label>
                  <Select
                    id="excel-export-class"
                    value={exportClassId}
                    onChange={(e) => setExportClassId(e.target.value)}
                    className="wdh-input min-h-[44px] w-full min-w-0 px-3 text-sm sm:min-h-[40px]"
                  >
                    <option value="">Tất cả các lớp liên quan</option>
                    {exportClassOptions.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name} · {g.courseTitle}
                      </option>
                    ))}
                  </Select>
                </div>
              </div>

              <div className="space-y-3 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4">
                <label
                  htmlFor="excel-include-attendance"
                  className="flex min-h-[44px] cursor-pointer items-center gap-3 text-sm font-medium text-[#0F172A]"
                >
                  <input
                    id="excel-include-attendance"
                    type="checkbox"
                    checked={includeAttendance}
                    onChange={(e) => setIncludeAttendance(e.target.checked)}
                    className="h-4 w-4 accent-[#1D4ED8]"
                  />
                  Kèm cột &amp; trang tính Chuyên cần (Số buổi đi học = Có mặt + Muộn + Học bù)
                </label>
                {includeAttendance && (
                  <div className="flex flex-wrap items-center gap-3 pl-7">
                    <label
                      htmlFor="excel-attendance-month"
                      className="text-xs font-medium text-[#475569]"
                    >
                      Tháng điểm danh:
                    </label>
                    <input
                      id="excel-attendance-month"
                      type="month"
                      value={attendanceMonth}
                      onChange={(e) => setAttendanceMonth(e.target.value)}
                      className="wdh-input min-h-[44px] px-3 font-sans text-sm tabular-nums sm:min-h-[40px]"
                    />
                  </div>
                )}
              </div>
            </div>

            <div className="space-y-4 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-5">
              <div className="space-y-2">
                <h3 className="text-sm font-bold text-[#0F172A]">
                  Cấu trúc file Excel xuất ra
                </h3>
                <ul className="space-y-1.5 text-xs leading-relaxed text-[#475569]">
                  <li>• Bảng điểm chi tiết từng học sinh theo phạm vi đã chọn.</li>
                  <li>• Tự động tính điểm cao nhất, số lượt làm và điểm trung bình.</li>
                  {includeAttendance && (
                    <li className="font-sans tabular-nums">
                      • Kèm trang tính đối chiếu chuyên cần tháng {attendanceMonth}.
                    </li>
                  )}
                </ul>
              </div>

              {exportUrl ? (
                <a
                  href={exportUrl}
                  aria-disabled={downloadingKey === "excel"}
                  onClick={(e) => {
                    e.preventDefault();
                    void handleDownloadWithFetch(
                      "excel",
                      exportUrl,
                      "bang-diem.xlsx",
                      "Không thể xuất Excel lúc này. Vui lòng thử lại."
                    );
                  }}
                  className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-lg bg-[#047857] px-5 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-[#065F46]"
                >
                  {downloadingKey === "excel" ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Download className="h-4 w-4" />
                  )}
                  <span>
                    {downloadingKey === "excel"
                      ? "Đang tạo file Excel..."
                      : "Tải file Excel (.xlsx)"}
                  </span>
                </a>
              ) : (
                <p className="text-xs text-[#B45309]">
                  Chưa có dữ liệu đề thi/chương/học kỳ để xuất.
                </p>
              )}
            </div>
          </div>
        </section>
      )}

      {/* TAB 3: TRIAL LEADS (6B) */}
      {activeTab === "leads" && (
        <section className="wdh-card overflow-hidden">
          <div className="wdh-panel-head flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-1 flex-wrap gap-2">
              <div className="relative min-w-[200px] flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#475569]" />
                <input
                  type="text"
                  aria-label="Tìm học sinh thi thử theo tên, SĐT hoặc khối lớp"
                  value={leadSearch}
                  onChange={(e) => setLeadSearch(e.target.value)}
                  placeholder="Tìm tên, SĐT, khối lớp..."
                  className="wdh-input min-h-[44px] w-full pl-9 pr-3 text-sm sm:min-h-[38px]"
                />
              </div>
              <Select
                aria-label="Lọc trạng thái học sinh thi thử"
                value={leadStatusFilter}
                onChange={(e) => setLeadStatusFilter(e.target.value)}
                className="wdh-input min-h-[44px] w-full px-3 text-sm sm:min-h-[38px] sm:w-auto sm:min-w-[180px]"
              >
                <option value="ALL">Tất cả trạng thái</option>
                <option value="NEW">Mới đăng ký</option>
                <option value="CONTACTED">Đã liên hệ</option>
                <option value="ENROLLED">Đã nhập học</option>
                <option value="ARCHIVED">Lưu trữ</option>
              </Select>
            </div>

            <a
              href={csvExportUrl}
              aria-disabled={downloadingKey === "csv"}
              onClick={(e) => {
                e.preventDefault();
                void handleDownloadWithFetch(
                  "csv",
                  csvExportUrl,
                  "hoc-sinh-thi-thu.csv",
                  "Lỗi xuất CSV học sinh thi thử."
                );
              }}
              className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-[#CBD5E1] bg-white px-4 text-sm font-semibold text-[#0F172A] hover:bg-[#F8FAFC] sm:min-h-[38px]"
            >
              {downloadingKey === "csv" ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Download className="h-4 w-4 text-[#1D4ED8]" />
              )}
              <span>
                {downloadingKey === "csv" ? "Đang xuất CSV..." : "Xuất CSV"}
              </span>
            </a>
          </div>

          <div className="p-4 sm:p-5">
            {filteredLeads.length === 0 ? (
              <p className="rounded-xl border border-dashed border-[#CBD5E1] p-6 text-center text-sm text-[#475569]">
                Chưa có học sinh thi thử nào phù hợp bộ lọc.
              </p>
            ) : (
              <>
                <div className="divide-y divide-[#E2E8F0] rounded-xl border border-[#E2E8F0]">
                  {paginatedLeads.items.map((lead) => {
                    const statusInfo = LEAD_STATUS_LABELS[lead.status];
                    const draftNote =
                      noteDrafts[lead.id] ?? lead.teacherNote ?? "";
                    const isDirty = draftNote !== (lead.teacherNote ?? "");
                    const isSavingThis = savingLeadId === lead.id;
                    const isJustSaved = savedLeadId === lead.id;

                    return (
                      <div
                        key={lead.id}
                        className="flex flex-col gap-3 p-4 hover:bg-[#F8FAFC]/80 xl:flex-row xl:items-center xl:justify-between"
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold text-[#0F172A]">
                              {lead.fullName}
                            </span>
                            <span
                              className={`rounded-md border px-2 py-0.5 text-xs font-semibold ${statusInfo.cls}`}
                            >
                              {statusInfo.label}
                            </span>
                            {lead.schoolGrade && (
                              <span className="rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-2 py-0.5 text-xs text-[#475569]">
                                {lead.schoolGrade}
                              </span>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 font-sans text-xs tabular-nums text-[#475569]">
                            <button
                              type="button"
                              onClick={() => handleCopyPhone(lead.id, lead.phone)}
                              className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-md border border-[#CBD5E1] bg-white px-2.5 py-1 font-sans font-semibold tabular-nums text-[#0F172A] hover:bg-[#F8FAFC] sm:min-h-[30px]"
                            >
                              {copiedPhoneId === lead.id ? (
                                <Check className="h-3 w-3 text-[#047857]" />
                              ) : (
                                <Copy className="h-3 w-3 text-[#475569]" />
                              )}
                              {lead.phone}
                            </button>
                            <span>{lead.submissionCount} lượt thi thử</span>
                            {lead.bestScore !== null && (
                              <span className="font-semibold text-[#047857]">
                                Điểm cao nhất: {lead.bestScore}đ
                              </span>
                            )}
                            {lead.latestExamTitle && (
                              <span>{lead.latestExamTitle}</span>
                            )}
                          </div>
                        </div>

                        <div className="flex flex-col gap-2 sm:flex-row sm:items-center xl:shrink-0">
                          <Select
                            aria-label={`Trạng thái tư vấn của ${lead.fullName}`}
                            value={lead.status}
                            disabled={isSavingThis}
                            onChange={(e) =>
                              void handleUpdateLead(lead.id, {
                                status: e.target.value as LeadStatusValue,
                              })
                            }
                            className="wdh-input min-h-[44px] w-full shrink-0 px-2.5 text-xs font-semibold sm:min-h-[38px] sm:w-[144px]"
                            chevronClassName="h-3.5 w-3.5"
                          >
                            <option value="NEW">Mới đăng ký</option>
                            <option value="CONTACTED">Đã liên hệ</option>
                            <option value="ENROLLED">Đã nhập học</option>
                            <option value="ARCHIVED">Lưu trữ</option>
                          </Select>

                          <div className="flex min-w-0 flex-1 items-center gap-1.5">
                            <input
                              type="text"
                              aria-label={`Ghi chú tư vấn cho ${lead.fullName}`}
                              value={draftNote}
                              onChange={(e) => {
                                const nextVal = e.target.value;
                                setNoteDrafts((prev) => ({
                                  ...prev,
                                  [lead.id]: nextVal,
                                }));
                                if (savedLeadId === lead.id) {
                                  setSavedLeadId(null);
                                }
                              }}
                              onKeyDown={(e) => {
                                if (e.key === "Enter") {
                                  e.preventDefault();
                                  void handleSaveLeadNote(lead);
                                }
                              }}
                              placeholder="Ghi chú tư vấn..."
                              className="wdh-input min-h-[44px] w-full min-w-0 flex-1 px-2.5 text-xs sm:min-h-[38px] xl:w-52"
                            />
                            <button
                              type="button"
                              disabled={isSavingThis || !isDirty}
                              onClick={() => void handleSaveLeadNote(lead)}
                              className={`inline-flex min-h-[44px] shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-3.5 text-xs font-semibold transition sm:min-h-[38px] ${
                                isDirty
                                  ? "cursor-pointer bg-[#1D4ED8] text-white shadow-xs hover:bg-[#1E40AF]"
                                  : "cursor-not-allowed border border-[#CBD5E1] bg-[#F8FAFC] text-[#475569]"
                              }`}
                            >
                              {isSavingThis && (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              )}
                              <span>Lưu</span>
                            </button>
                            {isDirty && (
                              <span className="text-xs font-medium text-[#B45309]">
                                Chưa lưu
                              </span>
                            )}
                            {isJustSaved && !isDirty && (
                              <span
                                role="status"
                                className="inline-flex items-center gap-1 text-xs font-semibold text-[#047857]"
                              >
                                <Check className="h-3 w-3" />
                                Đã lưu
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {paginatedLeads.totalPages > 1 && (
                  <div className="flex flex-wrap items-center justify-between gap-3 pt-4 text-xs text-[#475569]">
                    <span className="tabular-nums">
                      Hiển thị{" "}
                      <strong className="text-[#0F172A]">
                        {paginatedLeads.startIndex + 1}–{paginatedLeads.endIndex}
                      </strong>{" "}
                      / {paginatedLeads.totalItems} học sinh
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={paginatedLeads.currentPage <= 1}
                        onClick={() =>
                          setLeadPage(Math.max(1, paginatedLeads.currentPage - 1))
                        }
                        className="inline-flex min-h-[44px] cursor-pointer items-center rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC] disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-[34px]"
                      >
                        Trang trước
                      </button>
                      <span className="font-sans font-semibold text-[#0F172A] tabular-nums">
                        Trang {paginatedLeads.currentPage} /{" "}
                        {paginatedLeads.totalPages}
                      </span>
                      <button
                        type="button"
                        disabled={
                          paginatedLeads.currentPage >= paginatedLeads.totalPages
                        }
                        onClick={() =>
                          setLeadPage(
                            Math.min(
                              paginatedLeads.totalPages,
                              paginatedLeads.currentPage + 1
                            )
                          )
                        }
                        className="inline-flex min-h-[44px] cursor-pointer items-center rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC] disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-[34px]"
                      >
                        Trang sau
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </section>
      )}

      <BrandedScoreCardModal
        payload={scoreCardPayload}
        onClose={() => setScoreCardPayload(null)}
      />
    </div>
  );
}
