import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ExcelJS from "exceljs";
import {
  BankRoutingMode,
  BillingMode,
  EnrollmentStatus,
  UserRole,
} from "@prisma/client";
import { db } from "@/lib/db";
import { getTenantSessionCookieName } from "@/modules/auth/cookies";
import { hashPassword, verifyPassword } from "@/modules/auth/password";
import { createSession, validateSessionToken } from "@/modules/auth/session";
import { createClassGroup, createCourse, updateClassGroup } from "@/modules/courses/service";
import {
  addLessonDocument,
  addLessonVideo,
  createChapter,
  createLesson,
  createTerm,
} from "@/modules/courses/curriculum";
import * as r2Module from "@/modules/storage/r2";
import { createBankAccount } from "@/modules/tuition/bank-routing";

import {
  GET as coursesGet,
  POST as coursesPost,
} from "@/app/api/admin/courses/route";
import {
  DELETE as courseDelete,
  GET as courseDetailGet,
  PATCH as coursePatch,
} from "@/app/api/admin/courses/[courseId]/route";
import { POST as courseClassGroupsPost } from "@/app/api/admin/courses/[courseId]/class-groups/route";
import { POST as courseTermsPost } from "@/app/api/admin/courses/[courseId]/terms/route";
import {
  DELETE as classGroupDelete,
  PATCH as classGroupPatch,
} from "@/app/api/admin/class-groups/[classGroupId]/route";
import {
  GET as enrollmentsGet,
  PATCH as enrollmentsPatch,
  POST as enrollmentsApprovePost,
} from "@/app/api/admin/class-groups/[classGroupId]/enrollments/route";
import { POST as importExcelPost } from "@/app/api/admin/class-groups/[classGroupId]/import-excel/route";
import { GET as importTemplateGet } from "@/app/api/admin/class-groups/[classGroupId]/import-template/route";
import { POST as resetPasswordPost } from "@/app/api/admin/class-groups/[classGroupId]/reset-password/route";
import {
  DELETE as termDelete,
  PATCH as termPatch,
} from "@/app/api/admin/curriculum/terms/[termId]/route";
import { POST as termChaptersPost } from "@/app/api/admin/curriculum/terms/[termId]/chapters/route";
import {
  DELETE as chapterDelete,
  PATCH as chapterPatch,
} from "@/app/api/admin/curriculum/chapters/[chapterId]/route";
import { POST as chapterLessonsPost } from "@/app/api/admin/curriculum/chapters/[chapterId]/lessons/route";
import {
  DELETE as lessonDelete,
  PATCH as lessonPatch,
} from "@/app/api/admin/curriculum/lessons/[lessonId]/route";
import {
  DELETE as lessonDocumentOrphanDelete,
  POST as lessonDocumentsPost,
} from "@/app/api/admin/curriculum/lessons/[lessonId]/documents/route";
import {
  DELETE as documentDelete,
  GET as documentGet,
  PATCH as documentPatch,
} from "@/app/api/admin/curriculum/documents/[documentId]/route";
import { POST as lessonVideosPost } from "@/app/api/admin/curriculum/lessons/[lessonId]/videos/route";
import {
  DELETE as videoDelete,
  PATCH as videoPatch,
} from "@/app/api/admin/curriculum/videos/[videoId]/route";
import { POST as curriculumReorderPost } from "@/app/api/admin/curriculum/reorder/route";
import { POST as billingCyclesPost } from "@/app/api/admin/class-groups/[classGroupId]/billing-cycles/route";
import { PATCH as billingCyclePatch } from "@/app/api/admin/class-groups/[classGroupId]/billing-cycles/[billingCycleId]/route";
import { PATCH as manualAccessPatch } from "@/app/api/admin/enrollments/[enrollmentId]/manual-access/route";

describe("phase 2 teacher admin HTTP API routes & cross-tenant IDOR guards", () => {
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
    slug: string | null,
    path: string,
    init?: {
      method?: string;
      cookieHeader?: string;
      jsonBody?: unknown;
      rawBody?: BodyInit;
      headers?: Record<string, string>;
    }
  ): Request {
    const host = slug ? `${slug}.webchambai.vn` : "webchambai.vn";
    const headers = new Headers(init?.headers);
    headers.set("host", host);
    if (init?.cookieHeader) {
      headers.set("cookie", init.cookieHeader);
    }

    let body: BodyInit | undefined = init?.rawBody;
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

  async function createTenant(slugPrefix: string, isActive = true) {
    const slug = uniqueSlug(slugPrefix);
    const tenant = await db.tenant.create({
      data: {
        slug,
        name: `Workspace ${slug}`,
        isActive,
      },
    });
    createdTenantIds.push(tenant.id);
    return tenant;
  }

  async function createUserWithSession(input: {
    tenantId: string;
    tenantSlug: string;
    role: UserRole;
    phone?: string;
    fullName?: string;
    password?: string;
    mustChangePassword?: boolean;
  }) {
    const rand = String(Math.floor(10000000 + Math.random() * 89999999));
    const user = await db.user.create({
      data: {
        tenantId: input.tenantId,
        role: input.role,
        phone: input.phone ?? `09${rand}`,
        fullName: input.fullName ?? "Người dùng test",
        passwordHash: input.password
          ? await hashPassword(input.password)
          : undefined,
        mustChangePassword: input.mustChangePassword ?? false,
        isActive: true,
      },
    });
    createdUserIds.push(user.id);

    const session = await createSession(db, {
      userId: user.id,
      tenantId: input.tenantId,
      role: input.role,
    });
    const cookieHeader = `${getTenantSessionCookieName(input.tenantSlug)}=${session.rawToken}`;
    return { user, session, cookieHeader };
  }

  async function buildWorkbookBuffer(
    rows: Array<[string, string, string?, string?]>
  ): Promise<Buffer> {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("HocSinh");
    sheet.addRow(["Họ tên", "Số điện thoại", "Trường / Lớp", "Mật khẩu ban đầu"]);
    for (const row of rows) {
      const added = sheet.addRow(row);
      added.getCell(2).numFmt = "@";
    }
    const raw = await workbook.xlsx.writeBuffer();
    return Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
  }

  beforeEach(() => {
    process.env.APP_URL = "https://webchambai.vn";
    process.env.BASE_DOMAIN = "webchambai.vn";
    process.env.SESSION_SECRET =
      "test-session-secret-that-is-at-least-32-chars-long";
    process.env.R2_ACCOUNT_ID = "test-account-id";
    process.env.R2_ACCESS_KEY_ID = "test-access-key-id";
    process.env.R2_SECRET_ACCESS_KEY = "test-secret-access-key";
    process.env.R2_BUCKET_NAME = "webchambai-private";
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

  it("enforces 400/401/403 tenant, session, onboarding, and TEACHER role gates", async () => {
    const activeTenant = await createTenant("co-gate", true);
    const inactiveTenant = await createTenant("co-locked", false);

    const student = await createUserWithSession({
      tenantId: activeTenant.id,
      tenantSlug: activeTenant.slug,
      role: UserRole.STUDENT,
      fullName: "Học sinh",
    });

    const onboardingTeacher = await createUserWithSession({
      tenantId: activeTenant.id,
      tenantSlug: activeTenant.slug,
      role: UserRole.TEACHER,
      fullName: "Cô chưa đổi MK",
      mustChangePassword: true,
    });

    const missingTenantRes = await coursesGet(
      makeTenantRequest(null, "/api/admin/courses")
    );
    expect(missingTenantRes.status).toBe(400);
    expect(await missingTenantRes.json()).toMatchObject({ code: "TENANT_REQUIRED" });

    const inactiveTenantRes = await coursesGet(
      makeTenantRequest(inactiveTenant.slug, "/api/admin/courses")
    );
    expect(inactiveTenantRes.status).toBe(403);
    expect(await inactiveTenantRes.json()).toMatchObject({ code: "TENANT_DISABLED" });

    const unauthRes = await coursesGet(
      makeTenantRequest(activeTenant.slug, "/api/admin/courses")
    );
    expect(unauthRes.status).toBe(401);
    expect(await unauthRes.json()).toMatchObject({ code: "UNAUTHORIZED" });

    const studentRes = await coursesPost(
      makeTenantRequest(activeTenant.slug, "/api/admin/courses", {
        method: "POST",
        cookieHeader: student.cookieHeader,
        jsonBody: { title: "Toán 12" },
      })
    );
    expect(studentRes.status).toBe(403);
    expect(await studentRes.json()).toMatchObject({ code: "FORBIDDEN" });

    const onboardingRes = await coursesGet(
      makeTenantRequest(activeTenant.slug, "/api/admin/courses", {
        cookieHeader: onboardingTeacher.cookieHeader,
      })
    );
    expect(onboardingRes.status).toBe(403);
    expect(await onboardingRes.json()).toMatchObject({
      code: "ONBOARDING_INCOMPLETE",
    });
  });

  it("supports full teacher Course, ClassGroup, Roster, Reset Password, and Excel Import workflows", async () => {
    const tenant = await createTenant("co-admin-flow");
    const teacher = await createUserWithSession({
      tenantId: tenant.id,
      tenantSlug: tenant.slug,
      role: UserRole.TEACHER,
      fullName: "Cô Minh",
    });

    // 1. Create Course (+ default ClassGroup) & list courses
    const createCourseRes = await coursesPost(
      makeTenantRequest(tenant.slug, "/api/admin/courses", {
        method: "POST",
        cookieHeader: teacher.cookieHeader,
        jsonBody: {
          title: "Toán 12 Ôn thi THPT",
          gradeLevel: "Lớp 12",
          description: "Chuyên đề hàm số và tích phân",
          isPublished: true,
          defaultClassName: "Ca Sáng CN",
          defaultJoinCode: "TOAN12A",
        },
      })
    );
    expect(createCourseRes.status).toBe(201);
    const createdCourseBody = (await createCourseRes.json()) as {
      course: { id: string; title: string; isPublished: boolean };
      defaultClassGroup: { id: string; name: string; joinCode: string };
    };
    expect(createdCourseBody.course.title).toBe("Toán 12 Ôn thi THPT");
    expect(createdCourseBody.defaultClassGroup.joinCode).toBe("TOAN12A");

    const listRes = await coursesGet(
      makeTenantRequest(tenant.slug, "/api/admin/courses", {
        cookieHeader: teacher.cookieHeader,
      })
    );
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as {
      courses: Array<{ id: string; classGroupCount: number }>;
    };
    expect(listBody.courses).toHaveLength(1);
    expect(listBody.courses[0].classGroupCount).toBe(1);

    const courseId = createdCourseBody.course.id;
    const defaultGroupId = createdCourseBody.defaultClassGroup.id;

    // 2. Patch course + create second ClassGroup + patch ClassGroup
    const patchCourseRes = await coursePatch(
      makeTenantRequest(tenant.slug, `/api/admin/courses/${courseId}`, {
        method: "PATCH",
        cookieHeader: teacher.cookieHeader,
        jsonBody: { title: "Toán 12 Chuyên sâu" },
      }),
      makeContext({ courseId })
    );
    expect(patchCourseRes.status).toBe(200);
    expect(
      ((await patchCourseRes.json()) as { course: { title: string } }).course.title
    ).toBe("Toán 12 Chuyên sâu");

    const createGroupRes = await courseClassGroupsPost(
      makeTenantRequest(
        tenant.slug,
        `/api/admin/courses/${courseId}/class-groups`,
        {
          method: "POST",
          cookieHeader: teacher.cookieHeader,
          jsonBody: { name: "Ca Tối T4", joinCode: "TOAN12B", autoApproveJoin: false },
        }
      ),
      makeContext({ courseId })
    );
    expect(createGroupRes.status).toBe(201);
    const groupB = (
      (await createGroupRes.json()) as {
        classGroup: { id: string; joinCode: string };
      }
    ).classGroup;

    const patchGroupRes = await classGroupPatch(
      makeTenantRequest(tenant.slug, `/api/admin/class-groups/${groupB.id}`, {
        method: "PATCH",
        cookieHeader: teacher.cookieHeader,
        jsonBody: { name: "Ca Tối Thứ 4", autoApproveJoin: true },
      }),
      makeContext({ classGroupId: groupB.id })
    );
    expect(patchGroupRes.status).toBe(200);
    expect(
      ((await patchGroupRes.json()) as { classGroup: { name: string } }).classGroup
        .name
    ).toBe("Ca Tối Thứ 4");

    // 3. Roster: Pending/Active/Suspended, single/bulk approval, cross-classGroup guard
    const student1 = await createUserWithSession({
      tenantId: tenant.id,
      tenantSlug: tenant.slug,
      role: UserRole.STUDENT,
      fullName: "Nguyễn Minh An",
      phone: "0912340001",
      password: "OldPassword1",
    });
    const student2 = await createUserWithSession({
      tenantId: tenant.id,
      tenantSlug: tenant.slug,
      role: UserRole.STUDENT,
      fullName: "Trần Bảo Bình",
      phone: "0912340002",
    });
    const studentOtherGroup = await createUserWithSession({
      tenantId: tenant.id,
      tenantSlug: tenant.slug,
      role: UserRole.STUDENT,
      fullName: "Lê Quốc Cường",
      phone: "0912340003",
    });

    const pending1 = await db.enrollment.create({
      data: {
        userId: student1.user.id,
        classGroupId: defaultGroupId,
        status: EnrollmentStatus.PENDING,
      },
    });
    await db.enrollment.create({
      data: {
        userId: student2.user.id,
        classGroupId: defaultGroupId,
        status: EnrollmentStatus.PENDING,
      },
    });
    const otherEnrollment = await db.enrollment.create({
      data: {
        userId: studentOtherGroup.user.id,
        classGroupId: groupB.id,
        status: EnrollmentStatus.PENDING,
      },
    });

    const filteredRosterRes = await enrollmentsGet(
      makeTenantRequest(
        tenant.slug,
        `/api/admin/class-groups/${defaultGroupId}/enrollments?status=PENDING&search=Minh`,
        { cookieHeader: teacher.cookieHeader }
      ),
      makeContext({ classGroupId: defaultGroupId })
    );
    expect(filteredRosterRes.status).toBe(200);
    const filteredRoster = (await filteredRosterRes.json()) as {
      enrollments: Array<{ id: string; student: { fullName: string } }>;
    };
    expect(filteredRoster.enrollments).toHaveLength(1);
    expect(filteredRoster.enrollments[0].id).toBe(pending1.id);

    // Approve single enrollment
    const approveOneRes = await enrollmentsApprovePost(
      makeTenantRequest(
        tenant.slug,
        `/api/admin/class-groups/${defaultGroupId}/enrollments`,
        {
          method: "POST",
          cookieHeader: teacher.cookieHeader,
          jsonBody: { enrollmentIds: [pending1.id] },
        }
      ),
      makeContext({ classGroupId: defaultGroupId })
    );
    expect(approveOneRes.status).toBe(200);
    expect(await approveOneRes.json()).toEqual({ approvedCount: 1 });

    // Approve remaining pending enrollments with empty body
    const approveAllRes = await enrollmentsApprovePost(
      makeTenantRequest(
        tenant.slug,
        `/api/admin/class-groups/${defaultGroupId}/enrollments`,
        {
          method: "POST",
          cookieHeader: teacher.cookieHeader,
        }
      ),
      makeContext({ classGroupId: defaultGroupId })
    );
    expect(approveAllRes.status).toBe(200);
    expect(await approveAllRes.json()).toEqual({ approvedCount: 1 });

    // Reject PATCH when enrollmentId belongs to a different classGroup in same tenant
    const wrongGroupPatchRes = await enrollmentsPatch(
      makeTenantRequest(
        tenant.slug,
        `/api/admin/class-groups/${defaultGroupId}/enrollments`,
        {
          method: "PATCH",
          cookieHeader: teacher.cookieHeader,
          jsonBody: {
            enrollmentId: otherEnrollment.id,
            status: EnrollmentStatus.SUSPENDED,
          },
        }
      ),
      makeContext({ classGroupId: defaultGroupId })
    );
    expect(wrongGroupPatchRes.status).toBe(404);

    // Suspend student1 in defaultGroupId
    const suspendRes = await enrollmentsPatch(
      makeTenantRequest(
        tenant.slug,
        `/api/admin/class-groups/${defaultGroupId}/enrollments`,
        {
          method: "PATCH",
          cookieHeader: teacher.cookieHeader,
          jsonBody: {
            enrollmentId: pending1.id,
            status: EnrollmentStatus.SUSPENDED,
          },
        }
      ),
      makeContext({ classGroupId: defaultGroupId })
    );
    expect(suspendRes.status).toBe(200);
    expect(
      ((await suspendRes.json()) as { enrollment: { status: EnrollmentStatus } })
        .enrollment.status
    ).toBe(EnrollmentStatus.SUSPENDED);

    // 4. 1-click password reset (enforces enrollment in classGroupId)
    const wrongGroupResetRes = await resetPasswordPost(
      makeTenantRequest(
        tenant.slug,
        `/api/admin/class-groups/${defaultGroupId}/reset-password`,
        {
          method: "POST",
          cookieHeader: teacher.cookieHeader,
          jsonBody: { studentUserId: studentOtherGroup.user.id },
        }
      ),
      makeContext({ classGroupId: defaultGroupId })
    );
    expect(wrongGroupResetRes.status).toBe(404);

    const resetRes = await resetPasswordPost(
      makeTenantRequest(
        tenant.slug,
        `/api/admin/class-groups/${defaultGroupId}/reset-password`,
        {
          method: "POST",
          cookieHeader: teacher.cookieHeader,
          jsonBody: { studentUserId: student1.user.id },
        }
      ),
      makeContext({ classGroupId: defaultGroupId })
    );
    expect(resetRes.status).toBe(200);
    expect(await resetRes.json()).toMatchObject({
      userId: student1.user.id,
      mustChangePassword: true,
      revokedSessionCount: 1,
    });
    const refreshedStudent1 = await db.user.findUniqueOrThrow({
      where: { id: student1.user.id },
    });
    expect(
      await verifyPassword("123456", refreshedStudent1.passwordHash!)
    ).toBe(true);
    expect(
      await validateSessionToken(db, student1.session.rawToken, {
        expectedTenantId: tenant.id,
      })
    ).toBeNull();

    // 5. Excel template download & multipart import validation
    const tplRes = await importTemplateGet(
      makeTenantRequest(
        tenant.slug,
        `/api/admin/class-groups/${defaultGroupId}/import-template`,
        { cookieHeader: teacher.cookieHeader }
      ),
      makeContext({ classGroupId: defaultGroupId })
    );
    expect(tplRes.status).toBe(200);
    expect(tplRes.headers.get("content-type")).toBe(
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    );
    expect(tplRes.headers.get("content-disposition")).toBe(
      'attachment; filename="mau-nhap-hoc-sinh.xlsx"'
    );
    const tplWb = new ExcelJS.Workbook();
    await tplWb.xlsx.load(Buffer.from(await tplRes.arrayBuffer()) as never);
    expect(tplWb.worksheets[0].getRow(1).getCell(1).value).toBe("Họ tên");

    // Reject missing file
    const missingFileForm = new FormData();
    const missingFileRes = await importExcelPost(
      makeTenantRequest(
        tenant.slug,
        `/api/admin/class-groups/${defaultGroupId}/import-excel`,
        {
          method: "POST",
          cookieHeader: teacher.cookieHeader,
          rawBody: missingFileForm,
        }
      ),
      makeContext({ classGroupId: defaultGroupId })
    );
    expect(missingFileRes.status).toBe(400);

    // Reject > 5MB file
    const oversizedForm = new FormData();
    oversizedForm.append(
      "file",
      new File([new Uint8Array(5 * 1024 * 1024 + 1)], "too-big.xlsx", {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      })
    );
    const oversizedRes = await importExcelPost(
      makeTenantRequest(
        tenant.slug,
        `/api/admin/class-groups/${defaultGroupId}/import-excel`,
        {
          method: "POST",
          cookieHeader: teacher.cookieHeader,
          rawBody: oversizedForm,
        }
      ),
      makeContext({ classGroupId: defaultGroupId })
    );
    expect(oversizedRes.status).toBe(400);

    // Reject non-xlsx file
    const badExtForm = new FormData();
    badExtForm.append(
      "file",
      new File(["ho ten,sdt"], "students.csv", { type: "text/csv" })
    );
    const badExtRes = await importExcelPost(
      makeTenantRequest(
        tenant.slug,
        `/api/admin/class-groups/${defaultGroupId}/import-excel`,
        {
          method: "POST",
          cookieHeader: teacher.cookieHeader,
          rawBody: badExtForm,
        }
      ),
      makeContext({ classGroupId: defaultGroupId })
    );
    expect(badExtRes.status).toBe(400);

    // Valid Excel import
    const excelBuffer = await buildWorkbookBuffer([
      ["Phạm Gia Huy", "0912349901", "12A1", ""],
      ["Hoàng Lan Chi", "912349902", "12A2", "Secret123"],
      ["Sai SĐT", "12345", "12A3", ""],
    ]);
    const validForm = new FormData();
    validForm.append(
      "file",
      new File([new Uint8Array(excelBuffer)], "danh-sach.xlsx", {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      })
    );
    const importRes = await importExcelPost(
      makeTenantRequest(
        tenant.slug,
        `/api/admin/class-groups/${defaultGroupId}/import-excel`,
        {
          method: "POST",
          cookieHeader: teacher.cookieHeader,
          rawBody: validForm,
        }
      ),
      makeContext({ classGroupId: defaultGroupId })
    );
    expect(importRes.status).toBe(200);
    const importBody = (await importRes.json()) as {
      totalRows: number;
      createdCount: number;
      errors: Array<{ row: number }>;
    };
    expect(importBody.totalRows).toBe(3);
    expect(importBody.createdCount).toBe(2);
    expect(importBody.errors).toHaveLength(1);
  });

  it("supports 3-level curriculum tree, R2 document preview/delete, and YouTube videos", async () => {
    const tenant = await createTenant("co-curriculum");
    const teacher = await createUserWithSession({
      tenantId: tenant.id,
      tenantSlug: tenant.slug,
      role: UserRole.TEACHER,
    });

    const { course } = await createCourse(db, {
      tenantId: tenant.id,
      title: "Vật lý 12",
    });

    // Term
    const termRes = await courseTermsPost(
      makeTenantRequest(tenant.slug, `/api/admin/courses/${course.id}/terms`, {
        method: "POST",
        cookieHeader: teacher.cookieHeader,
        jsonBody: { title: "Học kỳ 1", sortOrder: 1 },
      }),
      makeContext({ courseId: course.id })
    );
    expect(termRes.status).toBe(201);
    const termId = ((await termRes.json()) as { term: { id: string } }).term.id;

    const patchTermRes = await termPatch(
      makeTenantRequest(tenant.slug, `/api/admin/curriculum/terms/${termId}`, {
        method: "PATCH",
        cookieHeader: teacher.cookieHeader,
        jsonBody: { title: "Học kỳ I" },
      }),
      makeContext({ termId })
    );
    expect(patchTermRes.status).toBe(200);

    // Chapter
    const chapterRes = await termChaptersPost(
      makeTenantRequest(
        tenant.slug,
        `/api/admin/curriculum/terms/${termId}/chapters`,
        {
          method: "POST",
          cookieHeader: teacher.cookieHeader,
          jsonBody: { title: "Chương 1: Dao động cơ", unlockLocked: false },
        }
      ),
      makeContext({ termId })
    );
    expect(chapterRes.status).toBe(201);
    const chapterId = (
      (await chapterRes.json()) as { chapter: { id: string } }
    ).chapter.id;

    const patchChapterRes = await chapterPatch(
      makeTenantRequest(
        tenant.slug,
        `/api/admin/curriculum/chapters/${chapterId}`,
        {
          method: "PATCH",
          cookieHeader: teacher.cookieHeader,
          jsonBody: { isFreePreview: true },
        }
      ),
      makeContext({ chapterId })
    );
    expect(patchChapterRes.status).toBe(200);

    // Lesson
    const lessonRes = await chapterLessonsPost(
      makeTenantRequest(
        tenant.slug,
        `/api/admin/curriculum/chapters/${chapterId}/lessons`,
        {
          method: "POST",
          cookieHeader: teacher.cookieHeader,
          jsonBody: {
            title: "Bài 1: Dao động điều hòa",
            contentNote: "Xem kỹ công thức vận tốc cực đại.",
          },
        }
      ),
      makeContext({ chapterId })
    );
    expect(lessonRes.status).toBe(201);
    const lessonId = ((await lessonRes.json()) as { lesson: { id: string } })
      .lesson.id;

    const patchLessonRes = await lessonPatch(
      makeTenantRequest(
        tenant.slug,
        `/api/admin/curriculum/lessons/${lessonId}`,
        {
          method: "PATCH",
          cookieHeader: teacher.cookieHeader,
          jsonBody: { isFreePreview: true },
        }
      ),
      makeContext({ lessonId })
    );
    expect(patchLessonRes.status).toBe(200);

    // Document create + preview GET + delete
    const docRes = await lessonDocumentsPost(
      makeTenantRequest(
        tenant.slug,
        `/api/admin/curriculum/lessons/${lessonId}/documents`,
        {
          method: "POST",
          cookieHeader: teacher.cookieHeader,
          jsonBody: {
            title: "Phiếu bài tập số 1.pdf",
            r2Key: `tenants/${tenant.id}/lessons/2026/11/bai-tap-1.pdf`,
            allowDownload: false,
          },
        }
      ),
      makeContext({ lessonId })
    );
    expect(docRes.status).toBe(201);
    const docId = ((await docRes.json()) as { document: { id: string } }).document
      .id;

    const docPreviewRes = await documentGet(
      makeTenantRequest(
        tenant.slug,
        `/api/admin/curriculum/documents/${docId}`,
        { cookieHeader: teacher.cookieHeader }
      ),
      makeContext({ documentId: docId })
    );
    expect(docPreviewRes.status).toBe(200);
    expect(docPreviewRes.headers.get("cache-control")).toBe("no-store");
    const docPreviewBody = (await docPreviewRes.json()) as {
      url: string;
      allowDownload: boolean;
      title: string;
    };
    expect(docPreviewBody.title).toBe("Phiếu bài tập số 1.pdf");
    expect(docPreviewBody.allowDownload).toBe(false);
    expect(docPreviewBody.url).toContain("r2.cloudflarestorage.com");

    // Video create + delete
    const videoRes = await lessonVideosPost(
      makeTenantRequest(
        tenant.slug,
        `/api/admin/curriculum/lessons/${lessonId}/videos`,
        {
          method: "POST",
          cookieHeader: teacher.cookieHeader,
          jsonBody: {
            title: "Video chữa bài 1",
            youtubeUrl: "https://youtu.be/dQw4w9WgXcQ",
          },
        }
      ),
      makeContext({ lessonId })
    );
    expect(videoRes.status).toBe(201);
    const videoBody = (await videoRes.json()) as {
      video: { id: string; embedUrl: string };
    };
    expect(videoBody.video.embedUrl).toBe(
      "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0"
    );

    // Course detail GET includes full tree
    const detailRes = await courseDetailGet(
      makeTenantRequest(tenant.slug, `/api/admin/courses/${course.id}`, {
        cookieHeader: teacher.cookieHeader,
      }),
      makeContext({ courseId: course.id })
    );
    expect(detailRes.status).toBe(200);
    const detailBody = (await detailRes.json()) as {
      course: { terms: Array<{ chapters: Array<{ lessons: unknown[] }> }> };
    };
    expect(detailBody.course.terms[0].chapters[0].lessons).toHaveLength(1);

    // Delete video, document, lesson, chapter, term
    expect(
      (
        await videoDelete(
          makeTenantRequest(
            tenant.slug,
            `/api/admin/curriculum/videos/${videoBody.video.id}`,
            { method: "DELETE", cookieHeader: teacher.cookieHeader }
          ),
          makeContext({ videoId: videoBody.video.id })
        )
      ).status
    ).toBe(200);

    expect(
      (
        await documentDelete(
          makeTenantRequest(
            tenant.slug,
            `/api/admin/curriculum/documents/${docId}`,
            { method: "DELETE", cookieHeader: teacher.cookieHeader }
          ),
          makeContext({ documentId: docId })
        )
      ).status
    ).toBe(200);

    expect(
      (
        await lessonDelete(
          makeTenantRequest(
            tenant.slug,
            `/api/admin/curriculum/lessons/${lessonId}`,
            { method: "DELETE", cookieHeader: teacher.cookieHeader }
          ),
          makeContext({ lessonId })
        )
      ).status
    ).toBe(200);

    expect(
      (
        await chapterDelete(
          makeTenantRequest(
            tenant.slug,
            `/api/admin/curriculum/chapters/${chapterId}`,
            { method: "DELETE", cookieHeader: teacher.cookieHeader }
          ),
          makeContext({ chapterId })
        )
      ).status
    ).toBe(200);

    expect(
      (
        await termDelete(
          makeTenantRequest(
            tenant.slug,
            `/api/admin/curriculum/terms/${termId}`,
            { method: "DELETE", cookieHeader: teacher.cookieHeader }
          ),
          makeContext({ termId })
        )
      ).status
    ).toBe(200);
  });

  it("blocks cross-tenant IDOR across all admin HTTP routes (404/403)", async () => {
    const tenantA = await createTenant("co-a-idor");
    const tenantB = await createTenant("co-b-idor");

    const teacherB = await createUserWithSession({
      tenantId: tenantB.id,
      tenantSlug: tenantB.slug,
      role: UserRole.TEACHER,
    });
    const studentA = await createUserWithSession({
      tenantId: tenantA.id,
      tenantSlug: tenantA.slug,
      role: UserRole.STUDENT,
    });

    const { course: courseA } = await createCourse(db, {
      tenantId: tenantA.id,
      title: "Khóa A",
    });
    const groupA = await createClassGroup(db, {
      tenantId: tenantA.id,
      courseId: courseA.id,
      name: "Lớp A",
    });
    const enrollmentA = await db.enrollment.create({
      data: {
        userId: studentA.user.id,
        classGroupId: groupA.id,
        status: EnrollmentStatus.PENDING,
      },
    });
    const termA = await createTerm(db, {
      tenantId: tenantA.id,
      courseId: courseA.id,
      title: "Kỳ A",
    });
    const chapterA = await createChapter(db, {
      tenantId: tenantA.id,
      termId: termA.id,
      title: "Chương A",
    });
    const lessonA = await createLesson(db, {
      tenantId: tenantA.id,
      chapterId: chapterA.id,
      title: "Bài A",
    });
    const docA = await addLessonDocument(db, {
      tenantId: tenantA.id,
      lessonId: lessonA.id,
      title: "Doc A",
      r2Key: `tenants/${tenantA.id}/lessons/2026/11/doc-a.pdf`,
    });
    const videoA = await addLessonVideo(db, {
      tenantId: tenantA.id,
      lessonId: lessonA.id,
      title: "Video A",
      youtubeUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    });

    const { course: courseB } = await createCourse(db, {
      tenantId: tenantB.id,
      title: "Khóa B",
    });
    const termB = await createTerm(db, {
      tenantId: tenantB.id,
      courseId: courseB.id,
      title: "Kỳ B",
    });
    const chapterB = await createChapter(db, {
      tenantId: tenantB.id,
      termId: termB.id,
      title: "Chương B",
    });
    const lessonB = await createLesson(db, {
      tenantId: tenantB.id,
      chapterId: chapterB.id,
      title: "Bài B",
    });

    const bCookie = teacherB.cookieHeader;
    const bSlug = tenantB.slug;

    // Cross-tenant course & classGroup routes
    expect(
      (
        await courseDetailGet(
          makeTenantRequest(bSlug, `/api/admin/courses/${courseA.id}`, {
            cookieHeader: bCookie,
          }),
          makeContext({ courseId: courseA.id })
        )
      ).status
    ).toBe(404);

    expect(
      (
        await coursePatch(
          makeTenantRequest(bSlug, `/api/admin/courses/${courseA.id}`, {
            method: "PATCH",
            cookieHeader: bCookie,
            jsonBody: { title: "Hijacked" },
          }),
          makeContext({ courseId: courseA.id })
        )
      ).status
    ).toBe(404);

    expect(
      (
        await courseClassGroupsPost(
          makeTenantRequest(
            bSlug,
            `/api/admin/courses/${courseA.id}/class-groups`,
            {
              method: "POST",
              cookieHeader: bCookie,
              jsonBody: { name: "Lớp lạ" },
            }
          ),
          makeContext({ courseId: courseA.id })
        )
      ).status
    ).toBe(404);

    expect(
      (
        await classGroupPatch(
          makeTenantRequest(bSlug, `/api/admin/class-groups/${groupA.id}`, {
            method: "PATCH",
            cookieHeader: bCookie,
            jsonBody: { name: "Hijacked" },
          }),
          makeContext({ classGroupId: groupA.id })
        )
      ).status
    ).toBe(404);

    // Cross-tenant roster, template, import, password reset
    expect(
      (
        await enrollmentsGet(
          makeTenantRequest(
            bSlug,
            `/api/admin/class-groups/${groupA.id}/enrollments`,
            { cookieHeader: bCookie }
          ),
          makeContext({ classGroupId: groupA.id })
        )
      ).status
    ).toBe(404);

    expect(
      (
        await enrollmentsApprovePost(
          makeTenantRequest(
            bSlug,
            `/api/admin/class-groups/${groupA.id}/enrollments`,
            { method: "POST", cookieHeader: bCookie }
          ),
          makeContext({ classGroupId: groupA.id })
        )
      ).status
    ).toBe(404);

    expect(
      (
        await enrollmentsPatch(
          makeTenantRequest(
            bSlug,
            `/api/admin/class-groups/${groupA.id}/enrollments`,
            {
              method: "PATCH",
              cookieHeader: bCookie,
              jsonBody: {
                enrollmentId: enrollmentA.id,
                status: EnrollmentStatus.ACTIVE,
              },
            }
          ),
          makeContext({ classGroupId: groupA.id })
        )
      ).status
    ).toBe(404);

    expect(
      (
        await importTemplateGet(
          makeTenantRequest(
            bSlug,
            `/api/admin/class-groups/${groupA.id}/import-template`,
            { cookieHeader: bCookie }
          ),
          makeContext({ classGroupId: groupA.id })
        )
      ).status
    ).toBe(404);

    const idorExcelForm = new FormData();
    const idorBuffer = await buildWorkbookBuffer([
      ["Nguyễn Văn X", "0912348888", "12A1", ""],
    ]);
    idorExcelForm.append(
      "file",
      new File([new Uint8Array(idorBuffer)], "idor.xlsx", {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      })
    );
    expect(
      (
        await importExcelPost(
          makeTenantRequest(
            bSlug,
            `/api/admin/class-groups/${groupA.id}/import-excel`,
            {
              method: "POST",
              cookieHeader: bCookie,
              rawBody: idorExcelForm,
            }
          ),
          makeContext({ classGroupId: groupA.id })
        )
      ).status
    ).toBe(404);

    expect(
      (
        await resetPasswordPost(
          makeTenantRequest(
            bSlug,
            `/api/admin/class-groups/${groupA.id}/reset-password`,
            {
              method: "POST",
              cookieHeader: bCookie,
              jsonBody: { studentUserId: studentA.user.id },
            }
          ),
          makeContext({ classGroupId: groupA.id })
        )
      ).status
    ).toBe(404);

    // Cross-tenant curriculum tree, documents, videos
    expect(
      (
        await courseTermsPost(
          makeTenantRequest(bSlug, `/api/admin/courses/${courseA.id}/terms`, {
            method: "POST",
            cookieHeader: bCookie,
            jsonBody: { title: "Kỳ lạ" },
          }),
          makeContext({ courseId: courseA.id })
        )
      ).status
    ).toBe(404);

    expect(
      (
        await termPatch(
          makeTenantRequest(bSlug, `/api/admin/curriculum/terms/${termA.id}`, {
            method: "PATCH",
            cookieHeader: bCookie,
            jsonBody: { title: "Hijacked" },
          }),
          makeContext({ termId: termA.id })
        )
      ).status
    ).toBe(404);

    expect(
      (
        await termDelete(
          makeTenantRequest(bSlug, `/api/admin/curriculum/terms/${termA.id}`, {
            method: "DELETE",
            cookieHeader: bCookie,
          }),
          makeContext({ termId: termA.id })
        )
      ).status
    ).toBe(404);

    expect(
      (
        await termChaptersPost(
          makeTenantRequest(
            bSlug,
            `/api/admin/curriculum/terms/${termA.id}/chapters`,
            {
              method: "POST",
              cookieHeader: bCookie,
              jsonBody: { title: "Chương lạ" },
            }
          ),
          makeContext({ termId: termA.id })
        )
      ).status
    ).toBe(404);

    expect(
      (
        await chapterPatch(
          makeTenantRequest(
            bSlug,
            `/api/admin/curriculum/chapters/${chapterA.id}`,
            {
              method: "PATCH",
              cookieHeader: bCookie,
              jsonBody: { title: "Hijacked" },
            }
          ),
          makeContext({ chapterId: chapterA.id })
        )
      ).status
    ).toBe(404);

    expect(
      (
        await chapterDelete(
          makeTenantRequest(
            bSlug,
            `/api/admin/curriculum/chapters/${chapterA.id}`,
            { method: "DELETE", cookieHeader: bCookie }
          ),
          makeContext({ chapterId: chapterA.id })
        )
      ).status
    ).toBe(404);

    expect(
      (
        await chapterLessonsPost(
          makeTenantRequest(
            bSlug,
            `/api/admin/curriculum/chapters/${chapterA.id}/lessons`,
            {
              method: "POST",
              cookieHeader: bCookie,
              jsonBody: { title: "Bài lạ" },
            }
          ),
          makeContext({ chapterId: chapterA.id })
        )
      ).status
    ).toBe(404);

    expect(
      (
        await lessonPatch(
          makeTenantRequest(
            bSlug,
            `/api/admin/curriculum/lessons/${lessonA.id}`,
            {
              method: "PATCH",
              cookieHeader: bCookie,
              jsonBody: { title: "Hijacked" },
            }
          ),
          makeContext({ lessonId: lessonA.id })
        )
      ).status
    ).toBe(404);

    expect(
      (
        await lessonDelete(
          makeTenantRequest(
            bSlug,
            `/api/admin/curriculum/lessons/${lessonA.id}`,
            { method: "DELETE", cookieHeader: bCookie }
          ),
          makeContext({ lessonId: lessonA.id })
        )
      ).status
    ).toBe(404);

    expect(
      (
        await lessonDocumentsPost(
          makeTenantRequest(
            bSlug,
            `/api/admin/curriculum/lessons/${lessonA.id}/documents`,
            {
              method: "POST",
              cookieHeader: bCookie,
              jsonBody: {
                title: "Doc lạ",
                r2Key: `tenants/${tenantB.id}/lessons/2026/11/doc-b.pdf`,
              },
            }
          ),
          makeContext({ lessonId: lessonA.id })
        )
      ).status
    ).toBe(404);

    // Cross-tenant R2 key attached onto Tenant B's own lesson -> 403
    expect(
      (
        await lessonDocumentsPost(
          makeTenantRequest(
            bSlug,
            `/api/admin/curriculum/lessons/${lessonB.id}/documents`,
            {
              method: "POST",
              cookieHeader: bCookie,
              jsonBody: {
                title: "Cross key",
                r2Key: `tenants/${tenantA.id}/lessons/2026/11/doc-a.pdf`,
              },
            }
          ),
          makeContext({ lessonId: lessonB.id })
        )
      ).status
    ).toBe(403);

    expect(
      (
        await documentGet(
          makeTenantRequest(
            bSlug,
            `/api/admin/curriculum/documents/${docA.id}`,
            { cookieHeader: bCookie }
          ),
          makeContext({ documentId: docA.id })
        )
      ).status
    ).toBe(404);

    expect(
      (
        await documentDelete(
          makeTenantRequest(
            bSlug,
            `/api/admin/curriculum/documents/${docA.id}`,
            { method: "DELETE", cookieHeader: bCookie }
          ),
          makeContext({ documentId: docA.id })
        )
      ).status
    ).toBe(404);

    expect(
      (
        await lessonVideosPost(
          makeTenantRequest(
            bSlug,
            `/api/admin/curriculum/lessons/${lessonA.id}/videos`,
            {
              method: "POST",
              cookieHeader: bCookie,
              jsonBody: {
                title: "Video lạ",
                youtubeUrl: "https://youtu.be/dQw4w9WgXcQ",
              },
            }
          ),
          makeContext({ lessonId: lessonA.id })
        )
      ).status
    ).toBe(404);

    expect(
      (
        await videoDelete(
          makeTenantRequest(
            bSlug,
            `/api/admin/curriculum/videos/${videoA.id}`,
            { method: "DELETE", cookieHeader: bCookie }
          ),
          makeContext({ videoId: videoA.id })
        )
      ).status
    ).toBe(404);

    // Verify Tenant A's data remained completely intact
    const courseAAfter = await db.course.findUnique({ where: { id: courseA.id } });
    const enrollmentAAfter = await db.enrollment.findUnique({
      where: { id: enrollmentA.id },
    });
    const docAAfter = await db.lessonDocument.findUnique({ where: { id: docA.id } });
    expect(courseAAfter?.title).toBe("Khóa A");
    expect(enrollmentAAfter?.status).toBe(EnrollmentStatus.PENDING);
    expect(docAAfter?.id).toBe(docA.id);
  });

  it("handles M3 orphan document DELETE, document/video PATCH, atomic reorder, FIXED bank validation, and safe Course/ClassGroup DELETE with tenant guards", async () => {
    const deleteSpy = vi
      .spyOn(r2Module, "deleteObjectFromR2BestEffort")
      .mockResolvedValue(undefined);

    try {
      const tenantA = await createTenant("m3-admin-a");
      const tenantB = await createTenant("m3-admin-b");
      const teacherA = await createUserWithSession({
        tenantId: tenantA.id,
        tenantSlug: tenantA.slug,
        role: UserRole.TEACHER,
      });
      const teacherB = await createUserWithSession({
        tenantId: tenantB.id,
        tenantSlug: tenantB.slug,
        role: UserRole.TEACHER,
      });
      const studentA = await createUserWithSession({
        tenantId: tenantA.id,
        tenantSlug: tenantA.slug,
        role: UserRole.STUDENT,
      });

      const { course: courseA, defaultClassGroup: defaultGroupA } =
        await createCourse(db, {
          tenantId: tenantA.id,
          title: "Khóa M3",
          defaultJoinCode: "M3DEF1",
        });
      const extraGroupA = await createClassGroup(db, {
        tenantId: tenantA.id,
        courseId: courseA.id,
        name: "Ca phụ M3",
        joinCode: "M3EXT1",
      });
      const term1 = await createTerm(db, {
        tenantId: tenantA.id,
        courseId: courseA.id,
        title: "Học kỳ 1",
      });
      const term2 = await createTerm(db, {
        tenantId: tenantA.id,
        courseId: courseA.id,
        title: "Học kỳ 2",
      });
      const chapter = await createChapter(db, {
        tenantId: tenantA.id,
        termId: term1.id,
        title: "Chương 1",
      });
      const lesson = await createLesson(db, {
        tenantId: tenantA.id,
        chapterId: chapter.id,
        title: "Bài 1",
      });
      const docKey = `tenants/${tenantA.id}/lessons/2026/12/saved.pdf`;
      const orphanKey = `tenants/${tenantA.id}/lessons/2026/12/orphan.pdf`;
      const doc = await addLessonDocument(db, {
        tenantId: tenantA.id,
        lessonId: lesson.id,
        title: "Tài liệu cũ",
        r2Key: docKey,
      });
      const video = await addLessonVideo(db, {
        tenantId: tenantA.id,
        lessonId: lesson.id,
        title: "Video cũ",
        youtubeUrl: "https://youtu.be/dQw4w9WgXcQ",
      });

      // Role & cross-tenant gates -> 401 / 403 / 404
      expect(
        (
          await curriculumReorderPost(
            makeTenantRequest(tenantA.slug, "/api/admin/curriculum/reorder", {
              method: "POST",
              jsonBody: {
                parentType: "TERM",
                parentId: courseA.id,
                orderedIds: [term2.id, term1.id],
              },
            })
          )
        ).status
      ).toBe(401);

      expect(
        (
          await documentPatch(
            makeTenantRequest(
              tenantA.slug,
              `/api/admin/curriculum/documents/${doc.id}`,
              {
                method: "PATCH",
                cookieHeader: studentA.cookieHeader,
                jsonBody: { title: "Hack" },
              }
            ),
            makeContext({ documentId: doc.id })
          )
        ).status
      ).toBe(403);

      expect(
        (
          await videoPatch(
            makeTenantRequest(
              tenantB.slug,
              `/api/admin/curriculum/videos/${video.id}`,
              {
                method: "PATCH",
                cookieHeader: teacherB.cookieHeader,
                jsonBody: { title: "Cross" },
              }
            ),
            makeContext({ videoId: video.id })
          )
        ).status
      ).toBe(404);

      // DELETE orphan lesson document R2 key -> 403 on cross-tenant key, 200 on orphan key
      expect(
        (
          await lessonDocumentOrphanDelete(
            makeTenantRequest(
              tenantA.slug,
              `/api/admin/curriculum/lessons/${lesson.id}/documents`,
              {
                method: "DELETE",
                cookieHeader: teacherA.cookieHeader,
                jsonBody: {
                  r2Key: `tenants/${tenantB.id}/lessons/2026/12/b.pdf`,
                },
              }
            ),
            makeContext({ lessonId: lesson.id })
          )
        ).status
      ).toBe(403);
      expect(deleteSpy).not.toHaveBeenCalled();

      const orphanRes = await lessonDocumentOrphanDelete(
        makeTenantRequest(
          tenantA.slug,
          `/api/admin/curriculum/lessons/${lesson.id}/documents`,
          {
            method: "DELETE",
            cookieHeader: teacherA.cookieHeader,
            jsonBody: { r2Key: orphanKey },
          }
        ),
        makeContext({ lessonId: lesson.id })
      );
      expect(orphanRes.status).toBe(200);
      expect(await orphanRes.json()).toEqual({ deleted: true });
      expect(deleteSpy).toHaveBeenCalledWith(tenantA.id, orphanKey);

      // PATCH document & video -> 200, invalid inputs -> 400
      const docPatchRes = await documentPatch(
        makeTenantRequest(
          tenantA.slug,
          `/api/admin/curriculum/documents/${doc.id}`,
          {
            method: "PATCH",
            cookieHeader: teacherA.cookieHeader,
            jsonBody: { title: "Tài liệu mới", allowDownload: true },
          }
        ),
        makeContext({ documentId: doc.id })
      );
      expect(docPatchRes.status).toBe(200);
      expect((await docPatchRes.json()).document).toMatchObject({
        title: "Tài liệu mới",
        allowDownload: true,
      });

      const badVideoRes = await videoPatch(
        makeTenantRequest(
          tenantA.slug,
          `/api/admin/curriculum/videos/${video.id}`,
          {
            method: "PATCH",
            cookieHeader: teacherA.cookieHeader,
            jsonBody: { youtubeUrl: "https://example.com/not-youtube" },
          }
        ),
        makeContext({ videoId: video.id })
      );
      expect(badVideoRes.status).toBe(400);

      const videoPatchRes = await videoPatch(
        makeTenantRequest(
          tenantA.slug,
          `/api/admin/curriculum/videos/${video.id}`,
          {
            method: "PATCH",
            cookieHeader: teacherA.cookieHeader,
            jsonBody: {
              title: "Video mới",
              youtubeUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
            },
          }
        ),
        makeContext({ videoId: video.id })
      );
      expect(videoPatchRes.status).toBe(200);
      expect((await videoPatchRes.json()).video.title).toBe("Video mới");

      // POST /api/admin/curriculum/reorder -> swaps term sortOrders atomically
      const reorderRes = await curriculumReorderPost(
        makeTenantRequest(tenantA.slug, "/api/admin/curriculum/reorder", {
          method: "POST",
          cookieHeader: teacherA.cookieHeader,
          jsonBody: {
            parentType: "TERM",
            parentId: courseA.id,
            orderedIds: [term2.id, term1.id],
          },
        })
      );
      expect(reorderRes.status).toBe(200);
      const reorderedTerms = await db.term.findMany({
        where: { courseId: courseA.id },
        orderBy: { sortOrder: "asc" },
      });
      expect(reorderedTerms.map((t) => t.id)).toEqual([term2.id, term1.id]);

      // PATCH class-group validates active same-tenant FIXED bank account
      const activeBankA = await createBankAccount(db, {
        tenantId: tenantA.id,
        bankBin: "970436",
        bankShortName: "VCB",
        accountNumber: "8888111122",
        accountHolder: "CO M3",
        isActive: true,
      });
      const bankB = await createBankAccount(db, {
        tenantId: tenantB.id,
        bankBin: "970415",
        bankShortName: "VietinBank",
        accountNumber: "9999333344",
        accountHolder: "CO KHAC",
        isActive: true,
      });

      expect(
        (
          await classGroupPatch(
            makeTenantRequest(
              tenantA.slug,
              `/api/admin/class-groups/${extraGroupA.id}`,
              {
                method: "PATCH",
                cookieHeader: teacherA.cookieHeader,
                jsonBody: {
                  billingMode: BillingMode.MONTHLY,
                  bankRoutingMode: BankRoutingMode.FIXED,
                  fixedBankAccountId: null,
                  monthlyFee: 300000,
                },
              }
            ),
            makeContext({ classGroupId: extraGroupA.id })
          )
        ).status
      ).toBe(400);

      expect(
        (
          await classGroupPatch(
            makeTenantRequest(
              tenantA.slug,
              `/api/admin/class-groups/${extraGroupA.id}`,
              {
                method: "PATCH",
                cookieHeader: teacherA.cookieHeader,
                jsonBody: {
                  billingMode: BillingMode.MONTHLY,
                  bankRoutingMode: BankRoutingMode.FIXED,
                  fixedBankAccountId: bankB.id,
                  monthlyFee: 300000,
                },
              }
            ),
            makeContext({ classGroupId: extraGroupA.id })
          )
        ).status
      ).toBe(404);

      expect(
        (
          await classGroupPatch(
            makeTenantRequest(
              tenantA.slug,
              `/api/admin/class-groups/${extraGroupA.id}`,
              {
                method: "PATCH",
                cookieHeader: teacherA.cookieHeader,
                jsonBody: {
                  billingMode: BillingMode.MONTHLY,
                  bankRoutingMode: BankRoutingMode.FIXED,
                  fixedBankAccountId: activeBankA.id,
                  monthlyFee: 300000,
                },
              }
            ),
            makeContext({ classGroupId: extraGroupA.id })
          )
        ).status
      ).toBe(200);

      // Enroll studentA into defaultGroupA so defaultGroupA & courseA are non-empty -> 409
      await db.enrollment.create({
        data: {
          userId: studentA.user.id,
          classGroupId: defaultGroupA.id,
          status: EnrollmentStatus.ACTIVE,
        },
      });

      // Safe ClassGroup & Course DELETE: 409 when non-empty, 200 when empty
      expect(
        (
          await classGroupDelete(
            makeTenantRequest(
              tenantA.slug,
              `/api/admin/class-groups/${defaultGroupA.id}`,
              { method: "DELETE", cookieHeader: teacherA.cookieHeader }
            ),
            makeContext({ classGroupId: defaultGroupA.id })
          )
        ).status
      ).toBe(409);

      expect(
        (
          await courseDelete(
            makeTenantRequest(tenantA.slug, `/api/admin/courses/${courseA.id}`, {
              method: "DELETE",
              cookieHeader: teacherA.cookieHeader,
            }),
            makeContext({ courseId: courseA.id })
          )
        ).status
      ).toBe(409);

      expect(
        (
          await classGroupDelete(
            makeTenantRequest(
              tenantA.slug,
              `/api/admin/class-groups/${extraGroupA.id}`,
              { method: "DELETE", cookieHeader: teacherA.cookieHeader }
            ),
            makeContext({ classGroupId: extraGroupA.id })
          )
        ).status
      ).toBe(200);

      const { course: emptyCourse } = await createCourse(db, {
        tenantId: tenantA.id,
        title: "Khóa trống xóa được",
        defaultJoinCode: "M3EMP1",
      });
      expect(
        (
          await courseDelete(
            makeTenantRequest(
              tenantA.slug,
              `/api/admin/courses/${emptyCourse.id}`,
              { method: "DELETE", cookieHeader: teacherA.cookieHeader }
            ),
            makeContext({ courseId: emptyCourse.id })
          )
        ).status
      ).toBe(200);
      expect(
        await db.course.findUnique({ where: { id: emptyCourse.id } })
      ).toBeNull();
    } finally {
      deleteSpy.mockRestore();
    }
  });

  it("rejects V8 calendar rollover and invalid ISO dates across manual-access and billing-cycles endpoints (Gap A4)", async () => {
    const tenant = await createTenant("p2-date-guard");
    const teacher = await createUserWithSession({
      tenantId: tenant.id,
      tenantSlug: tenant.slug,
      role: UserRole.TEACHER,
      fullName: "Cô Date Guard",
    });
    const student = await createUserWithSession({
      tenantId: tenant.id,
      tenantSlug: tenant.slug,
      role: UserRole.STUDENT,
      fullName: "HS Date Guard",
    });

    const { defaultClassGroup } = await createCourse(db, {
      tenantId: tenant.id,
      title: "Toán 12 Date Guard",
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

    const seedCycleRes = await billingCyclesPost(
      makeTenantRequest(
        tenant.slug,
        `/api/admin/class-groups/${defaultClassGroup.id}/billing-cycles`,
        {
          method: "POST",
          cookieHeader: teacher.cookieHeader,
          jsonBody: {
            title: "Kỳ T12 hợp lệ",
            amount: 500_000,
            dueDate: "2026-12-15T23:59:59+07:00",
            periodMonth: "2026-12",
          },
        }
      ),
      makeContext({ classGroupId: defaultClassGroup.id })
    );
    expect(seedCycleRes.status).toBe(201);
    const { billingCycle } = (await seedCycleRes.json()) as {
      billingCycle: { id: string };
    };

    const badDates = [
      "not-a-date",
      "",
      "2026-02-29",
      "2026-02-30",
      "2026-02-30T16:59:59.999Z",
      "2026-04-31",
      "2026-13-01",
    ];

    for (const badDate of badDates) {
      const manualRes = await manualAccessPatch(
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

      const postCycleRes = await billingCyclesPost(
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

      const patchCycleRes = await billingCyclePatch(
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

    // Valid ISO date and null revocation still succeed
    const validManualRes = await manualAccessPatch(
      makeTenantRequest(
        tenant.slug,
        `/api/admin/enrollments/${enrollment.id}/manual-access`,
        {
          method: "PATCH",
          cookieHeader: teacher.cookieHeader,
          jsonBody: { manualAccessUntil: "2026-12-31T16:59:59.999Z" },
        }
      ),
      makeContext({ enrollmentId: enrollment.id })
    );
    expect(validManualRes.status).toBe(200);

    const clearManualRes = await manualAccessPatch(
      makeTenantRequest(
        tenant.slug,
        `/api/admin/enrollments/${enrollment.id}/manual-access`,
        {
          method: "PATCH",
          cookieHeader: teacher.cookieHeader,
          jsonBody: { manualAccessUntil: null },
        }
      ),
      makeContext({ enrollmentId: enrollment.id })
    );
    expect(clearManualRes.status).toBe(200);
  });
});
