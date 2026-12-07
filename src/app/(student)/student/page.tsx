import Link from "next/link";
import { EnrollmentStatus } from "@prisma/client";
import {
  ArrowRight,
  BookOpen,
  CalendarClock,
  ClipboardList,
  MessageCircle,
  Wallet,
} from "lucide-react";
import { db } from "@/lib/db";
import { getStudentAttendanceHistory } from "@/modules/attendance/service";
import { listStudentEnrollments } from "@/modules/courses/roster";
import { getStudentProgressReport } from "@/modules/reports/service";
import { requireActiveTenantShell } from "@/modules/tenant/context";
import {
  getStudentClassPaywallState,
  type PaywallEvaluationResult,
} from "@/modules/tuition/paywall";
import {
  computeOpenExamSummaryForClasses,
  isSafeHttpUrl,
} from "@/app/(student)/student/_lib/portal-helpers";
import { JoinClassForm } from "@/app/(student)/student/_components/JoinClassForm";
import { StudentAttendancePanel } from "@/app/(student)/student/_components/StudentAttendancePanel";
import { StudentProgressPanel } from "@/app/(student)/student/_components/StudentProgressPanel";

export const dynamic = "force-dynamic";

const ENROLLMENT_STATUS_UI: Record<
  EnrollmentStatus,
  { label: string; badgeClass: string; note: string | null }
> = {
  ACTIVE: {
    label: "Đang học",
    badgeClass: "border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]",
    note: null,
  },
  PENDING: {
    label: "Chờ duyệt",
    badgeClass: "border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]",
    note: "Đang chờ giáo viên xác nhận vào lớp.",
  },
  SUSPENDED: {
    label: "Tạm khóa",
    badgeClass: "border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]",
    note: "Quyền học tập tại lớp này hiện đang tạm khóa. Vui lòng liên hệ giáo viên.",
  },
};

export default async function StudentDashboardPage() {
  const { tenant, session } = await requireActiveTenantShell("/student");
  const [enrollments, attendanceHistory, progressReport] = await Promise.all([
    listStudentEnrollments(db, {
      tenantId: tenant.id,
      userId: session.user.id,
    }),
    getStudentAttendanceHistory(db, {
      tenantId: tenant.id,
      userId: session.user.id,
    }),
    getStudentProgressReport(db, {
      tenantId: tenant.id,
      userId: session.user.id,
    }),
  ]);

  const activeEnrollments = enrollments.filter(
    (e) => e.status === EnrollmentStatus.ACTIVE
  );
  const activeClassIds = activeEnrollments.map((e) => e.classGroupId);
  const activeCourseIds = Array.from(
    new Set(activeEnrollments.map((e) => e.course.id))
  );

  const paywallByClassId = new Map<string, PaywallEvaluationResult>();
  const [, classGroupExtras, courseExams] = await Promise.all([
    Promise.all(
      activeEnrollments.map(async (e) => {
        try {
          const state = await getStudentClassPaywallState(db, {
            tenantId: tenant.id,
            userId: session.user.id,
            classGroupId: e.classGroupId,
          });
          paywallByClassId.set(e.classGroupId, state);
        } catch {
          // Ignore if class state unavailable
        }
      })
    ),
    activeClassIds.length > 0
      ? db.classGroup.findMany({
          where: {
            id: { in: activeClassIds },
            tenantId: tenant.id,
          },
          select: {
            id: true,
            zaloGroupUrl: true,
          },
        })
      : Promise.resolve([]),
    activeCourseIds.length > 0 && activeClassIds.length > 0
      ? db.exam.findMany({
          where: {
            tenantId: tenant.id,
            isPublished: true,
            courseId: { in: activeCourseIds },
          },
          select: {
            id: true,
            courseId: true,
            lessonId: true,
            openAt: true,
            closeAt: true,
            maxAttempts: true,
            isFreePreview: true,
            lesson: {
              select: {
                isFreePreview: true,
                chapter: {
                  select: {
                    isFreePreview: true,
                    unlockLocked: true,
                  },
                },
              },
            },
            classOverrides: {
              where: { classGroupId: { in: activeClassIds } },
              select: {
                classGroupId: true,
                openAt: true,
                closeAt: true,
                isHidden: true,
              },
            },
            attempts: {
              where: { userId: session.user.id },
              select: { status: true },
            },
          },
        })
      : Promise.resolve([]),
  ]);

  const zaloUrlByClassId = new Map<string, string | null>();
  for (const row of classGroupExtras) {
    zaloUrlByClassId.set(row.id, isSafeHttpUrl(row.zaloGroupUrl));
  }

  const openExamSummaryByClassId = computeOpenExamSummaryForClasses({
    classes: activeEnrollments
      .filter((e) => e.classGroup.isActive && e.course.isPublished)
      .map((e) => ({
        classGroupId: e.classGroupId,
        courseId: e.course.id,
        paywallUnlocked: paywallByClassId.get(e.classGroupId)?.unlocked ?? true,
      })),
    exams: courseExams.flatMap((exam) =>
      exam.courseId
        ? [
            {
              id: exam.id,
              courseId: exam.courseId,
              lessonId: exam.lessonId,
              openAt: exam.openAt,
              closeAt: exam.closeAt,
              maxAttempts: exam.maxAttempts,
              isFreePreview: exam.isFreePreview,
              lessonFreePreview: exam.lesson?.isFreePreview ?? false,
              chapterFreePreview: exam.lesson?.chapter.isFreePreview ?? false,
              chapterUnlockLocked: exam.lesson?.chapter.unlockLocked ?? false,
              overrides: exam.classOverrides,
              attempts: exam.attempts,
            },
          ]
        : []
    ),
  });

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-[-0.025em] text-[#0F172A]">
            Lớp học của tôi
          </h1>
          <p className="mt-1 text-sm text-[#475569]">
            Chọn lớp đang học để xem bài giảng, tài liệu và đề kiểm tra hoặc nhập mã lớp mới từ giáo viên.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/lich-hoc"
            className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-[#CBD5E1] bg-white px-3.5 py-2 text-sm font-semibold text-[#0F172A] shadow-xs transition-colors hover:bg-[#F8FAFC] sm:min-h-[38px]"
          >
            <CalendarClock className="h-4 w-4 text-[#1D4ED8]" />
            <span>Xem thời khóa biểu chung</span>
          </Link>
        </div>
      </header>

      <JoinClassForm />

      <section
        aria-labelledby="enrolled-classes-heading"
        className="wdh-card overflow-hidden"
      >
        <div className="wdh-panel-head flex items-center justify-between gap-3">
          <h2
            id="enrolled-classes-heading"
            className="text-base font-bold tracking-[-0.01em] text-[#0F172A]"
          >
            Danh sách lớp đã tham gia
          </h2>
          <span className="tabular-nums rounded-md border border-[#CBD5E1] bg-white px-2.5 py-0.5 text-xs font-semibold text-[#334155]">
            {enrollments.length} lớp
          </span>
        </div>

        {enrollments.length === 0 ? (
          <div className="px-5 py-10 text-center">
            <BookOpen className="mx-auto h-8 w-8 text-[#475569]" />
            <p className="mt-3 text-sm font-semibold text-[#0F172A]">
              Bạn chưa tham gia lớp học nào.
            </p>
            <p className="mt-1 text-sm text-[#475569]">
              Hãy nhập mã lớp do giáo viên cung cấp vào ô phía trên để bắt đầu học.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-[#E2E8F0]">
            {enrollments.map((item) => {
              const statusUi = ENROLLMENT_STATUS_UI[item.status];
              const canEnterClass =
                item.status === EnrollmentStatus.ACTIVE &&
                item.classGroup.isActive &&
                item.course.isPublished;

              let blockedReason = statusUi.note;
              if (item.status === EnrollmentStatus.ACTIVE) {
                if (!item.classGroup.isActive) {
                  blockedReason = "Lớp học này hiện đang tạm đóng.";
                } else if (!item.course.isPublished) {
                  blockedReason = "Khóa học này chưa được phát hành.";
                }
              }

              const paywall = paywallByClassId.get(item.classGroupId);
              const needsTuition = paywall ? !paywall.unlocked : false;
              const inGracePeriod = paywall?.reason === "WITHIN_GRACE";
              const inDeferredDebt = paywall?.reason === "DEFERRED_DEBT";
              const zaloGroupUrl = canEnterClass
                ? (zaloUrlByClassId.get(item.classGroupId) ?? null)
                : null;
              const openExamSummary = canEnterClass
                ? openExamSummaryByClassId.get(item.classGroupId)
                : undefined;

              return (
                <div
                  key={item.id}
                  className="flex flex-col gap-3 px-5 py-4 transition-colors hover:bg-[#F8FAFC]/80 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-base font-bold text-[#0F172A]">
                        {item.course.title}
                      </h3>
                      <span
                        className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-semibold ${statusUi.badgeClass}`}
                      >
                        {statusUi.label}
                      </span>
                      {openExamSummary && openExamSummary.openExamCount > 0 && openExamSummary.firstOpenExamHref ? (
                        <Link
                          href={openExamSummary.firstOpenExamHref}
                          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-md border border-[#A7F3D0] bg-[#ECFDF5] px-2.5 py-1 text-xs font-semibold text-[#047857] transition-colors hover:bg-[#D1FAE5] tabular-nums sm:min-h-[26px] sm:gap-1 sm:px-2 sm:py-0.5"
                        >
                          <ClipboardList className="h-3 w-3 shrink-0" />
                          <span>{openExamSummary.openExamCount} đề đang mở</span>
                        </Link>
                      ) : null}
                      {needsTuition && (
                        <span className="inline-flex items-center gap-1 rounded-md border border-[#FCD34D] bg-[#FFFBEB] px-2 py-0.5 text-xs font-semibold text-[#B45309]">
                          <Wallet className="h-3 w-3" />
                          <span>Cần hoàn tất học phí</span>
                        </span>
                      )}
                      {inGracePeriod && (
                        <span className="inline-flex items-center gap-1 rounded-md border border-[#BFDBFE] bg-[#EFF6FF] px-2 py-0.5 text-xs font-semibold text-[#1D4ED8]">
                          <Wallet className="h-3 w-3" />
                          <span>Có kỳ học phí mới</span>
                        </span>
                      )}
                      {inDeferredDebt && (
                        <span className="inline-flex items-center gap-1 rounded-md border border-[#DDD6FE] bg-[#F5F3FF] px-2 py-0.5 text-xs font-medium text-[#6D28D9]">
                          <Wallet className="h-3 w-3" />
                          <span>Đang ghi nợ học phí</span>
                        </span>
                      )}
                    </div>

                    <p className="tabular-nums text-sm text-[#475569]">
                      <span className="font-medium text-[#334155]">{item.classGroup.name}</span>
                      {item.course.gradeLevel ? (
                        <span> · {item.course.gradeLevel}</span>
                      ) : null}
                      <span>
                        {" · Mã lớp "}
                        <span className="font-mono text-xs font-semibold text-[#0F172A]">
                          {item.classGroup.joinCode}
                        </span>
                      </span>
                      <span> · {item.lessonCount} bài học</span>
                    </p>

                    {item.classGroup.scheduleText && (
                      <p className="inline-flex items-center gap-1.5 text-xs font-medium text-[#1D4ED8]">
                        <CalendarClock className="h-3.5 w-3.5 shrink-0" />
                        <span>Lịch học: {item.classGroup.scheduleText}</span>
                      </p>
                    )}

                    {blockedReason && (
                      <p className="text-xs text-[#475569]">{blockedReason}</p>
                    )}
                    {needsTuition && !blockedReason && (
                      <p className="text-xs font-medium text-[#B45309]">
                        Bạn vẫn có thể xem các bài Học thử miễn phí. Đóng học phí để mở khóa toàn bộ tài liệu &amp; đề thi.
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {zaloGroupUrl ? (
                      <a
                        href={zaloGroupUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-3.5 py-2 text-xs font-semibold text-[#334155] transition-colors hover:bg-[#F8FAFC] sm:min-h-[38px]"
                      >
                        <MessageCircle className="h-4 w-4 shrink-0 text-[#1D4ED8]" />
                        <span>Nhóm Zalo lớp</span>
                      </a>
                    ) : null}

                    {(needsTuition || inGracePeriod || inDeferredDebt) && (
                      <Link
                        href="/student/tuition"
                        className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-lg border border-[#FCD34D] bg-[#FFFBEB] px-3.5 py-2 text-xs font-semibold text-[#B45309] transition-colors hover:bg-[#FEF3C7] sm:min-h-[38px]"
                      >
                        <Wallet className="h-4 w-4" />
                        <span>Đóng học phí</span>
                      </Link>
                    )}

                    {canEnterClass ? (
                      <Link
                        href={`/student/classes/${item.classGroupId}`}
                        className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-lg bg-[#1D4ED8] px-4 py-2 text-sm font-semibold text-white shadow-xs transition-colors duration-150 hover:bg-[#1E40AF] sm:min-h-[38px]"
                      >
                        <span>{needsTuition ? "Xem học thử" : "Vào học"}</span>
                        <ArrowRight className="h-4 w-4" />
                      </Link>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <StudentProgressPanel report={progressReport} />

      <StudentAttendancePanel initialHistory={attendanceHistory} />
    </div>
  );
}
