import Link from "next/link";
import { AttemptStatus, InvoiceStatus, TrialLeadStatus } from "@prisma/client";
import {
  ArrowRight,
  BarChart3,
  BookOpen,
  CalendarCheck2,
  ClipboardCheck,
  ExternalLink,
  FilePlus2,
  Plus,
  UserCheck,
  Users,
  Wallet,
} from "lucide-react";
import { db } from "@/lib/db";
import { listTeacherCourses } from "@/modules/courses/service";
import { requireActiveTenantShell } from "@/modules/tenant/context";

export const dynamic = "force-dynamic";

export default async function AdminDashboardPage() {
  const { tenant } = await requireActiveTenantShell("/admin");
  const [courses, waitingEssayCount, pendingInvoiceCount, newLeadCount] =
    await Promise.all([
      listTeacherCourses(db, tenant.id),
      db.examAttempt.count({
        where: {
          status: AttemptStatus.WAITING_ESSAY,
          exam: { tenantId: tenant.id },
        },
      }),
      db.tuitionInvoice.count({
        where: {
          tenantId: tenant.id,
          status: InvoiceStatus.PENDING_REVIEW,
        },
      }),
      db.trialLead.count({
        where: {
          tenantId: tenant.id,
          status: TrialLeadStatus.NEW,
        },
      }),
    ]);

  const totalCourses = courses.length;
  const totalClassGroups = courses.reduce(
    (sum, course) => sum + course.classGroupCount,
    0
  );
  const totalActiveStudents = courses.reduce(
    (sum, course) => sum + course.activeEnrollmentCount,
    0
  );
  const totalPendingStudents = courses.reduce(
    (sum, course) => sum + course.pendingEnrollmentCount,
    0
  );

  const actionTasks = [
    {
      label: "Bài tự luận chờ chấm",
      count: waitingEssayCount,
      href: "/admin/exams",
      hint: waitingEssayCount > 0 ? "Cần chấm điểm & nhận xét" : "Đã chấm xong",
      icon: ClipboardCheck,
    },
    {
      label: "Học phí chờ duyệt bill",
      count: pendingInvoiceCount,
      href: "/admin/tuition",
      hint: pendingInvoiceCount > 0 ? "Cần đối chiếu & mở khóa" : "Không có bill tồn",
      icon: Wallet,
    },
    {
      label: "Học sinh chờ duyệt vào lớp",
      count: totalPendingStudents,
      href: "/admin/courses",
      hint: totalPendingStudents > 0 ? "Yêu cầu tham gia lớp mới" : "Không có yêu cầu",
      icon: Users,
    },
    {
      label: "Học sinh thi thử mới",
      count: newLeadCount,
      href: "/admin/reports",
      hint: newLeadCount > 0 ? "Phụ huynh vừa để lại SĐT" : "Chưa có đăng ký mới",
      icon: UserCheck,
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-[-0.02em] text-[#18181B] sm:text-2xl">
            Tổng quan giảng dạy
          </h1>
          <p className="mt-1 text-sm text-[#52525B]">
            Theo dõi nhanh việc cần xử lý hôm nay, điểm danh, học phí và tiến độ các lớp.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <a
            href="/"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-[#E4E3DD] bg-white px-3.5 py-2 text-sm font-medium text-[#18181B] transition-colors hover:bg-[#F2F0EA]"
          >
            <ExternalLink className="h-4 w-4 text-[#52525B]" />
            <span>Trang chủ công khai</span>
          </a>
          <Link
            href="/admin/courses"
            className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-[#1D4ED8] px-4 py-2 text-sm font-medium text-white transition-colors duration-150 hover:bg-[#1E40AF]"
          >
            <Plus className="h-4 w-4" />
            <span>Quản lý khóa & lớp học</span>
          </Link>
        </div>
      </div>

      {/* Actionable Daily Tasks */}
      <section aria-label="Việc cần xử lý hôm nay" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {actionTasks.map((task) => {
          const Icon = task.icon;
          const hasPending = task.count > 0;
          return (
            <Link
              key={task.label}
              href={task.href}
              className={`group flex flex-col justify-between rounded-xl border p-4 transition-colors ${
                hasPending
                  ? "border-[#FDE68A] bg-[#FFFBEB] hover:bg-[#FEF3C7]/60"
                  : "border-[#E4E3DD] bg-white hover:bg-[#F8F7F4]"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#52525B]">
                  {task.label}
                </span>
                <Icon
                  className={`h-4 w-4 shrink-0 ${
                    hasPending ? "text-[#B45309]" : "text-[#52525B]"
                  }`}
                />
              </div>
              <div className="mt-2 flex items-baseline justify-between gap-2">
                <span
                  className={`tabular-nums text-2xl font-bold ${
                    hasPending ? "text-[#B45309]" : "text-[#18181B]"
                  }`}
                >
                  {task.count}
                </span>
                <span className="inline-flex items-center gap-1 text-xs font-medium text-[#1D4ED8] group-hover:underline">
                  <span>{task.hint}</span>
                  <ArrowRight className="h-3 w-3" />
                </span>
              </div>
            </Link>
          );
        })}
      </section>

      {/* Quick Operational Shortcuts */}
      <section aria-label="Thao tác nhanh" className="flex flex-wrap gap-2">
        <Link
          href="/admin/attendance"
          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#E4E3DD] bg-white px-3.5 py-2 text-xs font-semibold text-[#18181B] hover:bg-[#F2F0EA] sm:min-h-[40px]"
        >
          <CalendarCheck2 className="h-4 w-4 text-[#047857]" />
          <span>Điểm danh buổi học</span>
        </Link>
        <Link
          href="/admin/reports"
          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#E4E3DD] bg-white px-3.5 py-2 text-xs font-semibold text-[#18181B] hover:bg-[#F2F0EA] sm:min-h-[40px]"
        >
          <BarChart3 className="h-4 w-4 text-[#1D4ED8]" />
          <span>Bảng tổng hợp làm bài &amp; Excel</span>
        </Link>
        <Link
          href="/admin/exams/new"
          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#E4E3DD] bg-white px-3.5 py-2 text-xs font-semibold text-[#18181B] hover:bg-[#F2F0EA] sm:min-h-[40px]"
        >
          <FilePlus2 className="h-4 w-4 text-[#1D4ED8]" />
          <span>Tạo đề kiểm tra mới</span>
        </Link>
      </section>

      <section
        aria-label="Số liệu tổng quan"
        className="grid grid-cols-2 divide-y divide-[#E4E3DD] rounded-xl border border-[#E4E3DD] bg-white sm:grid-cols-4 sm:divide-x sm:divide-y-0"
      >
        <div className="px-4 py-3.5">
          <p className="text-xs font-medium text-[#52525B]">Khóa học</p>
          <p className="tabular-nums mt-1 text-xl font-semibold text-[#18181B]">
            {totalCourses}
          </p>
        </div>
        <div className="px-4 py-3.5">
          <p className="text-xs font-medium text-[#52525B]">Lớp đang mở</p>
          <p className="tabular-nums mt-1 text-xl font-semibold text-[#18181B]">
            {totalClassGroups}
          </p>
        </div>
        <div className="px-4 py-3.5">
          <p className="text-xs font-medium text-[#52525B]">Học sinh đang học</p>
          <p className="tabular-nums mt-1 text-xl font-semibold text-[#18181B]">
            {totalActiveStudents}
          </p>
        </div>
        <div className="px-4 py-3.5">
          <p className="text-xs font-medium text-[#52525B]">Chờ duyệt vào lớp</p>
          <p
            className={`tabular-nums mt-1 text-xl font-semibold ${
              totalPendingStudents > 0 ? "text-[#B45309]" : "text-[#18181B]"
            }`}
          >
            {totalPendingStudents}
          </p>
        </div>
      </section>

      <section className="overflow-hidden rounded-xl border border-[#E4E3DD] bg-white">
        <div className="flex items-center justify-between border-b border-[#E4E3DD] px-5 py-3.5">
          <h2 className="text-base font-semibold tracking-[-0.01em] text-[#18181B]">
            Danh sách khóa học gần đây
          </h2>
          <Link
            href="/admin/courses"
            className="inline-flex min-h-[44px] sm:min-h-[36px] items-center gap-1.5 text-sm font-medium text-[#1D4ED8] hover:text-[#1E40AF]"
          >
            <span>Xem tất cả</span>
            <ArrowRight className="h-4 w-4" />
          </Link>
        </div>

        {courses.length === 0 ? (
          <div className="px-5 py-10 text-center">
            <BookOpen className="mx-auto h-8 w-8 text-[#52525B]" />
            <p className="mt-3 text-sm font-medium text-[#18181B]">
              Chưa có khóa học nào trong không gian lớp học của bạn.
            </p>
            <p className="mt-1 text-sm text-[#52525B]">
              Tạo khóa học đầu tiên để nhận mã lớp, nhập danh sách học sinh từ Excel và tải tài liệu.
            </p>
            <Link
              href="/admin/courses"
              className="mt-4 inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-[#1D4ED8] px-4 py-2 text-sm font-medium text-white transition-colors duration-150 hover:bg-[#1E40AF]"
            >
              <Plus className="h-4 w-4" />
              <span>Tạo khóa học đầu tiên</span>
            </Link>
          </div>
        ) : (
          <div className="divide-y divide-[#E4E3DD]">
            {courses.map((course) => (
              <div
                key={course.id}
                className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      href={`/admin/courses/${course.id}`}
                      className="inline-flex min-h-[44px] items-center py-1 text-sm font-semibold text-[#18181B] hover:text-[#1D4ED8] sm:min-h-0 sm:py-0"
                    >
                      {course.title}
                    </Link>
                    <span
                      className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium ${
                        course.isPublished
                          ? "border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]"
                          : "border-[#E4E3DD] bg-[#F4F4F0] text-[#52525B]"
                      }`}
                    >
                      {course.isPublished ? "Đã phát hành" : "Bản nháp"}
                    </span>
                    {course.pendingEnrollmentCount > 0 && (
                      <span className="inline-flex items-center rounded-md border border-[#FDE68A] bg-[#FFFBEB] px-2 py-0.5 text-xs font-medium text-[#B45309] tabular-nums">
                        {course.pendingEnrollmentCount} chờ duyệt
                      </span>
                    )}
                  </div>
                  <p className="tabular-nums mt-0.5 text-xs text-[#52525B]">
                    {course.gradeLevel ? `${course.gradeLevel} · ` : ""}
                    {course.classGroupCount} lớp · {course.activeEnrollmentCount} học sinh ·{" "}
                    {course.lessonCount} bài học
                  </p>
                </div>

                <Link
                  href={`/admin/courses/${course.id}`}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[#E4E3DD] bg-white px-3 py-2 text-sm font-medium text-[#18181B] transition-colors duration-150 hover:bg-[#F2F0EA]"
                >
                  <span>Mở khóa học</span>
                  <ArrowRight className="h-4 w-4 text-[#52525B]" />
                </Link>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
