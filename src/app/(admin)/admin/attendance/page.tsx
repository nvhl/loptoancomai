import { db } from "@/lib/db";
import {
  getCurrentVnMonthString,
  getTodayVnDateString,
} from "@/modules/attendance/dates";
import {
  getClassSessionDetail,
  listClassSessions,
} from "@/modules/attendance/service";
import { listTeacherCourses } from "@/modules/courses/service";
import { requireActiveTenantShell } from "@/modules/tenant/context";
import { AttendanceAdminWorkspace } from "./_components/AttendanceAdminWorkspace";
import type {
  AttendanceClassOptionDto,
  SessionDetailDto,
  SessionSummaryDto,
} from "./_components/types";

export const dynamic = "force-dynamic";

export default async function AdminAttendancePage() {
  const { tenant } = await requireActiveTenantShell("/admin/attendance");

  const courses = await listTeacherCourses(db, tenant.id);
  const classGroups: AttendanceClassOptionDto[] = courses.flatMap((course) =>
    course.classGroups.map((group) => ({
      id: group.id,
      name: group.name,
      courseId: course.id,
      courseTitle: course.title,
      scheduleText: group.scheduleText,
      activeCount: group.activeCount,
    }))
  );

  const todayVnDate = getTodayVnDateString();
  const currentVnMonth = getCurrentVnMonthString();

  let initialSessions: SessionSummaryDto[] = [];
  let initialActiveSession: SessionDetailDto | null = null;

  if (classGroups.length > 0) {
    const rawSessions = await listClassSessions(db, {
      tenantId: tenant.id,
      classGroupId: classGroups[0].id,
    });
    initialSessions = rawSessions.map((s) => ({
      id: s.id,
      classGroupId: s.classGroupId,
      sessionDate: s.sessionDate,
      note: s.note,
      lesson: s.lesson,
      counts: s.counts,
    }));

    if (rawSessions.length > 0) {
      const detail = await getClassSessionDetail(db, {
        tenantId: tenant.id,
        sessionId: rawSessions[0].id,
      });
      initialActiveSession = {
        id: detail.id,
        classGroupId: detail.classGroupId,
        classGroupName: detail.classGroupName,
        courseId: detail.courseId,
        courseTitle: detail.courseTitle,
        scheduleText: detail.scheduleText,
        zaloGroupUrl: detail.zaloGroupUrl,
        sessionDate: detail.sessionDate,
        lesson: detail.lesson,
        note: detail.note,
        counts: detail.counts,
        records: detail.records.map((r) => ({
          id: r.id,
          studentId: r.studentId,
          studentName: r.studentName,
          studentPhone: r.studentPhone,
          studentParentPhone: r.studentParentPhone,
          schoolGrade: r.schoolGrade,
          status: r.status,
          note: r.note,
          markedAt: r.markedAt.toISOString(),
          updatedAt: r.updatedAt.toISOString(),
          consecutiveUnexcusedAbsences: r.consecutiveUnexcusedAbsences,
          hasConsecutiveAbsenceWarning: r.hasConsecutiveAbsenceWarning,
        })),
        availableLessons: detail.availableLessons,
      };
    }
  }

  return (
    <AttendanceAdminWorkspace
      classGroups={classGroups}
      todayVnDate={todayVnDate}
      currentVnMonth={currentVnMonth}
      initialSessions={initialSessions}
      initialActiveSession={initialActiveSession}
    />
  );
}
