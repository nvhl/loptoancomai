import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BankRoutingMode,
  BillingMode,
  EnrollmentStatus,
  TrialLeadStatus,
  UserRole,
} from "@prisma/client";
import { db } from "@/lib/db";
import {
  SUPER_SESSION_COOKIE_NAME,
  getTenantSessionCookieName,
} from "@/modules/auth/cookies";
import { createSession } from "@/modules/auth/session";
import { createCourse, updateClassGroup } from "@/modules/courses/service";
import * as r2Module from "@/modules/storage/r2";

import { DELETE as adminAttendanceSessionDelete } from "@/app/api/admin/attendance/sessions/[sessionId]/route";
import { POST as adminAttendanceSessionsPost } from "@/app/api/admin/class-groups/[classGroupId]/sessions/route";
import { DELETE as adminBrandingAssetsDelete } from "@/app/api/admin/branding/assets/route";
import { POST as adminBillingCyclesPost } from "@/app/api/admin/class-groups/[classGroupId]/billing-cycles/route";
import {
  DELETE as adminBillingCycleDelete,
  PATCH as adminBillingCyclePatch,
} from "@/app/api/admin/class-groups/[classGroupId]/billing-cycles/[billingCycleId]/route";
import { PATCH as adminManualAccessPatch } from "@/app/api/admin/enrollments/[enrollmentId]/manual-access/route";
import { GET as adminReportsExportExcelGet } from "@/app/api/admin/reports/export-excel/route";
import { GET as adminTrialLeadsGet } from "@/app/api/admin/trial-leads/route";
import { GET as superAdminTenantUsersGet } from "@/app/api/super-admin/tenants/[id]/users/route";
import { PATCH as superAdminTenantUserPatch } from "@/app/api/super-admin/tenants/[id]/users/[userId]/route";

const { mockCookies } = vi.hoisted(() => ({
  mockCookies: vi.fn(),
}));

vi.mock("next/headers", () => ({
  cookies: mockCookies,
}));

describe("M4 API routes (billing cycle PATCH/DELETE, attendance DELETE, branding assets DELETE, CSV search/status, super-admin users)", () => {
  const createdTenantIds: string[] = [];
  const createdUserIds: string[] = [];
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
    mockCookies.mockReset();
    mockCookies.mockResolvedValue({ get: () => undefined });
  });

  afterEach(async () => {
    process.env = { ...originalEnv };
    if (createdUserIds.length > 0) {
      await db.user.deleteMany({ where: { id: { in: createdUserIds } } });
      createdUserIds.length = 0;
    }
    if (createdTenantIds.length > 0) {
      await db.tenant.deleteMany({ where: { id: { in: createdTenantIds } } });
      createdTenantIds.length = 0;
    }
  });

  it("handles BillingCycle PATCH/DELETE, Attendance Session DELETE, Branding Asset DELETE, and Trial Lead CSV filter+search", async () => {
    const tenantA = await createTenant("m4-a");
    const tenantB = await createTenant("m4-b");
    const teacherA = await createUserWithSession({
      tenantId: tenantA.id,
      tenantSlug: tenantA.slug,
      role: UserRole.TEACHER,
      fullName: "Cô A",
    });
    const studentA = await createUserWithSession({
      tenantId: tenantA.id,
      tenantSlug: tenantA.slug,
      role: UserRole.STUDENT,
      fullName: "HS A",
    });
    const teacherB = await createUserWithSession({
      tenantId: tenantB.id,
      tenantSlug: tenantB.slug,
      role: UserRole.TEACHER,
      fullName: "Cô B",
    });

    const { defaultClassGroup } = await createCourse(db, {
      tenantId: tenantA.id,
      title: "Toán 12 M4",
      isPublished: true,
    });
    await updateClassGroup(db, {
      tenantId: tenantA.id,
      classGroupId: defaultClassGroup.id,
      billingMode: BillingMode.MONTHLY,
      tuitionAmount: 500_000,
      bankRoutingMode: BankRoutingMode.ROTATE_BY_CAP,
    });
    await db.enrollment.create({
      data: {
        userId: studentA.user.id,
        classGroupId: defaultClassGroup.id,
        status: EnrollmentStatus.ACTIVE,
      },
    });

    // 1. BillingCycle POST -> PATCH -> DELETE (and cross-tenant / student blocks)
    const createCycleRes = await adminBillingCyclesPost(
      makeTenantRequest(
        tenantA.slug,
        `/api/admin/class-groups/${defaultClassGroup.id}/billing-cycles`,
        {
          method: "POST",
          cookieHeader: teacherA.cookieHeader,
          jsonBody: {
            title: "Học phí Tháng 12/2026",
            amount: 500_000,
            dueDate: "2026-12-15T23:59:59+07:00",
            graceDays: 5,
            periodMonth: "2026-12",
          },
        }
      ),
      makeContext({ classGroupId: defaultClassGroup.id })
    );
    expect(createCycleRes.status).toBe(201);
    const createdCycleJson = (await createCycleRes.json()) as {
      billingCycle: { id: string };
    };
    const cycleId = createdCycleJson.billingCycle.id;

    const patchCycleStudent = await adminBillingCyclePatch(
      makeTenantRequest(
        tenantA.slug,
        `/api/admin/class-groups/${defaultClassGroup.id}/billing-cycles/${cycleId}`,
        {
          method: "PATCH",
          cookieHeader: studentA.cookieHeader,
          jsonBody: { title: "Hack" },
        }
      ),
      makeContext({ classGroupId: defaultClassGroup.id, billingCycleId: cycleId })
    );
    expect(patchCycleStudent.status).toBe(403);

    const patchCycleRes = await adminBillingCyclePatch(
      makeTenantRequest(
        tenantA.slug,
        `/api/admin/class-groups/${defaultClassGroup.id}/billing-cycles/${cycleId}`,
        {
          method: "PATCH",
          cookieHeader: teacherA.cookieHeader,
          jsonBody: { title: "Học phí T12 (Updated)", amount: 550_000 },
        }
      ),
      makeContext({ classGroupId: defaultClassGroup.id, billingCycleId: cycleId })
    );
    expect(patchCycleRes.status).toBe(200);
    const patchedCycleJson = (await patchCycleRes.json()) as {
      billingCycle: { title: string; amount: number };
    };
    expect(patchedCycleJson.billingCycle.title).toBe("Học phí T12 (Updated)");
    expect(patchedCycleJson.billingCycle.amount).toBe(550_000);

    const deleteCycleCross = await adminBillingCycleDelete(
      makeTenantRequest(
        tenantB.slug,
        `/api/admin/class-groups/${defaultClassGroup.id}/billing-cycles/${cycleId}`,
        { method: "DELETE", cookieHeader: teacherB.cookieHeader }
      ),
      makeContext({ classGroupId: defaultClassGroup.id, billingCycleId: cycleId })
    );
    expect(deleteCycleCross.status).toBe(404);

    const deleteCycleOk = await adminBillingCycleDelete(
      makeTenantRequest(
        tenantA.slug,
        `/api/admin/class-groups/${defaultClassGroup.id}/billing-cycles/${cycleId}`,
        { method: "DELETE", cookieHeader: teacherA.cookieHeader }
      ),
      makeContext({ classGroupId: defaultClassGroup.id, billingCycleId: cycleId })
    );
    expect(deleteCycleOk.status).toBe(200);

    // 2. Attendance session POST -> DELETE
    const createSessRes = await adminAttendanceSessionsPost(
      makeTenantRequest(
        tenantA.slug,
        `/api/admin/class-groups/${defaultClassGroup.id}/sessions`,
        {
          method: "POST",
          cookieHeader: teacherA.cookieHeader,
          jsonBody: { sessionDate: "2026-12-10" },
        }
      ),
      makeContext({ classGroupId: defaultClassGroup.id })
    );
    expect(createSessRes.status).toBe(200);
    const sessJson = (await createSessRes.json()) as { session: { id: string } };

    const delSessStudent = await adminAttendanceSessionDelete(
      makeTenantRequest(
        tenantA.slug,
        `/api/admin/attendance/sessions/${sessJson.session.id}`,
        { method: "DELETE", cookieHeader: studentA.cookieHeader }
      ),
      makeContext({ sessionId: sessJson.session.id })
    );
    expect(delSessStudent.status).toBe(403);

    const delSessOk = await adminAttendanceSessionDelete(
      makeTenantRequest(
        tenantA.slug,
        `/api/admin/attendance/sessions/${sessJson.session.id}`,
        { method: "DELETE", cookieHeader: teacherA.cookieHeader }
      ),
      makeContext({ sessionId: sessJson.session.id })
    );
    expect(delSessOk.status).toBe(200);

    // 3. Branding asset orphan cleanup route
    const deleteSpy = vi
      .spyOn(r2Module, "deleteObjectFromR2BestEffort")
      .mockResolvedValue(undefined);
    try {
      const delBrandCross = await adminBrandingAssetsDelete(
        makeTenantRequest(tenantB.slug, "/api/admin/branding/assets", {
          method: "DELETE",
          cookieHeader: teacherB.cookieHeader,
          jsonBody: { key: `tenants/${tenantA.id}/branding/2026/12/x.png` },
        })
      );
      expect(delBrandCross.status).toBe(403);

      const delBrandOk = await adminBrandingAssetsDelete(
        makeTenantRequest(tenantA.slug, "/api/admin/branding/assets", {
          method: "DELETE",
          cookieHeader: teacherA.cookieHeader,
          jsonBody: { key: `tenants/${tenantA.id}/branding/2026/12/orphan.png` },
        })
      );
      expect(delBrandOk.status).toBe(200);
      expect(await delBrandOk.json()).toEqual({ deleted: true });
    } finally {
      deleteSpy.mockRestore();
    }

    // 4. Trial Leads CSV respects both status and search
    await db.trialLead.createMany({
      data: [
        {
          tenantId: tenantA.id,
          fullName: "Lead Alpha",
          phone: "0911000111",
          status: TrialLeadStatus.NEW,
        },
        {
          tenantId: tenantA.id,
          fullName: "Lead Beta",
          phone: "0911000222",
          status: TrialLeadStatus.NEW,
        },
        {
          tenantId: tenantA.id,
          fullName: "Lead Gamma",
          phone: "0911000333",
          status: TrialLeadStatus.CONTACTED,
        },
      ],
    });

    const csvRes = await adminTrialLeadsGet(
      makeTenantRequest(
        tenantA.slug,
        "/api/admin/trial-leads?format=csv&status=NEW&search=Alpha",
        { cookieHeader: teacherA.cookieHeader }
      )
    );
    expect(csvRes.status).toBe(200);
    const csvText = await csvRes.text();
    expect(csvText).toContain("Lead Alpha");
    expect(csvText).not.toContain("Lead Beta");
    expect(csvText).not.toContain("Lead Gamma");

    // 5. Excel export returns 400 (not 500) on invalid attendanceMonth
    const { course: courseA } = await createCourse(db, {
      tenantId: tenantA.id,
      title: "Toán 12 Export Month Test",
      isPublished: true,
    });
    const examA = await db.exam.create({
      data: {
        tenantId: tenantA.id,
        courseId: courseA.id,
        title: "Đề test tháng",
        examPdfKey: `tenants/${tenantA.id}/exams/2026/12/month.pdf`,
        durationMinutes: 45,
        totalMaxScore: 10,
        isPublished: true,
        questionsSchemaJson: {
          part1: [{ questionNumber: 1, maxScore: 10 }],
          part2: [],
          part3: [],
          part4: [],
        },
        answerKeyJson: { part1: { "1": "A" }, part2: {}, part3: {} },
      },
    });
    const invalidMonthRes = await adminReportsExportExcelGet(
      makeTenantRequest(
        tenantA.slug,
        `/api/admin/reports/export-excel?scope=EXAM&targetId=${examA.id}&includeAttendance=true&attendanceMonth=2026-13`,
        { cookieHeader: teacherA.cookieHeader }
      )
    );
    expect(invalidMonthRes.status).toBe(400);
    const invalidMonthBody = (await invalidMonthRes.json()) as { error: string };
    expect(invalidMonthBody.error).toContain("YYYY-MM");
  });

  it("handles Super-Admin tenant users GET and PATCH (toggle_active, reset_password) with auth/tenant isolation", async () => {
    const tA = await createTenant("sa-users-a");
    const tB = await createTenant("sa-users-b");

    const studentA = await db.user.create({
      data: {
        tenantId: tA.id,
        phone: "0988111222",
        fullName: "HS SA Route A",
        role: UserRole.STUDENT,
        isActive: true,
      },
    });
    const studentB = await db.user.create({
      data: {
        tenantId: tB.id,
        phone: "0988111333",
        fullName: "HS SA Route B",
        role: UserRole.STUDENT,
        isActive: true,
      },
    });
    const sa = await db.user.create({
      data: {
        tenantId: null,
        phone: "0900111999",
        fullName: "SA Route",
        role: UserRole.SUPER_ADMIN,
        mustChangePassword: false,
      },
    });
    createdUserIds.push(studentA.id, studentB.id, sa.id);

    // Unauthenticated -> 401
    const unauthGet = await superAdminTenantUsersGet(
      new Request(`https://webchambai.vn/api/super-admin/tenants/${tA.id}/users`),
      makeContext({ id: tA.id })
    );
    expect(unauthGet.status).toBe(401);

    const saSession = await createSession(db, {
      userId: sa.id,
      tenantId: null,
      role: UserRole.SUPER_ADMIN,
    });
    mockCookies.mockResolvedValue({
      get: (name: string) =>
        name === SUPER_SESSION_COOKIE_NAME
          ? { value: saSession.rawToken }
          : undefined,
    });

    const listRes = await superAdminTenantUsersGet(
      new Request(
        `https://webchambai.vn/api/super-admin/tenants/${tA.id}/users?role=STUDENT`,
        { method: "GET" }
      ),
      makeContext({ id: tA.id })
    );
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as {
      users: Array<{ id: string }>;
    };
    expect(listBody.users.map((u) => u.id)).toEqual([studentA.id]);

    // Cross-tenant user -> 404
    const crossPatch = await superAdminTenantUserPatch(
      new Request(
        `https://webchambai.vn/api/super-admin/tenants/${tA.id}/users/${studentB.id}`,
        {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ action: "reset_password" }),
        }
      ),
      makeContext({ id: tA.id, userId: studentB.id })
    );
    expect(crossPatch.status).toBe(404);

    // Valid reset + toggle_active
    const resetRes = await superAdminTenantUserPatch(
      new Request(
        `https://webchambai.vn/api/super-admin/tenants/${tA.id}/users/${studentA.id}`,
        {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ action: "reset_password" }),
        }
      ),
      makeContext({ id: tA.id, userId: studentA.id })
    );
    expect(resetRes.status).toBe(200);
    const resetJson = (await resetRes.json()) as {
      user: { mustChangePassword: boolean };
    };
    expect(resetJson.user.mustChangePassword).toBe(true);

    const toggleRes = await superAdminTenantUserPatch(
      new Request(
        `https://webchambai.vn/api/super-admin/tenants/${tA.id}/users/${studentA.id}`,
        {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ action: "toggle_active", isActive: false }),
        }
      ),
      makeContext({ id: tA.id, userId: studentA.id })
    );
    expect(toggleRes.status).toBe(200);
    const toggleJson = (await toggleRes.json()) as {
      user: { isActive: boolean };
    };
    expect(toggleJson.user.isActive).toBe(false);
  });

  it("rejects NaN and rollover calendar dates like 2026-02-30 on manual-access and billing-cycles", async () => {
    const tenant = await createTenant("m4-date");
    const teacher = await createUserWithSession({
      tenantId: tenant.id,
      tenantSlug: tenant.slug,
      role: UserRole.TEACHER,
      fullName: "Cô Date Validation",
    });
    const student = await createUserWithSession({
      tenantId: tenant.id,
      tenantSlug: tenant.slug,
      role: UserRole.STUDENT,
      fullName: "HS Date Validation",
    });

    const { defaultClassGroup } = await createCourse(db, {
      tenantId: tenant.id,
      title: "Toán 12 Date Validation",
      isPublished: true,
    });
    await updateClassGroup(db, {
      tenantId: tenant.id,
      classGroupId: defaultClassGroup.id,
      billingMode: BillingMode.MONTHLY,
      tuitionAmount: 500_000,
      bankRoutingMode: BankRoutingMode.ROTATE_BY_CAP,
    });
    const enrollment = await db.enrollment.create({
      data: {
        userId: student.user.id,
        classGroupId: defaultClassGroup.id,
        status: EnrollmentStatus.ACTIVE,
      },
    });

    const validCycleRes = await adminBillingCyclesPost(
      makeTenantRequest(
        tenant.slug,
        `/api/admin/class-groups/${defaultClassGroup.id}/billing-cycles`,
        {
          method: "POST",
          cookieHeader: teacher.cookieHeader,
          jsonBody: {
            title: "Kỳ hợp lệ",
            amount: 500_000,
            dueDate: "2026-12-15T23:59:59+07:00",
            periodMonth: "2026-12",
          },
        }
      ),
      makeContext({ classGroupId: defaultClassGroup.id })
    );
    expect(validCycleRes.status).toBe(201);
    const { billingCycle } = (await validCycleRes.json()) as {
      billingCycle: { id: string };
    };

    const badDates = [
      "not-a-date",
      "2026-02-30",
      "2026-02-30T16:59:59.999Z",
      "2026-04-31",
    ];

    for (const badDate of badDates) {
      const manualRes = await adminManualAccessPatch(
        makeTenantRequest(
          tenant.slug,
          `/api/admin/enrollments/${enrollment.id}/manual-access`,
          {
            method: "PATCH",
            cookieHeader: teacher.cookieHeader,
            jsonBody: { manualAccessUntil: badDate },
          }
        ),
        makeContext({ enrollmentId: enrollment.id })
      );
      expect(manualRes.status).toBe(400);

      const postCycleRes = await adminBillingCyclesPost(
        makeTenantRequest(
          tenant.slug,
          `/api/admin/class-groups/${defaultClassGroup.id}/billing-cycles`,
          {
            method: "POST",
            cookieHeader: teacher.cookieHeader,
            jsonBody: {
              title: "Kỳ sai ngày",
              amount: 500_000,
              dueDate: badDate,
              periodMonth: "2026-12",
            },
          }
        ),
        makeContext({ classGroupId: defaultClassGroup.id })
      );
      expect(postCycleRes.status).toBe(400);

      const patchCycleRes = await adminBillingCyclePatch(
        makeTenantRequest(
          tenant.slug,
          `/api/admin/class-groups/${defaultClassGroup.id}/billing-cycles/${billingCycle.id}`,
          {
            method: "PATCH",
            cookieHeader: teacher.cookieHeader,
            jsonBody: { dueDate: badDate },
          }
        ),
        makeContext({
          classGroupId: defaultClassGroup.id,
          billingCycleId: billingCycle.id,
        })
      );
      expect(patchCycleRes.status).toBe(400);
    }

    const unchangedEnrollment = await db.enrollment.findUniqueOrThrow({
      where: { id: enrollment.id },
      select: { manualAccessUntil: true },
    });
    expect(unchangedEnrollment.manualAccessUntil).toBeNull();
  });
});
