"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowLeft, Loader2, Pencil } from "lucide-react";
import {
  BADGE_CLASSES,
  type CourseDetailDto,
  extractApiError,
} from "@/app/(admin)/admin/courses/_components/types";
import { ClassRosterPanel } from "@/app/(admin)/admin/courses/[courseId]/_components/ClassRosterPanel";
import { CurriculumTreePanel } from "@/app/(admin)/admin/courses/[courseId]/_components/CurriculumTreePanel";

interface CourseDetailManagerProps {
  initialCourse: CourseDetailDto;
}

type ActiveTab = "roster" | "curriculum";

export function CourseDetailManager({ initialCourse }: CourseDetailManagerProps) {
  const [course, setCourse] = useState<CourseDetailDto>(initialCourse);
  const [activeTab, setActiveTab] = useState<ActiveTab>("roster");

  const [editingCourse, setEditingCourse] = useState(false);
  const [editTitle, setEditTitle] = useState(initialCourse.title);
  const [editGrade, setEditGrade] = useState(initialCourse.gradeLevel ?? "");
  const [editDescription, setEditDescription] = useState(
    initialCourse.description ?? ""
  );
  const [editPublished, setEditPublished] = useState(initialCourse.isPublished);
  const [savingCourse, setSavingCourse] = useState(false);
  const [courseError, setCourseError] = useState<string | null>(null);

  const totalPending = course.classGroups.reduce(
    (sum, group) => sum + group.pendingCount,
    0
  );
  const totalLessons = course.terms.reduce(
    (sum, term) =>
      sum +
      term.chapters.reduce((cSum, chapter) => cSum + chapter.lessons.length, 0),
    0
  );

  async function refreshCourse() {
    const res = await fetch(`/api/admin/courses/${course.id}`, {
      cache: "no-store",
    });
    if (!res.ok) {
      throw new Error(
        await extractApiError(res, "Không thể tải lại dữ liệu khóa học.")
      );
    }
    const data = (await res.json()) as { course: CourseDetailDto };
    setCourse(data.course);
  }

  async function handleSaveCourse(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCourseError(null);
    setSavingCourse(true);

    try {
      const res = await fetch(`/api/admin/courses/${course.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: editTitle,
          gradeLevel: editGrade.trim() || null,
          description: editDescription.trim() || null,
          isPublished: editPublished,
        }),
      });

      if (!res.ok) {
        setCourseError(
          await extractApiError(res, "Không thể cập nhật thông tin khóa học.")
        );
        return;
      }

      await refreshCourse();
      setEditingCourse(false);
    } catch (err) {
      setCourseError(
        err instanceof Error
          ? err.message
          : "Đã xảy ra lỗi khi cập nhật khóa học."
      );
    } finally {
      setSavingCourse(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-2 text-sm text-[#52525B]">
        <Link
          href="/admin/courses"
          className="inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-1.5 font-medium text-[#1D4ED8] hover:text-[#1E40AF]"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>Danh sách khóa học</span>
        </Link>
        <span aria-hidden="true">/</span>
        <span className="truncate font-medium text-[#18181B]">
          {course.title}
        </span>
      </div>

      <section className="rounded-xl border border-[#E4E3DD] bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-xl font-semibold tracking-[-0.02em] text-[#18181B] sm:text-2xl">
                {course.title}
              </h1>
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
            </div>
            {course.description && (
              <p className="max-w-[70ch] text-sm text-[#52525B]">
                {course.description}
              </p>
            )}
            <p className="tabular-nums text-xs text-[#52525B]">
              {course.classGroups.length} lớp · {course.terms.length} học kỳ ·{" "}
              {totalLessons} bài học
            </p>
          </div>

          <button
            type="button"
            onClick={() => {
              setCourseError(null);
              setEditTitle(course.title);
              setEditGrade(course.gradeLevel ?? "");
              setEditDescription(course.description ?? "");
              setEditPublished(course.isPublished);
              setEditingCourse((prev) => !prev);
            }}
            className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#E4E3DD] bg-white px-3.5 py-2 text-sm font-medium text-[#18181B] transition-colors duration-150 hover:bg-[#F2F0EA]"
          >
            <Pencil className="h-4 w-4 text-[#52525B]" />
            <span>{editingCourse ? "Đóng chỉnh sửa" : "Chỉnh sửa khóa học"}</span>
          </button>
        </div>

        {editingCourse && (
          <form
            onSubmit={handleSaveCourse}
            className="mt-4 space-y-4 border-t border-[#E4E3DD] pt-4"
          >
            {courseError && (
              <div
                role="alert"
                className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-sm text-[#B91C1C]"
              >
                {courseError}
              </div>
            )}

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="edit-course-title"
                  className="block text-sm font-medium text-[#18181B]"
                >
                  Tên khóa học <span className="text-[#B91C1C]">*</span>
                </label>
                <input
                  id="edit-course-title"
                  type="text"
                  required
                  minLength={2}
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  className="mt-1.5 w-full min-h-[44px] rounded-lg border border-[#E4E3DD] bg-white px-3 py-2 text-sm text-[#18181B]"
                />
              </div>

              <div>
                <label
                  htmlFor="edit-course-grade"
                  className="block text-sm font-medium text-[#18181B]"
                >
                  Khối lớp
                </label>
                <input
                  id="edit-course-grade"
                  type="text"
                  value={editGrade}
                  onChange={(e) => setEditGrade(e.target.value)}
                  className="mt-1.5 w-full min-h-[44px] rounded-lg border border-[#E4E3DD] bg-white px-3 py-2 text-sm text-[#18181B]"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="edit-course-desc"
                className="block text-sm font-medium text-[#18181B]"
              >
                Mô tả ngắn
              </label>
              <textarea
                id="edit-course-desc"
                rows={2}
                value={editDescription}
                onChange={(e) => setEditDescription(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-[#E4E3DD] bg-white px-3 py-2 text-sm text-[#18181B]"
              />
            </div>

            <label
              htmlFor="edit-course-published"
              className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 text-sm text-[#18181B]"
            >
              <input
                id="edit-course-published"
                type="checkbox"
                checked={editPublished}
                onChange={(e) => setEditPublished(e.target.checked)}
                className="h-4 w-4 rounded border-[#E4E3DD] accent-[#1D4ED8]"
              />
              <span>Phát hành khóa học cho học sinh</span>
            </label>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="submit"
                disabled={savingCourse}
                className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-lg bg-[#1D4ED8] px-4 py-2 text-sm font-medium text-white transition-colors duration-150 hover:bg-[#1E40AF] disabled:opacity-60"
              >
                {savingCourse && <Loader2 className="h-4 w-4 animate-spin" />}
                <span>Lưu thay đổi</span>
              </button>
              <button
                type="button"
                onClick={() => setEditingCourse(false)}
                className="inline-flex min-h-[44px] cursor-pointer items-center rounded-lg border border-[#E4E3DD] bg-white px-4 py-2 text-sm font-medium text-[#18181B] hover:bg-[#F2F0EA]"
              >
                Hủy
              </button>
            </div>
          </form>
        )}
      </section>

      <div
        role="tablist"
        aria-label="Quản lý chi tiết khóa học"
        className="flex gap-6 border-b border-[#E4E3DD]"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "roster"}
          onClick={() => setActiveTab("roster")}
          className={`inline-flex min-h-[44px] cursor-pointer items-center gap-2 border-b-2 px-1 pb-2.5 text-sm font-medium transition-colors duration-150 ${
            activeTab === "roster"
              ? "border-[#1D4ED8] text-[#1D4ED8]"
              : "border-transparent text-[#52525B] hover:text-[#18181B]"
          }`}
        >
          <span>Lớp học & Danh sách HS</span>
          {totalPending > 0 && (
            <span
              className={`rounded-md border px-1.5 py-0.5 text-xs font-medium tabular-nums ${BADGE_CLASSES.pending}`}
            >
              {totalPending}
            </span>
          )}
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "curriculum"}
          onClick={() => setActiveTab("curriculum")}
          className={`inline-flex min-h-[44px] cursor-pointer items-center gap-2 border-b-2 px-1 pb-2.5 text-sm font-medium transition-colors duration-150 ${
            activeTab === "curriculum"
              ? "border-[#1D4ED8] text-[#1D4ED8]"
              : "border-transparent text-[#52525B] hover:text-[#18181B]"
          }`}
        >
          <span>Cây Học liệu</span>
          <span className="tabular-nums text-xs text-[#52525B]">
            ({totalLessons})
          </span>
        </button>
      </div>

      {activeTab === "roster" ? (
        <ClassRosterPanel
          courseId={course.id}
          classGroups={course.classGroups}
          onCourseRefresh={refreshCourse}
        />
      ) : (
        <CurriculumTreePanel
          courseId={course.id}
          terms={course.terms}
          onCourseRefresh={refreshCourse}
        />
      )}
    </div>
  );
}
