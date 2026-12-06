"use client";

import { useMemo, useRef, useState } from "react";
import { toPng } from "html-to-image";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Eye,
  EyeOff,
  FileSpreadsheet,
  ImageDown,
  Loader2,
  MapPin,
  Phone,
  Table2,
} from "lucide-react";
import { Select } from "@/components/ui/Select";
import { maskStudentName } from "@/modules/branding/sanitize";
import type { ExamProgressMatrixDto } from "@/modules/reports/matrix";
import {
  formatMatrixScoreVi,
  formatShortDayMonthVn,
  formatUpdatedAtVn,
  type MatrixScoreTier,
} from "@/modules/reports/matrix-helpers";
import { extractDownloadFilename } from "./helpers";

export interface MatrixCatalogProps {
  courses: Array<{ id: string; title: string; gradeLevel: string | null }>;
  classGroups: Array<{
    id: string;
    name: string;
    courseId: string;
    courseTitle: string;
  }>;
  terms: Array<{ id: string; courseId: string; title: string }>;
  chapters: Array<{ id: string; courseId: string; termId: string; title: string }>;
}

type CellDisplayMode = "BEST_SCORE" | "SCORE_AND_COUNT" | "ATTEMPT_COUNT";

const CELL_TIER_CLASSES: Record<MatrixScoreTier, string> = {
  HIGH: "bg-[#DCFCE7] text-[#166534] font-semibold",
  MEDIUM: "bg-[#FEF9C3] text-[#854D0E] font-medium",
  LOW: "bg-[#FED7AA] text-[#9A3412] font-semibold",
  WAITING_ESSAY: "bg-[#DBEAFE] text-[#1E40AF] font-semibold",
  EMPTY: "bg-white text-[#52525B]",
};

export function ExamProgressMatrixPanel({
  catalog,
  initialMatrix,
}: {
  catalog: MatrixCatalogProps;
  initialMatrix: ExamProgressMatrixDto | null;
}) {
  const [courseId, setCourseId] = useState<string>(
    initialMatrix?.course.id ?? catalog.courses[0]?.id ?? ""
  );
  // scopeValue encodes "" | "term:<id>" | "chapter:<id>"
  const [scopeValue, setScopeValue] = useState<string>("");
  const [classGroupId, setClassGroupId] = useState<string>("");
  const [includeDraftExams, setIncludeDraftExams] = useState<boolean>(false);

  const [matrix, setMatrix] = useState<ExamProgressMatrixDto | null>(
    initialMatrix
  );
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const [cellMode, setCellMode] = useState<CellDisplayMode>("BEST_SCORE");
  const [maskNames, setMaskNames] = useState<boolean>(false);
  const [exportingPng, setExportingPng] = useState<boolean>(false);
  const [exportingExcel, setExportingExcel] = useState<boolean>(false);
  const [copiedReminder, setCopiedReminder] = useState<boolean>(false);
  const [showExamLegend, setShowExamLegend] = useState<boolean>(true);
  const [logoLoadFailed, setLogoLoadFailed] = useState<boolean>(false);

  const exportFrameRef = useRef<HTMLDivElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const seqRef = useRef<number>(0);

  const courseTerms = useMemo(
    () => catalog.terms.filter((t) => t.courseId === courseId),
    [catalog.terms, courseId]
  );

  const courseChapters = useMemo(
    () => catalog.chapters.filter((c) => c.courseId === courseId),
    [catalog.chapters, courseId]
  );

  const courseClasses = useMemo(
    () => catalog.classGroups.filter((g) => g.courseId === courseId),
    [catalog.classGroups, courseId]
  );

  function buildFilterQuery(next: {
    courseId: string;
    scopeValue: string;
    classGroupId: string;
    includeDraftExams: boolean;
  }): URLSearchParams {
    const params = new URLSearchParams();
    params.set("courseId", next.courseId);
    if (next.scopeValue.startsWith("term:")) {
      params.set("termId", next.scopeValue.slice(5));
    } else if (next.scopeValue.startsWith("chapter:")) {
      params.set("chapterId", next.scopeValue.slice(8));
    }
    if (next.classGroupId) {
      params.set("classGroupId", next.classGroupId);
    }
    if (next.includeDraftExams) {
      params.set("includeDraftExams", "true");
    }
    return params;
  }

  async function fetchMatrix(next: {
    courseId: string;
    scopeValue: string;
    classGroupId: string;
    includeDraftExams: boolean;
  }) {
    if (!next.courseId) {
      setMatrix(null);
      return;
    }
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++seqRef.current;

    setLoading(true);
    setError(null);
    setLogoLoadFailed(false);

    try {
      const qs = buildFilterQuery(next).toString();
      const res = await fetch(`/api/admin/reports/matrix?${qs}`, {
        signal: controller.signal,
        cache: "no-store",
      });
      const data = (await res.json()) as ExamProgressMatrixDto & {
        error?: string;
      };
      if (seq !== seqRef.current) return;
      if (!res.ok) {
        throw new Error(data.error ?? "Không thể tải bảng tổng hợp làm bài.");
      }
      setMatrix(data);
    } catch (err) {
      if ((err as Error).name === "AbortError") return;
      setError(
        err instanceof Error
          ? err.message
          : "Không thể tải bảng tổng hợp làm bài."
      );
    } finally {
      if (seq === seqRef.current) setLoading(false);
    }
  }

  async function handleExportPng() {
    if (!exportFrameRef.current || !matrix || exportingPng) return;
    setExportingPng(true);
    setError(null);

    try {
      // Let React disable sticky cell classes before measuring scroll dimensions
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => setTimeout(resolve, 40));
      });

      const node = exportFrameRef.current;
      if (!node) return;

      const options = {
        pixelRatio: 2,
        // Never append cache-busting query params to AWS SigV4 presigned R2 URLs (invalidates signature -> 403)
        cacheBust: false,
        backgroundColor: "#FFFFFF",
        width: node.scrollWidth,
        height: node.scrollHeight,
      };

      let dataUrl: string;
      try {
        dataUrl = await toPng(node, options);
      } catch {
        // Retry without <img> elements if external R2 image triggers CORS canvas taint
        dataUrl = await toPng(node, {
          ...options,
          filter: (el) => !(el instanceof HTMLImageElement),
        });
      }

      const safeTitle = matrix.scopeTitle
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[^A-Za-z0-9_-]+/g, "-")
        .slice(0, 48);

      const link = document.createElement("a");
      link.download = `bang-tong-hop-${safeTitle || "lop"}.png`;
      link.href = dataUrl;
      link.click();
    } catch {
      setError(
        "Không thể xuất ảnh PNG trên trình duyệt này. Cô có thể dùng nút Xuất Excel hoặc thử lại trên Chrome/Edge."
      );
    } finally {
      setExportingPng(false);
    }
  }

  async function handleCopyReminder() {
    if (!matrix) return;
    try {
      await navigator.clipboard.writeText(matrix.zaloReminderText);
      setCopiedReminder(true);
      setTimeout(() => setCopiedReminder(false), 2000);
    } catch {
      setError("Không thể sao chép tự động. Vui lòng thử lại.");
    }
  }

  const excelExportUrl = courseId
    ? `/api/admin/reports/matrix/export-excel?${buildFilterQuery({
        courseId,
        scopeValue,
        classGroupId,
        includeDraftExams,
      }).toString()}`
    : "#";

  async function handleExportExcel() {
    if (!courseId || exportingExcel) return;
    setExportingExcel(true);
    setError(null);
    try {
      const res = await fetch(excelExportUrl, { cache: "no-store" });
      if (!res.ok) {
        let message = "Không thể xuất bảng tổng hợp Excel lúc này.";
        try {
          const body = (await res.json()) as { error?: unknown };
          if (typeof body?.error === "string" && body.error.trim()) {
            message = body.error;
          }
        } catch {
          // ignore non-JSON
        }
        setError(message);
        return;
      }
      const blob = await res.blob();
      const filename = extractDownloadFilename(
        res.headers.get("content-disposition"),
        "bang-tong-hop.xlsx"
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
      setError(
        err instanceof Error
          ? err.message
          : "Không thể xuất bảng tổng hợp Excel lúc này."
      );
    } finally {
      setExportingExcel(false);
    }
  }

  if (catalog.courses.length === 0) {
    return (
      <section className="wdh-card p-8 text-center">
        <Table2 className="mx-auto h-9 w-9 text-[#52525B]" />
        <p className="mt-2 text-sm font-medium text-[#18181B]">
          Chưa có khóa học nào trong không gian giáo viên.
        </p>
        <p className="mt-1 text-xs text-[#52525B]">
          Hãy tạo khóa học và đề kiểm tra trước để theo dõi bảng tổng hợp điểm và số lượt làm bài.
        </p>
      </section>
    );
  }

  const accentColor = matrix?.brand.primaryColor || "#1d4ed8";
  const contactPhone = matrix?.brand.hotlinePhone || matrix?.brand.zaloPhone;
  const examColCount = matrix?.exams.length ?? 0;

  return (
    <div className="space-y-4">
      {/* Filter Bar */}
      <div className="wdh-card p-4">
        <div className="grid min-w-0 gap-3 lg:grid-cols-3">
          <div className="min-w-0 space-y-1.5">
            <label
              htmlFor="matrix-course-select"
              className="text-xs font-semibold text-[#334155]"
            >
              Khóa học / Khối lớp
            </label>
            <Select
              id="matrix-course-select"
              value={courseId}
              onChange={(e) => {
                const nextCourseId = e.target.value;
                setCourseId(nextCourseId);
                setScopeValue("");
                setClassGroupId("");
                void fetchMatrix({
                  courseId: nextCourseId,
                  scopeValue: "",
                  classGroupId: "",
                  includeDraftExams,
                });
              }}
              className="wdh-input min-h-[44px] w-full min-w-0 max-w-full px-3 text-sm font-medium sm:min-h-[40px]"
            >
              {catalog.courses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title}
                </option>
              ))}
            </Select>
          </div>

          <div className="min-w-0 space-y-1.5">
            <label
              htmlFor="matrix-scope-select"
              className="text-xs font-semibold text-[#334155]"
            >
              Phạm vi đề (Học kỳ / Chương)
            </label>
            <Select
              id="matrix-scope-select"
              value={scopeValue}
              onChange={(e) => {
                const nextScope = e.target.value;
                setScopeValue(nextScope);
                void fetchMatrix({
                  courseId,
                  scopeValue: nextScope,
                  classGroupId,
                  includeDraftExams,
                });
              }}
              className="wdh-input min-h-[44px] w-full min-w-0 max-w-full px-3 text-sm font-medium sm:min-h-[40px]"
            >
              <option value="">Tất cả đề trong khóa</option>
              {courseTerms.length > 0 && (
                <optgroup label="Theo Học kỳ">
                  {courseTerms.map((t) => (
                    <option key={t.id} value={`term:${t.id}`}>
                      {t.title}
                    </option>
                  ))}
                </optgroup>
              )}
              {courseChapters.length > 0 && (
                <optgroup label="Theo Chương">
                  {courseChapters.map((ch) => (
                    <option key={ch.id} value={`chapter:${ch.id}`}>
                      {ch.title}
                    </option>
                  ))}
                </optgroup>
              )}
            </Select>
          </div>

          <div className="min-w-0 space-y-1.5">
            <label
              htmlFor="matrix-class-select"
              className="text-xs font-semibold text-[#334155]"
            >
              Lớp / Ca học
            </label>
            <Select
              id="matrix-class-select"
              value={classGroupId}
              onChange={(e) => {
                const nextClassId = e.target.value;
                setClassGroupId(nextClassId);
                void fetchMatrix({
                  courseId,
                  scopeValue,
                  classGroupId: nextClassId,
                  includeDraftExams,
                });
              }}
              className="wdh-input min-h-[44px] w-full min-w-0 max-w-full px-3 text-sm font-medium sm:min-h-[40px]"
            >
              <option value="">Tất cả các ca (gom nhóm)</option>
              {courseClasses.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </Select>
          </div>
        </div>

        {/* Display Mode & 1-click Export Actions */}
        <div className="mt-3.5 flex flex-wrap items-center justify-between gap-3 border-t border-[#E2E8F0] pt-3.5">
          <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
            <div className="grid w-full grid-cols-2 gap-1 rounded-lg bg-[#E5EBF3] p-1 text-xs sm:inline-flex sm:w-auto sm:flex-wrap sm:items-center">
              {(
                [
                  { id: "BEST_SCORE", label: "Điểm cao nhất" },
                  { id: "SCORE_AND_COUNT", label: "Điểm + Lượt (9,5 · ×2)" },
                  { id: "ATTEMPT_COUNT", label: "Số lượt làm" },
                ] as const
              ).map((opt, index) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setCellMode(opt.id)}
                  className={`min-h-[44px] cursor-pointer rounded-md px-2.5 py-1.5 text-center leading-tight font-semibold transition-colors sm:min-h-[32px] sm:whitespace-nowrap sm:px-3 ${
                    index === 0 ? "col-span-2 sm:col-span-1" : ""
                  } ${
                    cellMode === opt.id
                      ? "bg-white text-[#1D4ED8] shadow-xs"
                      : "text-[#475569] hover:text-[#0F172A]"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setMaskNames((prev) => !prev)}
              className={`inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition-colors sm:min-h-[36px] ${
                maskNames
                  ? "border-[#FCD34D] bg-[#FFFBEB] text-[#B45309]"
                  : "border-[#CBD5E1] bg-white text-[#334155] hover:bg-[#F8FAFC]"
              }`}
            >
              {maskNames ? (
                <EyeOff className="h-3.5 w-3.5" />
              ) : (
                <Eye className="h-3.5 w-3.5" />
              )}
              <span>{maskNames ? "Đang che tên HS" : "Che tên khi đăng công khai"}</span>
            </button>

            <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-lg border border-[#CBD5E1] bg-white px-3 text-xs font-semibold text-[#334155] hover:bg-[#F8FAFC] sm:min-h-[36px]">
              <input
                type="checkbox"
                checked={includeDraftExams}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setIncludeDraftExams(checked);
                  void fetchMatrix({
                    courseId,
                    scopeValue,
                    classGroupId,
                    includeDraftExams: checked,
                  });
                }}
                className="h-4 w-4 accent-[#1D4ED8]"
              />
              <span>Gồm đề nháp</span>
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!matrix || exportingPng || loading}
              onClick={() => void handleExportPng()}
              className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-lg px-3.5 text-xs font-semibold text-white shadow-xs transition-opacity hover:opacity-90 disabled:opacity-50 sm:min-h-[36px]"
              style={{ backgroundColor: accentColor }}
            >
              {exportingPng ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <ImageDown className="h-3.5 w-3.5" />
              )}
              <span>Tải ảnh PNG gửi Zalo</span>
            </button>

            <a
              href={excelExportUrl}
              aria-disabled={exportingExcel}
              onClick={(e) => {
                e.preventDefault();
                void handleExportExcel();
              }}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[#A7F3D0] bg-[#ECFDF5] px-3 text-xs font-semibold text-[#047857] hover:bg-[#D1FAE5] sm:min-h-[36px]"
            >
              {exportingExcel ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <FileSpreadsheet className="h-3.5 w-3.5" />
              )}
              <span>
                {exportingExcel ? "Đang xuất Excel..." : "Xuất Excel (.xlsx)"}
              </span>
            </a>

            <button
              type="button"
              disabled={!matrix || matrix.summary.zeroAttemptStudentCount === 0}
              onClick={() => void handleCopyReminder()}
              className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-3 text-xs font-semibold text-[#334155] hover:bg-[#F8FAFC] disabled:opacity-50 sm:min-h-[36px]"
            >
              {copiedReminder ? (
                <>
                  <Check className="h-3.5 w-3.5 text-[#047857]" />
                  <span>Đã chép nhắc Zalo</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5 text-[#B91C1C]" />
                  <span>
                    Nhắc Zalo ({matrix?.summary.zeroAttemptStudentCount ?? 0} chưa làm)
                  </span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-sm font-medium text-[#B91C1C]"
        >
          {error}
        </div>
      )}

      {loading && (
        <div className="wdh-card flex items-center justify-center gap-2 p-10 text-sm text-[#475569]">
          <Loader2 className="h-5 w-5 animate-spin text-[#1D4ED8]" />
          <span>Đang tổng hợp bảng điểm và số lượt làm bài...</span>
        </div>
      )}

      {!loading && matrix && (
        <div className="space-y-3">
          {/* Scroll wrapper: inside exportFrameRef renders full unclipped width for crisp PNG capture */}
          <div
            tabIndex={0}
            role="region"
            aria-label="Bảng tổng hợp điểm các đề theo lớp"
            className="overflow-x-auto rounded-2xl border border-[#CBD5E1] bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]"
          >
            <div
              ref={exportFrameRef}
              className="w-fit min-w-full bg-white text-[#18181B]"
            >
              {/* Brand Top Accent Strip */}
              <div
                className="h-1.5 w-full"
                style={{ backgroundColor: accentColor }}
              />

              {/* Branded Matrix Header */}
              <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#E2E8F0] bg-[#F8FAFC] px-5 py-4">
                <div className="flex min-w-0 items-center gap-3.5">
                  {matrix.brand.logoUrl && !logoLoadFailed ? (
                    /* eslint-disable-next-line @next/next/no-img-element */
                    <img
                      src={matrix.brand.logoUrl}
                      alt={matrix.brand.brandName}
                      crossOrigin="anonymous"
                      onError={() => setLogoLoadFailed(true)}
                      className="h-11 w-11 shrink-0 rounded-xl border border-[#E2E8F0] bg-white object-cover"
                    />
                  ) : (
                    <div
                      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-sm font-bold text-white"
                      style={{ backgroundColor: accentColor }}
                    >
                      {matrix.brand.monogram}
                    </div>
                  )}

                  <div className="min-w-0">
                    <p
                      className="text-xs font-semibold"
                      style={{ color: accentColor }}
                    >
                      {matrix.brand.brandName}
                    </p>
                    <h2 className="text-lg font-extrabold tracking-tight text-[#0F172A]">
                      {matrix.scopeTitle} · cập nhật{" "}
                      {formatUpdatedAtVn(matrix.generatedAt)}
                    </h2>
                    <p className="text-xs text-[#475569]">
                      Giáo viên phụ trách: <strong>{matrix.brand.teacherName}</strong>
                      {contactPhone ? ` · SĐT/Zalo: ${contactPhone}` : ""}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-xs tabular-nums">
                  <span className="rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1 font-semibold text-[#0F172A]">
                    {matrix.summary.totalStudents} học sinh
                  </span>
                  <span className="rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1 font-semibold text-[#0F172A]">
                    {matrix.exams.length} đề
                  </span>
                  <span className="rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1 font-semibold text-[#1D4ED8]">
                    {matrix.summary.totalAttemptSubmissions} lượt làm bài
                  </span>
                  {matrix.summary.zeroAttemptStudentCount > 0 && (
                    <span className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-2.5 py-1 font-semibold text-[#B91C1C]">
                      {matrix.summary.zeroAttemptStudentCount} bạn chưa làm
                    </span>
                  )}
                </div>
              </div>

              {/* Matrix Table */}
              {matrix.groups.length === 0 || matrix.summary.totalStudents === 0 ? (
                <div className="p-8 text-center text-sm text-[#52525B]">
                  Chưa có học sinh nào trong phạm vi lọc hiện tại.
                </div>
              ) : (
                <div className="p-3">
                  <table className="w-full border-collapse border border-[#CBD5E1] text-[12px] tabular-nums">
                    <thead>
                      <tr className="bg-[#F1F5F9] text-[11px] font-bold text-[#1E293B]">
                        <th
                          className={`border border-[#CBD5E1] bg-[#F1F5F9] px-2 py-2 text-center w-10 ${
                            exportingPng ? "" : "sticky left-0 z-20"
                          }`}
                        >
                          STT
                        </th>
                        <th
                          className={`border border-[#CBD5E1] bg-[#F1F5F9] px-3 py-2 text-left min-w-[180px] ${
                            exportingPng ? "" : "sticky left-10 z-20"
                          }`}
                        >
                          Họ tên
                        </th>
                        {matrix.exams.map((ex) => (
                          <th
                            key={ex.id}
                            title={`${ex.title} (Thang ${ex.totalMaxScore}đ)`}
                            className="border border-[#CBD5E1] px-2 py-2 text-center min-w-[44px] font-bold"
                          >
                            {ex.shortLabel}
                            {!ex.isPublished ? "*" : ""}
                          </th>
                        ))}
                        <th className="border border-[#CBD5E1] px-2.5 py-2 text-center whitespace-nowrap">
                          Số đề đã làm
                        </th>
                        <th className="border border-[#CBD5E1] px-2.5 py-2 text-center whitespace-nowrap">
                          Tổng lượt làm
                        </th>
                        <th className="border border-[#CBD5E1] px-2.5 py-2 text-center whitespace-nowrap">
                          Điểm TB
                        </th>
                        <th className="border border-[#CBD5E1] px-2.5 py-2 text-center whitespace-nowrap">
                          Làm gần nhất
                        </th>
                      </tr>
                    </thead>

                    <tbody>
                      {matrix.groups.map((grp) => (
                        <GroupRowsBlock
                          key={grp.id}
                          group={grp}
                          exams={matrix.exams}
                          cellMode={cellMode}
                          maskNames={maskNames}
                          exportingPng={exportingPng}
                        />
                      ))}

                      {/* Yellow Bottom Summary Row */}
                      <tr className="bg-[#FEF9C3] font-bold text-[#18181B]">
                        <td
                          colSpan={2}
                          className={`border border-[#CBD5E1] bg-[#FEF9C3] px-3 py-2 text-left ${
                            exportingPng ? "" : "sticky left-0 z-10"
                          }`}
                        >
                          Số con / HS đã làm
                        </td>
                        {matrix.exams.map((ex) => (
                          <td
                            key={`sum-${ex.id}`}
                            className="border border-[#CBD5E1] px-2 py-2 text-center"
                          >
                            {matrix.completedCountByExam[ex.id] ?? 0}
                          </td>
                        ))}
                        <td className="border border-[#CBD5E1] px-2 py-2 text-center">
                          {matrix.summary.totalCompletedSubmissions}
                        </td>
                        <td className="border border-[#CBD5E1] px-2 py-2 text-center">
                          {matrix.summary.totalAttemptSubmissions}
                        </td>
                        <td className="border border-[#CBD5E1] px-2 py-2 text-center">
                          –
                        </td>
                        <td className="border border-[#CBD5E1] px-2 py-2 text-center">
                          –
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              )}

              {/* Branded Footer & Heatmap Legend */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E2E8F0] bg-[#F8FAFC] px-5 py-3 text-[11px] text-[#475569]">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="inline-flex items-center gap-1">
                    <span className="inline-block h-2.5 w-2.5 rounded-xs border border-[#86EFAC] bg-[#DCFCE7]" />
                    <strong>Ô xanh:</strong> 9–10
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="inline-block h-2.5 w-2.5 rounded-xs border border-[#FDE047] bg-[#FEF9C3]" />
                    <strong>Vàng:</strong> 5–8,5
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="inline-block h-2.5 w-2.5 rounded-xs border border-[#FDBA74] bg-[#FED7AA]" />
                    <strong>Cam:</strong> dưới 5
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="inline-block h-2.5 w-2.5 rounded-xs border border-[#93C5FD] bg-[#DBEAFE]" />
                    <strong>Xanh lam*:</strong> chờ chấm TL
                  </span>
                  <span>
                    · Điểm là điểm <strong>CAO NHẤT</strong> con đạt ở đề đó
                    {matrix.summary.zeroAttemptStudentCount > 0
                      ? ` · ${matrix.summary.zeroAttemptStudentCount} bạn chưa làm đề nào (ô hồng).`
                      : "."}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-3 font-medium text-[#0F172A]">
                  <span style={{ color: accentColor }}>
                    {matrix.brand.brandName} · {matrix.brand.teacherName}
                  </span>
                  {contactPhone && (
                    <span className="inline-flex items-center gap-1 text-[#475569]">
                      <Phone className="h-3 w-3" />
                      {contactPhone}
                    </span>
                  )}
                  {matrix.brand.addressText && (
                    <span className="inline-flex items-center gap-1 text-[#475569]">
                      <MapPin className="h-3 w-3" />
                      {matrix.brand.addressText}
                    </span>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Screen-only Exam Title Legend */}
          {examColCount > 0 && (
            <div className="wdh-card p-4">
              <button
                type="button"
                onClick={() => setShowExamLegend((prev) => !prev)}
                className="flex min-h-[44px] w-full items-center justify-between text-left text-xs font-semibold text-[#18181B] sm:min-h-[36px]"
              >
                <span>
                  Chú thích mã đề trên cột ({examColCount} đề trong phạm vi hiện tại)
                </span>
                {showExamLegend ? (
                  <ChevronUp className="h-4 w-4 text-[#52525B]" />
                ) : (
                  <ChevronDown className="h-4 w-4 text-[#52525B]" />
                )}
              </button>
              {showExamLegend && (
                <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {matrix.exams.map((ex) => (
                    <div
                      key={`legend-${ex.id}`}
                      className="flex items-start gap-2 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 text-xs"
                    >
                      <span
                        className="shrink-0 rounded px-1.5 py-0.5 font-mono text-[11px] font-bold text-white"
                        style={{ backgroundColor: accentColor }}
                      >
                        {ex.shortLabel}
                      </span>
                      <div className="min-w-0">
                        <p className="font-medium text-[#18181B]">{ex.title}</p>
                        <p className="text-xs text-[#52525B]">
                          Thang {ex.totalMaxScore}đ ·{" "}
                          {matrix.completedCountByExam[ex.id] ?? 0} HS đã làm
                          {!ex.isPublished ? " · (Bản nháp)" : ""}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function GroupRowsBlock({
  group,
  exams,
  cellMode,
  maskNames,
  exportingPng,
}: {
  group: ExamProgressMatrixDto["groups"][number];
  exams: ExamProgressMatrixDto["exams"];
  cellMode: CellDisplayMode;
  maskNames: boolean;
  exportingPng: boolean;
}) {
  const totalCols = 2 + exams.length + 4;
  return (
    <>
      <tr
        className={
          group.isUnmatchedGroup
            ? "bg-[#FFFBEB] font-bold text-[#92400E]"
            : "bg-[#EFF6FF] font-bold text-[#1E3A8A]"
        }
      >
        <td
          colSpan={totalCols}
          className="border border-[#CBD5E1] px-3 py-1.5 text-left"
        >
          {group.name}
          {group.scheduleText ? ` (${group.scheduleText})` : ""} ·{" "}
          {group.studentCount} bạn
        </td>
      </tr>

      {group.rows.map((stu) => {
        const displayName = maskNames
          ? maskStudentName(stu.fullName)
          : stu.fullName;

        if (!stu.hasAnyAttempt) {
          return (
            <tr key={`${group.id}-${stu.studentId}`} className="bg-white">
              <td
                className={`border border-[#CBD5E1] bg-white px-2 py-1.5 text-center text-[#52525B] ${
                  exportingPng ? "" : "sticky left-0 z-10"
                }`}
              >
                {stu.stt}
              </td>
              <td
                className={`border border-[#CBD5E1] bg-white px-3 py-1.5 text-left font-medium text-[#18181B] whitespace-nowrap ${
                  exportingPng ? "" : "sticky left-10 z-10"
                }`}
              >
                {displayName}
              </td>
              {exams.length > 0 && (
                <td
                  colSpan={exams.length}
                  className="border border-[#CBD5E1] bg-[#FEE2E2] px-3 py-1.5 text-center text-[11px] font-bold tracking-wide text-[#B91C1C]"
                >
                  CHƯA LÀM ĐỀ NÀO
                </td>
              )}
              <td className="border border-[#CBD5E1] bg-[#FEE2E2] px-2 py-1.5 text-center font-bold text-[#B91C1C]">
                0
              </td>
              <td className="border border-[#CBD5E1] bg-[#FEE2E2] px-2 py-1.5 text-center font-bold text-[#B91C1C]">
                0
              </td>
              <td className="border border-[#CBD5E1] px-2 py-1.5 text-center text-[#52525B]">
                –
              </td>
              <td className="border border-[#CBD5E1] px-2 py-1.5 text-center text-[#52525B]">
                {formatShortDayMonthVn(stu.latestSubmittedAt)}
              </td>
            </tr>
          );
        }

        return (
          <tr
            key={`${group.id}-${stu.studentId}`}
            className="bg-white hover:bg-[#F8FAFC]"
          >
            <td
              className={`border border-[#CBD5E1] bg-white px-2 py-1.5 text-center text-[#52525B] ${
                exportingPng ? "" : "sticky left-0 z-10"
              }`}
            >
              {stu.stt}
            </td>
            <td
              className={`border border-[#CBD5E1] bg-white px-3 py-1.5 text-left font-medium text-[#18181B] whitespace-nowrap ${
                exportingPng ? "" : "sticky left-10 z-10"
              }`}
            >
              {displayName}
            </td>

            {exams.map((ex) => {
              const cell = stu.cells[ex.id];
              if (!cell || cell.attemptCount === 0) {
                return (
                  <td
                    key={`${stu.studentId}-${ex.id}`}
                    className="border border-[#CBD5E1] bg-white px-1.5 py-1.5 text-center text-[#52525B]"
                  />
                );
              }

              const scoreLabel = `${formatMatrixScoreVi(cell.bestNormalized10)}${
                cell.hasWaitingEssay ? "*" : ""
              }`;
              const displayCellText =
                cellMode === "ATTEMPT_COUNT"
                  ? `×${cell.attemptCount}`
                  : cellMode === "SCORE_AND_COUNT"
                    ? `${scoreLabel} · ×${cell.attemptCount}`
                    : scoreLabel;

              const tooltip = `${ex.title}: ${
                cell.hasWaitingEssay
                  ? `${scoreLabel} (chờ chấm tự luận)`
                  : `${scoreLabel}/10`
              } · ${cell.attemptCount} lượt làm · gần nhất ${formatShortDayMonthVn(
                cell.latestSubmittedAt
              )}`;

              return (
                <td
                  key={`${stu.studentId}-${ex.id}`}
                  title={tooltip}
                  className={`border border-[#CBD5E1] px-1.5 py-1.5 text-center whitespace-nowrap ${
                    CELL_TIER_CLASSES[cell.tier]
                  }`}
                >
                  {displayCellText}
                </td>
              );
            })}

            <td className="border border-[#CBD5E1] px-2 py-1.5 text-center font-semibold text-[#18181B]">
              {stu.completedExamCount}
            </td>
            <td className="border border-[#CBD5E1] px-2 py-1.5 text-center font-semibold text-[#1D4ED8]">
              {stu.totalAttemptCount}
            </td>
            <td className="border border-[#CBD5E1] px-2 py-1.5 text-center font-bold text-[#0F172A]">
              {formatMatrixScoreVi(stu.averageScore10, { fixedOneDecimal: true })}
            </td>
            <td className="border border-[#CBD5E1] px-2 py-1.5 text-center text-[#475569]">
              {formatShortDayMonthVn(stu.latestSubmittedAt)}
            </td>
          </tr>
        );
      })}
    </>
  );
}
