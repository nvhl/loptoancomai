import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AttemptStatus,
  ExamMode,
  SolutionRevealRule,
  UserRole,
} from "@prisma/client";
import { db } from "@/lib/db";
import { getTenantSessionCookieName } from "@/modules/auth/cookies";
import { createSession } from "@/modules/auth/session";
import { joinClassByCode } from "@/modules/courses/roster";
import { createClassGroup, createCourse } from "@/modules/courses/service";
import { getStudentExamAttemptDetail } from "@/modules/exams/attempts";
import { createExam, upsertClassExamOverrides } from "@/modules/exams/service";

import { GET as adminExamsGet } from "@/app/api/admin/exams/route";
import { GET as adminExamDetailGet } from "@/app/api/admin/exams/[examId]/route";
import { GET as adminExamSubmissionsGet } from "@/app/api/admin/exams/[examId]/submissions/route";
import {
  GET as adminSubmissionDetailGet,
  PATCH as adminSubmissionGradePatch,
} from "@/app/api/admin/exams/[examId]/submissions/[attemptId]/grade/route";
import { PUT as studentAttemptEssaysPut } from "@/app/api/student/attempts/[attemptId]/essays/route";
import { POST as studentAttemptSubmitPost } from "@/app/api/student/attempts/[attemptId]/submit/route";
import {
  GET as studentExamAttemptsGet,
  POST as studentExamAttemptsPost,
} from "@/app/api/student/exams/[examId]/attempts/route";

describe("phase 4b essay upload & teacher grading HTTP API routes", () => {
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
      rawBody?: BodyInit;
    }
  ): Request {
    const host = `${slug}.webchambai.vn`;
    const headers = new Headers({ host });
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

  async function createTenant(prefix: string) {
    const slug = uniqueSlug(prefix);
    const tenant = await db.tenant.create({
      data: {
        slug,
        name: `Workspace ${slug}`,
        isActive: true,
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
    schoolGrade?: string;
  }) {
    const rand = String(Math.floor(10000000 + Math.random() * 89999999));
    const user = await db.user.create({
      data: {
        tenantId: input.tenantId,
        role: input.role,
        phone: `09${rand}`,
        fullName: input.fullName ?? "Người dùng Phase 4B",
        schoolGrade: input.schoolGrade ?? null,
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
    return { user, cookieHeader };
  }

  const questionsWithPart4 = {
    part1: [{ questionNumber: 1, maxScore: 2 }],
    part2: [{ questionNumber: 1, maxScore: 2 }],
    part3: [{ questionNumber: 1, maxScore: 1 }],
    part4: [
      { questionNumber: 1, maxScore: 3, title: "Câu 1 tự luận" },
      { questionNumber: 2, maxScore: 2, title: "Câu 2 tự luận" },
    ],
  };

  const sampleAnswerKey = {
    part1: { "1": "A" as const },
    part2: { "1": [true, false, true, false] as [boolean, boolean, boolean, boolean] },
    part3: { "1": ["10"] },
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

  it("enforces Review Focus #5 (tenant isolation 404, student role 403), student upload guards, teacher grading PATCH, waitingEssayCount, and student post-grading reveal gating", async () => {
    const tenantA = await createTenant("p4b-a");
    const tenantB = await createTenant("p4b-b");

    const teacherA = await createUserWithSession({
      tenantId: tenantA.id,
      tenantSlug: tenantA.slug,
      role: UserRole.TEACHER,
      fullName: "Cô giáo A",
    });
    const teacherB = await createUserWithSession({
      tenantId: tenantB.id,
      tenantSlug: tenantB.slug,
      role: UserRole.TEACHER,
      fullName: "Cô giáo B",
    });
    const studentA1 = await createUserWithSession({
      tenantId: tenantA.id,
      tenantSlug: tenantA.slug,
      role: UserRole.STUDENT,
      fullName: "Học sinh A1",
      schoolGrade: "12A1",
    });
    const studentA2 = await createUserWithSession({
      tenantId: tenantA.id,
      tenantSlug: tenantA.slug,
      role: UserRole.STUDENT,
      fullName: "Học sinh A2",
      schoolGrade: "12A2",
    });

    const { course: courseA, defaultClassGroup: group1 } = await createCourse(db, {
      tenantId: tenantA.id,
      title: "Khóa Toán 12",
      defaultClassName: "Lớp 12A1",
      autoApproveJoin: true,
      isPublished: true,
    });
    const group2 = await createClassGroup(db, {
      tenantId: tenantA.id,
      courseId: courseA.id,
      name: "Lớp 12A2",
      autoApproveJoin: true,
    });

    await joinClassByCode(db, {
      tenantId: tenantA.id,
      userId: studentA1.user.id,
      joinCode: group1.joinCode,
    });
    await joinClassByCode(db, {
      tenantId: tenantA.id,
      userId: studentA2.user.id,
      joinCode: group2.joinCode,
    });

    const futureClose = new Date(Date.now() + 2 * 60 * 60 * 1000);
    const pastOpen = new Date(Date.now() - 60 * 60 * 1000);

    const examA = await createExam(db, {
      tenantId: tenantA.id,
      courseId: courseA.id,
      title: "Đề kiểm tra giữa kỳ",
      mode: ExamMode.TIMED_EXAM,
      examPdfKey: `tenants/${tenantA.id}/exams/2026/12/gk.pdf`,
      solutionPdfKey: `tenants/${tenantA.id}/solutions/2026/12/gk-sol.pdf`,
      solutionRevealRule: SolutionRevealRule.AFTER_ALL_GROUPS_CLOSE,
      openAt: pastOpen,
      closeAt: futureClose,
      durationMinutes: 45,
      essayUploadGraceMinutes: 10,
      questionsSchema: questionsWithPart4,
      answerKey: sampleAnswerKey,
      isPublished: true,
    });

    await upsertClassExamOverrides(db, {
      tenantId: tenantA.id,
      examId: examA.id,
      overrides: [
        { classGroupId: group1.id, openAt: pastOpen, closeAt: futureClose },
        { classGroupId: group2.id, openAt: pastOpen, closeAt: futureClose },
      ],
    });

    // 1. Student A1 starts attempt
    const startRes = await studentExamAttemptsPost(
      makeTenantRequest(tenantA.slug, `/api/student/exams/${examA.id}/attempts`, {
        method: "POST",
        cookieHeader: studentA1.cookieHeader,
        jsonBody: { classGroupId: group1.id },
      }),
      makeContext({ examId: examA.id })
    );
    expect(startRes.status).toBe(201);
    const startJson = await startRes.json();
    const attemptId = startJson.id as string;
    expect(startJson.essayPhotoKeys).toEqual([]);
    expect(startJson.essayPhotoUrls).toEqual([]);

    // Student essay PUT guards: teacher role 403, 11 photos 400, cross-tenant key 403, valid 200
    const teacherUploadRes = await studentAttemptEssaysPut(
      makeTenantRequest(tenantA.slug, `/api/student/attempts/${attemptId}/essays`, {
        method: "PUT",
        cookieHeader: teacherA.cookieHeader,
        jsonBody: { photoKeys: [] },
      }),
      makeContext({ attemptId })
    );
    expect(teacherUploadRes.status).toBe(403);

    const tooManyUploadRes = await studentAttemptEssaysPut(
      makeTenantRequest(tenantA.slug, `/api/student/attempts/${attemptId}/essays`, {
        method: "PUT",
        cookieHeader: studentA1.cookieHeader,
        jsonBody: {
          photoKeys: Array.from(
            { length: 11 },
            (_, idx) => `tenants/${tenantA.id}/essays/2026/12/img-${idx}.jpg`
          ),
        },
      }),
      makeContext({ attemptId })
    );
    expect(tooManyUploadRes.status).toBe(400);
    expect((await tooManyUploadRes.json()).code).toBe("TOO_MANY_ESSAY_PHOTOS");

    const crossKeyUploadRes = await studentAttemptEssaysPut(
      makeTenantRequest(tenantA.slug, `/api/student/attempts/${attemptId}/essays`, {
        method: "PUT",
        cookieHeader: studentA1.cookieHeader,
        jsonBody: {
          photoKeys: [`tenants/${tenantB.id}/essays/2026/12/hijack.jpg`],
        },
      }),
      makeContext({ attemptId })
    );
    expect(crossKeyUploadRes.status).toBe(403);
    expect((await crossKeyUploadRes.json()).code).toBe("CROSS_TENANT_R2_KEY");

    const key1 = `tenants/${tenantA.id}/essays/2026/12/a1-p1.jpg`;
    const key2 = `tenants/${tenantA.id}/essays/2026/12/a1-p2.jpg`;
    const validUploadRes = await studentAttemptEssaysPut(
      makeTenantRequest(tenantA.slug, `/api/student/attempts/${attemptId}/essays`, {
        method: "PUT",
        cookieHeader: studentA1.cookieHeader,
        jsonBody: { photoKeys: [key1, key2] },
      }),
      makeContext({ attemptId })
    );
    expect(validUploadRes.status).toBe(200);
    expect(validUploadRes.headers.get("cache-control")).toBe("no-store");

    // 2. While still IN_PROGRESS, Teacher PATCH grade -> 409 ATTEMPT_NOT_SUBMITTED
    const openGradeRes = await adminSubmissionGradePatch(
      makeTenantRequest(
        tenantA.slug,
        `/api/admin/exams/${examA.id}/submissions/${attemptId}/grade`,
        {
          method: "PATCH",
          cookieHeader: teacherA.cookieHeader,
          jsonBody: { essayScores: { "1": 2, "2": 1 } },
        }
      ),
      makeContext({ examId: examA.id, attemptId })
    );
    expect(openGradeRes.status).toBe(409);

    // 3. Student A1 submits -> WAITING_ESSAY; post-submit PUT essays -> 403
    const submitRes = await studentAttemptSubmitPost(
      makeTenantRequest(tenantA.slug, `/api/student/attempts/${attemptId}/submit`, {
        method: "POST",
        cookieHeader: studentA1.cookieHeader,
        jsonBody: {
          answers: {
            part1: { "1": "A" },
            part2: { "1": [true, false, true, false] },
            part3: { "1": "10" },
          },
        },
      }),
      makeContext({ attemptId })
    );
    expect(submitRes.status).toBe(200);
    const submitJson = await submitRes.json();
    expect(submitJson.attempt.status).toBe(AttemptStatus.WAITING_ESSAY);
    expect(submitJson.attempt.autoScore).toBe(5);
    expect(submitJson.attempt.essayPhotoKeys).toEqual([key1, key2]);
    expect(submitJson.attempt.essayPhotoUrls).toHaveLength(2);

    const postSubmitUploadRes = await studentAttemptEssaysPut(
      makeTenantRequest(tenantA.slug, `/api/student/attempts/${attemptId}/essays`, {
        method: "PUT",
        cookieHeader: studentA1.cookieHeader,
        jsonBody: { photoKeys: [key1] },
      }),
      makeContext({ attemptId })
    );
    expect(postSubmitUploadRes.status).toBe(403);
    expect((await postSubmitUploadRes.json()).code).toBe("ATTEMPT_ALREADY_SUBMITTED");

    // 4. Student A2 also starts & submits (without photos) so we test filtering by classGroupId
    const startA2Res = await studentExamAttemptsPost(
      makeTenantRequest(tenantA.slug, `/api/student/exams/${examA.id}/attempts`, {
        method: "POST",
        cookieHeader: studentA2.cookieHeader,
        jsonBody: { classGroupId: group2.id },
      }),
      makeContext({ examId: examA.id })
    );
    const attemptA2Id = (await startA2Res.json()).id as string;
    await studentAttemptSubmitPost(
      makeTenantRequest(tenantA.slug, `/api/student/attempts/${attemptA2Id}/submit`, {
        method: "POST",
        cookieHeader: studentA2.cookieHeader,
        jsonBody: { answers: { part1: { "1": "B" } } },
      }),
      makeContext({ attemptId: attemptA2Id })
    );

    // Check waitingEssayCount = 2 on GET /api/admin/exams and GET /api/admin/exams/[examId]
    const adminListRes = await adminExamsGet(
      makeTenantRequest(tenantA.slug, "/api/admin/exams", {
        cookieHeader: teacherA.cookieHeader,
      })
    );
    expect(adminListRes.status).toBe(200);
    const adminListJson = await adminListRes.json();
    expect(adminListJson.exams[0].waitingEssayCount).toBe(2);

    const adminExamRes = await adminExamDetailGet(
      makeTenantRequest(tenantA.slug, `/api/admin/exams/${examA.id}`, {
        cookieHeader: teacherA.cookieHeader,
      }),
      makeContext({ examId: examA.id })
    );
    expect(adminExamRes.status).toBe(200);
    expect((await adminExamRes.json()).exam.waitingEssayCount).toBe(2);

    // 5. Auth & Review Focus #5 isolation checks on Admin grading endpoints
    // Unauthenticated -> 401
    expect(
      (
        await adminExamSubmissionsGet(
          makeTenantRequest(
            tenantA.slug,
            `/api/admin/exams/${examA.id}/submissions`
          ),
          makeContext({ examId: examA.id })
        )
      ).status
    ).toBe(401);

    // Student calling Admin submissions / detail / grade -> 403
    expect(
      (
        await adminExamSubmissionsGet(
          makeTenantRequest(
            tenantA.slug,
            `/api/admin/exams/${examA.id}/submissions`,
            { cookieHeader: studentA1.cookieHeader }
          ),
          makeContext({ examId: examA.id })
        )
      ).status
    ).toBe(403);
    expect(
      (
        await adminSubmissionDetailGet(
          makeTenantRequest(
            tenantA.slug,
            `/api/admin/exams/${examA.id}/submissions/${attemptId}/grade`,
            { cookieHeader: studentA1.cookieHeader }
          ),
          makeContext({ examId: examA.id, attemptId })
        )
      ).status
    ).toBe(403);
    expect(
      (
        await adminSubmissionGradePatch(
          makeTenantRequest(
            tenantA.slug,
            `/api/admin/exams/${examA.id}/submissions/${attemptId}/grade`,
            {
              method: "PATCH",
              cookieHeader: studentA1.cookieHeader,
              jsonBody: { essayScores: { "1": 3, "2": 2 } },
            }
          ),
          makeContext({ examId: examA.id, attemptId })
        )
      ).status
    ).toBe(403);

    // Teacher Tenant B calling Tenant A submissions / detail / grade -> 404
    expect(
      (
        await adminExamSubmissionsGet(
          makeTenantRequest(
            tenantB.slug,
            `/api/admin/exams/${examA.id}/submissions`,
            { cookieHeader: teacherB.cookieHeader }
          ),
          makeContext({ examId: examA.id })
        )
      ).status
    ).toBe(404);
    expect(
      (
        await adminSubmissionDetailGet(
          makeTenantRequest(
            tenantB.slug,
            `/api/admin/exams/${examA.id}/submissions/${attemptId}/grade`,
            { cookieHeader: teacherB.cookieHeader }
          ),
          makeContext({ examId: examA.id, attemptId })
        )
      ).status
    ).toBe(404);
    expect(
      (
        await adminSubmissionGradePatch(
          makeTenantRequest(
            tenantB.slug,
            `/api/admin/exams/${examA.id}/submissions/${attemptId}/grade`,
            {
              method: "PATCH",
              cookieHeader: teacherB.cookieHeader,
              jsonBody: { essayScores: { "1": 3, "2": 2 } },
            }
          ),
          makeContext({ examId: examA.id, attemptId })
        )
      ).status
    ).toBe(404);

    // 6. Teacher A lists submissions with filters
    const listSubRes = await adminExamSubmissionsGet(
      makeTenantRequest(
        tenantA.slug,
        `/api/admin/exams/${examA.id}/submissions?status=WAITING_ESSAY&classGroupId=${group1.id}`,
        { cookieHeader: teacherA.cookieHeader }
      ),
      makeContext({ examId: examA.id })
    );
    expect(listSubRes.status).toBe(200);
    expect(listSubRes.headers.get("cache-control")).toBe("no-store");
    const listSubJson = await listSubRes.json();
    expect(listSubJson.counts).toEqual({ waitingEssay: 1, graded: 0, total: 1 });
    expect(listSubJson.submissions).toHaveLength(1);
    expect(listSubJson.submissions[0].attemptId).toBe(attemptId);
    expect(listSubJson.submissions[0].essayPhotoCount).toBe(2);

    const badStatusRes = await adminExamSubmissionsGet(
      makeTenantRequest(
        tenantA.slug,
        `/api/admin/exams/${examA.id}/submissions?status=INVALID`,
        { cookieHeader: teacherA.cookieHeader }
      ),
      makeContext({ examId: examA.id })
    );
    expect(badStatusRes.status).toBe(400);

    // 7. Teacher A GETs detail & PATCHes grade (invalid payloads -> 400, valid -> 200)
    const detailRes = await adminSubmissionDetailGet(
      makeTenantRequest(
        tenantA.slug,
        `/api/admin/exams/${examA.id}/submissions/${attemptId}/grade`,
        { cookieHeader: teacherA.cookieHeader }
      ),
      makeContext({ examId: examA.id, attemptId })
    );
    expect(detailRes.status).toBe(200);
    expect(detailRes.headers.get("cache-control")).toBe("no-store");
    const detailJson = await detailRes.json();
    expect(detailJson.essayPhotoUrls).toHaveLength(2);
    expect(detailJson.essayPhotoUrls[0].url).toContain("X-Amz-Signature");
    expect(detailJson.part4Questions).toHaveLength(2);

    const invalidZodPatch = await adminSubmissionGradePatch(
      makeTenantRequest(
        tenantA.slug,
        `/api/admin/exams/${examA.id}/submissions/${attemptId}/grade`,
        {
          method: "PATCH",
          cookieHeader: teacherA.cookieHeader,
          jsonBody: { essayScores: [1, 2] },
        }
      ),
      makeContext({ examId: examA.id, attemptId })
    );
    expect(invalidZodPatch.status).toBe(400);

    const outOfRangePatch = await adminSubmissionGradePatch(
      makeTenantRequest(
        tenantA.slug,
        `/api/admin/exams/${examA.id}/submissions/${attemptId}/grade`,
        {
          method: "PATCH",
          cookieHeader: teacherA.cookieHeader,
          jsonBody: { essayScores: { "1": 3.5, "2": 1 } },
        }
      ),
      makeContext({ examId: examA.id, attemptId })
    );
    expect(outOfRangePatch.status).toBe(400);

    const validGradeRes = await adminSubmissionGradePatch(
      makeTenantRequest(
        tenantA.slug,
        `/api/admin/exams/${examA.id}/submissions/${attemptId}/grade`,
        {
          method: "PATCH",
          cookieHeader: teacherA.cookieHeader,
          jsonBody: {
            essayScores: { "1": 2.5, "2": 1.75 },
            teacherComment: "  Lời giải câu 1 chặt chẽ.  ",
          },
        }
      ),
      makeContext({ examId: examA.id, attemptId })
    );
    expect(validGradeRes.status).toBe(200);
    expect(validGradeRes.headers.get("cache-control")).toBe("no-store");
    const validGradeJson = await validGradeRes.json();
    expect(validGradeJson.status).toBe(AttemptStatus.GRADED);
    expect(validGradeJson.autoScore).toBe(5);
    expect(validGradeJson.essayScore).toBe(4.25);
    expect(validGradeJson.totalScore).toBe(9.25);
    expect(validGradeJson.essayScores).toEqual({ "1": 2.5, "2": 1.75 });
    expect(validGradeJson.teacherComment).toBe("Lời giải câu 1 chặt chẽ.");

    // waitingEssayCount is now 1 (only attemptA2 remaining)
    const adminExamAfterRes = await adminExamDetailGet(
      makeTenantRequest(tenantA.slug, `/api/admin/exams/${examA.id}`, {
        cookieHeader: teacherA.cookieHeader,
      }),
      makeContext({ examId: examA.id })
    );
    expect((await adminExamAfterRes.json()).exam.waitingEssayCount).toBe(1);

    // 8. Student A1 sees GRADED status & scores via HTTP GET attempts + detail while reveal is still locked
    const studentAttemptsRes = await studentExamAttemptsGet(
      makeTenantRequest(
        tenantA.slug,
        `/api/student/exams/${examA.id}/attempts?classGroupId=${group1.id}`,
        { cookieHeader: studentA1.cookieHeader }
      ),
      makeContext({ examId: examA.id })
    );
    expect(studentAttemptsRes.status).toBe(200);
    const studentAttemptsJson = await studentAttemptsRes.json();
    expect(studentAttemptsJson.attempts[0]).toMatchObject({
      id: attemptId,
      status: AttemptStatus.GRADED,
      autoScore: 5,
      essayScore: 4.25,
      totalScore: 9.25,
    });

    const studentDetail = await getStudentExamAttemptDetail(db, {
      tenantId: tenantA.id,
      userId: studentA1.user.id,
      attemptId,
    });
    expect(studentDetail.kind).toBe("SUBMITTED");
    if (studentDetail.kind === "SUBMITTED") {
      expect(studentDetail.result.reveal.canReveal).toBe(false);
      expect(studentDetail.result.answerKey).toBeNull();
      expect(studentDetail.result.solutionPdfUrl).toBeNull();
      expect(studentDetail.result.attempt.essayScore).toBe(4.25);
      expect(studentDetail.result.attempt.essayScores).toEqual({
        "1": 2.5,
        "2": 1.75,
      });
      expect(studentDetail.result.attempt.totalScore).toBe(9.25);
      expect(studentDetail.result.attempt.teacherComment).toBe(
        "Lời giải câu 1 chặt chẽ."
      );
      expect(studentDetail.result.attempt.essayPhotoKeys).toEqual([key1, key2]);
      expect(studentDetail.result.attempt.essayPhotoUrls).toHaveLength(2);
    }
  });
});
