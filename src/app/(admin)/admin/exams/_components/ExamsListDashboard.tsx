"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import type { ExamMode } from "@prisma/client";
import {
  ArrowRight,
  ClipboardCheck,
  Clock,
  Copy,
  FileCheck2,
  Loader2,
  Plus,
  Search,
  Sparkles,
  Trash2,
} from "lucide-react";
import { Select } from "@/components/ui/Select";
import {
  BADGE_CLASSES,
  EXAM_MODE_LABELS,
  type ExamSummaryDto,
  extractApiError,
  formatViDateTime,
} from "@/app/(admin)/admin/exams/_components/types";

interface CourseFilterOption {
  id: string;
  title: string;
}

interface ExamsListDashboardProps {
  initialExams: ExamSummaryDto[];
  courses: CourseFilterOption[];
}

export function ExamsListDashboard({
  initialExams,
  courses,
}: ExamsListDashboardProps) {
  const [exams, setExams] = useState<ExamSummaryDto[]>(initialExams);
  const [searchQuery, setSearchQuery] = useState("");
  const [courseFilter, setCourseFilter] = useState<string>("ALL");
  const [modeFilter, setModeFilter] = useState<"ALL" | ExamMode>("ALL");
  const [trialFilter, setTrialFilter] = useState<
    "ALL" | "TRIAL_ONLY" | "COURSE_ONLY"
  >("ALL");

  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [cloningId, setCloningId] = useState<string | null>(null);
  const [clonedExamLink, setClonedExamLink] = useState<{
    id: string;
    title: string;
  } | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [feedbackMessage, setFeedbackMessage] = useState<string | null>(null);

  const stats = useMemo(() => {
    let publishedCount = 0;
    let publicTrialCount = 0;
    let timedCount = 0;
    for (const exam of exams) {
      if (exam.isPublished) publishedCount += 1;
      if (exam.isPublicTrial) publicTrialCount += 1;
      if (exam.mode === "TIMED_EXAM") timedCount += 1;
    }
    return {
      total: exams.length,
      published: publishedCount,
      publicTrial: publicTrialCount,
      timed: timedCount,
    };
  }, [exams]);

  const filteredExams = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return exams.filter((exam) => {
      if (q && !exam.title.toLowerCase().includes(q)) {
        return false;
      }
      if (courseFilter === "INDEPENDENT") {
        if (exam.courseId !== null) return false;
      } else if (courseFilter !== "ALL") {
        if (exam.courseId !== courseFilter) return false;
      }
      if (modeFilter !== "ALL" && exam.mode !== modeFilter) {
        return false;
      }
      if (trialFilter === "TRIAL_ONLY" && !exam.isPublicTrial) {
        return false;
      }
      if (trialFilter === "COURSE_ONLY" && exam.isPublicTrial) {
        return false;
      }
      return true;
    });
  }, [exams, searchQuery, courseFilter, modeFilter, trialFilter]);

  const hasActiveFilters =
    searchQuery.trim() !== "" ||
    courseFilter !== "ALL" ||
    modeFilter !== "ALL" ||
    trialFilter !== "ALL";

  function clearFilters() {
    setSearchQuery("");
    setCourseFilter("ALL");
    setModeFilter("ALL");
    setTrialFilter("ALL");
  }

  async function handleCloneExam(exam: ExamSummaryDto) {
    if (cloningId !== null || deletingId !== null) return;
    setErrorMessage(null);
    setFeedbackMessage(null);
    setClonedExamLink(null);
    setCloningId(exam.id);

    try {
      const res = await fetch(`/api/admin/exams/${exam.id}/clone`, {
        method: "POST",
      });
      if (!res.ok) {
        setErrorMessage(
          await extractApiError(
            res,
            `Không thể nhân bản đề "${exam.title}". Vui lòng thử lại.`
          )
        );
        return;
      }
      const data = (await res.json()) as { exam: ExamSummaryDto };
      setExams((prev) => [data.exam, ...prev]);
      setClonedExamLink({ id: data.exam.id, title: data.exam.title });
      setFeedbackMessage(`Đã nhân bản đề thi "${data.exam.title}" (Bản nháp).`);
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Không thể kết nối máy chủ khi nhân bản đề thi."
      );
    } finally {
      setCloningId(null);
    }
  }

  async function handleDeleteExam(exam: ExamSummaryDto) {
    if (deletingId !== null || cloningId !== null) return;
    setErrorMessage(null);
    setFeedbackMessage(null);
    setClonedExamLink(null);
    setDeletingId(exam.id);

    try {
      const res = await fetch(`/api/admin/exams/${exam.id}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        setErrorMessage(
          await extractApiError(
            res,
            `Không thể xóa đề "${exam.title}". Vui lòng thử lại.`
          )
        );
        return;
      }
      setExams((prev) => prev.filter((item) => item.id !== exam.id));
      setConfirmDeleteId(null);
      setFeedbackMessage(`Đã xóa đề thi "${exam.title}".`);
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Không thể kết nối máy chủ khi xóa đề thi."
      );
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-[-0.02em] text-[#0F172A]">
            Ngân hàng đề &amp; Chấm bài
          </h1>
          <p className="mt-1 text-sm text-[#475569]">
            Quản lý đề thi PDF/ảnh, đáp án chuẩn GDPT 2018, lịch theo ca và đề thi thử Freemium.
          </p>
        </div>

        <Link
          href="/admin/exams/new"
          className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-[#1D4ED8] px-4 py-2 text-sm font-semibold text-white shadow-xs transition-colors duration-150 hover:bg-[#1E40AF] sm:min-h-[40px]"
        >
          <Plus className="h-4 w-4" />
          <span>Tạo đề thi mới</span>
        </Link>
      </div>

      <section
        aria-label="Thống kê ngân hàng đề"
        className="wdh-card grid grid-cols-2 divide-x divide-y divide-[#E2E8F0] overflow-hidden sm:grid-cols-4 sm:divide-y-0"
      >
        <div className="px-4 py-3.5">
          <p className="text-xs font-medium text-[#475569]">Tổng số đề</p>
          <p className="mt-1 font-sans text-2xl font-bold text-[#0F172A] tabular-nums">
            {stats.total}
          </p>
        </div>
        <div className="px-4 py-3.5">
          <p className="text-xs font-medium text-[#475569]">Đã phát hành</p>
          <p className="mt-1 font-sans text-2xl font-bold text-[#047857] tabular-nums">
            {stats.published}
          </p>
        </div>
        <div className="px-4 py-3.5">
          <p className="text-xs font-medium text-[#475569]">Thi thử công khai</p>
          <p className="mt-1 font-sans text-2xl font-bold text-[#1D4ED8] tabular-nums">
            {stats.publicTrial}
          </p>
        </div>
        <div className="px-4 py-3.5">
          <p className="text-xs font-medium text-[#475569]">Kiểm tra có giờ</p>
          <p className="mt-1 font-sans text-2xl font-bold text-[#B45309] tabular-nums">
            {stats.timed}
          </p>
        </div>
      </section>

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
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#A7F3D0] bg-[#ECFDF5] px-3.5 py-2.5 text-sm text-[#047857]"
        >
          <span>{feedbackMessage}</span>
          {clonedExamLink && (
            <Link
              href={`/admin/exams/${clonedExamLink.id}`}
              className="inline-flex min-h-[44px] items-center gap-1 rounded-md border border-[#A7F3D0] bg-white px-2.5 py-1 text-xs font-semibold text-[#047857] hover:bg-[#F8FAFC] sm:min-h-[36px]"
            >
              <span>Mở bản sao</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          )}
        </div>
      )}

      <section
        aria-label="Bộ lọc đề thi"
        className="wdh-card space-y-3 p-4"
      >
        <div className="grid min-w-0 gap-3 sm:grid-cols-2 xl:grid-cols-[minmax(220px,1.4fr)_1fr_1fr_1fr]">
          <div className="relative min-w-0">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#52525B]" />
            <label htmlFor="exam-search" className="sr-only">
              Tìm đề thi theo tiêu đề
            </label>
            <input
              id="exam-search"
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Tìm theo tên đề thi..."
              className="w-full min-h-[44px] sm:min-h-[40px] rounded-lg border border-[#D5DDE8] bg-white pl-9 pr-3 py-2 text-sm text-[#18181B] placeholder:text-[#52525B]"
            />
          </div>

          <div className="min-w-0">
            <label htmlFor="exam-filter-course" className="sr-only">
              Lọc theo khóa học
            </label>
            <Select
              id="exam-filter-course"
              value={courseFilter}
              onChange={(e) => setCourseFilter(e.target.value)}
              className="w-full min-h-[44px] sm:min-h-[40px] min-w-0 rounded-lg border border-[#D5DDE8] bg-white px-3 py-2 text-sm text-[#18181B]"
            >
              <option value="ALL">Tất cả khóa học</option>
              <option value="INDEPENDENT">Đề thi thử độc lập</option>
              {courses.map((course) => (
                <option key={course.id} value={course.id}>
                  {course.title}
                </option>
              ))}
            </Select>
          </div>

          <div className="min-w-0">
            <label htmlFor="exam-filter-mode" className="sr-only">
              Lọc theo chế độ thi
            </label>
            <Select
              id="exam-filter-mode"
              value={modeFilter}
              onChange={(e) =>
                setModeFilter(e.target.value as "ALL" | ExamMode)
              }
              className="w-full min-h-[44px] sm:min-h-[40px] min-w-0 rounded-lg border border-[#D5DDE8] bg-white px-3 py-2 text-sm text-[#18181B]"
            >
              <option value="ALL">Mọi chế độ thi</option>
              <option value="PRACTICE">Luyện tập</option>
              <option value="TIMED_EXAM">Kiểm tra có giờ</option>
            </Select>
          </div>

          <div className="min-w-0">
            <label htmlFor="exam-filter-trial" className="sr-only">
              Lọc theo phạm vi thi thử công khai
            </label>
            <Select
              id="exam-filter-trial"
              value={trialFilter}
              onChange={(e) =>
                setTrialFilter(
                  e.target.value as "ALL" | "TRIAL_ONLY" | "COURSE_ONLY"
                )
              }
              className="w-full min-h-[44px] sm:min-h-[40px] min-w-0 rounded-lg border border-[#D5DDE8] bg-white px-3 py-2 text-sm text-[#18181B]"
            >
              <option value="ALL">Mọi phạm vi truy cập</option>
              <option value="TRIAL_ONLY">Chỉ đề thi thử Freemium</option>
              <option value="COURSE_ONLY">Chỉ đề nội bộ khóa học</option>
            </Select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#52525B]">
          <p className="tabular-nums">
            Hiển thị {filteredExams.length} trên {exams.length} đề thi
          </p>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={clearFilters}
              className="min-h-[44px] sm:min-h-[32px] cursor-pointer font-medium text-[#1D4ED8] hover:text-[#1E40AF]"
            >
              Xóa bộ lọc
            </button>
          )}
        </div>
      </section>

      {filteredExams.length === 0 ? (
        <div className="rounded-xl border border-[#D5DDE8] bg-white px-6 py-12 text-center">
          <FileCheck2 className="mx-auto h-8 w-8 text-[#52525B]" />
          <p className="mt-3 text-sm font-medium text-[#18181B]">
            {exams.length === 0
              ? "Bạn chưa tạo đề thi nào."
              : "Không tìm thấy đề thi phù hợp với bộ lọc hiện tại."}
          </p>
          <p className="mt-1 text-sm text-[#52525B]">
            {exams.length === 0
              ? "Tải lên PDF đề gốc và dán đáp án nhanh 3 phần để sẵn sàng cho học sinh làm bài."
              : "Thử thay đổi từ khóa tìm kiếm hoặc xóa bộ lọc đang chọn."}
          </p>
          {exams.length === 0 ? (
            <Link
              href="/admin/exams/new"
              className="mt-4 inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-[#1D4ED8] px-4 py-2 text-sm font-medium text-white transition-colors duration-150 hover:bg-[#1E40AF]"
            >
              <Plus className="h-4 w-4" />
              <span>Tạo đề thi đầu tiên</span>
            </Link>
          ) : (
            <button
              type="button"
              onClick={clearFilters}
              className="mt-4 inline-flex min-h-[44px] cursor-pointer items-center rounded-lg border border-[#D5DDE8] bg-white px-4 py-2 text-sm font-medium text-[#18181B] hover:bg-[#F1F5F9]"
            >
              Đặt lại bộ lọc
            </button>
          )}
        </div>
      ) : (
        <div className="wdh-card divide-y divide-[#E2E8F0] overflow-hidden">
          {filteredExams.map((exam) => {
            const isDeleting = deletingId === exam.id;
            const isConfirming = confirmDeleteId === exam.id;

            return (
              <div
                key={exam.id}
                className="flex flex-col gap-3.5 px-5 py-4 transition-colors duration-150 hover:bg-[#F8FAFC]"
              >
                <div className="min-w-0 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      href={`/admin/exams/${exam.id}`}
                      className="text-base font-semibold tracking-[-0.01em] text-[#18181B] hover:text-[#1D4ED8]"
                    >
                      {exam.title}
                    </Link>

                    <span
                      className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium ${
                        exam.isPublished
                          ? BADGE_CLASSES.active
                          : BADGE_CLASSES.draft
                      }`}
                    >
                      {exam.isPublished ? "Đã phát hành" : "Bản nháp"}
                    </span>

                    <span
                      className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium ${
                        exam.mode === "TIMED_EXAM"
                          ? BADGE_CLASSES.pending
                          : BADGE_CLASSES.accent
                      }`}
                    >
                      {EXAM_MODE_LABELS[exam.mode]}
                    </span>

                    {exam.isPublicTrial && (
                      <span
                        className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-medium ${BADGE_CLASSES.accent}`}
                      >
                        <Sparkles className="h-3 w-3" />
                        <span>Thi thử Freemium</span>
                      </span>
                    )}

                    {!exam.isPublicTrial && exam.isFreePreview && (
                      <span
                        className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium ${BADGE_CLASSES.active}`}
                      >
                        Học thử miễn phí
                      </span>
                    )}
                  </div>

                  <p className="text-xs text-[#52525B]">
                    {exam.course ? (
                      <>
                        <span className="font-medium text-[#18181B]">
                          {exam.course.title}
                        </span>
                        {exam.lesson && (
                          <span> · {exam.lesson.title}</span>
                        )}
                      </>
                    ) : (
                      <span>Đề độc lập (không gắn khóa học)</span>
                    )}
                  </p>

                  <div className="tabular-nums flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#52525B]">
                    <span className="font-medium text-[#18181B]">
                      {exam.totalMaxScore} điểm
                    </span>
                    <span>
                      P1: {exam.questionCounts.part1} · P2:{" "}
                      {exam.questionCounts.part2} · P3:{" "}
                      {exam.questionCounts.part3} · P4:{" "}
                      {exam.questionCounts.part4}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Clock className="h-3.5 w-3.5" />
                      {exam.durationMinutes} phút
                    </span>
                    {exam.overrideCount > 0 && (
                      <span>{exam.overrideCount} ca lịch riêng</span>
                    )}
                    <span>{exam.attemptCount} lượt làm</span>
                  </div>

                  {(exam.openAt || exam.closeAt) && (
                    <p className="tabular-nums text-xs text-[#52525B]">
                      {exam.openAt
                        ? `Mở: ${formatViDateTime(exam.openAt)}`
                        : "Mở ngay"}
                      {" · "}
                      {exam.closeAt
                        ? `Đóng: ${formatViDateTime(exam.closeAt)}`
                        : "Không giới hạn đóng"}
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#D5DDE8]/70 pt-3">
                  <div className="flex flex-wrap items-center gap-2">
                  <Link
                    href={`/admin/exams/${exam.id}/grading`}
                    className={`inline-flex min-h-[44px] items-center gap-1.5 whitespace-nowrap rounded-lg border px-3.5 py-1.5 text-xs font-semibold transition-colors duration-150 sm:min-h-[36px] ${
                      exam.waitingEssayCount > 0
                        ? "border-[#1D4ED8] bg-[#1D4ED8] text-white shadow-xs hover:bg-[#1E40AF]"
                        : "border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8] hover:bg-[#DBEAFE]"
                    }`}
                  >
                    <ClipboardCheck className="h-3.5 w-3.5 shrink-0" />
                    <span>{exam.hasPart4 ? "Chấm bài" : "Xem bài & Nhận xét"}</span>
                    {exam.waitingEssayCount > 0 && (
                      <span className="rounded-full bg-white/20 px-1.5 py-0.5 font-sans text-[11px] font-bold text-white tabular-nums">
                        {exam.waitingEssayCount} chờ
                      </span>
                    )}
                  </Link>

                  <Link
                    href={`/admin/exams/${exam.id}`}
                    className="inline-flex min-h-[44px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-medium text-[#0F172A] transition-colors duration-150 hover:border-[#94A3B8] hover:bg-[#F8FAFC] sm:min-h-[36px]"
                  >
                    <span>Mở trình biên tập</span>
                    <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[#475569]" />
                  </Link>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={cloningId !== null || deletingId !== null}
                    onClick={() => void handleCloneExam(exam)}
                    aria-label={`Nhân bản đề ${exam.title}`}
                    className="inline-flex min-h-[44px] sm:min-h-[36px] cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#D5DDE8] bg-white px-2.5 py-1.5 text-xs font-medium text-[#18181B] transition-colors duration-150 hover:bg-[#F1F5F9] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {cloningId === exam.id ? (
                      <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                    ) : (
                      <Copy className="h-3.5 w-3.5 shrink-0 text-[#52525B]" />
                    )}
                    <span>Nhân bản</span>
                  </button>

                  {isConfirming ? (
                    <div className="inline-flex flex-wrap items-center gap-2 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-2.5 py-1">
                      <span className="text-xs font-medium text-[#B91C1C]">
                        {exam.attemptCount > 0
                          ? `Xóa đề & ${exam.attemptCount} bài làm?`
                          : "Xóa đề này?"}
                      </span>
                      <button
                        type="button"
                        disabled={deletingId !== null}
                        onClick={() => handleDeleteExam(exam)}
                        className="inline-flex min-h-[44px] sm:min-h-[32px] cursor-pointer items-center gap-1 whitespace-nowrap rounded bg-[#B91C1C] px-2.5 py-1 text-xs font-medium text-white disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        {isDeleting && (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        )}
                        <span>Xác nhận</span>
                      </button>
                      <button
                        type="button"
                        disabled={deletingId !== null}
                        onClick={() => setConfirmDeleteId(null)}
                        className="min-h-[44px] sm:min-h-[32px] cursor-pointer whitespace-nowrap px-2 py-1 text-xs font-medium text-[#52525B] disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        Hủy
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={deletingId !== null}
                      onClick={() => {
                        setErrorMessage(null);
                        setConfirmDeleteId(exam.id);
                      }}
                      aria-label={`Xóa đề ${exam.title}`}
                      className="inline-flex min-h-[44px] sm:min-h-[36px] cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg border border-[#D5DDE8] bg-white px-2.5 py-1.5 text-xs font-medium text-[#B91C1C] transition-colors duration-150 hover:bg-[#FEF2F2] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <Trash2 className="h-3.5 w-3.5 shrink-0" />
                      <span>Xóa</span>
                    </button>
                  )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
