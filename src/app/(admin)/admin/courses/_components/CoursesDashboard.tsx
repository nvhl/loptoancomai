"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  BookOpen,
  Check,
  Copy,
  Loader2,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import {
  BADGE_CLASSES,
  type CourseSummaryDto,
  extractApiError,
} from "@/app/(admin)/admin/courses/_components/types";

interface CoursesDashboardProps {
  initialCourses: CourseSummaryDto[];
}

export function CoursesDashboard({ initialCourses }: CoursesDashboardProps) {
  const [courses, setCourses] = useState<CourseSummaryDto[]>(initialCourses);
  const [searchQuery, setSearchQuery] = useState("");
  const [showCreateForm, setShowCreateForm] = useState(false);

  const [title, setTitle] = useState("");
  const [gradeLevel, setGradeLevel] = useState("");
  const [description, setDescription] = useState("");
  const [defaultClassName, setDefaultClassName] = useState("");
  const [defaultJoinCode, setDefaultJoinCode] = useState("");
  const [autoApproveJoin, setAutoApproveJoin] = useState(false);
  const [isPublished, setIsPublished] = useState(true);

  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [feedbackMessage, setFeedbackMessage] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [confirmDeleteCourseId, setConfirmDeleteCourseId] = useState<
    string | null
  >(null);
  const [deletingCourseId, setDeletingCourseId] = useState<string | null>(null);

  const filteredCourses = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return courses;
    return courses.filter(
      (course) =>
        course.title.toLowerCase().includes(q) ||
        (course.gradeLevel ?? "").toLowerCase().includes(q) ||
        course.classGroups.some(
          (group) =>
            group.name.toLowerCase().includes(q) ||
            group.joinCode.toLowerCase().includes(q)
        )
    );
  }, [courses, searchQuery]);

  async function refreshCourses() {
    const res = await fetch("/api/admin/courses", { cache: "no-store" });
    if (!res.ok) {
      throw new Error(
        await extractApiError(res, "Không thể tải lại danh sách khóa học.")
      );
    }
    const data = (await res.json()) as { courses: CourseSummaryDto[] };
    setCourses(data.courses);
  }

  async function handleCreateCourse(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);
    setSubmitting(true);

    try {
      const res = await fetch("/api/admin/courses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title,
          gradeLevel: gradeLevel.trim() || null,
          description: description.trim() || null,
          defaultClassName: defaultClassName.trim() || undefined,
          defaultJoinCode: defaultJoinCode.trim() || undefined,
          autoApproveJoin,
          isPublished,
        }),
      });

      if (!res.ok) {
        setErrorMessage(
          await extractApiError(res, "Không thể tạo khóa học mới.")
        );
        return;
      }

      await refreshCourses();
      setTitle("");
      setGradeLevel("");
      setDescription("");
      setDefaultClassName("");
      setDefaultJoinCode("");
      setAutoApproveJoin(false);
      setIsPublished(true);
      setShowCreateForm(false);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Đã xảy ra lỗi khi tạo khóa học."
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCopyCode(joinCode: string) {
    try {
      await navigator.clipboard.writeText(joinCode);
      setCopiedCode(joinCode);
      setTimeout(() => {
        setCopiedCode((current) => (current === joinCode ? null : current));
      }, 2000);
    } catch {
      setErrorMessage("Không thể sao chép mã lớp vào bộ nhớ tạm.");
    }
  }

  async function handleDeleteCourse(course: CourseSummaryDto) {
    if (deletingCourseId !== null) return;
    setErrorMessage(null);
    setFeedbackMessage(null);
    setDeletingCourseId(course.id);

    try {
      const res = await fetch(`/api/admin/courses/${course.id}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        setErrorMessage(
          await extractApiError(
            res,
            `Không thể xóa khóa học "${course.title}".`
          )
        );
        return;
      }
      setConfirmDeleteCourseId(null);
      await refreshCourses();
      setFeedbackMessage(`Đã xóa khóa học "${course.title}".`);
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Đã xảy ra lỗi khi xóa khóa học."
      );
    } finally {
      setDeletingCourseId(null);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-[-0.02em] text-[#18181B] sm:text-2xl">
            Khóa học và lớp học
          </h1>
          <p className="mt-1 text-sm text-[#52525B]">
            Quản lý khóa học, các ca học theo mã lớp riêng, danh sách học sinh và học liệu.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setErrorMessage(null);
            setShowCreateForm((prev) => !prev);
          }}
          className={`inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold shadow-xs transition-colors duration-150 sm:min-h-[40px] ${
            showCreateForm
              ? "border border-[#CBD5E1] bg-white text-[#0F172A] hover:bg-[#F8FAFC]"
              : "bg-[#1D4ED8] text-white hover:bg-[#1E40AF]"
          }`}
        >
          {showCreateForm ? (
            <X className="h-4 w-4 text-[#475569]" />
          ) : (
            <Plus className="h-4 w-4" />
          )}
          <span>{showCreateForm ? "Đóng biểu mẫu" : "Tạo khóa học"}</span>
        </button>
      </div>

      {showCreateForm && (
        <section
          aria-label="Tạo khóa học mới"
          className="wdh-card overflow-hidden"
        >
          <div className="wdh-panel-head px-5 py-3.5">
            <h2 className="text-sm font-bold text-[#0F172A]">
              Thông tin khóa học mới
            </h2>
            <p className="mt-0.5 text-xs text-[#475569]">
              Hệ thống sẽ tự động tạo kèm 1 lớp mặc định để bạn nhận học sinh ngay.
            </p>
          </div>
          <div className="p-5">

          {errorMessage && (
            <div
              role="alert"
              className="mt-4 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-sm text-[#B91C1C]"
            >
              {errorMessage}
            </div>
          )}

          <form onSubmit={handleCreateCourse} className="mt-4 space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="course-title"
                  className="block text-sm font-medium text-[#18181B]"
                >
                  Tên khóa học <span className="text-[#B91C1C]">*</span>
                </label>
                <input
                  id="course-title"
                  type="text"
                  required
                  minLength={2}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Ví dụ: Toán 12 Ôn thi THPT"
                  className="mt-1.5 w-full min-h-[44px] rounded-lg border border-[#D5DDE8] bg-white px-3 py-2 text-sm text-[#18181B] placeholder:text-[#52525B]"
                />
              </div>

              <div>
                <label
                  htmlFor="course-grade"
                  className="block text-sm font-medium text-[#18181B]"
                >
                  Khối lớp
                </label>
                <input
                  id="course-grade"
                  type="text"
                  value={gradeLevel}
                  onChange={(e) => setGradeLevel(e.target.value)}
                  placeholder="Ví dụ: Lớp 12"
                  className="mt-1.5 w-full min-h-[44px] rounded-lg border border-[#D5DDE8] bg-white px-3 py-2 text-sm text-[#18181B] placeholder:text-[#52525B]"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="course-description"
                className="block text-sm font-medium text-[#18181B]"
              >
                Mô tả ngắn
              </label>
              <textarea
                id="course-description"
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Mục tiêu khóa học hoặc lưu ý cho học sinh"
                className="mt-1.5 w-full rounded-lg border border-[#D5DDE8] bg-white px-3 py-2 text-sm text-[#18181B] placeholder:text-[#52525B]"
              />
            </div>

            <div className="grid gap-4 border-t border-[#D5DDE8] pt-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="default-class-name"
                  className="block text-sm font-medium text-[#18181B]"
                >
                  Tên lớp hoặc ca học đầu tiên
                </label>
                <input
                  id="default-class-name"
                  type="text"
                  value={defaultClassName}
                  onChange={(e) => setDefaultClassName(e.target.value)}
                  placeholder="Mặc định: Lớp mặc định"
                  className="mt-1.5 w-full min-h-[44px] rounded-lg border border-[#D5DDE8] bg-white px-3 py-2 text-sm text-[#18181B] placeholder:text-[#52525B]"
                />
              </div>

              <div>
                <label
                  htmlFor="default-join-code"
                  className="block text-sm font-medium text-[#18181B]"
                >
                  Mã tham gia lớp
                </label>
                <input
                  id="default-join-code"
                  type="text"
                  value={defaultJoinCode}
                  onChange={(e) => setDefaultJoinCode(e.target.value.toUpperCase())}
                  placeholder="Để trống để tự sinh (4–16 ký tự)"
                  className="mt-1.5 w-full min-h-[44px] rounded-lg border border-[#D5DDE8] bg-white px-3 py-2 font-mono text-sm uppercase text-[#18181B] placeholder:font-sans placeholder:normal-case placeholder:text-[#52525B]"
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-5">
              <label
                htmlFor="course-published"
                className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 text-sm text-[#18181B]"
              >
                <input
                  id="course-published"
                  type="checkbox"
                  checked={isPublished}
                  onChange={(e) => setIsPublished(e.target.checked)}
                  className="h-4 w-4 rounded border-[#D5DDE8] accent-[#1D4ED8]"
                />
                <span>Phát hành khóa học ngay</span>
              </label>

              <label
                htmlFor="default-auto-approve"
                className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 text-sm text-[#18181B]"
              >
                <input
                  id="default-auto-approve"
                  type="checkbox"
                  checked={autoApproveJoin}
                  onChange={(e) => setAutoApproveJoin(e.target.checked)}
                  className="h-4 w-4 rounded border-[#D5DDE8] accent-[#1D4ED8]"
                />
                <span>Tự động duyệt khi học sinh nhập mã lớp</span>
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-lg bg-[#1D4ED8] px-4 py-2 text-sm font-medium text-white transition-colors duration-150 hover:bg-[#1E40AF] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                <span>Lưu khóa học</span>
              </button>
              <button
                type="button"
                onClick={() => setShowCreateForm(false)}
                className="inline-flex min-h-[44px] cursor-pointer items-center rounded-lg border border-[#D5DDE8] bg-white px-4 py-2 text-sm font-medium text-[#18181B] transition-colors duration-150 hover:bg-[#F1F5F9]"
              >
                Hủy
              </button>
            </div>
          </form>
          </div>
        </section>
      )}

      {errorMessage && !showCreateForm && (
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
          className="rounded-lg border border-[#A7F3D0] bg-[#ECFDF5] px-3.5 py-2.5 text-sm text-[#047857]"
        >
          {feedbackMessage}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative w-full sm:max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#52525B]" />
          <label htmlFor="course-search" className="sr-only">
            Tìm khóa học hoặc mã lớp
          </label>
          <input
            id="course-search"
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Tìm tên khóa học hoặc mã lớp..."
            className="w-full min-h-[44px] sm:min-h-[40px] rounded-lg border border-[#D5DDE8] bg-white pl-9 pr-3 py-2 text-sm text-[#18181B] placeholder:text-[#52525B]"
          />
        </div>
        <p className="font-sans tabular-nums text-sm text-[#52525B]">
          Hiển thị {filteredCourses.length} trên {courses.length} khóa học
        </p>
      </div>

      {filteredCourses.length === 0 ? (
        <div className="rounded-xl border border-[#D5DDE8] bg-white px-6 py-12 text-center">
          <BookOpen className="mx-auto h-8 w-8 text-[#52525B]" />
          <p className="mt-3 text-sm font-medium text-[#18181B]">
            {courses.length === 0
              ? "Bạn chưa tạo khóa học nào."
              : "Không tìm thấy khóa học phù hợp với từ khóa tìm kiếm."}
          </p>
          <p className="mt-1 text-sm text-[#52525B]">
            {courses.length === 0
              ? "Nhấn nút Tạo khóa học để khởi tạo khóa học và mã lớp đầu tiên."
              : "Thử tìm bằng tên lớp học hoặc mã lớp khác."}
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {filteredCourses.map((course) => (
            <section
              key={course.id}
              className="wdh-card overflow-hidden"
            >
              <div className="flex flex-wrap items-start justify-between gap-3 px-5 py-4">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      href={`/admin/courses/${course.id}`}
                      className="inline-flex min-h-[44px] items-center text-base font-semibold tracking-[-0.01em] text-[#18181B] hover:text-[#1D4ED8] sm:min-h-0"
                    >
                      {course.title}
                    </Link>
                    <span
                      className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium ${
                        course.isPublished
                          ? BADGE_CLASSES.active
                          : BADGE_CLASSES.draft
                      }`}
                    >
                      {course.isPublished ? "Đã phát hành" : "Bản nháp"}
                    </span>
                    {course.gradeLevel && (
                      <span className="text-xs font-medium text-[#52525B]">
                        {course.gradeLevel}
                      </span>
                    )}
                    {course.pendingEnrollmentCount > 0 && (
                      <span
                        className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium tabular-nums ${BADGE_CLASSES.pending}`}
                      >
                        {course.pendingEnrollmentCount} chờ duyệt
                      </span>
                    )}
                  </div>

                  {course.description && (
                    <p className="max-w-[70ch] text-sm text-[#52525B]">
                      {course.description}
                    </p>
                  )}

                  <p className="tabular-nums text-xs text-[#52525B]">
                    {course.classGroupCount} lớp · {course.activeEnrollmentCount} học sinh đang học ·{" "}
                    {course.lessonCount} bài học
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Link
                    href={`/admin/courses/${course.id}`}
                    className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-lg border border-[#D5DDE8] bg-white px-3.5 py-2 text-sm font-medium text-[#18181B] transition-colors duration-150 hover:bg-[#F1F5F9]"
                  >
                    <span>Quản lý chi tiết</span>
                    <ArrowRight className="h-4 w-4 text-[#52525B]" />
                  </Link>

                  {confirmDeleteCourseId === course.id ? (
                    <div className="inline-flex items-center gap-2 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-2.5 py-1">
                      <span className="text-xs font-medium text-[#B91C1C]">
                        Xóa khóa học?
                      </span>
                      <button
                        type="button"
                        disabled={deletingCourseId !== null}
                        onClick={() => void handleDeleteCourse(course)}
                        className="inline-flex min-h-[44px] sm:min-h-[34px] cursor-pointer items-center gap-1 rounded bg-[#B91C1C] px-2.5 py-1 text-xs font-medium text-white disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        {deletingCourseId === course.id && (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        )}
                        <span>Xác nhận</span>
                      </button>
                      <button
                        type="button"
                        disabled={deletingCourseId !== null}
                        onClick={() => setConfirmDeleteCourseId(null)}
                        className="min-h-[44px] sm:min-h-[34px] cursor-pointer px-2 py-1 text-xs font-medium text-[#52525B] disabled:opacity-60"
                      >
                        Hủy
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={deletingCourseId !== null}
                      onClick={() => {
                        setErrorMessage(null);
                        setFeedbackMessage(null);
                        setConfirmDeleteCourseId(course.id);
                      }}
                      aria-label={`Xóa khóa học ${course.title}`}
                      className="inline-flex min-h-[44px] shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-[#D5DDE8] bg-white px-3 py-2 text-sm font-medium text-[#B91C1C] transition-colors duration-150 hover:bg-[#FEF2F2] disabled:opacity-60"
                    >
                      <Trash2 className="h-4 w-4" />
                      <span>Xóa</span>
                    </button>
                  )}
                </div>
              </div>

              <div className="divide-y divide-[#E2E8F0] border-t border-[#E2E8F0] bg-[#F8FAFC]">
                {course.classGroups.map((group) => {
                  const isCopied = copiedCode === group.joinCode;
                  return (
                    <div
                      key={group.id}
                      className="flex flex-wrap items-center justify-between gap-3 px-5 py-3"
                    >
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span className="text-sm font-medium text-[#18181B]">
                          {group.name}
                        </span>
                        <span className="font-mono tabular-nums rounded border border-[#D5DDE8] bg-white px-2 py-0.5 text-xs font-semibold text-[#18181B]">
                          {group.joinCode}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleCopyCode(group.joinCode)}
                          aria-label={`Sao chép mã lớp ${group.joinCode}`}
                          className="inline-flex min-h-[44px] sm:min-h-[36px] cursor-pointer items-center gap-1.5 rounded-md border border-[#D5DDE8] bg-white px-2.5 py-1 text-xs font-medium text-[#18181B] transition-colors duration-150 hover:bg-[#F1F5F9]"
                        >
                          {isCopied ? (
                            <>
                              <Check className="h-3.5 w-3.5 text-[#047857]" />
                              <span className="text-[#047857]">Đã sao chép</span>
                            </>
                          ) : (
                            <>
                              <Copy className="h-3.5 w-3.5 text-[#52525B]" />
                              <span>Sao chép mã</span>
                            </>
                          )}
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center gap-3 text-xs text-[#52525B] tabular-nums">
                        <span>
                          {group.autoApproveJoin ? "Vào thẳng" : "Cần duyệt"}
                        </span>
                        {!group.isActive && (
                          <span
                            className={`rounded border px-1.5 py-0.5 font-medium ${BADGE_CLASSES.suspended}`}
                          >
                            Tạm đóng
                          </span>
                        )}
                        <span>{group.activeCount} đang học</span>
                        {group.pendingCount > 0 && (
                          <span className="font-medium text-[#B45309]">
                            {group.pendingCount} chờ duyệt
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
