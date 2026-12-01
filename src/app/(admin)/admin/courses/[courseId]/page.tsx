import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { CourseNotFoundError } from "@/modules/courses/errors";
import { getTeacherCourseDetail } from "@/modules/courses/service";
import { requireActiveTenantShell } from "@/modules/tenant/context";
import { CourseDetailManager } from "@/app/(admin)/admin/courses/[courseId]/_components/CourseDetailManager";
import type { CourseDetailDto } from "@/app/(admin)/admin/courses/_components/types";

export const dynamic = "force-dynamic";

export default async function AdminCourseDetailPage({
  params,
}: {
  params: Promise<{ courseId: string }>;
}) {
  const { courseId } = await params;
  const { tenant } = await requireActiveTenantShell(`/admin/courses/${courseId}`);

  let detail;
  try {
    detail = await getTeacherCourseDetail(db, {
      tenantId: tenant.id,
      courseId,
    });
  } catch (error) {
    if (error instanceof CourseNotFoundError) {
      notFound();
    }
    throw error;
  }

  const initialCourse: CourseDetailDto = {
    id: detail.id,
    title: detail.title,
    slug: detail.slug,
    description: detail.description,
    gradeLevel: detail.gradeLevel,
    isPublished: detail.isPublished,
    sortOrder: detail.sortOrder,
    classGroups: detail.classGroups.map((group) => ({
      id: group.id,
      courseId: group.courseId,
      name: group.name,
      joinCode: group.joinCode,
      scheduleText: group.scheduleText,
      zaloGroupUrl: group.zaloGroupUrl,
      autoApproveJoin: group.autoApproveJoin,
      billingMode: group.billingMode,
      tuitionAmount: group.tuitionAmount,
      bankRoutingMode: group.bankRoutingMode,
      fixedBankAccountId: group.fixedBankAccountId,
      isActive: group.isActive,
      activeCount: group.activeCount,
      pendingCount: group.pendingCount,
      suspendedCount: group.suspendedCount,
    })),
    terms: detail.terms.map((term) => ({
      id: term.id,
      courseId: term.courseId,
      title: term.title,
      sortOrder: term.sortOrder,
      isPublished: term.isPublished,
      chapters: term.chapters.map((chapter) => ({
        id: chapter.id,
        termId: chapter.termId,
        title: chapter.title,
        sortOrder: chapter.sortOrder,
        unlockLocked: chapter.unlockLocked,
        isFreePreview: chapter.isFreePreview,
        isPublished: chapter.isPublished,
        lessons: chapter.lessons.map((lesson) => ({
          id: lesson.id,
          chapterId: lesson.chapterId,
          title: lesson.title,
          contentNote: lesson.contentNote,
          isFreePreview: lesson.isFreePreview,
          isPublished: lesson.isPublished,
          sortOrder: lesson.sortOrder,
          documents: lesson.documents.map((doc) => ({
            id: doc.id,
            lessonId: doc.lessonId,
            title: doc.title,
            r2Key: doc.r2Key,
            allowDownload: doc.allowDownload,
            sortOrder: doc.sortOrder,
          })),
          videos: lesson.videos.map((video) => ({
            id: video.id,
            lessonId: video.lessonId,
            title: video.title,
            youtubeUrl: video.youtubeUrl,
            sortOrder: video.sortOrder,
          })),
          exams: lesson.exams.map((exam) => ({
            id: exam.id,
            title: exam.title,
            mode: exam.mode,
            isPublished: exam.isPublished,
            isPublicTrial: exam.isPublicTrial,
            totalMaxScore: exam.totalMaxScore,
            durationMinutes: exam.durationMinutes,
          })),
        })),
      })),
    })),
  };

  return <CourseDetailManager initialCourse={initialCourse} />;
}
