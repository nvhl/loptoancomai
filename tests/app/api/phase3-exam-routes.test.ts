import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AttemptStatus,
  ExamMode,
  Prisma,
  SolutionRevealRule,
  UserRole,
} from "@prisma/client";
import { z } from "zod";
import { db } from "@/lib/db";
import { getTenantSessionCookieName } from "@/modules/auth/cookies";
import { createSession } from "@/modules/auth/session";
import { CourseValidationError } from "@/modules/courses/errors";
import { createClassGroup, createCourse } from "@/modules/courses/service";
import { createLesson, createChapter, createTerm } from "@/modules/courses/curriculum";
import { joinClassByCode } from "@/modules/courses/roster";
import {
  ExamAccessError,
  ExamError,
  ExamNotFoundError,
  ExamValidationError,
  examErrorResponse,
} from "@/modules/exams/errors";
import { StorageValidationError } from "@/modules/storage/r2";

import {
  GET as examsGet,
  POST as examsPost,
} from "@/app/api/admin/exams/route";
import {
  DELETE as examDelete,
  GET as examDetailGet,
  PATCH as examPatch,
} from "@/app/api/admin/exams/[examId]/route";
import { PUT as examOverridesPut } from "@/app/api/admin/exams/[examId]/overrides/route";
import { POST as examClonePost } from "@/app/api/admin/exams/[examId]/clone/route";
import { GET as examAssetsGet } from "@/app/api/admin/exams/[examId]/assets/route";
import { DELETE as examAssetsOrphanDelete } from "@/app/api/admin/exams/assets/route";
import { GET as studentExamAccessGet } from "@/app/api/student/exams/[examId]/access/route";

describe("phase 3 exam HTTP API routes & error mapping", () => {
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
    fullName?: string;
    mustChangePassword?: boolean;
  }) {
    const rand = String(Math.floor(10000000 + Math.random() * 89999999));
    const user = await db.user.create({
      data: {
        tenantId: input.tenantId,
        role: input.role,
        phone: `09${rand}`,
        fullName: input.fullName ?? "Người dùng test",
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

  const sampleQuestions = {
    part1: [{ questionNumber: 1, maxScore: 1 }],
    part2: [{ questionNumber: 1, maxScore: 2 }],
    part3: [{ questionNumber: 1, maxScore: 2 }],
    part4: [{ questionNumber: 1, maxScore: 5, title: "Câu tự luận" }],
  };

  const sampleAnswerKey = {
    part1: { "1": "B" },
    part2: { "1": [true, true, false, false] },
    part3: { "1": ["0.5", "1/2"] },
  };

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
    vi.restoreAllMocks();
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

  it("enforces 400/401/403 tenant, session, onboarding, and role gates across admin and student routes", async () => {
    const activeTenant = await createTenant("ex-gate", true);
    const inactiveTenant = await createTenant("ex-off", false);

    const teacher = await createUserWithSession({
      tenantId: activeTenant.id,
      tenantSlug: activeTenant.slug,
      role: UserRole.TEACHER,
    });
    const student = await createUserWithSession({
      tenantId: activeTenant.id,
      tenantSlug: activeTenant.slug,
      role: UserRole.STUDENT,
    });
    const onboardingStudent = await createUserWithSession({
      tenantId: activeTenant.id,
      tenantSlug: activeTenant.slug,
      role: UserRole.STUDENT,
      mustChangePassword: true,
    });

    expect(
      (await examsGet(makeTenantRequest(null, "/api/admin/exams"))).status
    ).toBe(400);
    expect(
      (
        await examsGet(
          makeTenantRequest(inactiveTenant.slug, "/api/admin/exams")
        )
      ).status
    ).toBe(403);
    expect(
      (
        await examsGet(
          makeTenantRequest(activeTenant.slug, "/api/admin/exams")
        )
      ).status
    ).toBe(401);

    // Student blocked from admin exam endpoints -> 403
    expect(
      (
        await examsPost(
          makeTenantRequest(activeTenant.slug, "/api/admin/exams", {
            method: "POST",
            cookieHeader: student.cookieHeader,
            jsonBody: {},
          })
        )
      ).status
    ).toBe(403);

    // Unauthenticated & onboarding-incomplete student blocked on student exam access -> 401 / 403
    expect(
      (
        await studentExamAccessGet(
          makeTenantRequest(
            activeTenant.slug,
            "/api/student/exams/nonexistent/access"
          ),
          makeContext({ examId: "nonexistent" })
        )
      ).status
    ).toBe(401);

    expect(
      (
        await studentExamAccessGet(
          makeTenantRequest(
            activeTenant.slug,
            "/api/student/exams/nonexistent/access",
            { cookieHeader: onboardingStudent.cookieHeader }
          ),
          makeContext({ examId: "nonexistent" })
        )
      ).status
    ).toBe(403);

    // Teacher blocked on student access endpoint -> 403
    expect(
      (
        await studentExamAccessGet(
          makeTenantRequest(
            activeTenant.slug,
            "/api/student/exams/nonexistent/access",
            { cookieHeader: teacher.cookieHeader }
          ),
          makeContext({ examId: "nonexistent" })
        )
      ).status
    ).toBe(403);
  });

  it("supports full admin Exam CRUD, overrides, assets preview, cross-tenant rejection, and safe student access", async () => {
    const tenantA = await createTenant("ex-flow-a");
    const tenantB = await createTenant("ex-flow-b");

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

    const { course, defaultClassGroup: group1 } = await createCourse(db, {
      tenantId: tenantA.id,
      title: "Toán 12 Chuyên đề",
      defaultJoinCode: "RTCA1",
      autoApproveJoin: true,
      isPublished: true,
    });
    const group2 = await createClassGroup(db, {
      tenantId: tenantA.id,
      courseId: course.id,
      name: "Ca 2",
      joinCode: "RTCA2",
      autoApproveJoin: true,
    });
    const term = await createTerm(db, {
      tenantId: tenantA.id,
      courseId: course.id,
      title: "HK1",
    });
    const chapter = await createChapter(db, {
      tenantId: tenantA.id,
      termId: term.id,
      title: "Chương 1",
    });
    const lesson = await createLesson(db, {
      tenantId: tenantA.id,
      chapterId: chapter.id,
      title: "Bài 1",
    });

    await joinClassByCode(db, {
      tenantId: tenantA.id,
      userId: studentA.user.id,
      joinCode: "RTCA1",
    });

    // Reject malformed JSON body & missing required schema -> 400
    const badJsonRes = await examsPost(
      makeTenantRequest(tenantA.slug, "/api/admin/exams", {
        method: "POST",
        cookieHeader: teacherA.cookieHeader,
        rawBody: "{invalid",
      })
    );
    expect(badJsonRes.status).toBe(400);

    const missingSchemaRes = await examsPost(
      makeTenantRequest(tenantA.slug, "/api/admin/exams", {
        method: "POST",
        cookieHeader: teacherA.cookieHeader,
        jsonBody: {
          title: "Đề thiếu schema",
          examPdfKey: `tenants/${tenantA.id}/exams/2026/11/missing.pdf`,
        },
      })
    );
    expect(missingSchemaRes.status).toBe(400);

    // Reject cross-tenant R2 key -> 403
    const crossKeyRes = await examsPost(
      makeTenantRequest(tenantA.slug, "/api/admin/exams", {
        method: "POST",
        cookieHeader: teacherA.cookieHeader,
        jsonBody: {
          title: "Đề chéo R2",
          examPdfKey: `tenants/${tenantB.id}/exams/2026/11/b.pdf`,
          questionsSchema: sampleQuestions,
          answerKey: sampleAnswerKey,
        },
      })
    );
    expect(crossKeyRes.status).toBe(403);

    // POST /api/admin/exams -> 201
    const now = Date.now();
    const pastOpen = new Date(now - 60 * 60_000).toISOString();
    const futureCloseGroup1 = new Date(now + 60 * 60_000).toISOString();
    const futureCloseGroup2 = new Date(now + 120 * 60_000).toISOString();

    const createRes = await examsPost(
      makeTenantRequest(tenantA.slug, "/api/admin/exams", {
        method: "POST",
        cookieHeader: teacherA.cookieHeader,
        jsonBody: {
          title: "Đề kiểm tra số 1",
          courseId: course.id,
          lessonId: lesson.id,
          mode: ExamMode.TIMED_EXAM,
          examPdfKey: `tenants/${tenantA.id}/exams/2026/11/de-1.pdf`,
          solutionPdfKey: `tenants/${tenantA.id}/solutions/2026/11/giai-1.pdf`,
          solutionYoutubeUrl: "https://youtu.be/dQw4w9WgXcQ",
          solutionRevealRule: SolutionRevealRule.AFTER_ALL_GROUPS_CLOSE,
          openAt: pastOpen,
          closeAt: futureCloseGroup1,
          essayUploadGraceMinutes: 5,
          questionsSchema: sampleQuestions,
          answerKey: sampleAnswerKey,
          isPublished: true,
        },
      })
    );
    expect(createRes.status).toBe(201);
    const createdBody = (await createRes.json()) as {
      exam: { id: string; totalMaxScore: number };
    };
    const examId = createdBody.exam.id;
    expect(createdBody.exam.totalMaxScore).toBe(10);

    // GET /api/admin/exams with filters & invalid query param check
    const badFilterRes = await examsGet(
      makeTenantRequest(
        tenantA.slug,
        "/api/admin/exams?isPublicTrial=notabool",
        { cookieHeader: teacherA.cookieHeader }
      )
    );
    expect(badFilterRes.status).toBe(400);

    const listRes = await examsGet(
      makeTenantRequest(
        tenantA.slug,
        `/api/admin/exams?courseId=${course.id}&mode=TIMED_EXAM&isPublicTrial=false&search=kiểm`,
        { cookieHeader: teacherA.cookieHeader }
      )
    );
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as {
      exams: Array<{ id: string }>;
    };
    expect(listBody.exams.map((e) => e.id)).toEqual([examId]);

    // GET /api/admin/exams/[examId] -> 200 with Cache-Control: no-store (and 404 for Tenant B)
    const detailRes = await examDetailGet(
      makeTenantRequest(tenantA.slug, `/api/admin/exams/${examId}`, {
        cookieHeader: teacherA.cookieHeader,
      }),
      makeContext({ examId })
    );
    expect(detailRes.status).toBe(200);
    expect(detailRes.headers.get("cache-control")).toBe("no-store");
    const detailBody = (await detailRes.json()) as {
      exam: {
        id: string;
        courseClassGroups: Array<{ id: string }>;
      };
    };
    expect(detailBody.exam.courseClassGroups.map((g) => g.id)).toEqual([
      group1.id,
      group2.id,
    ]);

    expect(
      (
        await examDetailGet(
          makeTenantRequest(tenantB.slug, `/api/admin/exams/${examId}`, {
            cookieHeader: teacherB.cookieHeader,
          }),
          makeContext({ examId })
        )
      ).status
    ).toBe(404);

    // Cross-tenant HTTP-level 404 guards on PATCH, DELETE, PUT overrides, and GET assets
    expect(
      (
        await examPatch(
          makeTenantRequest(tenantB.slug, `/api/admin/exams/${examId}`, {
            method: "PATCH",
            cookieHeader: teacherB.cookieHeader,
            jsonBody: { title: "Sửa chéo tenant" },
          }),
          makeContext({ examId })
        )
      ).status
    ).toBe(404);

    expect(
      (
        await examDelete(
          makeTenantRequest(tenantB.slug, `/api/admin/exams/${examId}`, {
            method: "DELETE",
            cookieHeader: teacherB.cookieHeader,
          }),
          makeContext({ examId })
        )
      ).status
    ).toBe(404);

    expect(
      (
        await examOverridesPut(
          makeTenantRequest(
            tenantB.slug,
            `/api/admin/exams/${examId}/overrides`,
            {
              method: "PUT",
              cookieHeader: teacherB.cookieHeader,
              jsonBody: { overrides: [] },
            }
          ),
          makeContext({ examId })
        )
      ).status
    ).toBe(404);

    expect(
      (
        await examAssetsGet(
          makeTenantRequest(tenantB.slug, `/api/admin/exams/${examId}/assets`, {
            cookieHeader: teacherB.cookieHeader,
          }),
          makeContext({ examId })
        )
      ).status
    ).toBe(404);

    // PUT /api/admin/exams/[examId]/overrides
    const badOvrRes = await examOverridesPut(
      makeTenantRequest(tenantA.slug, `/api/admin/exams/${examId}/overrides`, {
        method: "PUT",
        cookieHeader: teacherA.cookieHeader,
        jsonBody: {
          overrides: [
            {
              classGroupId: group1.id,
              openAt: futureCloseGroup2,
              closeAt: pastOpen,
            },
          ],
        },
      }),
      makeContext({ examId })
    );
    expect(badOvrRes.status).toBe(400);

    const putOvrRes = await examOverridesPut(
      makeTenantRequest(tenantA.slug, `/api/admin/exams/${examId}/overrides`, {
        method: "PUT",
        cookieHeader: teacherA.cookieHeader,
        jsonBody: {
          overrides: [
            {
              classGroupId: group1.id,
              openAt: pastOpen,
              closeAt: futureCloseGroup1,
              isHidden: false,
            },
            {
              classGroupId: group2.id,
              openAt: pastOpen,
              closeAt: futureCloseGroup2,
              isHidden: false,
            },
          ],
        },
      }),
      makeContext({ examId })
    );
    expect(putOvrRes.status).toBe(200);
    expect(
      ((await putOvrRes.json()) as { overrides: unknown[] }).overrides
    ).toHaveLength(2);

    // GET /api/admin/exams/[examId]/assets
    const assetsRes = await examAssetsGet(
      makeTenantRequest(tenantA.slug, `/api/admin/exams/${examId}/assets`, {
        cookieHeader: teacherA.cookieHeader,
      }),
      makeContext({ examId })
    );
    expect(assetsRes.status).toBe(200);
    expect(assetsRes.headers.get("cache-control")).toBe("no-store");
    const assetsBody = (await assetsRes.json()) as {
      examPdfUrl: string;
      solutionPdfUrl: string | null;
      solutionYoutubeEmbedUrl: string | null;
    };
    expect(assetsBody.examPdfUrl).toContain("r2.cloudflarestorage.com");
    expect(assetsBody.solutionPdfUrl).toContain("r2.cloudflarestorage.com");
    expect(assetsBody.solutionYoutubeEmbedUrl).toBe(
      "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0"
    );

    // GET /api/student/exams/[examId]/access while open -> no-store, examPdfUrl present, answers/solutions strictly null
    const studentOpenRes = await studentExamAccessGet(
      makeTenantRequest(
        tenantA.slug,
        `/api/student/exams/${examId}/access?classGroupId=${group1.id}`,
        { cookieHeader: studentA.cookieHeader }
      ),
      makeContext({ examId })
    );
    expect(studentOpenRes.status).toBe(200);
    expect(studentOpenRes.headers.get("cache-control")).toBe("no-store");
    const studentOpenBody = (await studentOpenRes.json()) as Record<
      string,
      unknown
    >;
    expect(studentOpenBody.availability).toBe("OPEN");
    expect(studentOpenBody.examPdfUrl).toContain("r2.cloudflarestorage.com");
    expect(studentOpenBody.answerKey).toBeNull();
    expect(studentOpenBody.solutionPdfUrl).toBeNull();
    expect(studentOpenBody.solutionYoutubeEmbedUrl).toBeNull();
    expect(studentOpenBody).not.toHaveProperty("examPdfKey");
    expect(studentOpenBody).not.toHaveProperty("solutionPdfKey");
    expect(studentOpenBody).not.toHaveProperty("solutionYoutubeUrl");
    expect(studentOpenBody).not.toHaveProperty("answerKeyJson");

    // Student cannot query another group they are not enrolled in -> 403
    const wrongGroupRes = await studentExamAccessGet(
      makeTenantRequest(
        tenantA.slug,
        `/api/student/exams/${examId}/access?classGroupId=${group2.id}`,
        { cookieHeader: studentA.cookieHeader }
      ),
      makeContext({ examId })
    );
    expect(wrongGroupRes.status).toBe(403);

    // PATCH /api/admin/exams/[examId] -> switch to IMMEDIATELY: still locked until student submits
    const patchRes = await examPatch(
      makeTenantRequest(tenantA.slug, `/api/admin/exams/${examId}`, {
        method: "PATCH",
        cookieHeader: teacherA.cookieHeader,
        jsonBody: {
          title: "Đề kiểm tra số 1 (Đã mở đáp án)",
          solutionRevealRule: SolutionRevealRule.IMMEDIATELY,
        },
      }),
      makeContext({ examId })
    );
    expect(patchRes.status).toBe(200);

    const beforeSubmitRes = await studentExamAccessGet(
      makeTenantRequest(tenantA.slug, `/api/student/exams/${examId}/access`, {
        cookieHeader: studentA.cookieHeader,
      }),
      makeContext({ examId })
    );
    expect(beforeSubmitRes.status).toBe(200);
    const beforeSubmitBody = (await beforeSubmitRes.json()) as {
      answerKey: unknown;
      solutionPdfUrl: string | null;
      solutionYoutubeEmbedUrl: string | null;
      reveal: { canReveal: boolean; reason: string };
    };
    expect(beforeSubmitBody.reveal.canReveal).toBe(false);
    expect(beforeSubmitBody.reveal.reason).toBe("SUBMIT_REQUIRED");
    expect(beforeSubmitBody.answerKey).toBeNull();
    expect(beforeSubmitBody.solutionPdfUrl).toBeNull();
    expect(beforeSubmitBody.solutionYoutubeEmbedUrl).toBeNull();

    await db.examAttempt.create({
      data: {
        examId,
        userId: studentA.user.id,
        classGroupId: group1.id,
        status: AttemptStatus.SUBMITTED,
        autoScore: 4,
        totalScore: 4,
        submittedAt: new Date(),
      },
    });

    const studentRevealedRes = await studentExamAccessGet(
      makeTenantRequest(tenantA.slug, `/api/student/exams/${examId}/access`, {
        cookieHeader: studentA.cookieHeader,
      }),
      makeContext({ examId })
    );
    expect(studentRevealedRes.status).toBe(200);
    const revealedBody = (await studentRevealedRes.json()) as {
      answerKey: unknown;
      solutionPdfUrl: string | null;
      solutionYoutubeEmbedUrl: string | null;
      reveal: { canReveal: boolean; reason: string };
    };
    expect(revealedBody.reveal.canReveal).toBe(true);
    expect(revealedBody.reveal.reason).toBe("IMMEDIATELY");
    expect(revealedBody.answerKey).toEqual(sampleAnswerKey);
    expect(revealedBody.solutionPdfUrl).toContain("r2.cloudflarestorage.com");
    expect(revealedBody.solutionYoutubeEmbedUrl).toBe(
      "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0"
    );

    // DELETE /api/admin/exams/[examId]
    const deleteRes = await examDelete(
      makeTenantRequest(tenantA.slug, `/api/admin/exams/${examId}`, {
        method: "DELETE",
        cookieHeader: teacherA.cookieHeader,
      }),
      makeContext({ examId })
    );
    expect(deleteRes.status).toBe(200);
    expect(await deleteRes.json()).toEqual({ id: examId, deleted: true });

    expect(
      (
        await examDetailGet(
          makeTenantRequest(tenantA.slug, `/api/admin/exams/${examId}`, {
            cookieHeader: teacherA.cookieHeader,
          }),
          makeContext({ examId })
        )
      ).status
    ).toBe(404);
  });

  it("maps ZodError, StorageValidationError, CourseError, ExamError subclasses, P2002, and fallback 500 via examErrorResponse", async () => {
    const consoleSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);

    const zodParse = z
      .object({ title: z.string().min(2, "Tên đề quá ngắn") })
      .safeParse({ title: "A" });
    expect(zodParse.success).toBe(false);
    if (!zodParse.success) {
      const res = examErrorResponse(zodParse.error);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({
        error: "Tên đề quá ngắn",
        code: "VALIDATION_ERROR",
      });
    }

    const storageRes = examErrorResponse(
      new StorageValidationError("Không có quyền tệp", 403)
    );
    expect(storageRes.status).toBe(403);
    expect(await storageRes.json()).toMatchObject({
      code: "STORAGE_VALIDATION_ERROR",
    });

    const courseRes = examErrorResponse(
      new CourseValidationError("YouTube không hợp lệ", "INVALID_YOUTUBE_URL", 400)
    );
    expect(courseRes.status).toBe(400);
    expect(await courseRes.json()).toMatchObject({
      code: "INVALID_YOUTUBE_URL",
    });

    expect(examErrorResponse(new ExamAccessError()).status).toBe(403);
    expect(examErrorResponse(new ExamNotFoundError()).status).toBe(404);
    expect(
      examErrorResponse(new ExamValidationError("Dữ liệu sai")).status
    ).toBe(400);
    expect(
      examErrorResponse(new ExamError("Lỗi nghiệp vụ", "CUSTOM_CODE", 422))
        .status
    ).toBe(422);

    const overrideP2002 = new Prisma.PrismaClientKnownRequestError(
      "Unique constraint failed",
      {
        code: "P2002",
        clientVersion: "6.19.3",
        meta: { target: ["examId", "classGroupId"] },
      }
    );
    const overrideRes = examErrorResponse(overrideP2002);
    expect(overrideRes.status).toBe(409);
    expect(await overrideRes.json()).toMatchObject({
      code: "CLASS_EXAM_OVERRIDE_CONFLICT",
    });

    const genericP2002 = new Prisma.PrismaClientKnownRequestError(
      "Unique constraint failed",
      {
        code: "P2002",
        clientVersion: "6.19.3",
        meta: { target: ["slug"] },
      }
    );
    const genericRes = examErrorResponse(genericP2002);
    expect(genericRes.status).toBe(409);
    expect(await genericRes.json()).toMatchObject({ code: "UNIQUE_CONFLICT" });

    const internalRes = examErrorResponse(new Error("unexpected crash"));
    expect(internalRes.status).toBe(500);
    expect(await internalRes.json()).toMatchObject({ code: "INTERNAL_ERROR" });
    expect(consoleSpy).toHaveBeenCalledTimes(1);
  });

  it("supports POST /api/admin/exams/[examId]/clone and PATCH regradeExistingAttempts with auth and R2 reference guards", async () => {
    const r2Module = await import("@/modules/storage/r2");
    const deleteSpy = vi
      .spyOn(r2Module, "deleteObjectFromR2BestEffort")
      .mockResolvedValue(undefined);

    const tenantA = await createTenant("ex-clone-a");
    const tenantB = await createTenant("ex-clone-b");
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

    const createRes = await examsPost(
      makeTenantRequest(tenantA.slug, "/api/admin/exams", {
        method: "POST",
        cookieHeader: teacherA.cookieHeader,
        jsonBody: {
          title: "Đề gốc M3",
          mode: ExamMode.PRACTICE,
          examPdfKey: `tenants/${tenantA.id}/exams/2026/12/orig.pdf`,
          solutionPdfKey: `tenants/${tenantA.id}/solutions/2026/12/orig-sol.pdf`,
          questionsSchema: sampleQuestions,
          answerKey: sampleAnswerKey,
          isPublished: true,
        },
      })
    );
    expect(createRes.status).toBe(201);
    const { exam: originalExam } = (await createRes.json()) as {
      exam: { id: string; examPdfKey: string };
    };

    // Unauth / student / cross-tenant clone gates -> 401 / 403 / 404
    expect(
      (
        await examClonePost(
          makeTenantRequest(
            tenantA.slug,
            `/api/admin/exams/${originalExam.id}/clone`,
            { method: "POST" }
          ),
          makeContext({ examId: originalExam.id })
        )
      ).status
    ).toBe(401);

    expect(
      (
        await examClonePost(
          makeTenantRequest(
            tenantA.slug,
            `/api/admin/exams/${originalExam.id}/clone`,
            { method: "POST", cookieHeader: studentA.cookieHeader }
          ),
          makeContext({ examId: originalExam.id })
        )
      ).status
    ).toBe(403);

    expect(
      (
        await examClonePost(
          makeTenantRequest(
            tenantB.slug,
            `/api/admin/exams/${originalExam.id}/clone`,
            { method: "POST", cookieHeader: teacherB.cookieHeader }
          ),
          makeContext({ examId: originalExam.id })
        )
      ).status
    ).toBe(404);

    // Seed a submitted attempt on originalExam (part1 answer "A" wrong vs key "B")
    const attempt = await db.examAttempt.create({
      data: {
        examId: originalExam.id,
        userId: studentA.user.id,
        status: AttemptStatus.GRADED,
        answersJson: {
          part1: { "1": "A" },
          part2: { "1": [true, true, false, false] },
          part3: { "1": "0.5" },
        },
        answersUpdatedAt: new Date("2026-12-01T08:00:00Z"),
        essayScoresJson: { "1": 4 },
        essayScore: 4,
        autoScore: 4,
        totalScore: 8,
        submittedAt: new Date("2026-12-01T08:10:00Z"),
      },
    });

    // Clone originalExam -> 201 unpublished 0-attempt copy
    const cloneRes = await examClonePost(
      makeTenantRequest(
        tenantA.slug,
        `/api/admin/exams/${originalExam.id}/clone`,
        { method: "POST", cookieHeader: teacherA.cookieHeader }
      ),
      makeContext({ examId: originalExam.id })
    );
    expect(cloneRes.status).toBe(201);
    const cloneBody = (await cloneRes.json()) as {
      exam: {
        id: string;
        title: string;
        isPublished: boolean;
        attemptCount: number;
      };
    };
    expect(cloneBody.exam.id).not.toBe(originalExam.id);
    expect(cloneBody.exam.title).toBe("Đề gốc M3 (Bản sao)");
    expect(cloneBody.exam.isPublished).toBe(false);
    expect(cloneBody.exam.attemptCount).toBe(0);

    // Deleting the clone MUST NOT delete shared R2 PDF keys referenced by originalExam
    const delCloneRes = await examDelete(
      makeTenantRequest(tenantA.slug, `/api/admin/exams/${cloneBody.exam.id}`, {
        method: "DELETE",
        cookieHeader: teacherA.cookieHeader,
      }),
      makeContext({ examId: cloneBody.exam.id })
    );
    expect(delCloneRes.status).toBe(200);
    expect(deleteSpy).not.toHaveBeenCalled();

    // PATCH with regradeExistingAttempts: true updates autoScore & totalScore while preserving essayScore
    const regradeRes = await examPatch(
      makeTenantRequest(tenantA.slug, `/api/admin/exams/${originalExam.id}`, {
        method: "PATCH",
        cookieHeader: teacherA.cookieHeader,
        jsonBody: {
          answerKey: {
            ...sampleAnswerKey,
            part1: { "1": "A" },
          },
          regradeExistingAttempts: true,
        },
      }),
      makeContext({ examId: originalExam.id })
    );
    expect(regradeRes.status).toBe(200);
    const regradeBody = (await regradeRes.json()) as {
      regradedAttemptCount: number;
    };
    expect(regradeBody.regradedAttemptCount).toBe(1);

    const updatedAttempt = await db.examAttempt.findUniqueOrThrow({
      where: { id: attempt.id },
    });
    expect(updatedAttempt.autoScore).toBe(5);
    expect(updatedAttempt.essayScore).toBe(4);
    expect(updatedAttempt.totalScore).toBe(9);
  });

  it("returns HTTP 400 INVALID_DATE for calendar rollover dates on POST /exams, PATCH /exams/[examId], and PUT /overrides", async () => {
    const tenant = await createTenant("ex-rollover");
    const teacher = await createUserWithSession({
      tenantId: tenant.id,
      tenantSlug: tenant.slug,
      role: UserRole.TEACHER,
    });
    const { course, defaultClassGroup } = await createCourse(db, {
      tenantId: tenant.id,
      title: "Toán 12 Rollover",
      defaultJoinCode: "RLV01",
    });

    const createValidRes = await examsPost(
      makeTenantRequest(tenant.slug, "/api/admin/exams", {
        method: "POST",
        cookieHeader: teacher.cookieHeader,
        jsonBody: {
          title: "Đề chuẩn kiểm tra ngày",
          courseId: course.id,
          examPdfKey: `tenants/${tenant.id}/exams/2026/12/valid.pdf`,
          questionsSchema: sampleQuestions,
          answerKey: sampleAnswerKey,
        },
      })
    );
    expect(createValidRes.status).toBe(201);
    const { exam } = (await createValidRes.json()) as { exam: { id: string } };

    for (const badDate of [
      "2026-02-30",
      "2026-02-30T16:59:59.999Z",
      "2026-04-31",
      "not-a-date",
    ]) {
      const postRes = await examsPost(
        makeTenantRequest(tenant.slug, "/api/admin/exams", {
          method: "POST",
          cookieHeader: teacher.cookieHeader,
          jsonBody: {
            title: "Đề ngày lỗi",
            examPdfKey: `tenants/${tenant.id}/exams/2026/12/bad.pdf`,
            openAt: badDate,
            questionsSchema: sampleQuestions,
            answerKey: sampleAnswerKey,
          },
        })
      );
      expect(postRes.status).toBe(400);
      expect(await postRes.json()).toMatchObject({ code: "INVALID_DATE" });

      const patchRes = await examPatch(
        makeTenantRequest(tenant.slug, `/api/admin/exams/${exam.id}`, {
          method: "PATCH",
          cookieHeader: teacher.cookieHeader,
          jsonBody: { closeAt: badDate },
        }),
        makeContext({ examId: exam.id })
      );
      expect(patchRes.status).toBe(400);
      expect(await patchRes.json()).toMatchObject({ code: "INVALID_DATE" });

      const ovrRes = await examOverridesPut(
        makeTenantRequest(tenant.slug, `/api/admin/exams/${exam.id}/overrides`, {
          method: "PUT",
          cookieHeader: teacher.cookieHeader,
          jsonBody: {
            overrides: [
              {
                classGroupId: defaultClassGroup.id,
                openAt: badDate,
              },
            ],
          },
        }),
        makeContext({ examId: exam.id })
      );
      expect(ovrRes.status).toBe(400);
      expect(await ovrRes.json()).toMatchObject({ code: "INVALID_DATE" });
    }
  });

  it("handles DELETE /api/admin/exams/assets with teacher auth, no-store header, reference checks, and cross-tenant isolation", async () => {
    const r2Module = await import("@/modules/storage/r2");
    const deleteSpy = vi
      .spyOn(r2Module, "deleteObjectFromR2BestEffort")
      .mockResolvedValue(undefined);

    try {
      const tenantA = await createTenant("ex-del-a");
      const tenantB = await createTenant("ex-del-b");

      const teacherA = await createUserWithSession({
        tenantId: tenantA.id,
        tenantSlug: tenantA.slug,
        role: UserRole.TEACHER,
      });
      const studentA = await createUserWithSession({
        tenantId: tenantA.id,
        tenantSlug: tenantA.slug,
        role: UserRole.STUDENT,
      });

      const activeKey = `tenants/${tenantA.id}/exams/2026/12/active.pdf`;
      const orphanKey = `tenants/${tenantA.id}/solutions/2026/12/orphan-sol.pdf`;

      await examsPost(
        makeTenantRequest(tenantA.slug, "/api/admin/exams", {
          method: "POST",
          cookieHeader: teacherA.cookieHeader,
          jsonBody: {
            title: "Đề kiểm tra R2 delete",
            examPdfKey: activeKey,
            questionsSchema: sampleQuestions,
            answerKey: sampleAnswerKey,
          },
        })
      );

      // Student forbidden -> 403
      const studentRes = await examAssetsOrphanDelete(
        makeTenantRequest(tenantA.slug, "/api/admin/exams/assets", {
          method: "DELETE",
          cookieHeader: studentA.cookieHeader,
          jsonBody: { key: orphanKey },
        })
      );
      expect(studentRes.status).toBe(403);

      // Cross-tenant key -> 403
      const crossRes = await examAssetsOrphanDelete(
        makeTenantRequest(tenantA.slug, "/api/admin/exams/assets", {
          method: "DELETE",
          cookieHeader: teacherA.cookieHeader,
          jsonBody: { key: `tenants/${tenantB.id}/exams/2026/12/other.pdf` },
        })
      );
      expect(crossRes.status).toBe(403);

      // Referenced key -> 200 { deleted: false }
      const refRes = await examAssetsOrphanDelete(
        makeTenantRequest(tenantA.slug, "/api/admin/exams/assets", {
          method: "DELETE",
          cookieHeader: teacherA.cookieHeader,
          jsonBody: { key: activeKey },
        })
      );
      expect(refRes.status).toBe(200);
      expect(refRes.headers.get("cache-control")).toBe("no-store");
      expect(await refRes.json()).toEqual({ deleted: false });
      expect(deleteSpy).not.toHaveBeenCalled();

      // True orphan -> 200 { deleted: true }
      const delRes = await examAssetsOrphanDelete(
        makeTenantRequest(tenantA.slug, "/api/admin/exams/assets", {
          method: "DELETE",
          cookieHeader: teacherA.cookieHeader,
          jsonBody: { key: orphanKey },
        })
      );
      expect(delRes.status).toBe(200);
      expect(delRes.headers.get("cache-control")).toBe("no-store");
      expect(await delRes.json()).toEqual({ deleted: true });
      expect(deleteSpy).toHaveBeenCalledWith(tenantA.id, orphanKey);
    } finally {
      deleteSpy.mockRestore();
    }
  });
});
