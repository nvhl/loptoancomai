import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ExcelJS from "exceljs";
import {
  BankRoutingMode,
  BillingMode,
  EnrollmentStatus,
  Prisma,
  type PrismaClient,
  UserRole,
} from "@prisma/client";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { getTenantSessionCookieName } from "@/modules/auth/cookies";
import { InvalidPhoneError } from "@/modules/auth/phone";
import { createSession } from "@/modules/auth/session";
import { createTerm } from "@/modules/courses/curriculum";
import { StorageValidationError } from "@/modules/storage/r2";
import { createBankAccount } from "@/modules/tuition/bank-routing";
import {
  courseErrorResponse as reexportedCourseErrorResponse,
  requireTeacherApiSession,
  requireTenantApiSession,
} from "@/modules/tenant/api-auth";
import {
  CourseAccessError,
  CourseError,
  CourseNotFoundError,
  CourseValidationError,
  courseErrorResponse,
} from "@/modules/courses/errors";
import {
  createClassGroup,
  createCourse,
  deleteClassGroup,
  deleteCourse,
  getTeacherCourseDetail,
  listTeacherCourses,
  normalizeJoinCode,
  slugifyVietnamese,
  updateClassGroup,
  updateCourse,
} from "@/modules/courses/service";

const { mockCookies } = vi.hoisted(() => ({
  mockCookies: vi.fn(),
}));

vi.mock("next/headers", () => ({
  cookies: mockCookies,
}));

describe("courses service, tenant API auth & error mapping", () => {
  const createdTenantIds: string[] = [];
  const createdUserIds: string[] = [];
  const originalBaseDomain = process.env.BASE_DOMAIN;

  function uniqueSlug(prefix: string) {
    return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  }

  function mockCookieMap(values: Record<string, string | undefined>) {
    mockCookies.mockResolvedValue({
      get: (name: string) =>
        values[name] !== undefined ? { value: values[name] } : undefined,
    });
  }

  async function createTenant(overrides?: {
    slug?: string;
    name?: string;
    isActive?: boolean;
  }) {
    const slug = overrides?.slug ?? uniqueSlug("tenant");
    const tenant = await db.tenant.create({
      data: {
        slug,
        name: overrides?.name ?? `Workspace ${slug}`,
        isActive: overrides?.isActive ?? true,
      },
    });
    createdTenantIds.push(tenant.id);
    return tenant;
  }

  async function createUser(input: {
    tenantId: string;
    role: UserRole;
    phone?: string | null;
    fullName?: string;
    mustChangePassword?: boolean;
  }) {
    const randomDigits = String(Math.floor(10000000 + Math.random() * 89999999));
    const user = await db.user.create({
      data: {
        tenantId: input.tenantId,
        role: input.role,
        phone: input.phone === undefined ? `09${randomDigits}` : input.phone,
        fullName: input.fullName ?? "Người dùng kiểm thử",
        mustChangePassword: input.mustChangePassword ?? false,
      },
    });
    createdUserIds.push(user.id);
    return user;
  }

  beforeEach(() => {
    process.env.BASE_DOMAIN = "webchambai.vn";
    mockCookies.mockReset();
    mockCookieMap({});
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    if (originalBaseDomain === undefined) {
      delete process.env.BASE_DOMAIN;
    } else {
      process.env.BASE_DOMAIN = originalBaseDomain;
    }

    if (createdUserIds.length > 0) {
      await db.user.deleteMany({ where: { id: { in: createdUserIds } } });
      createdUserIds.length = 0;
    }
    if (createdTenantIds.length > 0) {
      await db.tenant.deleteMany({ where: { id: { in: createdTenantIds } } });
      createdTenantIds.length = 0;
    }
  });

  describe("slugifyVietnamese & normalizeJoinCode", () => {
    it("normalizes Vietnamese accents, đ/Đ, and dashes into clean URL slugs", () => {
      expect(slugifyVietnamese("Ôn thi ĐH Toán 12 — Kỳ 1")).toBe(
        "on-thi-dh-toan-12-ky-1"
      );
      expect(slugifyVietnamese("Toán 12 Ôn ĐH")).toBe("toan-12-on-dh");
      expect(slugifyVietnamese("  Đặng Thuỳ Trang — Lớp 10A1! ")).toBe(
        "dang-thuy-trang-lop-10a1"
      );
    });

    it("normalizes valid join codes and rejects malformed join codes", () => {
      expect(normalizeJoinCode(" toan 12a ")).toBe("TOAN12A");
      expect(normalizeJoinCode("ly-11-ca1")).toBe("LY-11-CA1");

      for (const bad of ["", "   ", "ABC", "A".repeat(17), "TOAN@12", "TOÁN12"]) {
        expect(() => normalizeJoinCode(bad)).toThrow(CourseValidationError);
      }
    });
  });

  describe("createCourse, listTeacherCourses & getTeacherCourseDetail", () => {
    it("automatically creates 1 default ClassGroup with a valid unique joinCode in the same tenantId", async () => {
      const tenant = await createTenant();

      const created = await createCourse(db, {
        tenantId: tenant.id,
        title: "Ôn thi ĐH Toán 12 — Kỳ 1",
        description: "Luyện đề và chuyên đề trọng tâm",
        gradeLevel: "Lớp 12",
        isPublished: true,
        autoApproveJoin: true,
      });

      expect(created.course.tenantId).toBe(tenant.id);
      expect(created.course.title).toBe("Ôn thi ĐH Toán 12 — Kỳ 1");
      expect(created.course.slug).toBe("on-thi-dh-toan-12-ky-1");
      expect(created.course.gradeLevel).toBe("Lớp 12");
      expect(created.course.isPublished).toBe(true);

      expect(created.defaultClassGroup.tenantId).toBe(tenant.id);
      expect(created.defaultClassGroup.courseId).toBe(created.course.id);
      expect(created.defaultClassGroup.autoApproveJoin).toBe(true);
      expect(created.defaultClassGroup.isActive).toBe(true);
      expect(created.defaultClassGroup.joinCode).toMatch(/^[A-Z0-9-]{4,16}$/);

      const studentActive = await createUser({
        tenantId: tenant.id,
        role: UserRole.STUDENT,
      });
      const studentPending = await createUser({
        tenantId: tenant.id,
        role: UserRole.STUDENT,
      });

      await db.enrollment.createMany({
        data: [
          {
            userId: studentActive.id,
            classGroupId: created.defaultClassGroup.id,
            status: EnrollmentStatus.ACTIVE,
          },
          {
            userId: studentPending.id,
            classGroupId: created.defaultClassGroup.id,
            status: EnrollmentStatus.PENDING,
          },
        ],
      });

      const term = await db.term.create({
        data: { courseId: created.course.id, title: "Học kỳ 1", sortOrder: 1 },
      });
      const chapter = await db.chapter.create({
        data: { termId: term.id, title: "Chương 1: Hàm số", sortOrder: 1 },
      });
      const lesson = await db.lesson.create({
        data: { chapterId: chapter.id, title: "Bài 1: Cực trị", sortOrder: 1 },
      });
      await db.lessonDocument.create({
        data: {
          lessonId: lesson.id,
          title: "Phiếu bài tập",
          r2Key: `tenants/${tenant.id}/lessons/2026/11/sample.pdf`,
          allowDownload: true,
        },
      });
      await db.lessonVideo.create({
        data: {
          lessonId: lesson.id,
          title: "Video chữa bài",
          youtubeUrl: "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0",
        },
      });

      const courses = await listTeacherCourses(db, tenant.id);
      expect(courses).toHaveLength(1);
      expect(courses[0].id).toBe(created.course.id);
      expect(courses[0].classGroupCount).toBe(1);
      expect(courses[0].activeEnrollmentCount).toBe(1);
      expect(courses[0].pendingEnrollmentCount).toBe(1);
      expect(courses[0].lessonCount).toBe(1);
      expect(courses[0].classGroups[0]).toMatchObject({
        id: created.defaultClassGroup.id,
        joinCode: created.defaultClassGroup.joinCode,
        activeCount: 1,
        pendingCount: 1,
      });

      const detail = await getTeacherCourseDetail(db, {
        tenantId: tenant.id,
        courseId: created.course.id,
      });
      expect(detail.id).toBe(created.course.id);
      expect(detail.classGroups).toHaveLength(1);
      expect(detail.terms).toHaveLength(1);
      expect(detail.terms[0].chapters).toHaveLength(1);
      expect(detail.terms[0].chapters[0].lessons).toHaveLength(1);
      expect(detail.terms[0].chapters[0].lessons[0].documents).toHaveLength(1);
      expect(detail.terms[0].chapters[0].lessons[0].videos).toHaveLength(1);
    });

    it("supports updateCourse, createClassGroup (auto-generated joinCode), updateClassGroup, and sortOrder ordering", async () => {
      const tenant = await createTenant({ slug: uniqueSlug("crud") });

      const first = await createCourse(db, {
        tenantId: tenant.id,
        title: "Khóa Một",
        defaultJoinCode: "KHOA1A",
      });
      const second = await createCourse(db, {
        tenantId: tenant.id,
        title: "Khóa Hai",
        defaultJoinCode: "KHOA2A",
      });

      const updatedFirst = await updateCourse(db, {
        tenantId: tenant.id,
        courseId: first.course.id,
        title: "Khóa Một Cập Nhật",
        description: "Mô tả mới",
        gradeLevel: "Lớp 11",
        isPublished: true,
        sortOrder: 10,
      });
      expect(updatedFirst.title).toBe("Khóa Một Cập Nhật");
      expect(updatedFirst.slug).toBe("khoa-mot");
      expect(updatedFirst.description).toBe("Mô tả mới");
      expect(updatedFirst.gradeLevel).toBe("Lớp 11");
      expect(updatedFirst.isPublished).toBe(true);
      expect(updatedFirst.sortOrder).toBe(10);

      // sortOrder: 0 (second) precedes sortOrder: 10 (first)
      const ordered = await listTeacherCourses(db, tenant.id);
      expect(ordered.map((c) => c.id)).toEqual([second.course.id, first.course.id]);

      const extraGroup = await createClassGroup(db, {
        tenantId: tenant.id,
        courseId: first.course.id,
        name: "Ca Tối Thứ 3",
        autoApproveJoin: true,
      });
      expect(extraGroup.tenantId).toBe(tenant.id);
      expect(extraGroup.courseId).toBe(first.course.id);
      expect(extraGroup.joinCode).toMatch(/^[A-Z0-9-]{4,16}$/);
      expect(extraGroup.autoApproveJoin).toBe(true);

      const updatedGroup = await updateClassGroup(db, {
        tenantId: tenant.id,
        classGroupId: extraGroup.id,
        name: "Ca Tối Thứ 5",
        joinCode: "khoa1-t5",
        autoApproveJoin: false,
        isActive: false,
      });
      expect(updatedGroup.name).toBe("Ca Tối Thứ 5");
      expect(updatedGroup.joinCode).toBe("KHOA1-T5");
      expect(updatedGroup.autoApproveJoin).toBe(false);
      expect(updatedGroup.isActive).toBe(false);
    });

    it("retries transient slug/auto-joinCode P2002 collisions and throws CourseError COURSE_CREATE_CONFLICT (409) after exhausting retries", async () => {
      const tenant = await createTenant({ slug: uniqueSlug("retry") });

      const slugP2002 = new Prisma.PrismaClientKnownRequestError(
        "Unique constraint failed on the fields: (`tenantId`,`slug`)",
        {
          code: "P2002",
          clientVersion: "6.19.3",
          meta: { target: ["tenantId", "slug"] },
        }
      );
      const joinCodeP2002 = new Prisma.PrismaClientKnownRequestError(
        "Unique constraint failed on the fields: (`tenantId`,`joinCode`)",
        {
          code: "P2002",
          clientVersion: "6.19.3",
          meta: { target: ["tenantId", "joinCode"] },
        }
      );

      // 1. Auto-generated joinCode collides once, retries, and succeeds on 2nd attempt
      const retryTx = vi
        .fn()
        .mockRejectedValueOnce(joinCodeP2002)
        .mockImplementationOnce(((fn: Parameters<typeof db.$transaction>[0]) =>
          db.$transaction(fn)) as typeof db.$transaction);
      const retryDb = { $transaction: retryTx } as unknown as PrismaClient;

      const retriedCourse = await createCourse(retryDb, {
        tenantId: tenant.id,
        title: "Hóa 12 Chuyên đề",
      });
      expect(retryTx).toHaveBeenCalledTimes(2);
      expect(retriedCourse.course.slug).toBe("hoa-12-chuyen-de");

      // 2. Exhausting 3 slug P2002 retries throws CourseError COURSE_CREATE_CONFLICT (409), not raw P2002
      const slugExhaustTx = vi.fn().mockRejectedValue(slugP2002);
      const slugExhaustDb = {
        $transaction: slugExhaustTx,
      } as unknown as PrismaClient;

      let slugConflictErr: unknown;
      try {
        await createCourse(slugExhaustDb, {
          tenantId: tenant.id,
          title: "Sinh 12",
        });
      } catch (err) {
        slugConflictErr = err;
      }
      expect(slugExhaustTx).toHaveBeenCalledTimes(3);
      expect(slugConflictErr).toBeInstanceOf(CourseError);
      expect(slugConflictErr).not.toBeInstanceOf(
        Prisma.PrismaClientKnownRequestError
      );
      expect((slugConflictErr as CourseError).code).toBe(
        "COURSE_CREATE_CONFLICT"
      );
      expect((slugConflictErr as CourseError).status).toBe(409);

      // 3. Exhausting 3 auto-generated joinCode P2002 retries throws COURSE_CREATE_CONFLICT (409)
      const autoJoinExhaustTx = vi.fn().mockRejectedValue(joinCodeP2002);
      const autoJoinExhaustDb = {
        $transaction: autoJoinExhaustTx,
      } as unknown as PrismaClient;

      let autoJoinExhaustErr: unknown;
      try {
        await createCourse(autoJoinExhaustDb, {
          tenantId: tenant.id,
          title: "Anh 12",
        });
      } catch (err) {
        autoJoinExhaustErr = err;
      }
      expect(autoJoinExhaustTx).toHaveBeenCalledTimes(3);
      expect(autoJoinExhaustErr).toBeInstanceOf(CourseError);
      expect((autoJoinExhaustErr as CourseError).code).toBe(
        "COURSE_CREATE_CONFLICT"
      );
      expect((autoJoinExhaustErr as CourseError).status).toBe(409);

      // 4. Explicit defaultJoinCode hitting P2002 fails fast without retrying (JOIN_CODE_CONFLICT 409)
      const explicitJoinTx = vi.fn().mockRejectedValue(joinCodeP2002);
      const explicitJoinDb = {
        $transaction: explicitJoinTx,
      } as unknown as PrismaClient;

      let explicitJoinErr: unknown;
      try {
        await createCourse(explicitJoinDb, {
          tenantId: tenant.id,
          title: "Địa 12",
          defaultJoinCode: "DIA12A",
        });
      } catch (err) {
        explicitJoinErr = err;
      }
      expect(explicitJoinTx).toHaveBeenCalledTimes(1);
      expect(explicitJoinErr).toBeInstanceOf(CourseValidationError);
      expect((explicitJoinErr as CourseValidationError).code).toBe(
        "JOIN_CODE_CONFLICT"
      );
      expect((explicitJoinErr as CourseValidationError).status).toBe(409);
    });
  });

  describe("multi-tenant isolation & joinCode/slug conflict rules", () => {
    it("allows two different tenants to reuse the same Course slug and ClassGroup joinCode, but rejects duplicate joinCode within the same tenant", async () => {
      const tenantA = await createTenant({ slug: uniqueSlug("co-a") });
      const tenantB = await createTenant({ slug: uniqueSlug("co-b") });

      const courseA = await createCourse(db, {
        tenantId: tenantA.id,
        title: "Toán 12 Ôn ĐH",
        defaultClassName: "Ca Sáng",
        defaultJoinCode: "toan 12a",
      });

      const courseB = await createCourse(db, {
        tenantId: tenantB.id,
        title: "Toán 12 Ôn ĐH",
        defaultClassName: "Ca Tối",
        defaultJoinCode: "TOAN12A",
      });

      expect(courseA.course.slug).toBe("toan-12-on-dh");
      expect(courseB.course.slug).toBe("toan-12-on-dh");
      expect(courseA.defaultClassGroup.joinCode).toBe("TOAN12A");
      expect(courseB.defaultClassGroup.joinCode).toBe("TOAN12A");

      // Second course in Tenant A with same title disambiguates slug cleanly
      const secondCourseA = await createCourse(db, {
        tenantId: tenantA.id,
        title: "Toán 12 Ôn ĐH",
        defaultJoinCode: "TOAN12B",
      });
      expect(secondCourseA.course.slug).toBe("toan-12-on-dh-2");

      // Duplicate joinCode in Tenant A via createCourse -> CourseValidationError (409)
      let createCourseConflict: unknown;
      try {
        await createCourse(db, {
          tenantId: tenantA.id,
          title: "Luyện đề 12",
          defaultJoinCode: "toan12a",
        });
      } catch (err) {
        createCourseConflict = err;
      }
      expect(createCourseConflict).toBeInstanceOf(CourseValidationError);
      expect((createCourseConflict as CourseValidationError).status).toBe(409);

      // Duplicate joinCode in Tenant A via createClassGroup -> CourseValidationError (409)
      let createGroupConflict: unknown;
      try {
        await createClassGroup(db, {
          tenantId: tenantA.id,
          courseId: courseA.course.id,
          name: "Ca Chiều",
          joinCode: "TOAN12A",
        });
      } catch (err) {
        createGroupConflict = err;
      }
      expect(createGroupConflict).toBeInstanceOf(CourseValidationError);
      expect((createGroupConflict as CourseValidationError).status).toBe(409);

      // Valid new class group then duplicate update -> CourseValidationError (409)
      const secondGroupA = await createClassGroup(db, {
        tenantId: tenantA.id,
        courseId: courseA.course.id,
        name: "Ca Chiều",
        joinCode: "TOAN12C",
      });
      expect(secondGroupA.joinCode).toBe("TOAN12C");

      let updateGroupConflict: unknown;
      try {
        await updateClassGroup(db, {
          tenantId: tenantA.id,
          classGroupId: secondGroupA.id,
          joinCode: "TOAN12A",
        });
      } catch (err) {
        updateGroupConflict = err;
      }
      expect(updateGroupConflict).toBeInstanceOf(CourseValidationError);
      expect((updateGroupConflict as CourseValidationError).status).toBe(409);
    });

    it("Review Focus #3: throws CourseNotFoundError when Tenant B accesses or mutates Tenant A courses and classGroups", async () => {
      const tenantA = await createTenant({ slug: uniqueSlug("idor-a") });
      const tenantB = await createTenant({ slug: uniqueSlug("idor-b") });

      const createdA = await createCourse(db, {
        tenantId: tenantA.id,
        title: "Vật Lý 12",
        defaultClassName: "Ca 1",
        defaultJoinCode: "VATLY12",
      });

      await expect(
        getTeacherCourseDetail(db, {
          tenantId: tenantB.id,
          courseId: createdA.course.id,
        })
      ).rejects.toBeInstanceOf(CourseNotFoundError);

      await expect(
        updateCourse(db, {
          tenantId: tenantB.id,
          courseId: createdA.course.id,
          title: "Bị chiếm quyền",
        })
      ).rejects.toBeInstanceOf(CourseNotFoundError);

      await expect(
        createClassGroup(db, {
          tenantId: tenantB.id,
          courseId: createdA.course.id,
          name: "Lớp chèn lậu",
          joinCode: "HACK99",
        })
      ).rejects.toBeInstanceOf(CourseNotFoundError);

      await expect(
        updateClassGroup(db, {
          tenantId: tenantB.id,
          classGroupId: createdA.defaultClassGroup.id,
          name: "Đổi tên lậu",
          isActive: false,
        })
      ).rejects.toBeInstanceOf(CourseNotFoundError);

      // Verify Tenant A data remained completely intact
      const detailA = await getTeacherCourseDetail(db, {
        tenantId: tenantA.id,
        courseId: createdA.course.id,
      });
      expect(detailA.title).toBe("Vật Lý 12");
      expect(detailA.classGroups).toHaveLength(1);
      expect(detailA.classGroups[0].name).toBe("Ca 1");
      expect(detailA.classGroups[0].isActive).toBe(true);
    });
  });

  describe("requireTenantApiSession, requireTeacherApiSession & courseErrorResponse", () => {
    it("enforces tenant resolution, active tenant, authentication, onboarding completion, and TEACHER role", async () => {
      const activeTenant = await createTenant({
        slug: uniqueSlug("api-active"),
        isActive: true,
      });
      const inactiveTenant = await createTenant({
        slug: uniqueSlug("api-inactive"),
        isActive: false,
      });

      // 1. Missing tenant -> 400
      const noTenantRes = await requireTenantApiSession(
        new Request("https://webchambai.vn/api/admin/courses", {
          headers: { host: "webchambai.vn" },
        })
      );
      expect(noTenantRes).toBeInstanceOf(NextResponse);
      expect((noTenantRes as NextResponse).status).toBe(400);

      // 2. Inactive tenant -> 403
      const inactiveRes = await requireTenantApiSession(
        new Request(`https://${inactiveTenant.slug}.webchambai.vn/api/admin/courses`, {
          headers: { host: `${inactiveTenant.slug}.webchambai.vn` },
        })
      );
      expect(inactiveRes).toBeInstanceOf(NextResponse);
      expect((inactiveRes as NextResponse).status).toBe(403);

      // 3. Unauthenticated -> 401
      const unauthRes = await requireTenantApiSession(
        new Request(`https://${activeTenant.slug}.webchambai.vn/api/admin/courses`, {
          headers: { host: `${activeTenant.slug}.webchambai.vn` },
        })
      );
      expect(unauthRes).toBeInstanceOf(NextResponse);
      expect((unauthRes as NextResponse).status).toBe(401);

      // 4. Incomplete onboarding (mustChangePassword: true) -> 403
      const pendingTeacher = await createUser({
        tenantId: activeTenant.id,
        role: UserRole.TEACHER,
        mustChangePassword: true,
      });
      const pendingSession = await createSession(db, {
        userId: pendingTeacher.id,
        tenantId: activeTenant.id,
        role: UserRole.TEACHER,
      });
      mockCookieMap({
        [getTenantSessionCookieName(activeTenant.slug)]: pendingSession.rawToken,
      });
      const onboardingRes = await requireTenantApiSession(
        new Request(`https://${activeTenant.slug}.webchambai.vn/api/admin/courses`, {
          headers: { host: `${activeTenant.slug}.webchambai.vn` },
        })
      );
      expect(onboardingRes).toBeInstanceOf(NextResponse);
      expect((onboardingRes as NextResponse).status).toBe(403);

      // 5. Missing phone (Google OAuth incomplete profile) -> 403
      const googleStudent = await createUser({
        tenantId: activeTenant.id,
        role: UserRole.STUDENT,
        phone: null,
        mustChangePassword: false,
      });
      const googleSession = await createSession(db, {
        userId: googleStudent.id,
        tenantId: activeTenant.id,
        role: UserRole.STUDENT,
      });
      mockCookieMap({
        [getTenantSessionCookieName(activeTenant.slug)]: googleSession.rawToken,
      });
      const noPhoneRes = await requireTenantApiSession(
        new Request(`https://${activeTenant.slug}.webchambai.vn/api/student/join-class`, {
          headers: { host: `${activeTenant.slug}.webchambai.vn` },
        })
      );
      expect(noPhoneRes).toBeInstanceOf(NextResponse);
      expect((noPhoneRes as NextResponse).status).toBe(403);

      // 6. Completed STUDENT passes requireTenantApiSession, but fails requireTeacherApiSession with 403
      const activeStudent = await createUser({
        tenantId: activeTenant.id,
        role: UserRole.STUDENT,
        mustChangePassword: false,
      });
      const studentSession = await createSession(db, {
        userId: activeStudent.id,
        tenantId: activeTenant.id,
        role: UserRole.STUDENT,
      });
      mockCookieMap({
        [getTenantSessionCookieName(activeTenant.slug)]: studentSession.rawToken,
      });
      const studentReq = new Request(
        `https://${activeTenant.slug}.webchambai.vn/api/admin/courses`,
        { headers: { host: `${activeTenant.slug}.webchambai.vn` } }
      );
      const tenantSessionResult = await requireTenantApiSession(studentReq);
      expect(tenantSessionResult).not.toBeInstanceOf(NextResponse);
      if (!(tenantSessionResult instanceof NextResponse)) {
        expect(tenantSessionResult.tenant.id).toBe(activeTenant.id);
        expect(tenantSessionResult.session.user.id).toBe(activeStudent.id);
      }

      const teacherBlockedRes = await requireTeacherApiSession(studentReq);
      expect(teacherBlockedRes).toBeInstanceOf(NextResponse);
      expect((teacherBlockedRes as NextResponse).status).toBe(403);

      // 6b. ASSISTANT also blocked by requireTeacherApiSession with 403
      const assistant = await createUser({
        tenantId: activeTenant.id,
        role: UserRole.ASSISTANT,
        mustChangePassword: false,
      });
      const assistantSession = await createSession(db, {
        userId: assistant.id,
        tenantId: activeTenant.id,
        role: UserRole.ASSISTANT,
      });
      mockCookieMap({
        [getTenantSessionCookieName(activeTenant.slug)]: assistantSession.rawToken,
      });
      const assistantBlockedRes = await requireTeacherApiSession(studentReq);
      expect(assistantBlockedRes).toBeInstanceOf(NextResponse);
      expect((assistantBlockedRes as NextResponse).status).toBe(403);

      // 6c. Cross-tenant cookie (Tenant A session token placed in Tenant B cookie) -> 401
      const otherTenant = await createTenant({
        slug: uniqueSlug("api-other"),
        isActive: true,
      });
      mockCookieMap({
        [getTenantSessionCookieName(otherTenant.slug)]: assistantSession.rawToken,
      });
      const otherCrossReq = new Request(
        `https://${otherTenant.slug}.webchambai.vn/api/admin/courses`,
        { headers: { host: `${otherTenant.slug}.webchambai.vn` } }
      );
      const crossTenantRes = await requireTeacherApiSession(otherCrossReq);
      expect(crossTenantRes).toBeInstanceOf(NextResponse);
      expect((crossTenantRes as NextResponse).status).toBe(401);

      // 7. Completed TEACHER passes requireTeacherApiSession
      const teacher = await createUser({
        tenantId: activeTenant.id,
        role: UserRole.TEACHER,
        mustChangePassword: false,
      });
      const teacherSession = await createSession(db, {
        userId: teacher.id,
        tenantId: activeTenant.id,
        role: UserRole.TEACHER,
      });
      mockCookieMap({
        [getTenantSessionCookieName(activeTenant.slug)]: teacherSession.rawToken,
      });
      const teacherOk = await requireTeacherApiSession(
        new Request(`https://${activeTenant.slug}.webchambai.vn/api/admin/courses`, {
          headers: { host: `${activeTenant.slug}.webchambai.vn` },
        })
      );
      expect(teacherOk).not.toBeInstanceOf(NextResponse);
      if (!(teacherOk instanceof NextResponse)) {
        expect(teacherOk.tenant.id).toBe(activeTenant.id);
        expect(teacherOk.session.user.role).toBe(UserRole.TEACHER);
      }

      // 8. Request `cookie` header authenticates even when next/headers cookies() returns empty or is outside request scope
      mockCookieMap({});
      const cookieName = getTenantSessionCookieName(activeTenant.slug);
      const headerAuthRes = await requireTeacherApiSession(
        new Request(`https://${activeTenant.slug}.webchambai.vn/api/admin/courses`, {
          headers: {
            host: `${activeTenant.slug}.webchambai.vn`,
            cookie: `${cookieName}=${encodeURIComponent(teacherSession.rawToken)}`,
          },
        })
      );
      expect(headerAuthRes).not.toBeInstanceOf(NextResponse);
      if (!(headerAuthRes instanceof NextResponse)) {
        expect(headerAuthRes.tenant.id).toBe(activeTenant.id);
        expect(headerAuthRes.session.user.id).toBe(teacher.id);
      }

      mockCookies.mockImplementation(() => {
        throw new Error("`cookies` was called outside a request scope.");
      });
      const noHeaderOutsideScopeRes = await requireTenantApiSession(
        new Request(`https://${activeTenant.slug}.webchambai.vn/api/admin/courses`, {
          headers: { host: `${activeTenant.slug}.webchambai.vn` },
        })
      );
      expect(noHeaderOutsideScopeRes).toBeInstanceOf(NextResponse);
      expect((noHeaderOutsideScopeRes as NextResponse).status).toBe(401);
    });

    it("maps ZodError, InvalidPhoneError, StorageValidationError, CourseError subclasses, and Prisma P2002 accurately", async () => {
      const zodResult = z.object({ title: z.string().min(3, "Tiêu đề quá ngắn") }).safeParse({ title: "ab" });
      expect(zodResult.success).toBe(false);
      if (!zodResult.success) {
        const res = courseErrorResponse(zodResult.error);
        expect(res.status).toBe(400);
        expect(await res.json()).toMatchObject({ error: "Tiêu đề quá ngắn" });
      }

      const phoneRes = courseErrorResponse(new InvalidPhoneError("SĐT sai"));
      expect(phoneRes.status).toBe(400);

      const storageRes = courseErrorResponse(
        new StorageValidationError("Không có quyền tệp", 403)
      );
      expect(storageRes.status).toBe(403);

      expect(courseErrorResponse(new CourseNotFoundError()).status).toBe(404);
      expect(courseErrorResponse(new CourseAccessError()).status).toBe(403);
      expect(courseErrorResponse(new CourseValidationError("Lỗi đầu vào")).status).toBe(400);
      expect(
        courseErrorResponse(
          new CourseValidationError("Trùng mã lớp", "JOIN_CODE_CONFLICT", 409)
        ).status
      ).toBe(409);
      expect(courseErrorResponse(new CourseError("Lỗi", "CUSTOM", 422)).status).toBe(422);

      const p2002Error = new Prisma.PrismaClientKnownRequestError(
        "Unique constraint failed",
        {
          code: "P2002",
          clientVersion: "6.19.3",
          meta: { target: ["tenantId", "joinCode"] },
        }
      );
      expect(courseErrorResponse(p2002Error).status).toBe(409);
      expect(reexportedCourseErrorResponse).toBe(courseErrorResponse);
    });

    it("loads installed exceljs dependency cleanly", async () => {
      const workbook = new ExcelJS.Workbook();
      const sheet = workbook.addWorksheet("Học sinh");
      sheet.addRow(["Họ tên", "Số điện thoại"]);
      sheet.addRow(["Nguyễn Văn An", "0912345678"]);
      const buffer = await workbook.xlsx.writeBuffer();
      expect(buffer.byteLength).toBeGreaterThan(0);
    });

    it("enforces FIXED bank routing validation on paid ClassGroups and safe empty Course/ClassGroup deletion", async () => {
      const tenantA = await createTenant({ slug: uniqueSlug("cg-bank-a") });
      const tenantB = await createTenant({ slug: uniqueSlug("cg-bank-b") });

      const activeBank = await createBankAccount(db, {
        tenantId: tenantA.id,
        bankBin: "970436",
        bankShortName: "VCB",
        accountNumber: "1010101010",
        accountHolder: "CO MAI",
        isActive: true,
      });
      const inactiveBank = await createBankAccount(db, {
        tenantId: tenantA.id,
        bankBin: "970415",
        bankShortName: "VietinBank",
        accountNumber: "2020202020",
        accountHolder: "CO MAI 2",
        isActive: false,
      });
      const bankB = await createBankAccount(db, {
        tenantId: tenantB.id,
        bankBin: "970422",
        bankShortName: "MB",
        accountNumber: "3030303030",
        accountHolder: "CO KHAC",
        isActive: true,
      });

      const { course, defaultClassGroup } = await createCourse(db, {
        tenantId: tenantA.id,
        title: "Hóa 12",
      });

      // Paid FIXED without bank -> 400 FIXED_BANK_ACCOUNT_REQUIRED
      await expect(
        updateClassGroup(db, {
          tenantId: tenantA.id,
          classGroupId: defaultClassGroup.id,
          billingMode: BillingMode.MONTHLY,
          tuitionAmount: 500_000,
          bankRoutingMode: BankRoutingMode.FIXED,
          fixedBankAccountId: null,
        })
      ).rejects.toMatchObject({
        status: 400,
        code: "FIXED_BANK_ACCOUNT_REQUIRED",
      });

      // Paid FIXED with inactive bank -> 400 FIXED_BANK_ACCOUNT_INACTIVE
      await expect(
        updateClassGroup(db, {
          tenantId: tenantA.id,
          classGroupId: defaultClassGroup.id,
          billingMode: BillingMode.MONTHLY,
          tuitionAmount: 500_000,
          bankRoutingMode: BankRoutingMode.FIXED,
          fixedBankAccountId: inactiveBank.id,
        })
      ).rejects.toMatchObject({
        status: 400,
        code: "FIXED_BANK_ACCOUNT_INACTIVE",
      });

      // Cross-tenant bank -> 404
      await expect(
        updateClassGroup(db, {
          tenantId: tenantA.id,
          classGroupId: defaultClassGroup.id,
          billingMode: BillingMode.MONTHLY,
          tuitionAmount: 500_000,
          bankRoutingMode: BankRoutingMode.FIXED,
          fixedBankAccountId: bankB.id,
        })
      ).rejects.toMatchObject({
        status: 404,
        code: "BANK_ACCOUNT_NOT_FOUND",
      });

      // Active same-tenant bank succeeds
      const fixedUpdated = await updateClassGroup(db, {
        tenantId: tenantA.id,
        classGroupId: defaultClassGroup.id,
        billingMode: BillingMode.MONTHLY,
        tuitionAmount: 500_000,
        bankRoutingMode: BankRoutingMode.FIXED,
        fixedBankAccountId: activeBank.id,
      });
      expect(fixedUpdated.fixedBankAccountId).toBe(activeBank.id);

      // Clearing fixedBankAccountId while staying paid + FIXED -> 400
      await expect(
        updateClassGroup(db, {
          tenantId: tenantA.id,
          classGroupId: defaultClassGroup.id,
          fixedBankAccountId: null,
        })
      ).rejects.toMatchObject({
        status: 400,
        code: "FIXED_BANK_ACCOUNT_REQUIRED",
      });

      // ROTATE_BY_CAP succeeds with null bank
      const rotateUpdated = await updateClassGroup(db, {
        tenantId: tenantA.id,
        classGroupId: defaultClassGroup.id,
        bankRoutingMode: BankRoutingMode.ROTATE_BY_CAP,
        fixedBankAccountId: null,
      });
      expect(rotateUpdated.bankRoutingMode).toBe(BankRoutingMode.ROTATE_BY_CAP);

      // Safe delete ClassGroup & Course
      const emptyGroup = await createClassGroup(db, {
        tenantId: tenantA.id,
        courseId: course.id,
        name: "Ca Rỗng",
      });
      const student = await createUser({
        tenantId: tenantA.id,
        role: UserRole.STUDENT,
      });
      await db.enrollment.create({
        data: {
          userId: student.id,
          classGroupId: defaultClassGroup.id,
          status: EnrollmentStatus.ACTIVE,
        },
      });

      // Non-empty defaultClassGroup & course blocked with 409
      await expect(
        deleteClassGroup(db, {
          tenantId: tenantA.id,
          classGroupId: defaultClassGroup.id,
        })
      ).rejects.toMatchObject({
        status: 409,
        code: "CLASS_GROUP_NOT_EMPTY",
      });
      await expect(
        deleteCourse(db, {
          tenantId: tenantA.id,
          courseId: course.id,
        })
      ).rejects.toMatchObject({
        status: 409,
        code: "COURSE_NOT_EMPTY",
      });

      // Empty group deletes cleanly
      await expect(
        deleteClassGroup(db, {
          tenantId: tenantA.id,
          classGroupId: emptyGroup.id,
        })
      ).resolves.toEqual({ id: emptyGroup.id, deleted: true });

      // Course with Term only is also blocked 409
      const emptyCourse = await createCourse(db, {
        tenantId: tenantA.id,
        title: "Khóa Rỗng",
      });
      const term = await createTerm(db, {
        tenantId: tenantA.id,
        courseId: emptyCourse.course.id,
        title: "HK1",
      });
      await expect(
        deleteCourse(db, {
          tenantId: tenantA.id,
          courseId: emptyCourse.course.id,
        })
      ).rejects.toMatchObject({
        status: 409,
        code: "COURSE_NOT_EMPTY",
      });

      // Remove Term -> emptyCourse + its empty defaultClassGroup delete cleanly
      await db.term.delete({ where: { id: term.id } });
      await expect(
        deleteCourse(db, {
          tenantId: tenantA.id,
          courseId: emptyCourse.course.id,
        })
      ).resolves.toEqual({ id: emptyCourse.course.id, deleted: true });

      // Cross-tenant delete -> 404
      await expect(
        deleteCourse(db, {
          tenantId: tenantB.id,
          courseId: course.id,
        })
      ).rejects.toThrow(CourseNotFoundError);
    });
  });
});
