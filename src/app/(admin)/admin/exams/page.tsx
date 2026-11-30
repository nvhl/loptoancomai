import { db } from "@/lib/db";
import {
  listTeacherCoursesForExamPicker,
  listTeacherExams,
} from "@/modules/exams/service";
import { requireActiveTenantShell } from "@/modules/tenant/context";
import { ExamsListDashboard } from "@/app/(admin)/admin/exams/_components/ExamsListDashboard";
import type { ExamSummaryDto } from "@/app/(admin)/admin/exams/_components/types";

export const dynamic = "force-dynamic";

export default async function AdminExamsPage() {
  const { tenant } = await requireActiveTenantShell("/admin/exams");

  const [exams, coursePicker] = await Promise.all([
    listTeacherExams(db, tenant.id),
    listTeacherCoursesForExamPicker(db, tenant.id),
  ]);

  const initialExams: ExamSummaryDto[] = exams.map((exam) => ({
    id: exam.id,
    courseId: exam.courseId,
    lessonId: exam.lessonId,
    title: exam.title,
    mode: exam.mode,
    isPublicTrial: exam.isPublicTrial,
    isFreePreview: exam.isFreePreview,
    solutionRevealRule: exam.solutionRevealRule,
    passScore: exam.passScore,
    openAt: exam.openAt ? exam.openAt.toISOString() : null,
    closeAt: exam.closeAt ? exam.closeAt.toISOString() : null,
    durationMinutes: exam.durationMinutes,
    maxAttempts: exam.maxAttempts,
    totalMaxScore: exam.totalMaxScore,
    hasPart4: exam.hasPart4,
    questionCounts: exam.questionCounts,
    isPublished: exam.isPublished,
    createdAt: exam.createdAt.toISOString(),
    updatedAt: exam.updatedAt.toISOString(),
    course: exam.course,
    lesson: exam.lesson,
    overrideCount: exam.overrideCount,
    attemptCount: exam.attemptCount,
    waitingEssayCount: exam.waitingEssayCount,
  }));

  const courses = coursePicker.map((course) => ({
    id: course.id,
    title: course.title,
  }));

  return (
    <ExamsListDashboard initialExams={initialExams} courses={courses} />
  );
}
