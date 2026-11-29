import { db } from "@/lib/db";
import { listTeacherCoursesForExamPicker } from "@/modules/exams/service";
import { requireActiveTenantShell } from "@/modules/tenant/context";
import { ExamBuilderWorkspace } from "@/app/(admin)/admin/exams/_components/ExamBuilderWorkspace";

export const dynamic = "force-dynamic";

export default async function NewAdminExamPage({
  searchParams,
}: {
  searchParams: Promise<{ courseId?: string; lessonId?: string }>;
}) {
  const [{ tenant }, params] = await Promise.all([
    requireActiveTenantShell("/admin/exams/new"),
    searchParams,
  ]);

  const coursePicker = await listTeacherCoursesForExamPicker(db, tenant.id);

  return (
    <ExamBuilderWorkspace
      mode="create"
      coursePicker={coursePicker}
      initialCourseId={params.courseId?.trim() || null}
      initialLessonId={params.lessonId?.trim() || null}
    />
  );
}
