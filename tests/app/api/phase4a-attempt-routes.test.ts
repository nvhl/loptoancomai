import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AttemptStatus,
  EnrollmentStatus,
  ExamMode,
  SolutionRevealRule,
  UserRole,
} from "@prisma/client";
import { db } from "@/lib/db";
import { getTenantSessionCookieName } from "@/modules/auth/cookies";
import { createSession } from "@/modules/auth/session";
import {
  createChapter,
  createLesson,
  createTerm,
  getStudentCourseCurriculum,
} from "@/modules/courses/curriculum";
import { joinClassByCode } from "@/modules/courses/roster";
import { createClassGroup, createCourse } from "@/modules/courses/service";
import { createExam, upsertClassExamOverrides } from "@/modules/exams/service";

import {
  GET as studentExamAttemptsGet,
  POST as studentExamAttemptsPost,
} from "@/app/api/student/exams/[examId]/attempts/route";
import { GET as studentAttemptDetailGet } from "@/app/api/student/attempts/[attemptId]/route";
import { PATCH as studentAttemptDraftPatch } from "@/app/api/student/attempts/[attemptId]/draft/route";
import { POST as studentAttemptLockMcqPost } from "@/app/api/student/attempts/[attemptId]/lock-mcq/route";
import { POST as studentAttemptSubmitPost } from "@/app/api/student/attempts/[attemptId]/submit/route";
import { POST as studentAttemptTabEventPost } from "@/app/api/student/attempts/[attemptId]/tab-event/route";

describe("phase 4a student attempt HTTP API routes & curriculum exams", () => {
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

  const part4Questions = {
    part1: [{ questionNumber: 1, maxScore: 1 }],
    part2: [{ questionNumber: 1, maxScore: 2 }],
    part3: [{ questionNumber: 1, maxScore: 2 }],
    part4: [{ questionNumber: 1, maxScore: 5, title: "Câu tự luận" }],
  };

  const objectiveOnlyQuestions = {
    part1: [
      { questionNumber: 1, maxScore: 4 },
      { questionNumber: 2, maxScore: 6 },
    ],
    part2: [],
    part3: [],
    part4: [],
  };

  const sampleAnswerKey = {
    part1: { "1": "B" as const },
    part2: { "1": [true, true, false, false] as [boolean, boolean, boolean, boolean] },
    part3: { "1": ["0.5", "1/2"] },
  };

  const objectiveOnlyAnswerKey = {
    part1: { "1": "A" as const, "2": "C" as const },
    part2: {},
    part3: {},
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

  it("exposes published visible exams on unlocked lessons in getStudentCourseCurriculum, respects overrides, masks locked chapters, and finalizes orphans", async () => {
    const tenant = await createTenant("cur-exams");
    const student = await createUserWithSession({
      tenantId: tenant.id,
      tenantSlug: tenant.slug,
      role: UserRole.STUDENT,
    });

    const { course, defaultClassGroup: group1 } = await createCourse(db, {
      tenantId: tenant.id,
      title: "Toán 12 Chuyên đề",
      defaultJoinCode: "CUREX1",
      autoApproveJoin: true,
      isPublished: true,
    });
    const group2 = await createClassGroup(db, {
      tenantId: tenant.id,
      courseId: course.id,
      name: "Ca tối",
      joinCode: "CUREX2",
      autoApproveJoin: true,
    });

    await joinClassByCode(db, {
      tenantId: tenant.id,
      userId: student.user.id,
      joinCode: "CUREX1",
    });
    await joinClassByCode(db, {
      tenantId: tenant.id,
      userId: student.user.id,
      joinCode: "CUREX2",
    });

    const term = await createTerm(db, {
      tenantId: tenant.id,
      courseId: course.id,
      title: "Học kỳ 1",
    });
    const openChapter = await createChapter(db, {
      tenantId: tenant.id,
      termId: term.id,
      title: "Chương 1",
      unlockLocked: false,
      sortOrder: 0,
    });
    const lockedChapter = await createChapter(db, {
      tenantId: tenant.id,
      termId: term.id,
      title: "Chương 2 (Khóa)",
      unlockLocked: true,
      sortOrder: 1,
    });

    const openLesson = await createLesson(db, {
      tenantId: tenant.id,
      chapterId: openChapter.id,
      title: "Bài 1",
    });
    const lockedLesson = await createLesson(db, {
      tenantId: tenant.id,
      chapterId: lockedChapter.id,
      title: "Bài 2",
    });

    const baseNow = new Date("2026-12-01T10:00:00Z");
    const openAtPast = new Date("2026-12-01T08:00:00Z");
    const closeAtFuture = new Date("2026-12-01T12:00:00Z");
    const openAtOverrideFuture = new Date("2026-12-01T11:00:00Z");
    const closeAtOverrideFuture = new Date("2026-12-01T14:00:00Z");

    const visibleExam = await createExam(db, {
      tenantId: tenant.id,
      courseId: course.id,
      lessonId: openLesson.id,
      title: "Đề kiểm tra 1",
      mode: ExamMode.TIMED_EXAM,
      durationMinutes: 45,
      maxAttempts: 2,
      openAt: openAtPast,
      closeAt: closeAtFuture,
      examPdfKey: `tenants/${tenant.id}/exams/2026/11/ex1.pdf`,
      solutionPdfKey: `tenants/${tenant.id}/solutions/2026/11/sol1.pdf`,
      solutionYoutubeUrl: "https://youtu.be/dQw4w9WgXcQ",
      questionsSchema: part4Questions,
      answerKey: sampleAnswerKey,
      isPublished: true,
    });

    const hiddenForGroup1Exam = await createExam(db, {
      tenantId: tenant.id,
      courseId: course.id,
      lessonId: openLesson.id,
      title: "Đề riêng Ca tối",
      mode: ExamMode.PRACTICE,
      examPdfKey: `tenants/${tenant.id}/exams/2026/11/ex2.pdf`,
      questionsSchema: objectiveOnlyQuestions,
      answerKey: objectiveOnlyAnswerKey,
      isPublished: true,
    });

    await upsertClassExamOverrides(db, {
      tenantId: tenant.id,
      examId: visibleExam.id,
      overrides: [
        {
          classGroupId: group2.id,
          openAt: openAtOverrideFuture,
          closeAt: closeAtOverrideFuture,
          isHidden: false,
        },
      ],
    });
    await upsertClassExamOverrides(db, {
      tenantId: tenant.id,
      examId: hiddenForGroup1Exam.id,
      overrides: [
        {
          classGroupId: group1.id,
          isHidden: true,
        },
      ],
    });

    // Unpublished exam on openLesson -> never returned
    await createExam(db, {
      tenantId: tenant.id,
      courseId: course.id,
      lessonId: openLesson.id,
      title: "Đề nháp chưa phát hành",
      examPdfKey: `tenants/${tenant.id}/exams/2026/11/draft.pdf`,
      questionsSchema: objectiveOnlyQuestions,
      answerKey: objectiveOnlyAnswerKey,
      isPublished: false,
    });

    // Published exam inside lockedChapter -> masked to []
    await createExam(db, {
      tenantId: tenant.id,
      courseId: course.id,
      lessonId: lockedLesson.id,
      title: "Đề chương đang khóa",
      examPdfKey: `tenants/${tenant.id}/exams/2026/11/locked.pdf`,
      questionsSchema: objectiveOnlyQuestions,
      answerKey: objectiveOnlyAnswerKey,
      isPublished: true,
    });

    // Seed an expired orphan TIMED_EXAM attempt for visibleExam -> getStudentCourseCurriculum must finalize it
    await db.examAttempt.create({
      data: {
        examId: visibleExam.id,
        userId: student.user.id,
        classGroupId: group1.id,
        status: AttemptStatus.IN_PROGRESS,
        startedAt: new Date("2026-12-01T08:30:00Z"),
        mcqDeadlineAt: new Date("2026-12-01T09:15:00Z"),
        essayDeadlineAt: new Date("2026-12-01T09:20:00Z"),
        answersJson: { part1: { "1": "B" } },
      },
    });

    const curriculumGroup1 = await getStudentCourseCurriculum(db, {
      tenantId: tenant.id,
      userId: student.user.id,
      classGroupId: group1.id,
      now: baseNow,
    });

    const returnedOpenLessonG1 = curriculumGroup1.terms[0].chapters[0].lessons[0];
    expect(returnedOpenLessonG1.exams).toHaveLength(1);
    const examDto = returnedOpenLessonG1.exams[0];
    expect(examDto).toEqual({
      id: visibleExam.id,
      title: "Đề kiểm tra 1",
      mode: ExamMode.TIMED_EXAM,
      paywallLocked: false,
      durationMinutes: 45,
      maxAttempts: 2,
      totalMaxScore: 10,
      hasPart4: true,
      availability: "OPEN",
      openAt: openAtPast,
      closeAt: closeAtFuture,
      attemptsUsed: 1,
      hasActiveAttempt: false,
      latestOrBestScore: 1,
      latestAttemptStatus: AttemptStatus.WAITING_ESSAY,
    });

    expect(examDto).not.toHaveProperty("answerKeyJson");
    expect(examDto).not.toHaveProperty("examPdfKey");
    expect(examDto).not.toHaveProperty("solutionPdfKey");
    expect(examDto).not.toHaveProperty("solutionYoutubeUrl");
    expect(examDto).not.toHaveProperty("questionsSchemaJson");

    const returnedLockedLessonG1 = curriculumGroup1.terms[0].chapters[1].lessons[0];
    expect(returnedLockedLessonG1.exams).toEqual([]);

    // Group 2 sees both visibleExam (BEFORE_OPEN per override) and hiddenForGroup1Exam (OPEN)
    const curriculumGroup2 = await getStudentCourseCurriculum(db, {
      tenantId: tenant.id,
      userId: student.user.id,
      classGroupId: group2.id,
      now: baseNow,
    });
    const returnedOpenLessonG2 = curriculumGroup2.terms[0].chapters[0].lessons[0];
    expect(returnedOpenLessonG2.exams.map((e) => e.id)).toEqual([
      visibleExam.id,
      hiddenForGroup1Exam.id,
    ]);
    expect(returnedOpenLessonG2.exams[0].availability).toBe("BEFORE_OPEN");
    expect(returnedOpenLessonG2.exams[0].openAt).toEqual(openAtOverrideFuture);
    expect(returnedOpenLessonG2.exams[0].closeAt).toEqual(closeAtOverrideFuture);
    expect(returnedOpenLessonG2.exams[1].hasPart4).toBe(false);
    expect(returnedOpenLessonG2.exams[1].availability).toBe("OPEN");
  });

  it("supports full HTTP attempt lifecycle: POST /attempts (201/200) -> PATCH /draft -> tab-event -> POST /lock-mcq -> PATCH blocked 403 -> POST /submit (JSON & sendBeacon) -> GET /attempts", async () => {
    const tenant = await createTenant("http-flow");
    const student = await createUserWithSession({
      tenantId: tenant.id,
      tenantSlug: tenant.slug,
      role: UserRole.STUDENT,
    });

    const { course, defaultClassGroup: group1 } = await createCourse(db, {
      tenantId: tenant.id,
      title: "Hóa 12",
      defaultJoinCode: "FLOW1",
      autoApproveJoin: true,
      isPublished: true,
    });
    await joinClassByCode(db, {
      tenantId: tenant.id,
      userId: student.user.id,
      joinCode: "FLOW1",
    });

    const part4Exam = await createExam(db, {
      tenantId: tenant.id,
      courseId: course.id,
      title: "Đề Tự luận + TN",
      mode: ExamMode.TIMED_EXAM,
      durationMinutes: 60,
      essayUploadGraceMinutes: 10,
      maxAttempts: 2,
      maxTabSwitches: 3,
      autoSubmitOnMaxTab: true,
      solutionRevealRule: SolutionRevealRule.IMMEDIATELY,
      examPdfKey: `tenants/${tenant.id}/exams/2026/11/part4.pdf`,
      solutionPdfKey: `tenants/${tenant.id}/solutions/2026/11/part4-sol.pdf`,
      solutionYoutubeUrl: "https://youtu.be/dQw4w9WgXcQ",
      questionsSchema: part4Questions,
      answerKey: sampleAnswerKey,
      isPublished: true,
    });

    const objectiveExam = await createExam(db, {
      tenantId: tenant.id,
      courseId: course.id,
      title: "Đề Trắc nghiệm Thuần",
      mode: ExamMode.PRACTICE,
      maxAttempts: 2,
      solutionRevealRule: SolutionRevealRule.IMMEDIATELY,
      examPdfKey: `tenants/${tenant.id}/exams/2026/11/obj.pdf`,
      questionsSchema: objectiveOnlyQuestions,
      answerKey: objectiveOnlyAnswerKey,
      isPublished: true,
    });

    // 1. Initial GET /attempts -> 200, no active attempt, no-store
    const initListRes = await studentExamAttemptsGet(
      makeTenantRequest(
        tenant.slug,
        `/api/student/exams/${part4Exam.id}/attempts?classGroupId=${group1.id}`,
        { cookieHeader: student.cookieHeader }
      ),
      makeContext({ examId: part4Exam.id })
    );
    expect(initListRes.status).toBe(200);
    expect(initListRes.headers.get("cache-control")).toBe("no-store");
    const initListBody = (await initListRes.json()) as {
      attemptsUsed: number;
      remainingAttempts: number;
      hasPart4: boolean;
      activeAttempt: unknown;
      attempts: unknown[];
    };
    expect(initListBody.attemptsUsed).toBe(0);
    expect(initListBody.remainingAttempts).toBe(2);
    expect(initListBody.hasPart4).toBe(true);
    expect(initListBody.activeAttempt).toBeNull();
    expect(initListBody.attempts).toEqual([]);

    // 2. POST /attempts -> 201 (new attempt)
    const startRes = await studentExamAttemptsPost(
      makeTenantRequest(
        tenant.slug,
        `/api/student/exams/${part4Exam.id}/attempts`,
        {
          method: "POST",
          cookieHeader: student.cookieHeader,
          jsonBody: { classGroupId: group1.id },
        }
      ),
      makeContext({ examId: part4Exam.id })
    );
    expect(startRes.status).toBe(201);
    expect(startRes.headers.get("cache-control")).toBe("no-store");
    const startBody = (await startRes.json()) as {
      id: string;
      status: AttemptStatus;
      isResumed: boolean;
    };
    expect(startBody.isResumed).toBe(false);
    expect(startBody.status).toBe(AttemptStatus.IN_PROGRESS);
    const attemptId = startBody.id;

    // 3. POST /attempts again (empty body) -> 200 (resumed)
    const resumeRes = await studentExamAttemptsPost(
      makeTenantRequest(
        tenant.slug,
        `/api/student/exams/${part4Exam.id}/attempts?classGroupId=${group1.id}`,
        {
          method: "POST",
          cookieHeader: student.cookieHeader,
          rawBody: "",
        }
      ),
      makeContext({ examId: part4Exam.id })
    );
    expect(resumeRes.status).toBe(200);
    expect(resumeRes.headers.get("cache-control")).toBe("no-store");
    const resumeBody = (await resumeRes.json()) as {
      id: string;
      isResumed: boolean;
    };
    expect(resumeBody.id).toBe(attemptId);
    expect(resumeBody.isResumed).toBe(true);

    // 4. PATCH /draft -> 200
    const draftRes = await studentAttemptDraftPatch(
      makeTenantRequest(
        tenant.slug,
        `/api/student/attempts/${attemptId}/draft`,
        {
          method: "PATCH",
          cookieHeader: student.cookieHeader,
          jsonBody: {
            answers: {
              part1: { "1": "B" },
              part2: { "1": [true, true, false, false] },
              part3: { "1": "0.5" },
            },
          },
        }
      ),
      makeContext({ attemptId })
    );
    expect(draftRes.status).toBe(200);
    expect(draftRes.headers.get("cache-control")).toBe("no-store");
    const draftBody = (await draftRes.json()) as {
      id: string;
      status: AttemptStatus;
    };
    expect(draftBody.id).toBe(attemptId);
    expect(draftBody.status).toBe(AttemptStatus.IN_PROGRESS);

    // 5. POST /tab-event: camera exemption -> exempted, non-exempt blur -> count 1, invalid date -> 400
    const camStartRes = await studentAttemptTabEventPost(
      makeTenantRequest(
        tenant.slug,
        `/api/student/attempts/${attemptId}/tab-event`,
        {
          method: "POST",
          cookieHeader: student.cookieHeader,
          jsonBody: { eventType: "CAMERA_EXEMPTION_START" },
        }
      ),
      makeContext({ attemptId })
    );
    expect(camStartRes.status).toBe(200);
    expect(camStartRes.headers.get("cache-control")).toBe("no-store");
    expect(await camStartRes.json()).toMatchObject({
      exempted: true,
      tabSwitchCount: 0,
    });

    const camHideRes = await studentAttemptTabEventPost(
      makeTenantRequest(
        tenant.slug,
        `/api/student/attempts/${attemptId}/tab-event`,
        {
          method: "POST",
          cookieHeader: student.cookieHeader,
          jsonBody: {
            eventType: "VISIBILITY_HIDDEN",
            isCameraExemption: true,
            cameraExemptionStartedAt: new Date(Date.now() - 5_000).toISOString(),
          },
        }
      ),
      makeContext({ attemptId })
    );
    expect(camHideRes.status).toBe(200);
    expect(await camHideRes.json()).toMatchObject({
      exempted: true,
      tabSwitchCount: 0,
    });

    for (const badCameraDate of [
      "not-a-valid-iso-date",
      "2026-02-30T16:59:59.999Z",
      "2026-04-31",
    ]) {
      const invalidDateRes = await studentAttemptTabEventPost(
        makeTenantRequest(
          tenant.slug,
          `/api/student/attempts/${attemptId}/tab-event`,
          {
            method: "POST",
            cookieHeader: student.cookieHeader,
            jsonBody: {
              eventType: "VISIBILITY_HIDDEN",
              isCameraExemption: true,
              cameraExemptionStartedAt: badCameraDate,
            },
          }
        ),
        makeContext({ attemptId })
      );
      expect(invalidDateRes.status).toBe(400);
      expect(await invalidDateRes.json()).toMatchObject({ code: "INVALID_DATE" });
    }

    await studentAttemptTabEventPost(
      makeTenantRequest(
        tenant.slug,
        `/api/student/attempts/${attemptId}/tab-event`,
        {
          method: "POST",
          cookieHeader: student.cookieHeader,
          jsonBody: { eventType: "CAMERA_EXEMPTION_END" },
        }
      ),
      makeContext({ attemptId })
    );

    const blurRes = await studentAttemptTabEventPost(
      makeTenantRequest(
        tenant.slug,
        `/api/student/attempts/${attemptId}/tab-event`,
        {
          method: "POST",
          cookieHeader: student.cookieHeader,
          jsonBody: { eventType: "WINDOW_BLUR" },
        }
      ),
      makeContext({ attemptId })
    );
    expect(blurRes.status).toBe(200);
    expect(await blurRes.json()).toMatchObject({
      exempted: false,
      tabSwitchCount: 1,
      autoSubmitted: false,
    });

    // 6. POST /lock-mcq -> 200, transitions to MCQ_LOCKED_UPLOADING_ESSAY
    const lockRes = await studentAttemptLockMcqPost(
      makeTenantRequest(
        tenant.slug,
        `/api/student/attempts/${attemptId}/lock-mcq`,
        {
          method: "POST",
          cookieHeader: student.cookieHeader,
          rawBody: "",
        }
      ),
      makeContext({ attemptId })
    );
    expect(lockRes.status).toBe(200);
    expect(lockRes.headers.get("cache-control")).toBe("no-store");
    const lockBody = (await lockRes.json()) as {
      status: AttemptStatus;
      autoScore: number | null;
      mcqLockedAt: string | null;
    };
    expect(lockBody.status).toBe(AttemptStatus.MCQ_LOCKED_UPLOADING_ESSAY);
    expect(lockBody.autoScore).toBe(5);
    expect(lockBody.mcqLockedAt).not.toBeNull();

    // 7. PATCH /draft rejected 403 MCQ_ALREADY_LOCKED after lock-mcq
    const lockedDraftRes = await studentAttemptDraftPatch(
      makeTenantRequest(
        tenant.slug,
        `/api/student/attempts/${attemptId}/draft`,
        {
          method: "PATCH",
          cookieHeader: student.cookieHeader,
          jsonBody: { answers: { part1: { "1": "A" } } },
        }
      ),
      makeContext({ attemptId })
    );
    expect(lockedDraftRes.status).toBe(403);
    expect(await lockedDraftRes.json()).toMatchObject({
      code: "MCQ_ALREADY_LOCKED",
    });

    // 8. POST /tab-event exempted during MCQ_LOCKED_UPLOADING_ESSAY
    const graceBlurRes = await studentAttemptTabEventPost(
      makeTenantRequest(
        tenant.slug,
        `/api/student/attempts/${attemptId}/tab-event`,
        {
          method: "POST",
          cookieHeader: student.cookieHeader,
          jsonBody: { eventType: "VISIBILITY_HIDDEN" },
        }
      ),
      makeContext({ attemptId })
    );
    expect(graceBlurRes.status).toBe(200);
    expect(await graceBlurRes.json()).toMatchObject({
      exempted: true,
      tabSwitchCount: 1,
      attemptStatus: AttemptStatus.MCQ_LOCKED_UPLOADING_ESSAY,
    });

    // 9. POST /submit (with attempted spoofed part1 change after MCQ lock — server keeps locked answers)
    const submitRes = await studentAttemptSubmitPost(
      makeTenantRequest(
        tenant.slug,
        `/api/student/attempts/${attemptId}/submit`,
        {
          method: "POST",
          cookieHeader: student.cookieHeader,
          jsonBody: { answers: { part1: { "1": "D" } } },
        }
      ),
      makeContext({ attemptId })
    );
    expect(submitRes.status).toBe(200);
    expect(submitRes.headers.get("cache-control")).toBe("no-store");
    const submitBody = (await submitRes.json()) as {
      attempt: {
        status: AttemptStatus;
        autoScore: number | null;
        answers: { part1?: Record<string, string> };
      };
      grading: { autoScore: number; totalMaxScore: number; hasPart4: boolean };
      reveal: { canReveal: boolean; reason: string };
      answerKey: unknown;
      solutionPdfUrl: string | null;
      solutionYoutubeEmbedUrl: string | null;
    };
    expect(submitBody.attempt.status).toBe(AttemptStatus.WAITING_ESSAY);
    expect(submitBody.attempt.answers.part1?.["1"]).toBe("B");
    expect(submitBody.grading.autoScore).toBe(5);
    expect(submitBody.grading.hasPart4).toBe(true);
    expect(submitBody.reveal.canReveal).toBe(true);
    expect(submitBody.answerKey).toEqual(sampleAnswerKey);
    expect(submitBody.solutionPdfUrl).toContain("r2.cloudflarestorage.com");
    expect(submitBody.solutionYoutubeEmbedUrl).toBe(
      "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0"
    );

    // 10. GET /attempts reflects finished attempt
    const afterListRes = await studentExamAttemptsGet(
      makeTenantRequest(
        tenant.slug,
        `/api/student/exams/${part4Exam.id}/attempts`,
        { cookieHeader: student.cookieHeader }
      ),
      makeContext({ examId: part4Exam.id })
    );
    expect(afterListRes.status).toBe(200);
    expect(afterListRes.headers.get("cache-control")).toBe("no-store");
    const afterListBody = (await afterListRes.json()) as {
      attemptsUsed: number;
      remainingAttempts: number;
      activeAttempt: unknown;
      attempts: Array<{ id: string; status: AttemptStatus }>;
    };
    expect(afterListBody.attemptsUsed).toBe(1);
    expect(afterListBody.remainingAttempts).toBe(1);
    expect(afterListBody.activeAttempt).toBeNull();
    expect(afterListBody.attempts).toHaveLength(1);
    expect(afterListBody.attempts[0]).toMatchObject({
      id: attemptId,
      status: AttemptStatus.WAITING_ESSAY,
    });

    // 11. Empty-body navigator.sendBeacon style POST /submit grades persisted draft answers
    const objStartRes = await studentExamAttemptsPost(
      makeTenantRequest(
        tenant.slug,
        `/api/student/exams/${objectiveExam.id}/attempts`,
        {
          method: "POST",
          cookieHeader: student.cookieHeader,
        }
      ),
      makeContext({ examId: objectiveExam.id })
    );
    expect(objStartRes.status).toBe(201);
    const objAttemptId = ((await objStartRes.json()) as { id: string }).id;

    await studentAttemptDraftPatch(
      makeTenantRequest(
        tenant.slug,
        `/api/student/attempts/${objAttemptId}/draft`,
        {
          method: "PATCH",
          cookieHeader: student.cookieHeader,
          jsonBody: {
            answers: { part1: { "1": "A", "2": "C" } },
          },
        }
      ),
      makeContext({ attemptId: objAttemptId })
    );

    const beaconSubmitRes = await studentAttemptSubmitPost(
      makeTenantRequest(
        tenant.slug,
        `/api/student/attempts/${objAttemptId}/submit`,
        {
          method: "POST",
          cookieHeader: student.cookieHeader,
          rawBody: "",
        }
      ),
      makeContext({ attemptId: objAttemptId })
    );
    expect(beaconSubmitRes.status).toBe(200);
    expect(beaconSubmitRes.headers.get("cache-control")).toBe("no-store");
    const beaconBody = (await beaconSubmitRes.json()) as {
      attempt: { status: AttemptStatus; totalScore: number | null };
      grading: { autoScore: number };
    };
    expect(beaconBody.attempt.status).toBe(AttemptStatus.GRADED);
    expect(beaconBody.attempt.totalScore).toBe(10);
    expect(beaconBody.grading.autoScore).toBe(10);

    // 12. text/plain JSON navigator.sendBeacon string payload on POST /submit & malformed JSON guard
    const badStartRes = await studentExamAttemptsPost(
      makeTenantRequest(
        tenant.slug,
        `/api/student/exams/${objectiveExam.id}/attempts`,
        {
          method: "POST",
          cookieHeader: student.cookieHeader,
          rawBody: "{invalid",
        }
      ),
      makeContext({ examId: objectiveExam.id })
    );
    expect(badStartRes.status).toBe(400);

    const objStart2Res = await studentExamAttemptsPost(
      makeTenantRequest(
        tenant.slug,
        `/api/student/exams/${objectiveExam.id}/attempts`,
        {
          method: "POST",
          cookieHeader: student.cookieHeader,
        }
      ),
      makeContext({ examId: objectiveExam.id })
    );
    expect(objStart2Res.status).toBe(201);
    const objAttempt2Id = ((await objStart2Res.json()) as { id: string }).id;

    const textBeaconRes = await studentAttemptSubmitPost(
      makeTenantRequest(
        tenant.slug,
        `/api/student/attempts/${objAttempt2Id}/submit`,
        {
          method: "POST",
          cookieHeader: student.cookieHeader,
          headers: { "content-type": "text/plain;charset=UTF-8" },
          rawBody: JSON.stringify({ answers: { part1: { "1": "A", "2": "D" } } }),
        }
      ),
      makeContext({ attemptId: objAttempt2Id })
    );
    expect(textBeaconRes.status).toBe(200);
    expect(textBeaconRes.headers.get("cache-control")).toBe("no-store");
    const textBeaconBody = (await textBeaconRes.json()) as {
      attempt: { status: AttemptStatus; totalScore: number | null };
    };
    expect(textBeaconBody.attempt.status).toBe(AttemptStatus.GRADED);
    expect(textBeaconBody.attempt.totalScore).toBe(4);
  });

  it("enforces role/tenant/enrollment gates (Review Focus #5) and hides answerKey & solutions when canReveal === false", async () => {
    const tenantA = await createTenant("sec-a");
    const tenantB = await createTenant("sec-b");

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
    const studentAOther = await createUserWithSession({
      tenantId: tenantA.id,
      tenantSlug: tenantA.slug,
      role: UserRole.STUDENT,
    });
    const pendingStudentA = await createUserWithSession({
      tenantId: tenantA.id,
      tenantSlug: tenantA.slug,
      role: UserRole.STUDENT,
    });
    const onboardingStudentA = await createUserWithSession({
      tenantId: tenantA.id,
      tenantSlug: tenantA.slug,
      role: UserRole.STUDENT,
      mustChangePassword: true,
    });
    const studentB = await createUserWithSession({
      tenantId: tenantB.id,
      tenantSlug: tenantB.slug,
      role: UserRole.STUDENT,
    });

    const { course, defaultClassGroup: groupA } = await createCourse(db, {
      tenantId: tenantA.id,
      title: "Sinh học 12",
      defaultJoinCode: "SECA1",
      autoApproveJoin: true,
      isPublished: true,
    });
    await joinClassByCode(db, {
      tenantId: tenantA.id,
      userId: studentA.user.id,
      joinCode: "SECA1",
    });
    await joinClassByCode(db, {
      tenantId: tenantA.id,
      userId: studentAOther.user.id,
      joinCode: "SECA1",
    });
    await db.enrollment.create({
      data: {
        userId: pendingStudentA.user.id,
        classGroupId: groupA.id,
        status: EnrollmentStatus.PENDING,
      },
    });

    // ON_PASS_OR_MAX_ATTEMPTS exam: passScore = 8, maxAttempts = 2
    const gatedExam = await createExam(db, {
      tenantId: tenantA.id,
      courseId: course.id,
      title: "Đề bảo mật đáp án",
      mode: ExamMode.PRACTICE,
      maxAttempts: 2,
      passScore: 8,
      solutionRevealRule: SolutionRevealRule.ON_PASS_OR_MAX_ATTEMPTS,
      examPdfKey: `tenants/${tenantA.id}/exams/2026/11/gated.pdf`,
      solutionPdfKey: `tenants/${tenantA.id}/solutions/2026/11/gated-sol.pdf`,
      solutionYoutubeUrl: "https://youtu.be/dQw4w9WgXcQ",
      questionsSchema: objectiveOnlyQuestions,
      answerKey: objectiveOnlyAnswerKey,
      isPublished: true,
    });

    // Start one attempt for studentA
    const startA = await studentExamAttemptsPost(
      makeTenantRequest(
        tenantA.slug,
        `/api/student/exams/${gatedExam.id}/attempts`,
        {
          method: "POST",
          cookieHeader: studentA.cookieHeader,
        }
      ),
      makeContext({ examId: gatedExam.id })
    );
    expect(startA.status).toBe(201);
    const attemptIdA = ((await startA.json()) as { id: string }).id;

    // 1. Unauthenticated -> 401
    expect(
      (
        await studentExamAttemptsGet(
          makeTenantRequest(
            tenantA.slug,
            `/api/student/exams/${gatedExam.id}/attempts`
          ),
          makeContext({ examId: gatedExam.id })
        )
      ).status
    ).toBe(401);

    // 2. Incomplete onboarding -> 403
    expect(
      (
        await studentExamAttemptsPost(
          makeTenantRequest(
            tenantA.slug,
            `/api/student/exams/${gatedExam.id}/attempts`,
            { method: "POST", cookieHeader: onboardingStudentA.cookieHeader }
          ),
          makeContext({ examId: gatedExam.id })
        )
      ).status
    ).toBe(403);

    // 3. TEACHER blocked 403 on ALL 5 route handlers
    expect(
      (
        await studentExamAttemptsGet(
          makeTenantRequest(
            tenantA.slug,
            `/api/student/exams/${gatedExam.id}/attempts`,
            { cookieHeader: teacherA.cookieHeader }
          ),
          makeContext({ examId: gatedExam.id })
        )
      ).status
    ).toBe(403);
    expect(
      (
        await studentExamAttemptsPost(
          makeTenantRequest(
            tenantA.slug,
            `/api/student/exams/${gatedExam.id}/attempts`,
            { method: "POST", cookieHeader: teacherA.cookieHeader }
          ),
          makeContext({ examId: gatedExam.id })
        )
      ).status
    ).toBe(403);
    expect(
      (
        await studentAttemptDraftPatch(
          makeTenantRequest(
            tenantA.slug,
            `/api/student/attempts/${attemptIdA}/draft`,
            {
              method: "PATCH",
              cookieHeader: teacherA.cookieHeader,
              jsonBody: { answers: {} },
            }
          ),
          makeContext({ attemptId: attemptIdA })
        )
      ).status
    ).toBe(403);
    expect(
      (
        await studentAttemptLockMcqPost(
          makeTenantRequest(
            tenantA.slug,
            `/api/student/attempts/${attemptIdA}/lock-mcq`,
            { method: "POST", cookieHeader: teacherA.cookieHeader }
          ),
          makeContext({ attemptId: attemptIdA })
        )
      ).status
    ).toBe(403);
    expect(
      (
        await studentAttemptSubmitPost(
          makeTenantRequest(
            tenantA.slug,
            `/api/student/attempts/${attemptIdA}/submit`,
            { method: "POST", cookieHeader: teacherA.cookieHeader }
          ),
          makeContext({ attemptId: attemptIdA })
        )
      ).status
    ).toBe(403);
    expect(
      (
        await studentAttemptTabEventPost(
          makeTenantRequest(
            tenantA.slug,
            `/api/student/attempts/${attemptIdA}/tab-event`,
            {
              method: "POST",
              cookieHeader: teacherA.cookieHeader,
              jsonBody: { eventType: "WINDOW_BLUR" },
            }
          ),
          makeContext({ attemptId: attemptIdA })
        )
      ).status
    ).toBe(403);

    // 4. Tenant B student blocked 401/404 across exam & attempt routes
    // (a) Tenant B cookie or forged Tenant A cookie carrying Tenant B token -> 401
    expect(
      (
        await studentExamAttemptsPost(
          makeTenantRequest(
            tenantA.slug,
            `/api/student/exams/${gatedExam.id}/attempts`,
            { method: "POST", cookieHeader: studentB.cookieHeader }
          ),
          makeContext({ examId: gatedExam.id })
        )
      ).status
    ).toBe(401);
    expect(
      (
        await studentExamAttemptsPost(
          makeTenantRequest(
            tenantA.slug,
            `/api/student/exams/${gatedExam.id}/attempts`,
            {
              method: "POST",
              cookieHeader: `${getTenantSessionCookieName(tenantA.slug)}=${studentB.session.rawToken}`,
            }
          ),
          makeContext({ examId: gatedExam.id })
        )
      ).status
    ).toBe(401);

    // (b) Tenant B student on Tenant B host requesting Tenant A examId / attemptId -> 404
    expect(
      (
        await studentExamAttemptsGet(
          makeTenantRequest(
            tenantB.slug,
            `/api/student/exams/${gatedExam.id}/attempts`,
            { cookieHeader: studentB.cookieHeader }
          ),
          makeContext({ examId: gatedExam.id })
        )
      ).status
    ).toBe(404);
    expect(
      (
        await studentExamAttemptsPost(
          makeTenantRequest(
            tenantB.slug,
            `/api/student/exams/${gatedExam.id}/attempts`,
            { method: "POST", cookieHeader: studentB.cookieHeader }
          ),
          makeContext({ examId: gatedExam.id })
        )
      ).status
    ).toBe(404);
    expect(
      (
        await studentAttemptDraftPatch(
          makeTenantRequest(
            tenantB.slug,
            `/api/student/attempts/${attemptIdA}/draft`,
            {
              method: "PATCH",
              cookieHeader: studentB.cookieHeader,
              jsonBody: { answers: {} },
            }
          ),
          makeContext({ attemptId: attemptIdA })
        )
      ).status
    ).toBe(404);
    expect(
      (
        await studentAttemptLockMcqPost(
          makeTenantRequest(
            tenantB.slug,
            `/api/student/attempts/${attemptIdA}/lock-mcq`,
            { method: "POST", cookieHeader: studentB.cookieHeader }
          ),
          makeContext({ attemptId: attemptIdA })
        )
      ).status
    ).toBe(404);
    expect(
      (
        await studentAttemptSubmitPost(
          makeTenantRequest(
            tenantB.slug,
            `/api/student/attempts/${attemptIdA}/submit`,
            { method: "POST", cookieHeader: studentB.cookieHeader }
          ),
          makeContext({ attemptId: attemptIdA })
        )
      ).status
    ).toBe(404);
    expect(
      (
        await studentAttemptTabEventPost(
          makeTenantRequest(
            tenantB.slug,
            `/api/student/attempts/${attemptIdA}/tab-event`,
            {
              method: "POST",
              cookieHeader: studentB.cookieHeader,
              jsonBody: { eventType: "WINDOW_BLUR" },
            }
          ),
          makeContext({ attemptId: attemptIdA })
        )
      ).status
    ).toBe(404);

    // 5. PENDING student in Tenant A blocked 403 on GET/POST /attempts
    expect(
      (
        await studentExamAttemptsGet(
          makeTenantRequest(
            tenantA.slug,
            `/api/student/exams/${gatedExam.id}/attempts`,
            { cookieHeader: pendingStudentA.cookieHeader }
          ),
          makeContext({ examId: gatedExam.id })
        )
      ).status
    ).toBe(403);
    expect(
      (
        await studentExamAttemptsPost(
          makeTenantRequest(
            tenantA.slug,
            `/api/student/exams/${gatedExam.id}/attempts`,
            { method: "POST", cookieHeader: pendingStudentA.cookieHeader }
          ),
          makeContext({ examId: gatedExam.id })
        )
      ).status
    ).toBe(403);

    // 6. Another student in Tenant A cannot mutate studentA's attempt -> 404
    expect(
      (
        await studentAttemptDraftPatch(
          makeTenantRequest(
            tenantA.slug,
            `/api/student/attempts/${attemptIdA}/draft`,
            {
              method: "PATCH",
              cookieHeader: studentAOther.cookieHeader,
              jsonBody: { answers: { part1: { "1": "A" } } },
            }
          ),
          makeContext({ attemptId: attemptIdA })
        )
      ).status
    ).toBe(404);

    // 7. POST /submit with score < passScore (4 < 8) on attempt 1 of 2 -> canReveal === false, answerKey/solutions strictly null
    const failSubmitRes = await studentAttemptSubmitPost(
      makeTenantRequest(
        tenantA.slug,
        `/api/student/attempts/${attemptIdA}/submit`,
        {
          method: "POST",
          cookieHeader: studentA.cookieHeader,
          jsonBody: {
            answers: { part1: { "1": "A", "2": "D" } },
          },
        }
      ),
      makeContext({ attemptId: attemptIdA })
    );
    expect(failSubmitRes.status).toBe(200);
    expect(failSubmitRes.headers.get("cache-control")).toBe("no-store");
    const failSubmitBody = (await failSubmitRes.json()) as {
      attempt: { totalScore: number | null };
      attemptProgress: { attemptsUsed: number; remainingAttempts: number };
      reveal: { canReveal: boolean; reason: string };
      answerKey: unknown;
      solutionPdfUrl: string | null;
      solutionYoutubeEmbedUrl: string | null;
    };
    expect(failSubmitBody.attempt.totalScore).toBe(4);
    expect(failSubmitBody.attemptProgress.attemptsUsed).toBe(1);
    expect(failSubmitBody.attemptProgress.remainingAttempts).toBe(1);
    expect(failSubmitBody.reveal.canReveal).toBe(false);
    expect(failSubmitBody.reveal.reason).toBe("PASS_OR_ATTEMPTS_REQUIRED");
    expect(failSubmitBody.answerKey).toBeNull();
    expect(failSubmitBody.solutionPdfUrl).toBeNull();
    expect(failSubmitBody.solutionYoutubeEmbedUrl).toBeNull();

    // 8. Validation guards: missing answers on PATCH /draft -> 400; invalid eventType -> 400
    const start2 = await studentExamAttemptsPost(
      makeTenantRequest(
        tenantA.slug,
        `/api/student/exams/${gatedExam.id}/attempts`,
        {
          method: "POST",
          cookieHeader: studentA.cookieHeader,
        }
      ),
      makeContext({ examId: gatedExam.id })
    );
    expect(start2.status).toBe(201);
    const attemptIdA2 = ((await start2.json()) as { id: string }).id;

    expect(
      (
        await studentAttemptDraftPatch(
          makeTenantRequest(
            tenantA.slug,
            `/api/student/attempts/${attemptIdA2}/draft`,
            {
              method: "PATCH",
              cookieHeader: studentA.cookieHeader,
              jsonBody: {},
            }
          ),
          makeContext({ attemptId: attemptIdA2 })
        )
      ).status
    ).toBe(400);

    expect(
      (
        await studentAttemptTabEventPost(
          makeTenantRequest(
            tenantA.slug,
            `/api/student/attempts/${attemptIdA2}/tab-event`,
            {
              method: "POST",
              cookieHeader: studentA.cookieHeader,
              jsonBody: { eventType: "UNKNOWN_EVENT" },
            }
          ),
          makeContext({ attemptId: attemptIdA2 })
        )
      ).status
    ).toBe(400);

    // Exhaust maxAttempts (2 of 2) -> canReveal becomes true and answerKey/solutions are revealed
    const secondSubmitRes = await studentAttemptSubmitPost(
      makeTenantRequest(
        tenantA.slug,
        `/api/student/attempts/${attemptIdA2}/submit`,
        {
          method: "POST",
          cookieHeader: studentA.cookieHeader,
          jsonBody: { answers: { part1: { "1": "B", "2": "D" } } },
        }
      ),
      makeContext({ attemptId: attemptIdA2 })
    );
    expect(secondSubmitRes.status).toBe(200);
    const secondSubmitBody = (await secondSubmitRes.json()) as {
      attemptProgress: { attemptsUsed: number; remainingAttempts: number };
      reveal: { canReveal: boolean; reason: string };
      answerKey: unknown;
      solutionPdfUrl: string | null;
      solutionYoutubeEmbedUrl: string | null;
    };
    expect(secondSubmitBody.attemptProgress.attemptsUsed).toBe(2);
    expect(secondSubmitBody.attemptProgress.remainingAttempts).toBe(0);
    expect(secondSubmitBody.reveal.canReveal).toBe(true);
    expect(secondSubmitBody.reveal.reason).toBe("MAX_ATTEMPTS_EXHAUSTED");
    expect(secondSubmitBody.answerKey).toEqual(objectiveOnlyAnswerKey);
    expect(secondSubmitBody.solutionPdfUrl).toContain("r2.cloudflarestorage.com");
    expect(secondSubmitBody.solutionYoutubeEmbedUrl).toBe(
      "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0"
    );
  });

  it("exposes GET /api/student/attempts/[attemptId] with ownership/role/tenant isolation, enforces PRACTICE tab-event exemption, and flushes answers on tab-limit auto-submit", async () => {
    const tenantA = await createTenant("p4a-m2-a");
    const tenantB = await createTenant("p4a-m2-b");

    const teacherA = await createUserWithSession({
      tenantId: tenantA.id,
      tenantSlug: tenantA.slug,
      role: UserRole.TEACHER,
    });
    const studentA1 = await createUserWithSession({
      tenantId: tenantA.id,
      tenantSlug: tenantA.slug,
      role: UserRole.STUDENT,
    });
    const studentA2 = await createUserWithSession({
      tenantId: tenantA.id,
      tenantSlug: tenantA.slug,
      role: UserRole.STUDENT,
    });
    const studentB = await createUserWithSession({
      tenantId: tenantB.id,
      tenantSlug: tenantB.slug,
      role: UserRole.STUDENT,
    });

    const { course } = await createCourse(db, {
      tenantId: tenantA.id,
      title: "Sinh 12",
      defaultJoinCode: "M2HTTP1",
      autoApproveJoin: true,
      isPublished: true,
    });
    await joinClassByCode(db, {
      tenantId: tenantA.id,
      userId: studentA1.user.id,
      joinCode: "M2HTTP1",
    });

    const practiceExam = await createExam(db, {
      tenantId: tenantA.id,
      courseId: course.id,
      title: "Luyện tập miễn trừ tab",
      mode: ExamMode.PRACTICE,
      maxAttempts: 2,
      maxTabSwitches: 1,
      autoSubmitOnMaxTab: true,
      solutionRevealRule: SolutionRevealRule.IMMEDIATELY,
      examPdfKey: `tenants/${tenantA.id}/exams/2026/12/m2-prac.pdf`,
      questionsSchema: objectiveOnlyQuestions,
      answerKey: objectiveOnlyAnswerKey,
      isPublished: true,
    });

    const timedExam = await createExam(db, {
      tenantId: tenantA.id,
      courseId: course.id,
      title: "Kiểm tra flush khi chuyển tab",
      mode: ExamMode.TIMED_EXAM,
      durationMinutes: 45,
      maxAttempts: 2,
      maxTabSwitches: 1,
      autoSubmitOnMaxTab: true,
      solutionRevealRule: SolutionRevealRule.IMMEDIATELY,
      examPdfKey: `tenants/${tenantA.id}/exams/2026/12/m2-timed.pdf`,
      questionsSchema: objectiveOnlyQuestions,
      answerKey: objectiveOnlyAnswerKey,
      isPublished: true,
    });

    // 1. Start PRACTICE attempt -> answersUpdatedAt returned -> tab-event exempted
    const pracStartRes = await studentExamAttemptsPost(
      makeTenantRequest(
        tenantA.slug,
        `/api/student/exams/${practiceExam.id}/attempts`,
        { method: "POST", cookieHeader: studentA1.cookieHeader }
      ),
      makeContext({ examId: practiceExam.id })
    );
    expect(pracStartRes.status).toBe(201);
    const pracSession = (await pracStartRes.json()) as {
      id: string;
      answersUpdatedAt: string;
    };
    expect(typeof pracSession.answersUpdatedAt).toBe("string");

    for (let i = 0; i < 2; i++) {
      const tabRes = await studentAttemptTabEventPost(
        makeTenantRequest(
          tenantA.slug,
          `/api/student/attempts/${pracSession.id}/tab-event`,
          {
            method: "POST",
            cookieHeader: studentA1.cookieHeader,
            jsonBody: { eventType: "VISIBILITY_HIDDEN" },
          }
        ),
        makeContext({ attemptId: pracSession.id })
      );
      expect(tabRes.status).toBe(200);
      const tabBody = (await tabRes.json()) as {
        exempted: boolean;
        autoSubmitted: boolean;
        tabSwitchCount: number;
      };
      expect(tabBody.exempted).toBe(true);
      expect(tabBody.autoSubmitted).toBe(false);
      expect(tabBody.tabSwitchCount).toBe(0);
    }

    // 2. GET /api/student/attempts/[attemptId] for ACTIVE, then submit & inspect SUBMITTED
    const activeDetailRes = await studentAttemptDetailGet(
      makeTenantRequest(
        tenantA.slug,
        `/api/student/attempts/${pracSession.id}`,
        { cookieHeader: studentA1.cookieHeader }
      ),
      makeContext({ attemptId: pracSession.id })
    );
    expect(activeDetailRes.status).toBe(200);
    expect(activeDetailRes.headers.get("cache-control")).toBe("no-store");
    const activeDetailBody = (await activeDetailRes.json()) as {
      kind: string;
      session: { id: string };
    };
    expect(activeDetailBody.kind).toBe("ACTIVE");
    expect(activeDetailBody.session.id).toBe(pracSession.id);

    const submitPracRes = await studentAttemptSubmitPost(
      makeTenantRequest(
        tenantA.slug,
        `/api/student/attempts/${pracSession.id}/submit`,
        {
          method: "POST",
          cookieHeader: studentA1.cookieHeader,
          jsonBody: { answers: { part1: { "1": "A", "2": "C" } } },
        }
      ),
      makeContext({ attemptId: pracSession.id })
    );
    expect(submitPracRes.status).toBe(200);

    const submittedDetailRes = await studentAttemptDetailGet(
      makeTenantRequest(
        tenantA.slug,
        `/api/student/attempts/${pracSession.id}`,
        { cookieHeader: studentA1.cookieHeader }
      ),
      makeContext({ attemptId: pracSession.id })
    );
    expect(submittedDetailRes.status).toBe(200);
    const submittedDetailBody = (await submittedDetailRes.json()) as {
      kind: string;
      result: { attempt: { id: string; totalScore: number | null } };
    };
    expect(submittedDetailBody.kind).toBe("SUBMITTED");
    expect(submittedDetailBody.result.attempt.id).toBe(pracSession.id);
    expect(submittedDetailBody.result.attempt.totalScore).toBe(10);

    // Auth / Role / IDOR checks on GET /api/student/attempts/[attemptId]
    expect(
      (
        await studentAttemptDetailGet(
          makeTenantRequest(
            tenantA.slug,
            `/api/student/attempts/${pracSession.id}`
          ),
          makeContext({ attemptId: pracSession.id })
        )
      ).status
    ).toBe(401);
    expect(
      (
        await studentAttemptDetailGet(
          makeTenantRequest(
            tenantA.slug,
            `/api/student/attempts/${pracSession.id}`,
            { cookieHeader: teacherA.cookieHeader }
          ),
          makeContext({ attemptId: pracSession.id })
        )
      ).status
    ).toBe(403);
    expect(
      (
        await studentAttemptDetailGet(
          makeTenantRequest(
            tenantA.slug,
            `/api/student/attempts/${pracSession.id}`,
            { cookieHeader: studentA2.cookieHeader }
          ),
          makeContext({ attemptId: pracSession.id })
        )
      ).status
    ).toBe(404);
    expect(
      (
        await studentAttemptDetailGet(
          makeTenantRequest(
            tenantB.slug,
            `/api/student/attempts/${pracSession.id}`,
            { cookieHeader: studentB.cookieHeader }
          ),
          makeContext({ attemptId: pracSession.id })
        )
      ).status
    ).toBe(404);

    // 3. TIMED_EXAM PATCH /draft returns answersUpdatedAt, and tab-event autoSubmit flushes answers
    const timedStartRes = await studentExamAttemptsPost(
      makeTenantRequest(
        tenantA.slug,
        `/api/student/exams/${timedExam.id}/attempts`,
        { method: "POST", cookieHeader: studentA1.cookieHeader }
      ),
      makeContext({ examId: timedExam.id })
    );
    expect(timedStartRes.status).toBe(201);
    const timedId = ((await timedStartRes.json()) as { id: string }).id;

    const patchDraftRes = await studentAttemptDraftPatch(
      makeTenantRequest(
        tenantA.slug,
        `/api/student/attempts/${timedId}/draft`,
        {
          method: "PATCH",
          cookieHeader: studentA1.cookieHeader,
          jsonBody: { answers: { part1: { "1": "A" } } },
        }
      ),
      makeContext({ attemptId: timedId })
    );
    expect(patchDraftRes.status).toBe(200);
    const patchDraftBody = (await patchDraftRes.json()) as {
      answersUpdatedAt: string | null;
    };
    expect(patchDraftBody.answersUpdatedAt).not.toBeNull();

    const tab1 = await studentAttemptTabEventPost(
      makeTenantRequest(
        tenantA.slug,
        `/api/student/attempts/${timedId}/tab-event`,
        {
          method: "POST",
          cookieHeader: studentA1.cookieHeader,
          jsonBody: {
            eventType: "VISIBILITY_HIDDEN",
            answers: { part1: { "1": "A", "2": "C" } },
          },
        }
      ),
      makeContext({ attemptId: timedId })
    );
    expect(tab1.status).toBe(200);
    expect(((await tab1.json()) as { autoSubmitted: boolean }).autoSubmitted).toBe(
      false
    );

    const tab2 = await studentAttemptTabEventPost(
      makeTenantRequest(
        tenantA.slug,
        `/api/student/attempts/${timedId}/tab-event`,
        {
          method: "POST",
          cookieHeader: studentA1.cookieHeader,
          jsonBody: {
            eventType: "WINDOW_BLUR",
            answers: { part1: { "1": "A", "2": "C" } },
          },
        }
      ),
      makeContext({ attemptId: timedId })
    );
    expect(tab2.status).toBe(200);
    expect(((await tab2.json()) as { autoSubmitted: boolean }).autoSubmitted).toBe(
      true
    );

    const timedDetailRes = await studentAttemptDetailGet(
      makeTenantRequest(tenantA.slug, `/api/student/attempts/${timedId}`, {
        cookieHeader: studentA1.cookieHeader,
      }),
      makeContext({ attemptId: timedId })
    );
    expect(timedDetailRes.status).toBe(200);
    const timedDetailBody = (await timedDetailRes.json()) as {
      kind: string;
      result: { attempt: { totalScore: number | null } };
    };
    expect(timedDetailBody.kind).toBe("SUBMITTED");
    expect(timedDetailBody.result.attempt.totalScore).toBe(10);
  });
});
