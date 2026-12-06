import Link from "next/link";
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
import { getTeacherAdminDashboardData } from "@/modules/courses/service";
import { requireActiveTenantShell } from "@/modules/tenant/context";

export const dynamic = "force-dynamic";

export default async function AdminDashboardPage() {
  const { tenant } = await requireActiveTenantShell("/admin");
  const { courses, waitingEssayCount, pendingInvoiceCount, newLeadCount } =
    await getTeacherAdminDashboardData(db, tenant.id);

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
  const totalLessons = courses.reduce(
    (sum, course) => sum + course.lessonCount,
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
          <h1 className="text-2xl font-bold tracking-[-0.02em] text-[#0F172A]">
            Tổng quan giảng dạy
          </h1>
          <p className="mt-1 text-sm text-[#475569]">
            Theo dõi việc cần xử lý hôm nay, điểm danh, học phí và tiến độ các lớp.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <a
            href="/"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-[44px] items-center gap-2 whitespace-nowrap rounded-lg border border-[#CBD5E1] bg-white px-3.5 py-2 text-sm font-medium text-[#0F172A] shadow-xs transition-colors hover:border-[#94A3B8] hover:bg-[#F8FAFC] sm:min-h-[40px]"
          >
            <ExternalLink className="h-4 w-4 shrink-0 text-[#475569]" />
            <span>Trang chủ công khai</span>
          </a>
          <Link
            href="/admin/courses"
            className="inline-flex min-h-[44px] items-center gap-2 whitespace-nowrap rounded-lg bg-[#1D4ED8] px-4 py-2 text-sm font-semibold text-white shadow-xs transition-colors duration-150 hover:bg-[#1E40AF] sm:min-h-[40px]"
          >
            <Plus className="h-4 w-4 shrink-0" />
            <span>Quản lý khóa & lớp học</span>
          </Link>
        </div>
      </div>

      {/* Zone 1: Actionable Daily Queue */}
      <section aria-label="Việc cần xử lý hôm nay" className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-bold uppercase tracking-[0.06em] text-[#475569]">
            Việc cần xử lý hôm nay
          </h2>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {actionTasks.map((task) => {
            const Icon = task.icon;
            const hasPending = task.count > 0;
            return (
              <Link
                key={task.label}
                href={task.href}
                className={`wdh-card group flex min-w-0 flex-col justify-between p-4 transition-all ${
                  hasPending
                    ? "hover:border-[#94A3B8] hover:shadow-sm"
                    : "hover:border-[#94A3B8]"
                }`}
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-xs font-semibold leading-snug text-[#475569] xl:min-h-[2.25rem]">
                      {task.label}
                    </span>
                    <span
                      className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                        hasPending
                          ? "bg-[#FFFBEB] text-[#B45309] ring-1 ring-inset ring-[#FDE68A]"
                          : "bg-[#F1F5F9] text-[#475569]"
                      }`}
                    >
                      <Icon className="h-4 w-4" />
                    </span>
                  </div>
                  <div className="mt-3 flex items-baseline gap-2">
                    <p
                      className={`font-sans text-3xl font-bold leading-none tabular-nums ${
                        hasPending ? "text-[#0F172A]" : "text-[#475569]"
                      }`}
                    >
                      {task.count}
                    </p>
                    {hasPending && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-[#FEF3C7] px-2 py-0.5 text-[11px] font-semibold text-[#92400E]">
                        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#D97706]" />
                        Cần xử lý
                      </span>
                    )}
                  </div>
                </div>
                <div className="mt-3.5 flex items-center justify-between gap-1.5 border-t border-[#E2E8F0] pt-2.5 text-xs font-semibold text-[#1D4ED8] group-hover:underline">
                  <span className="truncate">{task.hint}</span>
                  <ArrowRight className="h-3.5 w-3.5 shrink-0 transition-transform group-hover:translate-x-0.5" />
                </div>
              </Link>
            );
          })}
        </div>
      </section>

      {/* Zone 2: Quick Shortcuts + Unified Scale Metrics */}
      <section className="grid gap-4 lg:grid-cols-[1.25fr_1fr] lg:items-stretch">
        <div
          aria-label="Số liệu tổng quan"
          className="wdh-card grid grid-cols-2 divide-x divide-y divide-[#E2E8F0] overflow-hidden sm:grid-cols-4 sm:divide-y-0"
        >
          <div className="flex flex-col justify-center px-4 py-4">
            <p className="text-xs font-medium text-[#475569]">Khóa học</p>
            <p className="mt-1 font-sans text-2xl font-bold text-[#0F172A] tabular-nums">
              {totalCourses}
            </p>
          </div>
          <div className="flex flex-col justify-center px-4 py-4">
            <p className="text-xs font-medium text-[#475569]">Lớp đang mở</p>
            <p className="mt-1 font-sans text-2xl font-bold text-[#0F172A] tabular-nums">
              {totalClassGroups}
            </p>
          </div>
          <div className="flex flex-col justify-center px-4 py-4">
            <p className="text-xs font-medium text-[#475569]">HS đang học</p>
            <p className="mt-1 font-sans text-2xl font-bold text-[#0F172A] tabular-nums">
              {totalActiveStudents}
            </p>
          </div>
          <div className="flex flex-col justify-center px-4 py-4">
            <p className="text-xs font-medium text-[#475569]">Bài học</p>
            <p className="mt-1 font-sans text-2xl font-bold text-[#0F172A] tabular-nums">
              {totalLessons}
            </p>
          </div>
        </div>

        <div
          aria-label="Thao tác nhanh"
          className="wdh-card grid grid-cols-1 gap-2 p-3 sm:grid-cols-2"
        >
          <Link
            href="/admin/attendance"
            className="inline-flex min-h-[44px] items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] px-3 py-2 text-xs font-semibold text-[#0F172A] transition-colors hover:border-[#94A3B8] hover:bg-white sm:min-h-[40px]"
          >
            <CalendarCheck2 className="h-4 w-4 shrink-0 text-[#047857]" />
            <span>Điểm danh buổi học</span>
          </Link>
          <Link
            href="/admin/reports"
            className="inline-flex min-h-[44px] items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-[#CBD5E1] bg-[#F8FAFC] px-3 py-2 text-xs font-semibold text-[#0F172A] transition-colors hover:border-[#94A3B8] hover:bg-white sm:min-h-[40px]"
          >
            <BarChart3 className="h-4 w-4 shrink-0 text-[#1D4ED8]" />
            <span>Bảng tổng hợp &amp; Excel</span>
          </Link>
          <Link
            href="/admin/exams/new"
            className="inline-flex min-h-[44px] items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-3 py-2 text-xs font-semibold text-[#1D4ED8] transition-colors hover:bg-[#DBEAFE] sm:col-span-2 sm:min-h-[40px]"
          >
            <FilePlus2 className="h-4 w-4 shrink-0" />
            <span>Tạo đề kiểm tra mới</span>
          </Link>
        </div>
      </section>

      <section className="wdh-card overflow-hidden">
        <div className="wdh-panel-head flex items-center justify-between px-5 py-3.5">
          <h2 className="text-sm font-bold text-[#0F172A]">
            Danh sách khóa học gần đây
          </h2>
          <Link
            href="/admin/courses"
            className="inline-flex min-h-[44px] items-center gap-1.5 text-xs font-semibold text-[#1D4ED8] hover:text-[#1E40AF] sm:min-h-[32px]"
          >
            <span>Xem tất cả</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>

        {courses.length === 0 ? (
          <div className="px-5 py-10 text-center">
            <BookOpen className="mx-auto h-8 w-8 text-[#475569]" />
            <p className="mt-3 text-sm font-semibold text-[#0F172A]">
              Chưa có khóa học nào trong không gian lớp học của bạn.
            </p>
            <p className="mt-1 text-sm text-[#475569]">
              Tạo khóa học đầu tiên để nhận mã lớp, nhập danh sách học sinh từ Excel và tải tài liệu.
            </p>
            <Link
              href="/admin/courses"
              className="mt-4 inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-[#1D4ED8] px-4 py-2 text-sm font-semibold text-white transition-colors duration-150 hover:bg-[#1E40AF]"
            >
              <Plus className="h-4 w-4" />
              <span>Tạo khóa học đầu tiên</span>
            </Link>
          </div>
        ) : (
          <div className="divide-y divide-[#E2E8F0]">
            {courses.map((course) => (
              <div
                key={course.id}
                className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 transition-colors hover:bg-[#F8FAFC]"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      href={`/admin/courses/${course.id}`}
                      className="inline-flex min-h-[44px] items-center py-1 text-sm font-bold text-[#0F172A] hover:text-[#1D4ED8] sm:min-h-0 sm:py-0"
                    >
                      {course.title}
                    </Link>
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                        course.isPublished
                          ? "bg-[#ECFDF5] text-[#047857]"
                          : "bg-[#F1F5F9] text-[#475569]"
                      }`}
                    >
                      <span
                        className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                          course.isPublished ? "bg-[#10B981]" : "bg-[#94A3B8]"
                        }`}
                      />
                      {course.isPublished ? "Đã phát hành" : "Bản nháp"}
                    </span>
                    {course.pendingEnrollmentCount > 0 && (
                      <span className="inline-flex items-center rounded-full bg-[#FEF3C7] px-2 py-0.5 font-sans text-[11px] font-semibold text-[#B45309] tabular-nums">
                        {course.pendingEnrollmentCount} chờ duyệt
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 font-sans text-xs text-[#475569] tabular-nums">
                    {course.gradeLevel ? `${course.gradeLevel} · ` : ""}
                    {course.classGroupCount} lớp · {course.activeEnrollmentCount} học sinh ·{" "}
                    {course.lessonCount} bài học
                  </p>
                </div>

                <Link
                  href={`/admin/courses/${course.id}`}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-3.5 py-2 text-xs font-semibold text-[#0F172A] transition-colors duration-150 hover:border-[#94A3B8] hover:bg-[#F1F5F9] sm:min-h-[36px]"
                >
                  <span>Mở khóa học</span>
                  <ArrowRight className="h-3.5 w-3.5 text-[#475569]" />
                </Link>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
