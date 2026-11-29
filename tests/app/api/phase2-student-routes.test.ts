import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EnrollmentStatus, UserRole } from "@prisma/client";
import { db } from "@/lib/db";
import { getTenantSessionCookieName } from "@/modules/auth/cookies";
import { hashPassword } from "@/modules/auth/password";
import { createSession } from "@/modules/auth/session";
import {
  addLessonDocument,
  createChapter,
  createLesson,
  createTerm,
  updateChapter,
  updateLesson,
} from "@/modules/courses/curriculum";
import { joinClassByCode, updateEnrollmentStatus } from "@/modules/courses/roster";
import { createClassGroup, createCourse, updateCourse } from "@/modules/courses/service";

import { POST as joinClassPost } from "@/app/api/student/join-class/route";
import { GET as studentDocumentUrlGet } from "@/app/api/student/documents/[documentId]/url/route";

describe("phase 2 student HTTP API routes & authorization guards", () => {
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
      headers?: Record<string, string>;
    }
  ): Request {
    const host = slug ? `${slug}.webchambai.vn` : "webchambai.vn";
    const headers = new Headers(init?.headers);
    headers.set("host", host);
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
        fullName: input.fullName ?? "Học sinh test",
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

  describe("POST /api/student/join-class", () => {
    it("enrolls student ACTIVE (auto-approve), PENDING (manual), handles idempotent re-join, and enforces role/suspension/tenant guards", async () => {
      const tenantA = await createTenant("stud-join-a");
      const tenantB = await createTenant("stud-join-b");

      const studentA = await createUserWithSession({
        tenantId: tenantA.id,
        tenantSlug: tenantA.slug,
        role: UserRole.STUDENT,
        fullName: "Nguyễn Minh Anh",
      });
      const teacherA = await createUserWithSession({
        tenantId: tenantA.id,
        tenantSlug: tenantA.slug,
        role: UserRole.TEACHER,
        fullName: "Cô Lan",
      });
      const studentB = await createUserWithSession({
        tenantId: tenantB.id,
        tenantSlug: tenantB.slug,
        role: UserRole.STUDENT,
        fullName: "Học sinh B",
      });

      const { course: courseA, defaultClassGroup: manualGroup } =
        await createCourse(db, {
          tenantId: tenantA.id,
          title: "Toán 12 Chuyên đề",
          defaultClassName: "Ca Chiều T2",
          defaultJoinCode: "TOAN12MAN",
          autoApproveJoin: false,
          isPublished: true,
        });

      const autoGroup = await createClassGroup(db, {
        tenantId: tenantA.id,
        courseId: courseA.id,
        name: "Ca Tối T4",
        joinCode: "TOAN12AUTO",
        autoApproveJoin: true,
      });

      const closedGroup = await createClassGroup(db, {
        tenantId: tenantA.id,
        courseId: courseA.id,
        name: "Ca Tạm Đóng",
        joinCode: "TOAN12OFF",
        autoApproveJoin: true,
      });
      await db.classGroup.update({
        where: { id: closedGroup.id },
        data: { isActive: false },
      });

      await createCourse(db, {
        tenantId: tenantB.id,
        title: "Lý 12 Tenant B",
        defaultJoinCode: "LY12TENB",
        autoApproveJoin: true,
      });

      // Unauthenticated -> 401
      const unauthRes = await joinClassPost(
        makeTenantRequest(tenantA.slug, "/api/student/join-class", {
          method: "POST",
          jsonBody: { joinCode: "TOAN12AUTO" },
        })
      );
      expect(unauthRes.status).toBe(401);

      // Empty joinCode -> 400
      const emptyCodeRes = await joinClassPost(
        makeTenantRequest(tenantA.slug, "/api/student/join-class", {
          method: "POST",
          cookieHeader: studentA.cookieHeader,
          jsonBody: { joinCode: "   " },
        })
      );
      expect(emptyCodeRes.status).toBe(400);

      // Teacher cannot join as student -> 403
      const teacherRes = await joinClassPost(
        makeTenantRequest(tenantA.slug, "/api/student/join-class", {
          method: "POST",
          cookieHeader: teacherA.cookieHeader,
          jsonBody: { joinCode: "TOAN12AUTO" },
        })
      );
      expect(teacherRes.status).toBe(403);
      const teacherBody = await teacherRes.json();
      expect(teacherBody.error).toBe(
        "Chỉ tài khoản học sinh mới có thể tham gia lớp học."
      );

      // Cross-tenant joinCode -> 404
      const crossTenantCodeRes = await joinClassPost(
        makeTenantRequest(tenantA.slug, "/api/student/join-class", {
          method: "POST",
          cookieHeader: studentA.cookieHeader,
          jsonBody: { joinCode: "LY12TENB" },
        })
      );
      expect(crossTenantCodeRes.status).toBe(404);

      // Cross-tenant session cookie -> 401 (isolated per-tenant cookie & expectedTenantId)
      const crossTenantSessionRes = await joinClassPost(
        makeTenantRequest(tenantA.slug, "/api/student/join-class", {
          method: "POST",
          cookieHeader: studentB.cookieHeader,
          jsonBody: { joinCode: "TOAN12AUTO" },
        })
      );
      expect(crossTenantSessionRes.status).toBe(401);

      const forgedCookieRes = await joinClassPost(
        makeTenantRequest(tenantA.slug, "/api/student/join-class", {
          method: "POST",
          cookieHeader: `${getTenantSessionCookieName(tenantA.slug)}=${studentB.session.rawToken}`,
          jsonBody: { joinCode: "TOAN12AUTO" },
        })
      );
      expect(forgedCookieRes.status).toBe(401);

      // Auto-approve join -> 201 ACTIVE
      const autoJoinRes = await joinClassPost(
        makeTenantRequest(tenantA.slug, "/api/student/join-class", {
          method: "POST",
          cookieHeader: studentA.cookieHeader,
          jsonBody: { joinCode: " toan12auto " },
        })
      );
      expect(autoJoinRes.status).toBe(201);
      const autoJoinBody = await autoJoinRes.json();
      expect(autoJoinBody.status).toBe(EnrollmentStatus.ACTIVE);
      expect(autoJoinBody.classGroupId).toBe(autoGroup.id);
      expect(autoJoinBody.created).toBe(true);

      // Idempotent re-join -> 200 ACTIVE
      const autoRejoinRes = await joinClassPost(
        makeTenantRequest(tenantA.slug, "/api/student/join-class", {
          method: "POST",
          cookieHeader: studentA.cookieHeader,
          jsonBody: { joinCode: "TOAN12AUTO" },
        })
      );
      expect(autoRejoinRes.status).toBe(200);
      const autoRejoinBody = await autoRejoinRes.json();
      expect(autoRejoinBody.id).toBe(autoJoinBody.id);
      expect(autoRejoinBody.status).toBe(EnrollmentStatus.ACTIVE);
      expect(autoRejoinBody.created).toBe(false);

      // Manual approval join -> 201 PENDING
      const manualJoinRes = await joinClassPost(
        makeTenantRequest(tenantA.slug, "/api/student/join-class", {
          method: "POST",
          cookieHeader: studentA.cookieHeader,
          jsonBody: { joinCode: "TOAN12MAN" },
        })
      );
      expect(manualJoinRes.status).toBe(201);
      const manualJoinBody = await manualJoinRes.json();
      expect(manualJoinBody.status).toBe(EnrollmentStatus.PENDING);
      expect(manualJoinBody.classGroupId).toBe(manualGroup.id);
      expect(manualJoinBody.created).toBe(true);

      // Idempotent re-join on PENDING -> 200 PENDING
      const manualRejoinRes = await joinClassPost(
        makeTenantRequest(tenantA.slug, "/api/student/join-class", {
          method: "POST",
          cookieHeader: studentA.cookieHeader,
          jsonBody: { joinCode: "TOAN12MAN" },
        })
      );
      expect(manualRejoinRes.status).toBe(200);
      const manualRejoinBody = await manualRejoinRes.json();
      expect(manualRejoinBody.id).toBe(manualJoinBody.id);
      expect(manualRejoinBody.status).toBe(EnrollmentStatus.PENDING);
      expect(manualRejoinBody.created).toBe(false);

      // Suspended student cannot re-join -> 403
      await updateEnrollmentStatus(db, {
        tenantId: tenantA.id,
        enrollmentId: autoJoinBody.id,
        status: EnrollmentStatus.SUSPENDED,
      });
      const suspendedRes = await joinClassPost(
        makeTenantRequest(tenantA.slug, "/api/student/join-class", {
          method: "POST",
          cookieHeader: studentA.cookieHeader,
          jsonBody: { joinCode: "TOAN12AUTO" },
        })
      );
      expect(suspendedRes.status).toBe(403);

      // Inactive classGroup -> 403
      const closedRes = await joinClassPost(
        makeTenantRequest(tenantA.slug, "/api/student/join-class", {
          method: "POST",
          cookieHeader: studentA.cookieHeader,
          jsonBody: { joinCode: "TOAN12OFF" },
        })
      );
      expect(closedRes.status).toBe(403);
    });
  });

  describe("GET /api/student/documents/[documentId]/url", () => {
    it("issues presigned URL for ACTIVE student and TEACHER, while blocking PENDING/SUSPENDED/unenrolled/locked/unpublished/cross-tenant", async () => {
      const tenantA = await createTenant("stud-doc-a");
      const tenantB = await createTenant("stud-doc-b");

      const teacherA = await createUserWithSession({
        tenantId: tenantA.id,
        tenantSlug: tenantA.slug,
        role: UserRole.TEACHER,
        fullName: "Cô Hà",
      });
      const activeStudent = await createUserWithSession({
        tenantId: tenantA.id,
        tenantSlug: tenantA.slug,
        role: UserRole.STUDENT,
        fullName: "HS Đang Học",
      });
      const pendingStudent = await createUserWithSession({
        tenantId: tenantA.id,
        tenantSlug: tenantA.slug,
        role: UserRole.STUDENT,
        fullName: "HS Chờ Duyệt",
      });
      const suspendedStudent = await createUserWithSession({
        tenantId: tenantA.id,
        tenantSlug: tenantA.slug,
        role: UserRole.STUDENT,
        fullName: "HS Tạm Khóa",
      });
      const unenrolledStudent = await createUserWithSession({
        tenantId: tenantA.id,
        tenantSlug: tenantA.slug,
        role: UserRole.STUDENT,
        fullName: "HS Chưa Vào Lớp",
      });
      const studentB = await createUserWithSession({
        tenantId: tenantB.id,
        tenantSlug: tenantB.slug,
        role: UserRole.STUDENT,
        fullName: "HS Tenant B",
      });

      const { course: courseA, defaultClassGroup: manualGroupA } =
        await createCourse(db, {
          tenantId: tenantA.id,
          title: "Toán 12 Tài liệu",
          defaultJoinCode: "DOCMAN1",
          autoApproveJoin: false,
          isPublished: true,
        });

      const autoGroupA = await createClassGroup(db, {
        tenantId: tenantA.id,
        courseId: courseA.id,
        name: "Ca Tự Duyệt",
        joinCode: "DOCAUTO1",
        autoApproveJoin: true,
      });

      await joinClassByCode(db, {
        tenantId: tenantA.id,
        userId: activeStudent.user.id,
        joinCode: autoGroupA.joinCode,
      });
      await joinClassByCode(db, {
        tenantId: tenantA.id,
        userId: pendingStudent.user.id,
        joinCode: manualGroupA.joinCode,
      });
      const suspendedEnrollment = await joinClassByCode(db, {
        tenantId: tenantA.id,
        userId: suspendedStudent.user.id,
        joinCode: autoGroupA.joinCode,
      });
      await updateEnrollmentStatus(db, {
        tenantId: tenantA.id,
        enrollmentId: suspendedEnrollment.id,
        status: EnrollmentStatus.SUSPENDED,
      });

      const termA = await createTerm(db, {
        tenantId: tenantA.id,
        courseId: courseA.id,
        title: "Học kỳ 1",
        isPublished: true,
      });
      const openChapter = await createChapter(db, {
        tenantId: tenantA.id,
        termId: termA.id,
        title: "Chương 1",
        unlockLocked: false,
        isPublished: true,
      });
      const lockedChapter = await createChapter(db, {
        tenantId: tenantA.id,
        termId: termA.id,
        title: "Chương 2 Đang Khóa",
        unlockLocked: true,
        isPublished: true,
      });

      const openLesson = await createLesson(db, {
        tenantId: tenantA.id,
        chapterId: openChapter.id,
        title: "Bài 1",
        isPublished: true,
      });
      const draftLesson = await createLesson(db, {
        tenantId: tenantA.id,
        chapterId: openChapter.id,
        title: "Bài 2 Nháp",
        isPublished: false,
      });
      const lockedLesson = await createLesson(db, {
        tenantId: tenantA.id,
        chapterId: lockedChapter.id,
        title: "Bài 3 Khóa",
        isPublished: true,
      });

      const downloadableDoc = await addLessonDocument(db, {
        tenantId: tenantA.id,
        lessonId: openLesson.id,
        title: "Đề cương PDF",
        r2Key: `tenants/${tenantA.id}/lessons/2026/11/de-cuong.pdf`,
        allowDownload: true,
      });
      const viewOnlyDoc = await addLessonDocument(db, {
        tenantId: tenantA.id,
        lessonId: openLesson.id,
        title: "Đáp án chỉ xem",
        r2Key: `tenants/${tenantA.id}/lessons/2026/11/chi-xem.png`,
        allowDownload: false,
      });
      const draftLessonDoc = await addLessonDocument(db, {
        tenantId: tenantA.id,
        lessonId: draftLesson.id,
        title: "Tài liệu bài nháp",
        r2Key: `tenants/${tenantA.id}/lessons/2026/11/draft.pdf`,
        allowDownload: true,
      });
      const lockedChapterDoc = await addLessonDocument(db, {
        tenantId: tenantA.id,
        lessonId: lockedLesson.id,
        title: "Tài liệu chương khóa",
        r2Key: `tenants/${tenantA.id}/lessons/2026/11/locked.pdf`,
        allowDownload: true,
      });

      // Tenant B document
      const { course: courseB } = await createCourse(db, {
        tenantId: tenantB.id,
        title: "Hóa 12 B",
        defaultJoinCode: "HOABDOC",
        autoApproveJoin: true,
        isPublished: true,
      });
      await joinClassByCode(db, {
        tenantId: tenantB.id,
        userId: studentB.user.id,
        joinCode: "HOABDOC",
      });
      const termB = await createTerm(db, {
        tenantId: tenantB.id,
        courseId: courseB.id,
        title: "HK1 B",
        isPublished: true,
      });
      const chapterB = await createChapter(db, {
        tenantId: tenantB.id,
        termId: termB.id,
        title: "Chương 1 B",
        isPublished: true,
      });
      const lessonB = await createLesson(db, {
        tenantId: tenantB.id,
        chapterId: chapterB.id,
        title: "Bài 1 B",
        isPublished: true,
      });
      const docB = await addLessonDocument(db, {
        tenantId: tenantB.id,
        lessonId: lessonB.id,
        title: "Tài liệu B",
        r2Key: `tenants/${tenantB.id}/lessons/2026/11/doc-b.pdf`,
        allowDownload: true,
      });

      // Unauthenticated -> 401
      const unauthRes = await studentDocumentUrlGet(
        makeTenantRequest(
          tenantA.slug,
          `/api/student/documents/${downloadableDoc.id}/url`
        ),
        makeContext({ documentId: downloadableDoc.id })
      );
      expect(unauthRes.status).toBe(401);

      // ACTIVE student -> 200 with allowDownload=true
      const activeDownloadRes = await studentDocumentUrlGet(
        makeTenantRequest(
          tenantA.slug,
          `/api/student/documents/${downloadableDoc.id}/url`,
          { cookieHeader: activeStudent.cookieHeader }
        ),
        makeContext({ documentId: downloadableDoc.id })
      );
      expect(activeDownloadRes.status).toBe(200);
      const activeDownloadBody = await activeDownloadRes.json();
      expect(activeDownloadBody.title).toBe("Đề cương PDF");
      expect(activeDownloadBody.allowDownload).toBe(true);
      expect(activeDownloadBody.url).toContain("r2.cloudflarestorage.com");
      expect(activeDownloadBody.url).toContain(tenantA.id);

      // ACTIVE student -> 200 with allowDownload=false
      const activeViewOnlyRes = await studentDocumentUrlGet(
        makeTenantRequest(
          tenantA.slug,
          `/api/student/documents/${viewOnlyDoc.id}/url`,
          { cookieHeader: activeStudent.cookieHeader }
        ),
        makeContext({ documentId: viewOnlyDoc.id })
      );
      expect(activeViewOnlyRes.status).toBe(200);
      const activeViewOnlyBody = await activeViewOnlyRes.json();
      expect(activeViewOnlyBody.title).toBe("Đáp án chỉ xem");
      expect(activeViewOnlyBody.allowDownload).toBe(false);
      expect(activeViewOnlyBody.url).toContain("r2.cloudflarestorage.com");

      // PENDING student -> 403
      const pendingRes = await studentDocumentUrlGet(
        makeTenantRequest(
          tenantA.slug,
          `/api/student/documents/${downloadableDoc.id}/url`,
          { cookieHeader: pendingStudent.cookieHeader }
        ),
        makeContext({ documentId: downloadableDoc.id })
      );
      expect(pendingRes.status).toBe(403);

      // SUSPENDED student -> 403
      const suspendedRes = await studentDocumentUrlGet(
        makeTenantRequest(
          tenantA.slug,
          `/api/student/documents/${downloadableDoc.id}/url`,
          { cookieHeader: suspendedStudent.cookieHeader }
        ),
        makeContext({ documentId: downloadableDoc.id })
      );
      expect(suspendedRes.status).toBe(403);

      // Unenrolled student -> 403
      const unenrolledRes = await studentDocumentUrlGet(
        makeTenantRequest(
          tenantA.slug,
          `/api/student/documents/${downloadableDoc.id}/url`,
          { cookieHeader: unenrolledStudent.cookieHeader }
        ),
        makeContext({ documentId: downloadableDoc.id })
      );
      expect(unenrolledRes.status).toBe(403);

      // Locked chapter -> 403 for student
      const lockedRes = await studentDocumentUrlGet(
        makeTenantRequest(
          tenantA.slug,
          `/api/student/documents/${lockedChapterDoc.id}/url`,
          { cookieHeader: activeStudent.cookieHeader }
        ),
        makeContext({ documentId: lockedChapterDoc.id })
      );
      expect(lockedRes.status).toBe(403);

      // Unpublished lesson -> 403 for student
      const draftLessonRes = await studentDocumentUrlGet(
        makeTenantRequest(
          tenantA.slug,
          `/api/student/documents/${draftLessonDoc.id}/url`,
          { cookieHeader: activeStudent.cookieHeader }
        ),
        makeContext({ documentId: draftLessonDoc.id })
      );
      expect(draftLessonRes.status).toBe(403);

      // Cross-tenant document -> 404
      const crossTenantDocRes = await studentDocumentUrlGet(
        makeTenantRequest(
          tenantA.slug,
          `/api/student/documents/${docB.id}/url`,
          { cookieHeader: activeStudent.cookieHeader }
        ),
        makeContext({ documentId: docB.id })
      );
      expect(crossTenantDocRes.status).toBe(404);

      // Same-tenant TEACHER allowed even on locked/unpublished -> 200; cross-tenant TEACHER -> 404
      const teacherLockedRes = await studentDocumentUrlGet(
        makeTenantRequest(
          tenantA.slug,
          `/api/student/documents/${lockedChapterDoc.id}/url`,
          { cookieHeader: teacherA.cookieHeader }
        ),
        makeContext({ documentId: lockedChapterDoc.id })
      );
      expect(teacherLockedRes.status).toBe(200);

      const teacherCrossTenantRes = await studentDocumentUrlGet(
        makeTenantRequest(
          tenantA.slug,
          `/api/student/documents/${docB.id}/url`,
          { cookieHeader: teacherA.cookieHeader }
        ),
        makeContext({ documentId: docB.id })
      );
      expect(teacherCrossTenantRes.status).toBe(404);

      // Unpublished course blocks ACTIVE student -> 403
      await updateCourse(db, {
        tenantId: tenantA.id,
        courseId: courseA.id,
        isPublished: false,
      });
      const unpublishedCourseRes = await studentDocumentUrlGet(
        makeTenantRequest(
          tenantA.slug,
          `/api/student/documents/${downloadableDoc.id}/url`,
          { cookieHeader: activeStudent.cookieHeader }
        ),
        makeContext({ documentId: downloadableDoc.id })
      );
      expect(unpublishedCourseRes.status).toBe(403);

      // Restore course & verify unpublished chapter/lesson guards cleanly
      await updateCourse(db, {
        tenantId: tenantA.id,
        courseId: courseA.id,
        isPublished: true,
      });
      await updateChapter(db, {
        tenantId: tenantA.id,
        chapterId: openChapter.id,
        isPublished: false,
      });
      const unpublishedChapterRes = await studentDocumentUrlGet(
        makeTenantRequest(
          tenantA.slug,
          `/api/student/documents/${downloadableDoc.id}/url`,
          { cookieHeader: activeStudent.cookieHeader }
        ),
        makeContext({ documentId: downloadableDoc.id })
      );
      expect(unpublishedChapterRes.status).toBe(403);

      await updateChapter(db, {
        tenantId: tenantA.id,
        chapterId: openChapter.id,
        isPublished: true,
      });
      await updateLesson(db, {
        tenantId: tenantA.id,
        lessonId: openLesson.id,
        isPublished: true,
      });
    });
  });
});
