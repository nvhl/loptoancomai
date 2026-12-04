import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Lock } from "lucide-react";
import { db } from "@/lib/db";
import { getStudentCourseCurriculum } from "@/modules/courses/curriculum";
import {
  CourseAccessError,
  CourseNotFoundError,
} from "@/modules/courses/errors";
import { requireActiveTenantShell } from "@/modules/tenant/context";
import {
  StudentCourseViewer,
  type StudentCurriculumDto,
} from "@/app/(student)/student/classes/[classGroupId]/_components/StudentCourseViewer";

export const dynamic = "force-dynamic";

export default async function StudentClassCoursePage(context: {
  params: Promise<{ classGroupId: string }>;
  searchParams: Promise<{ lessonId?: string | string[] }>;
}) {
  const [{ classGroupId }, query] = await Promise.all([
    context.params,
    context.searchParams,
  ]);
  const rawLessonId = Array.isArray(query.lessonId)
    ? query.lessonId[0]
    : query.lessonId;
  const lessonId = rawLessonId?.trim() || null;
  const { tenant, isCookieTenant, session } =
    await requireActiveTenantShell("/student");

  let curriculum: Awaited<ReturnType<typeof getStudentCourseCurriculum>>;
  try {
    curriculum = await getStudentCourseCurriculum(db, {
      tenantId: tenant.id,
      userId: session.user.id,
      classGroupId,
    });
  } catch (error) {
    if (error instanceof CourseNotFoundError) {
      notFound();
    }
    if (error instanceof CourseAccessError) {
      return (
        <div className="space-y-4">
          <Link
            href="/student"
            className="inline-flex min-h-[44px] items-center gap-2 text-sm font-medium text-[#52525B] transition-colors duration-150 hover:text-[#18181B] sm:min-h-[36px]"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>Quay lại lớp học của tôi</span>
          </Link>

          <section className="rounded-xl border border-[#E4E3DD] bg-white p-6">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]">
                <Lock className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <h1 className="text-lg font-semibold tracking-[-0.01em] text-[#18181B]">
                  Không thể truy cập lớp học
                </h1>
                <p className="mt-1 max-w-[70ch] text-sm text-[#52525B]">
                  {error.message}
                </p>
                <div className="mt-4">
                  <Link
                    href="/student"
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-[#1D4ED8] px-4 py-2 text-sm font-medium text-white transition-colors duration-150 hover:bg-[#1E40AF] sm:min-h-[36px]"
                  >
                    <ArrowLeft className="h-4 w-4" />
                    <span>Quay lại lớp học của tôi</span>
                  </Link>
                </div>
              </div>
            </div>
          </section>
        </div>
      );
    }
    throw error;
  }

  const dto: StudentCurriculumDto = {
    classGroup: curriculum.classGroup,
    course: curriculum.course,
    paywall: {
      unlocked: curriculum.paywall.unlocked,
      reason: curriculum.paywall.reason,
      overdueInvoiceId: curriculum.paywall.overdueInvoiceId,
      graceEndsAt: curriculum.paywall.graceEndsAt
        ? curriculum.paywall.graceEndsAt.toISOString()
        : null,
    },
    terms: curriculum.terms.map((term) => ({
      id: term.id,
      title: term.title,
      sortOrder: term.sortOrder,
      chapters: term.chapters.map((chapter) => ({
        id: chapter.id,
        title: chapter.title,
        sortOrder: chapter.sortOrder,
        isLocked: chapter.isLocked,
        isFreePreview: chapter.isFreePreview,
        paywallLocked: chapter.paywallLocked,
        lessons: chapter.lessons.map((lesson) => ({
          id: lesson.id,
          title: lesson.title,
          contentNote: lesson.contentNote,
          isFreePreview: lesson.isFreePreview,
          paywallLocked: lesson.paywallLocked,
          sortOrder: lesson.sortOrder,
          documents: lesson.documents.map((doc) => ({
            id: doc.id,
            title: doc.title,
            allowDownload: doc.allowDownload,
            sortOrder: doc.sortOrder,
          })),
          videos: lesson.videos.map((video) => ({
            id: video.id,
            title: video.title,
            embedUrl: video.embedUrl,
            sortOrder: video.sortOrder,
          })),
          exams: lesson.exams.map((exam) => ({
            id: exam.id,
            title: exam.title,
            mode: exam.mode,
            paywallLocked: exam.paywallLocked,
            durationMinutes: exam.durationMinutes,
            maxAttempts: exam.maxAttempts,
            totalMaxScore: exam.totalMaxScore,
            hasPart4: exam.hasPart4,
            availability: exam.availability,
            openAt: exam.openAt ? exam.openAt.toISOString() : null,
            closeAt: exam.closeAt ? exam.closeAt.toISOString() : null,
            attemptsUsed: exam.attemptsUsed,
            hasActiveAttempt: exam.hasActiveAttempt,
            latestOrBestScore: exam.latestOrBestScore,
            latestAttemptStatus: exam.latestAttemptStatus,
          })),
        })),
      })),
    })),
  };

  return (
    <StudentCourseViewer
      curriculum={dto}
      initialLessonId={lessonId}
      tenantSlug={tenant.slug}
      isCookieTenant={isCookieTenant}
    />
  );
}
