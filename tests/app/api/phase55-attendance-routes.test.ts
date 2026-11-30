import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  AttendanceStatus,
  EnrollmentStatus,
  UserRole,
} from "@prisma/client";
import { db } from "@/lib/db";
import { getTenantSessionCookieName } from "@/modules/auth/cookies";
import { createSession } from "@/modules/auth/session";
import { createChapter, createLesson, createTerm } from "@/modules/courses/curriculum";
import { createCourse } from "@/modules/courses/service";

import {
  GET as adminSessionDetailGet,
  PATCH as adminSessionPatch,
} from "@/app/api/admin/attendance/sessions/[sessionId]/route";
import { GET as adminMonthlySummaryGet } from "@/app/api/admin/class-groups/[classGroupId]/attendance-summary/route";
import { PATCH as adminClassGroupPatch } from "@/app/api/admin/class-groups/[classGroupId]/route";
import {
  GET as adminSessionsGet,
  POST as adminSessionsPost,
} from "@/app/api/admin/class-groups/[classGroupId]/sessions/route";
import { GET as studentAttendanceGet } from "@/app/api/student/attendance/route";

describe("phase 5.5 offline attendance HTTP API routes & isolation", () => {
  const createdTenantIds: string[] = [];
  const originalEnv = { ...process.env };

  function uniqueSlug(prefix: string) {
    return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  }

  function makeContext<T extends Record<string, string>>(params: T) {
    return { params: Promise.resolve(params) };
  }

  function makeTenantRequest(
    slug: string,
    path: string,
    init?: {
      method?: string;
      cookieHeader?: string;
      jsonBody?: unknown;
    }
  ): Request {
    const host = `${slug}.webchambai.vn`;
    const headers = new Headers({ host });
    if (init?.cookieHeader) {
      headers.set("cookie", init.cookieHeader);
    }
    let body: BodyInit | undefined;
    if (init?.jsonBody !== undefined) {
      headers.set("content-type", "application/json");
      body = JSON.stringify(init.jsonBody);
    }
    return new Request(`https://${host}${path}`, {
      method: init?.method ?? "GET",
      headers,
      body,
    });
  }

  async function createTenant(prefix: string) {
    const slug = uniqueSlug(prefix);
    const tenant = await db.tenant.create({
      data: { slug, name: `Workspace ${slug}`, isActive: true },
    });
    createdTenantIds.push(tenant.id);
    return tenant;
  }

  async function createUserWithSession(input: {
    tenantId: string;
    tenantSlug: string;
    role: UserRole;
    fullName: string;
  }) {
    const rand = String(Math.floor(10_000_000 + Math.random() * 89_999_999));
    const user = await db.user.create({
      data: {
        tenantId: input.tenantId,
        role: input.role,
        phone: `09${rand}`,
        fullName: input.fullName,
        isActive: true,
        mustChangePassword: false,
      },
    });
    const session = await createSession(db, {
      tenantId: input.tenantId,
      userId: user.id,
      role: input.role,
      userAgent: "vitest",
    });
    return {
      user,
      cookieHeader: `${getTenantSessionCookieName(input.tenantSlug)}=${session.rawToken}`,
    };
  }

  beforeEach(() => {
    process.env.BASE_DOMAIN = "webchambai.vn";
    process.env.APP_URL = "https://webchambai.vn";
    process.env.SESSION_SECRET =
      "test-session-secret-that-is-longer-than-32-characters";
  });

  afterEach(async () => {
    process.env = { ...originalEnv };
    if (createdTenantIds.length > 0) {
      await db.tenant.deleteMany({
        where: { id: { in: createdTenantIds } },
      });
      createdTenantIds.length = 0;
    }
  });

  it("handles teacher roll-call, makeup lesson, scheduleText, monthly summary, student history, and role/tenant guards", async () => {
    const tenantA = await createTenant("p55-a");
    const tenantB = await createTenant("p55-b");

    const teacherA = await createUserWithSession({
      tenantId: tenantA.id,
      tenantSlug: tenantA.slug,
      role: UserRole.TEACHER,
      fullName: "Cô Mai A",
    });
    const teacherB = await createUserWithSession({
      tenantId: tenantB.id,
      tenantSlug: tenantB.slug,
      role: UserRole.TEACHER,
      fullName: "Cô Lan B",
    });
    const studentA = await createUserWithSession({
      tenantId: tenantA.id,
      tenantSlug: tenantA.slug,
      role: UserRole.STUDENT,
      fullName: "Nguyễn Minh A",
    });

    const { course, defaultClassGroup } = await createCourse(db, {
      tenantId: tenantA.id,
      title: "Toán 12 Offline",
      isPublished: true,
    });
    const term = await createTerm(db, {
      tenantId: tenantA.id,
      courseId: course.id,
      title: "Học kỳ 1",
    });
    const chapter = await createChapter(db, {
      tenantId: tenantA.id,
      termId: term.id,
      title: "Chương 1",
    });
    const lesson = await createLesson(db, {
      tenantId: tenantA.id,
      chapterId: chapter.id,
      title: "Bài 1: Khảo sát hàm số",
    });

    await db.enrollment.create({
      data: {
        userId: studentA.user.id,
        classGroupId: defaultClassGroup.id,
        status: EnrollmentStatus.ACTIVE,
      },
    });

    // 1. Teacher sets scheduleText via PATCH /api/admin/class-groups/[id]
    const scheduleRes = await adminClassGroupPatch(
      makeTenantRequest(
        tenantA.slug,
        `/api/admin/class-groups/${defaultClassGroup.id}`,
        {
          method: "PATCH",
          cookieHeader: teacherA.cookieHeader,
          jsonBody: { scheduleText: "Thứ 3 & Thứ 6 · 18:00–20:00 · Phòng 3" },
        }
      ),
      makeContext({ classGroupId: defaultClassGroup.id })
    );
    expect(scheduleRes.status).toBe(200);

    // 2. Student cannot open or edit attendance sessions (403)
    const studentTryOpen = await adminSessionsPost(
      makeTenantRequest(
        tenantA.slug,
        `/api/admin/class-groups/${defaultClassGroup.id}/sessions`,
        {
          method: "POST",
          cookieHeader: studentA.cookieHeader,
          jsonBody: { sessionDate: "2026-12-01" },
        }
      ),
      makeContext({ classGroupId: defaultClassGroup.id })
    );
    expect(studentTryOpen.status).toBe(403);

    // 3. Teacher A opens session
    const openRes = await adminSessionsPost(
      makeTenantRequest(
        tenantA.slug,
        `/api/admin/class-groups/${defaultClassGroup.id}/sessions`,
        {
          method: "POST",
          cookieHeader: teacherA.cookieHeader,
          jsonBody: { sessionDate: "2026-12-01" },
        }
      ),
      makeContext({ classGroupId: defaultClassGroup.id })
    );
    expect(openRes.status).toBe(200);
    const { session } = (await openRes.json()) as {
      session: { id: string; records: Array<{ studentId: string; status: AttendanceStatus }> };
    };
    expect(session.records).toHaveLength(1);
    expect(session.records[0]?.status).toBe(AttendanceStatus.PRESENT);

    // 4. Teacher B cannot access or patch Tenant A's session (404)
    const crossGet = await adminSessionDetailGet(
      makeTenantRequest(
        tenantB.slug,
        `/api/admin/attendance/sessions/${session.id}`,
        { cookieHeader: teacherB.cookieHeader }
      ),
      makeContext({ sessionId: session.id })
    );
    expect(crossGet.status).toBe(404);

    // 5. Teacher A marks studentA ABSENT + attaches makeup lesson
    const patchRes = await adminSessionPatch(
      makeTenantRequest(
        tenantA.slug,
        `/api/admin/attendance/sessions/${session.id}`,
        {
          method: "PATCH",
          cookieHeader: teacherA.cookieHeader,
          jsonBody: {
            lessonId: lesson.id,
            updates: [
              {
                studentId: studentA.user.id,
                status: AttendanceStatus.ABSENT,
                note: "Nghỉ không báo trước",
              },
            ],
          },
        }
      ),
      makeContext({ sessionId: session.id })
    );
    expect(patchRes.status).toBe(200);

    // 6. List sessions & monthly summary
    const listRes = await adminSessionsGet(
      makeTenantRequest(
        tenantA.slug,
        `/api/admin/class-groups/${defaultClassGroup.id}/sessions?month=2026-12`,
        { cookieHeader: teacherA.cookieHeader }
      ),
      makeContext({ classGroupId: defaultClassGroup.id })
    );
    expect(listRes.status).toBe(200);

    const summaryRes = await adminMonthlySummaryGet(
      makeTenantRequest(
        tenantA.slug,
        `/api/admin/class-groups/${defaultClassGroup.id}/attendance-summary?month=2026-12`,
        { cookieHeader: teacherA.cookieHeader }
      ),
      makeContext({ classGroupId: defaultClassGroup.id })
    );
    expect(summaryRes.status).toBe(200);
    const summaryData = (await summaryRes.json()) as {
      summary: { totalSessionsInMonth: number; students: Array<{ absentCount: number }> };
    };
    expect(summaryData.summary.totalSessionsInMonth).toBe(1);
    expect(summaryData.summary.students[0]?.absentCount).toBe(1);

    // 7. Teacher cannot call student attendance endpoint (403)
    const teacherTryStudent = await studentAttendanceGet(
      makeTenantRequest(tenantA.slug, "/api/student/attendance?month=2026-12", {
        cookieHeader: teacherA.cookieHeader,
      })
    );
    expect(teacherTryStudent.status).toBe(403);

    // 8. Student A reads their own attendance history with scheduleText & makeupLesson link
    const studentHistoryRes = await studentAttendanceGet(
      makeTenantRequest(tenantA.slug, "/api/student/attendance?month=2026-12", {
        cookieHeader: studentA.cookieHeader,
      })
    );
    expect(studentHistoryRes.status).toBe(200);
    const historyData = (await studentHistoryRes.json()) as {
      history: {
        enrolledClasses: Array<{ scheduleText: string | null }>;
        records: Array<{ status: AttendanceStatus; makeupLesson: { lessonId: string } | null }>;
      };
    };
    expect(historyData.history.enrolledClasses[0]?.scheduleText).toBe(
      "Thứ 3 & Thứ 6 · 18:00–20:00 · Phòng 3"
    );
    expect(historyData.history.records[0]?.status).toBe(AttendanceStatus.ABSENT);
    expect(historyData.history.records[0]?.makeupLesson?.lessonId).toBe(lesson.id);
  });
});
