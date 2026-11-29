import { db } from "@/lib/db";
import { listTeacherCourses } from "@/modules/courses/service";
import { requireActiveTenantShell } from "@/modules/tenant/context";
import { CoursesDashboard } from "@/app/(admin)/admin/courses/_components/CoursesDashboard";
import type { CourseSummaryDto } from "@/app/(admin)/admin/courses/_components/types";

export const dynamic = "force-dynamic";

export default async function AdminCoursesPage() {
  const { tenant } = await requireActiveTenantShell("/admin/courses");
  const courses = await listTeacherCourses(db, tenant.id);

  const initialCourses: CourseSummaryDto[] = courses.map((course) => ({
    id: course.id,
    title: course.title,
    slug: course.slug,
    description: course.description,
    gradeLevel: course.gradeLevel,
    isPublished: course.isPublished,
    sortOrder: course.sortOrder,
    classGroups: course.classGroups,
    classGroupCount: course.classGroupCount,
    activeEnrollmentCount: course.activeEnrollmentCount,
    pendingEnrollmentCount: course.pendingEnrollmentCount,
    lessonCount: course.lessonCount,
  }));

  return <CoursesDashboard initialCourses={initialCourses} />;
}
