import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  AttemptStatus,
  BillingMode,
  EnrollmentStatus,
  ExamMode,
  InvoiceStatus,
  SolutionRevealRule,
  TrueFalseScoringMode,
  UserRole,
} from "@prisma/client";
import { db } from "@/lib/db";
import { createChapter, createLesson, createTerm, updateChapter } from "@/modules/courses/curriculum";
import { joinClassByCode, updateEnrollmentStatus } from "@/modules/courses/roster";
import { createClassGroup, createCourse } from "@/modules/courses/service";
import {
  AUTO_SUBMIT_SERVER_GRACE_MS,
  CAMERA_EXEMPTION_MAX_MS,
  MAX_TAB_SWITCH_LOGS,
  ORPHAN_FINALIZE_GRACE_MS,
  computeAttemptDeadlines,
  finalizeExpiredOrphanAttempts,
  getStudentExamAttemptDetail,
  listStudentExamAttempts,
  lockExamAttemptMcq,
  recordAttemptTabEvent,
  startOrResumeExamAttempt,
  submitExamAttempt,
  syncExamAttemptDraft,
} from "@/modules/exams/attempts";
import {
  ExamAccessError,
  ExamConflictError,
  ExamNotFoundError,
  ExamValidationError,
  examErrorResponse,
} from "@/modules/exams/errors";
import type {
  ExamAnswerKey,
  ExamQuestionsSchema,
  StudentAnswersPayload,
} from "@/modules/exams/schema";
import { createExam, updateExam, upsertClassExamOverrides } from "@/modules/exams/service";
import { TuitionPaymentRequiredError } from "@/modules/tuition/domain-errors";

async function expectError<T extends Error>(
  promise: Promise<unknown>,
  ErrorClass: new (...args: never[]) => T,
  expectedStatus?: number,
  expectedCode?: string
): Promise<T> {
  let caught: unknown;
  try {
    await promise;
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(ErrorClass);
  const typed = caught as T & { status?: number; code?: string };
  if (expectedStatus !== undefined) {
    expect(typed.status).toBe(expectedStatus);
  }
  if (expectedCode !== undefined) {
    expect(typed.code).toBe(expectedCode);
  }
  return typed;
}

describe("exam attempts lifecycle, deadlines, draft sync & orphan finalizer", () => {
  const createdTenantIds: string[] = [];
  const createdUserIds: string[] = [];

  function uniqueSlug(prefix: string) {
    return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  }

  async function createTenant(prefix = "att-ten") {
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

  async function createUser(input: {
    tenantId: string;
    role?: UserRole;
    fullName?: string;
    isActive?: boolean;
  }) {
    const randomDigits = String(Math.floor(10000000 + Math.random() * 89999999));
    const user = await db.user.create({
      data: {
        tenantId: input.tenantId,
        role: input.role ?? UserRole.STUDENT,
        phone: `09${randomDigits}`,
        fullName: input.fullName ?? "Học sinh thi",
        isActive: input.isActive ?? true,
      },
    });
    createdUserIds.push(user.id);
    return user;
  }

  async function seedCourseTree(
    tenantId: string,
    options?: {
      isPublished?: boolean;
      autoApproveJoin?: boolean;
    }
  ) {
    const { course, defaultClassGroup } = await createCourse(db, {
      tenantId,
      title: "Toán 12 Phòng Thi",
      isPublished: options?.isPublished ?? true,
      defaultClassName: "Ca 1 (Sáng)",
      autoApproveJoin: options?.autoApproveJoin ?? true,
    });
    const term = await createTerm(db, {
      tenantId,
      courseId: course.id,
      title: "Học kỳ 1",
      sortOrder: 1,
      isPublished: true,
    });
    const chapter = await createChapter(db, {
      tenantId,
      termId: term.id,
      title: "Chương 1: Hàm số",
      sortOrder: 1,
      isPublished: true,
      unlockLocked: false,
    });
    const lesson = await createLesson(db, {
      tenantId,
      chapterId: chapter.id,
      title: "Bài 1: Cực trị",
      sortOrder: 1,
      isPublished: true,
    });
    return { course, defaultClassGroup, term, chapter, lesson };
  }

  // Objective max: 1 + 1 + 2 + 1 = 5.0; Part IV max: 5.0 => Total 10.0
  const questionsWithPart4: ExamQuestionsSchema = {
    part1: [
      { questionNumber: 1, maxScore: 1.0 },
      { questionNumber: 2, maxScore: 1.0 },
    ],
    part2: [{ questionNumber: 1, maxScore: 2.0 }],
    part3: [{ questionNumber: 1, maxScore: 1.0 }],
    part4: [{ questionNumber: 1, maxScore: 5.0, title: "Tự luận 1" }],
  };

  // Objective-only max: 2.5 + 2.5 + 3.0 + 2.0 = 10.0
  const questionsObjectiveOnly: ExamQuestionsSchema = {
    part1: [
      { questionNumber: 1, maxScore: 2.5 },
      { questionNumber: 2, maxScore: 2.5 },
    ],
    part2: [{ questionNumber: 1, maxScore: 3.0 }],
    part3: [{ questionNumber: 1, maxScore: 2.0 }],
    part4: [],
  };

  const sampleAnswerKey: ExamAnswerKey = {
    part1: { "1": "A", "2": "C" },
    part2: { "1": [true, false, true, false] },
    part3: { "1": ["-2,5", "-2.5"] },
  };

  const R2_TEST_ENV_KEYS = [
    "APP_URL",
    "SESSION_SECRET",
    "R2_ACCOUNT_ID",
    "R2_ACCESS_KEY_ID",
    "R2_SECRET_ACCESS_KEY",
    "R2_BUCKET_NAME",
  ] as const;
  const savedEnv: Partial<
    Record<(typeof R2_TEST_ENV_KEYS)[number], string | undefined>
  > = {};

  function setTestR2Env() {
    for (const key of R2_TEST_ENV_KEYS) {
      if (!(key in savedEnv)) {
        savedEnv[key] = process.env[key];
      }
    }
    process.env.APP_URL = "http://localhost:3000";
    process.env.SESSION_SECRET =
      "test-session-secret-that-is-longer-than-32-characters";
    process.env.R2_ACCOUNT_ID = "test-account-id";
    process.env.R2_ACCESS_KEY_ID = "test-access-key-id";
    process.env.R2_SECRET_ACCESS_KEY = "test-secret-access-key";
    process.env.R2_BUCKET_NAME = "webchambai-private";
  }

  function restoreTestEnv() {
    for (const key of R2_TEST_ENV_KEYS) {
      if (key in savedEnv) {
        if (savedEnv[key] === undefined) {
          delete process.env[key];
        } else {
          process.env[key] = savedEnv[key];
        }
        delete savedEnv[key];
      }
    }
  }

  beforeEach(() => {
    setTestR2Env();
  });

  afterEach(async () => {
    restoreTestEnv();
    if (createdUserIds.length > 0) {
      await db.user.deleteMany({ where: { id: { in: createdUserIds } } });
      createdUserIds.length = 0;
    }
    if (createdTenantIds.length > 0) {
      await db.tenant.deleteMany({ where: { id: { in: createdTenantIds } } });
      createdTenantIds.length = 0;
    }
  });

  describe("domain constants & ExamConflictError", () => {
    it("exports exact server grace, camera exemption & log cap constants and ExamConflictError (409 ATTEMPT_CONFLICT)", async () => {
      expect(AUTO_SUBMIT_SERVER_GRACE_MS).toBe(30_000);
      expect(ORPHAN_FINALIZE_GRACE_MS).toBe(60_000);
      expect(CAMERA_EXEMPTION_MAX_MS).toBe(90_000);
      expect(MAX_TAB_SWITCH_LOGS).toBe(100);

      const conflict = new ExamConflictError();
      expect(conflict.status).toBe(409);
      expect(conflict.code).toBe("ATTEMPT_CONFLICT");

      const res = examErrorResponse(conflict);
      expect(res.status).toBe(409);
      const body = await res.json();
      expect(body.code).toBe("ATTEMPT_CONFLICT");
    });
  });

  describe("computeAttemptDeadlines (Review Focus #3)", () => {
    it("caps mcqDeadlineAt at effectiveCloseAt when hardCutoffAtClose=true and adds essayUploadGraceMinutes when Part IV exists", () => {
      const result = computeAttemptDeadlines({
        startedAt: new Date("2026-12-01T09:45:00Z"),
        mode: ExamMode.TIMED_EXAM,
        durationMinutes: 60,
        hardCutoffAtClose: true,
        effectiveCloseAt: new Date("2026-12-01T10:00:00Z"),
        hasPart4: true,
        essayUploadGraceMinutes: 5,
      });

      expect(result.mcqDeadlineAt).toEqual(new Date("2026-12-01T10:00:00Z"));
      expect(result.essayDeadlineAt).toEqual(new Date("2026-12-01T10:05:00Z"));
    });

    it("uses full durationMinutes when hardCutoffAtClose=false or effectiveCloseAt is null", () => {
      const noHardCutoff = computeAttemptDeadlines({
        startedAt: new Date("2026-12-01T09:45:00Z"),
        mode: ExamMode.TIMED_EXAM,
        durationMinutes: 60,
        hardCutoffAtClose: false,
        effectiveCloseAt: new Date("2026-12-01T10:00:00Z"),
        hasPart4: true,
        essayUploadGraceMinutes: 5,
      });
      expect(noHardCutoff.mcqDeadlineAt).toEqual(new Date("2026-12-01T10:45:00Z"));
      expect(noHardCutoff.essayDeadlineAt).toEqual(new Date("2026-12-01T10:50:00Z"));

      const noCloseTime = computeAttemptDeadlines({
        startedAt: new Date("2026-12-01T09:45:00Z"),
        mode: ExamMode.TIMED_EXAM,
        durationMinutes: 45,
        hardCutoffAtClose: true,
        effectiveCloseAt: null,
        hasPart4: false,
        essayUploadGraceMinutes: 5,
      });
      expect(noCloseTime.mcqDeadlineAt).toEqual(new Date("2026-12-01T10:30:00Z"));
      expect(noCloseTime.essayDeadlineAt).toBeNull();
    });

    it("returns null essayDeadlineAt when hasPart4=false or essayUploadGraceMinutes=0, and null for both in PRACTICE mode", () => {
      const zeroGrace = computeAttemptDeadlines({
        startedAt: new Date("2026-12-01T09:00:00Z"),
        mode: ExamMode.TIMED_EXAM,
        durationMinutes: 30,
        hardCutoffAtClose: true,
        effectiveCloseAt: new Date("2026-12-01T10:00:00Z"),
        hasPart4: true,
        essayUploadGraceMinutes: 0,
      });
      expect(zeroGrace.mcqDeadlineAt).toEqual(new Date("2026-12-01T09:30:00Z"));
      expect(zeroGrace.essayDeadlineAt).toBeNull();

      const practice = computeAttemptDeadlines({
        startedAt: new Date("2026-12-01T09:00:00Z"),
        mode: ExamMode.PRACTICE,
        durationMinutes: 60,
        hardCutoffAtClose: true,
        effectiveCloseAt: new Date("2026-12-01T10:00:00Z"),
        hasPart4: true,
        essayUploadGraceMinutes: 5,
      });
      expect(practice).toEqual({ mcqDeadlineAt: null, essayDeadlineAt: null });
    });
  });

  describe("startOrResumeExamAttempt", () => {
    it("starts a timed attempt with class override cutoff, resumes IN_PROGRESS without consuming extra attempt, and enforces open/close/maxAttempts", async () => {
      const tenant = await createTenant("start-res");
      const tree = await seedCourseTree(tenant.id);
      const group2 = await createClassGroup(db, {
        tenantId: tenant.id,
        courseId: tree.course.id,
        name: "Ca 2 (Tối)",
        autoApproveJoin: true,
      });

      const studentA = await createUser({ tenantId: tenant.id, fullName: "HS A" });
      const studentB = await createUser({ tenantId: tenant.id, fullName: "HS B" });
      const unenrolled = await createUser({ tenantId: tenant.id, fullName: "HS Ngoài" });
      const pendingStudent = await createUser({ tenantId: tenant.id, fullName: "HS Chờ" });

      await joinClassByCode(db, {
        tenantId: tenant.id,
        userId: studentA.id,
        joinCode: tree.defaultClassGroup.joinCode,
      });
      await joinClassByCode(db, {
        tenantId: tenant.id,
        userId: studentB.id,
        joinCode: group2.joinCode,
      });
      const suspEnrollment = await joinClassByCode(db, {
        tenantId: tenant.id,
        userId: pendingStudent.id,
        joinCode: tree.defaultClassGroup.joinCode,
      });
      await updateEnrollmentStatus(db, {
        tenantId: tenant.id,
        enrollmentId: suspEnrollment.id,
        status: EnrollmentStatus.PENDING,
      });

      const exam = await createExam(db, {
        tenantId: tenant.id,
        courseId: tree.course.id,
        lessonId: tree.lesson.id,
        title: "Đề Kiểm Tra 1 Tiết",
        mode: ExamMode.TIMED_EXAM,
        examPdfKey: `tenants/${tenant.id}/exams/2026/12/kt1t.pdf`,
        openAt: new Date("2026-12-01T09:00:00Z"),
        closeAt: new Date("2026-12-01T10:00:00Z"),
        durationMinutes: 60,
        hardCutoffAtClose: true,
        essayUploadGraceMinutes: 5,
        maxAttempts: 1,
        maxTabSwitches: 3,
        autoSubmitOnMaxTab: true,
        questionsSchema: questionsWithPart4,
        answerKey: sampleAnswerKey,
        isPublished: true,
      });

      await upsertClassExamOverrides(db, {
        tenantId: tenant.id,
        examId: exam.id,
        overrides: [
          {
            classGroupId: group2.id,
            openAt: new Date("2026-12-01T13:00:00Z"),
            closeAt: new Date("2026-12-01T14:00:00Z"),
            isHidden: false,
          },
        ],
      });

      // Unenrolled / pending -> 403
      await expectError(
        startOrResumeExamAttempt(db, {
          tenantId: tenant.id,
          userId: unenrolled.id,
          examId: exam.id,
          now: new Date("2026-12-01T09:10:00Z"),
        }),
        ExamAccessError,
        403
      );
      await expectError(
        startOrResumeExamAttempt(db, {
          tenantId: tenant.id,
          userId: pendingStudent.id,
          examId: exam.id,
          now: new Date("2026-12-01T09:10:00Z"),
        }),
        ExamAccessError,
        403
      );

      // BEFORE_OPEN -> 403 EXAM_NOT_OPEN
      await expectError(
        startOrResumeExamAttempt(db, {
          tenantId: tenant.id,
          userId: studentA.id,
          examId: exam.id,
          now: new Date("2026-12-01T08:59:59Z"),
        }),
        ExamAccessError,
        403,
        "EXAM_NOT_OPEN"
      );

      // Ca 1 starts at 09:45 -> mcqDeadlineAt capped at 10:00, essayDeadlineAt = 10:05
      const started = await startOrResumeExamAttempt(db, {
        tenantId: tenant.id,
        userId: studentA.id,
        examId: exam.id,
        now: new Date("2026-12-01T09:45:00Z"),
      });

      expect(started.isResumed).toBe(false);
      expect(started.status).toBe(AttemptStatus.IN_PROGRESS);
      expect(started.classGroupId).toBe(tree.defaultClassGroup.id);
      expect(started.startedAt).toEqual(new Date("2026-12-01T09:45:00Z"));
      expect(started.mcqDeadlineAt).toEqual(new Date("2026-12-01T10:00:00Z"));
      expect(started.essayDeadlineAt).toEqual(new Date("2026-12-01T10:05:00Z"));
      expect(started.hasPart4).toBe(true);
      expect(started.maxTabSwitches).toBe(3);
      expect(started.autoSubmitOnMaxTab).toBe(true);
      expect(started.maxAttempts).toBe(1);
      expect(started.attemptsUsed).toBe(0);
      expect(started.answers).toEqual({});

      // Sync draft, then resume at 09:50 -> isResumed=true, same attempt, draft preserved
      await syncExamAttemptDraft(db, {
        tenantId: tenant.id,
        userId: studentA.id,
        attemptId: started.id,
        answers: { part1: { "1": "A" } },
        now: new Date("2026-12-01T09:48:00Z"),
      });

      const resumed = await startOrResumeExamAttempt(db, {
        tenantId: tenant.id,
        userId: studentA.id,
        examId: exam.id,
        now: new Date("2026-12-01T09:50:00Z"),
      });
      expect(resumed.id).toBe(started.id);
      expect(resumed.isResumed).toBe(true);
      expect(resumed.status).toBe(AttemptStatus.IN_PROGRESS);
      expect(resumed.answers).toEqual({ part1: { "1": "A" } });
      expect(resumed.attemptsUsed).toBe(0);

      // Refresh during post-closeAt Part IV grace window (10:01 > mcqDeadlineAt + 30s, <= essayDeadlineAt + 60s)
      // -> must STILL resume and auto-transition to MCQ_LOCKED_UPLOADING_ESSAY with autoScore computed!
      const autoLocked = await startOrResumeExamAttempt(db, {
        tenantId: tenant.id,
        userId: studentA.id,
        examId: exam.id,
        now: new Date("2026-12-01T10:01:00Z"),
      });
      expect(autoLocked.id).toBe(started.id);
      expect(autoLocked.isResumed).toBe(true);
      expect(autoLocked.status).toBe(AttemptStatus.MCQ_LOCKED_UPLOADING_ESSAY);
      expect(autoLocked.mcqLockedAt).toEqual(new Date("2026-12-01T10:01:00Z"));
      expect(autoLocked.autoScore).toBe(1.0); // Q1=A (1.0)

      // Ca 2 student before 13:00 -> EXAM_NOT_OPEN; after 14:00 -> EXAM_CLOSED
      await expectError(
        startOrResumeExamAttempt(db, {
          tenantId: tenant.id,
          userId: studentB.id,
          examId: exam.id,
          classGroupId: group2.id,
          now: new Date("2026-12-01T12:30:00Z"),
        }),
        ExamAccessError,
        403,
        "EXAM_NOT_OPEN"
      );
      await expectError(
        startOrResumeExamAttempt(db, {
          tenantId: tenant.id,
          userId: studentB.id,
          examId: exam.id,
          classGroupId: group2.id,
          now: new Date("2026-12-01T14:00:00Z"),
        }),
        ExamAccessError,
        403,
        "EXAM_CLOSED"
      );

      // After orphan finalization of studentA (10:06:01 > 10:05 + 60s), if exam was still open
      // and maxAttempts=1 -> MAX_ATTEMPTS_REACHED
      const openMultiAttemptExam = await createExam(db, {
        tenantId: tenant.id,
        title: "Đề thử 1 lượt",
        mode: ExamMode.PRACTICE,
        isPublicTrial: true,
        examPdfKey: `tenants/${tenant.id}/exams/2026/12/trial.pdf`,
        maxAttempts: 1,
        questionsSchema: questionsObjectiveOnly,
        answerKey: sampleAnswerKey,
        isPublished: true,
      });

      const trialSession = await startOrResumeExamAttempt(db, {
        tenantId: tenant.id,
        userId: studentA.id,
        examId: openMultiAttemptExam.id,
      });
      expect(trialSession.mcqDeadlineAt).toBeNull();
      expect(trialSession.essayDeadlineAt).toBeNull();

      await db.examAttempt.update({
        where: { id: trialSession.id },
        data: { status: AttemptStatus.GRADED, autoScore: 5, totalScore: 5 },
      });

      await expectError(
        startOrResumeExamAttempt(db, {
          tenantId: tenant.id,
          userId: studentA.id,
          examId: openMultiAttemptExam.id,
        }),
        ExamAccessError,
        403,
        "MAX_ATTEMPTS_REACHED"
      );
    });

    it("prevents duplicate attempts under concurrent double-start calls via pg_advisory_xact_lock", async () => {
      const tenant = await createTenant("concurrent");
      const student = await createUser({ tenantId: tenant.id });
      const trialExam = await createExam(db, {
        tenantId: tenant.id,
        title: "Đề thi thử đồng thời",
        mode: ExamMode.TIMED_EXAM,
        isPublicTrial: true,
        examPdfKey: `tenants/${tenant.id}/exams/2026/12/concurrent.pdf`,
        durationMinutes: 45,
        maxAttempts: 3,
        questionsSchema: questionsObjectiveOnly,
        answerKey: sampleAnswerKey,
        isPublished: true,
      });

      const now = new Date("2026-12-01T09:00:00Z");
      const [first, second] = await Promise.all([
        startOrResumeExamAttempt(db, {
          tenantId: tenant.id,
          userId: student.id,
          examId: trialExam.id,
          now,
        }),
        startOrResumeExamAttempt(db, {
          tenantId: tenant.id,
          userId: student.id,
          examId: trialExam.id,
          now,
        }),
      ]);

      expect(first.id).toBe(second.id);
      expect([first.isResumed, second.isResumed].sort()).toEqual([false, true]);

      const count = await db.examAttempt.count({
        where: { examId: trialExam.id, userId: student.id },
      });
      expect(count).toBe(1);

      // Verify a 5-way concurrent burst for another student also converges to 1 row
      const burstStudent = await createUser({ tenantId: tenant.id });
      const burstResults = await Promise.all(
        Array.from({ length: 5 }, () =>
          startOrResumeExamAttempt(db, {
            tenantId: tenant.id,
            userId: burstStudent.id,
            examId: trialExam.id,
            now,
          })
        )
      );
      const uniqueIds = new Set(burstResults.map((r) => r.id));
      expect(uniqueIds.size).toBe(1);
      expect(burstResults.filter((r) => !r.isResumed)).toHaveLength(1);
      expect(burstResults.filter((r) => r.isResumed)).toHaveLength(4);
      const burstCount = await db.examAttempt.count({
        where: { examId: trialExam.id, userId: burstStudent.id },
      });
      expect(burstCount).toBe(1);
    });

    it("rejects unpublished exams, locked chapters, and hidden class overrides", async () => {
      const tenant = await createTenant("gate-checks");
      const tree = await seedCourseTree(tenant.id);
      const student = await createUser({ tenantId: tenant.id });
      await joinClassByCode(db, {
        tenantId: tenant.id,
        userId: student.id,
        joinCode: tree.defaultClassGroup.joinCode,
      });

      const exam = await createExam(db, {
        tenantId: tenant.id,
        courseId: tree.course.id,
        lessonId: tree.lesson.id,
        title: "Đề khóa học kiểm tra",
        mode: ExamMode.PRACTICE,
        examPdfKey: `tenants/${tenant.id}/exams/2026/12/gate.pdf`,
        questionsSchema: questionsObjectiveOnly,
        answerKey: sampleAnswerKey,
        isPublished: false,
      });

      // Unpublished exam -> 403
      await expectError(
        startOrResumeExamAttempt(db, {
          tenantId: tenant.id,
          userId: student.id,
          examId: exam.id,
        }),
        ExamAccessError,
        403
      );

      await updateExam(db, {
        tenantId: tenant.id,
        examId: exam.id,
        isPublished: true,
      });

      // Locked chapter -> 403
      await updateChapter(db, {
        tenantId: tenant.id,
        chapterId: tree.chapter.id,
        unlockLocked: true,
      });
      await expectError(
        startOrResumeExamAttempt(db, {
          tenantId: tenant.id,
          userId: student.id,
          examId: exam.id,
        }),
        ExamAccessError,
        403
      );
      await updateChapter(db, {
        tenantId: tenant.id,
        chapterId: tree.chapter.id,
        unlockLocked: false,
      });

      // Hidden class override -> 403
      await upsertClassExamOverrides(db, {
        tenantId: tenant.id,
        examId: exam.id,
        overrides: [{ classGroupId: tree.defaultClassGroup.id, isHidden: true }],
      });
      await expectError(
        startOrResumeExamAttempt(db, {
          tenantId: tenant.id,
          userId: student.id,
          examId: exam.id,
        }),
        ExamAccessError,
        403
      );
    });

    it("does not auto-lock to MCQ_LOCKED_UPLOADING_ESSAY when attempt essayDeadlineAt is null", async () => {
      const tenant = await createTenant("no-essay-dl");
      const student = await createUser({ tenantId: tenant.id });
      const exam = await createExam(db, {
        tenantId: tenant.id,
        title: "Đề không bù giờ tự luận",
        mode: ExamMode.TIMED_EXAM,
        isPublicTrial: true,
        examPdfKey: `tenants/${tenant.id}/exams/2026/12/no-grace.pdf`,
        durationMinutes: 30,
        essayUploadGraceMinutes: 5,
        questionsSchema: questionsWithPart4,
        answerKey: sampleAnswerKey,
        isPublished: true,
      });

      // Seed an attempt explicitly without essayDeadlineAt (e.g. created before grace was enabled)
      const seeded = await db.examAttempt.create({
        data: {
          examId: exam.id,
          userId: student.id,
          status: AttemptStatus.IN_PROGRESS,
          startedAt: new Date("2026-12-01T09:00:00Z"),
          mcqDeadlineAt: new Date("2026-12-01T09:30:00Z"),
          essayDeadlineAt: null,
        },
      });

      // Between +30s and +60s grace: not orphan-finalized yet, and must NOT enter MCQ_LOCKED_UPLOADING_ESSAY
      const resumed = await startOrResumeExamAttempt(db, {
        tenantId: tenant.id,
        userId: student.id,
        examId: exam.id,
        now: new Date("2026-12-01T09:30:45Z"),
      });
      expect(resumed.id).toBe(seeded.id);
      expect(resumed.isResumed).toBe(true);
      expect(resumed.status).toBe(AttemptStatus.IN_PROGRESS);
      expect(resumed.essayDeadlineAt).toBeNull();
    });
  });

  describe("syncExamAttemptDraft (Review Focus #1)", () => {
    it("allows draft sync up to mcqDeadlineAt + 30s and blocks edits after MCQ lock or deadline + 30s", async () => {
      const tenant = await createTenant("draft");
      const student = await createUser({ tenantId: tenant.id });
      const exam = await createExam(db, {
        tenantId: tenant.id,
        title: "Đề lưu nháp",
        mode: ExamMode.TIMED_EXAM,
        isPublicTrial: true,
        examPdfKey: `tenants/${tenant.id}/exams/2026/12/draft.pdf`,
        durationMinutes: 30,
        questionsSchema: questionsWithPart4,
        answerKey: sampleAnswerKey,
        isPublished: true,
      });

      const startAt = new Date("2026-12-01T09:00:00Z");
      const session = await startOrResumeExamAttempt(db, {
        tenantId: tenant.id,
        userId: student.id,
        examId: exam.id,
        now: startAt,
      });
      expect(session.mcqDeadlineAt).toEqual(new Date("2026-12-01T09:30:00Z"));

      // Exact boundary at +30s is allowed
      const initialAnswers: StudentAnswersPayload = {
        part1: { "1": "A", "2": "C" },
        part2: { "1": [true, false, null, false] },
        part3: { "1": "-2,5" },
      };
      const synced = await syncExamAttemptDraft(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: session.id,
        answers: initialAnswers,
        now: new Date("2026-12-01T09:30:30.000Z"),
      });
      expect(synced.id).toBe(session.id);
      expect(synced.status).toBe(AttemptStatus.IN_PROGRESS);
      expect(synced.updatedAt).toBeInstanceOf(Date);

      // +30_001ms past mcqDeadlineAt -> 403 MCQ_ALREADY_LOCKED and answersJson unchanged
      await expectError(
        syncExamAttemptDraft(db, {
          tenantId: tenant.id,
          userId: student.id,
          attemptId: session.id,
          answers: { part1: { "1": "B" } },
          now: new Date("2026-12-01T09:30:30.001Z"),
        }),
        ExamAccessError,
        403,
        "MCQ_ALREADY_LOCKED"
      );

      // Transition to MCQ_LOCKED_UPLOADING_ESSAY -> even earlier `now` is blocked!
      await db.examAttempt.update({
        where: { id: session.id },
        data: {
          status: AttemptStatus.MCQ_LOCKED_UPLOADING_ESSAY,
          mcqLockedAt: new Date("2026-12-01T09:30:05Z"),
        },
      });

      await expectError(
        syncExamAttemptDraft(db, {
          tenantId: tenant.id,
          userId: student.id,
          attemptId: session.id,
          answers: { part1: { "1": "D" } },
          now: new Date("2026-12-01T09:15:00Z"),
        }),
        ExamAccessError,
        403,
        "MCQ_ALREADY_LOCKED"
      );

      const persisted = await db.examAttempt.findUniqueOrThrow({
        where: { id: session.id },
        select: { answersJson: true },
      });
      expect(persisted.answersJson).toEqual(initialAnswers);
    });

    it("rejects malformed draft payloads, >500 entries per part, and Part III strings > 100 chars", async () => {
      const tenant = await createTenant("draft-val");
      const student = await createUser({ tenantId: tenant.id });
      const exam = await createExam(db, {
        tenantId: tenant.id,
        title: "Đề validate nháp",
        mode: ExamMode.PRACTICE,
        isPublicTrial: true,
        examPdfKey: `tenants/${tenant.id}/exams/2026/12/val.pdf`,
        questionsSchema: questionsObjectiveOnly,
        answerKey: sampleAnswerKey,
        isPublished: true,
      });

      const session = await startOrResumeExamAttempt(db, {
        tenantId: tenant.id,
        userId: student.id,
        examId: exam.id,
      });

      // Invalid choice E
      await expectError(
        syncExamAttemptDraft(db, {
          tenantId: tenant.id,
          userId: student.id,
          attemptId: session.id,
          answers: { part1: { "1": "E" } },
        }),
        ExamValidationError,
        400
      );

      // > 500 entries in part1
      const tooManyPart1: Record<string, "A"> = {};
      for (let i = 1; i <= 501; i++) {
        tooManyPart1[String(i)] = "A";
      }
      await expectError(
        syncExamAttemptDraft(db, {
          tenantId: tenant.id,
          userId: student.id,
          attemptId: session.id,
          answers: { part1: tooManyPart1 },
        }),
        ExamValidationError,
        400
      );

      // Part III string > 100 chars
      await expectError(
        syncExamAttemptDraft(db, {
          tenantId: tenant.id,
          userId: student.id,
          attemptId: session.id,
          answers: { part3: { "1": "1".repeat(101) } },
        }),
        ExamValidationError,
        400
      );
    });
  });

  describe("finalizeExpiredOrphanAttempts (Review Focus #2)", () => {
    it("finalizes expired objective-only IN_PROGRESS attempts to GRADED with accurate GDPT 2018 autoScore and frees next attempt", async () => {
      const tenant = await createTenant("orphan-obj");
      const student = await createUser({ tenantId: tenant.id });
      const exam = await createExam(db, {
        tenantId: tenant.id,
        title: "Đề trắc nghiệm mồ côi",
        mode: ExamMode.TIMED_EXAM,
        isPublicTrial: true,
        examPdfKey: `tenants/${tenant.id}/exams/2026/12/obj.pdf`,
        durationMinutes: 30,
        maxAttempts: 2,
        trueFalseScoringMode: TrueFalseScoringMode.PROGRESSIVE_2018,
        questionsSchema: questionsObjectiveOnly,
        answerKey: sampleAnswerKey,
        isPublished: true,
      });

      const started = await startOrResumeExamAttempt(db, {
        tenantId: tenant.id,
        userId: student.id,
        examId: exam.id,
        now: new Date("2026-12-01T09:00:00Z"),
      });

      // Q1=A (2.5), Q2=B wrong (0), Part2 Q1 has 3/4 correct => 0.5*3.0=1.5, Part3 Q1=-2.5 (2.0) => total 6.0
      await syncExamAttemptDraft(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: started.id,
        answers: {
          part1: { "1": "A", "2": "B" },
          part2: { "1": [true, false, true, true] },
          part3: { "1": "-2.5" },
        },
        now: new Date("2026-12-01T09:20:00Z"),
      });

      // Exact +60_000ms boundary -> NOT finalized yet
      const notYet = await finalizeExpiredOrphanAttempts(db, {
        tenantId: tenant.id,
        examId: exam.id,
        userId: student.id,
        now: new Date("2026-12-01T09:31:00.000Z"),
      });
      expect(notYet).toBe(0);

      // +60_001ms -> finalized to GRADED
      const finalizedAt = new Date("2026-12-01T09:31:00.001Z");
      const count = await finalizeExpiredOrphanAttempts(db, {
        tenantId: tenant.id,
        examId: exam.id,
        userId: student.id,
        now: finalizedAt,
      });
      expect(count).toBe(1);

      // Second call is idempotent -> 0
      expect(
        await finalizeExpiredOrphanAttempts(db, {
          tenantId: tenant.id,
          examId: exam.id,
          userId: student.id,
          now: finalizedAt,
        })
      ).toBe(0);

      const finalizedRow = await db.examAttempt.findUniqueOrThrow({
        where: { id: started.id },
      });
      expect(finalizedRow.status).toBe(AttemptStatus.GRADED);
      expect(finalizedRow.autoScore).toBe(6.0);
      expect(finalizedRow.totalScore).toBe(6.0);
      expect(finalizedRow.mcqLockedAt).toEqual(new Date("2026-12-01T09:30:00Z"));
      expect(finalizedRow.submittedAt).toEqual(finalizedAt);

      // Starting next attempt works and reflects attemptsUsed=1
      const secondSession = await startOrResumeExamAttempt(db, {
        tenantId: tenant.id,
        userId: student.id,
        examId: exam.id,
        now: new Date("2026-12-01T09:32:00Z"),
      });
      expect(secondSession.id).not.toBe(started.id);
      expect(secondSession.isResumed).toBe(false);
      expect(secondSession.attemptsUsed).toBe(1);
    });

    it("respects essayDeadlineAt + 60s for Part IV exams and transitions to WAITING_ESSAY with totalScore=null", async () => {
      const tenant = await createTenant("orphan-p4");
      const student = await createUser({ tenantId: tenant.id });
      const exam = await createExam(db, {
        tenantId: tenant.id,
        title: "Đề có tự luận mồ côi",
        mode: ExamMode.TIMED_EXAM,
        isPublicTrial: true,
        examPdfKey: `tenants/${tenant.id}/exams/2026/12/p4.pdf`,
        durationMinutes: 30,
        essayUploadGraceMinutes: 5,
        maxAttempts: 1,
        questionsSchema: questionsWithPart4,
        answerKey: sampleAnswerKey,
        isPublished: true,
      });

      const started = await startOrResumeExamAttempt(db, {
        tenantId: tenant.id,
        userId: student.id,
        examId: exam.id,
        now: new Date("2026-12-01T09:00:00Z"),
      });
      expect(started.mcqDeadlineAt).toEqual(new Date("2026-12-01T09:30:00Z"));
      expect(started.essayDeadlineAt).toEqual(new Date("2026-12-01T09:35:00Z"));

      // Save Part I Q1=A (1.0) & Q2=C (1.0) => 2.0
      await syncExamAttemptDraft(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: started.id,
        answers: { part1: { "1": "A", "2": "C" } },
        now: new Date("2026-12-01T09:10:00Z"),
      });

      // At 09:32 (after mcqDeadlineAt + 60s, but BEFORE essayDeadlineAt + 60s) -> must NOT finalize!
      const duringEssayGrace = await finalizeExpiredOrphanAttempts(db, {
        tenantId: tenant.id,
        examId: exam.id,
        userId: student.id,
        now: new Date("2026-12-01T09:32:00Z"),
      });
      expect(duringEssayGrace).toBe(0);

      // At 09:36:01 (after essayDeadlineAt + 60s) -> auto-finalized to WAITING_ESSAY with totalScore=null
      const count = await finalizeExpiredOrphanAttempts(db, {
        tenantId: tenant.id,
        examId: exam.id,
        userId: student.id,
        now: new Date("2026-12-01T09:36:01Z"),
      });
      expect(count).toBe(1);

      const finalized = await db.examAttempt.findUniqueOrThrow({
        where: { id: started.id },
      });
      expect(finalized.status).toBe(AttemptStatus.WAITING_ESSAY);
      expect(finalized.autoScore).toBe(2.0);
      expect(finalized.totalScore).toBeNull();
      expect(finalized.mcqLockedAt).toEqual(new Date("2026-12-01T09:30:00Z"));

      // Subsequent startOrResumeExamAttempt hits MAX_ATTEMPTS_REACHED (maxAttempts=1)
      await expectError(
        startOrResumeExamAttempt(db, {
          tenantId: tenant.id,
          userId: student.id,
          examId: exam.id,
          now: new Date("2026-12-01T09:37:00Z"),
        }),
        ExamAccessError,
        403,
        "MAX_ATTEMPTS_REACHED"
      );
    });

    it("handles null or malformed answersJson safely (defaults to {}) and ignores PRACTICE attempts", async () => {
      const tenant = await createTenant("orphan-malformed");
      const student = await createUser({ tenantId: tenant.id });

      const timedExam = await createExam(db, {
        tenantId: tenant.id,
        title: "Đề malformed draft",
        mode: ExamMode.TIMED_EXAM,
        isPublicTrial: true,
        examPdfKey: `tenants/${tenant.id}/exams/2026/12/mal.pdf`,
        durationMinutes: 20,
        questionsSchema: questionsObjectiveOnly,
        answerKey: sampleAnswerKey,
        isPublished: true,
      });

      const practiceExam = await createExam(db, {
        tenantId: tenant.id,
        title: "Đề practice",
        mode: ExamMode.PRACTICE,
        isPublicTrial: true,
        examPdfKey: `tenants/${tenant.id}/exams/2026/12/prac.pdf`,
        questionsSchema: questionsObjectiveOnly,
        answerKey: sampleAnswerKey,
        isPublished: true,
      });

      const timedAttempt = await db.examAttempt.create({
        data: {
          examId: timedExam.id,
          userId: student.id,
          status: AttemptStatus.IN_PROGRESS,
          startedAt: new Date("2026-12-01T09:00:00Z"),
          mcqDeadlineAt: new Date("2026-12-01T09:20:00Z"),
          answersJson: { part1: "corrupted-shape" },
        },
      });

      const nullDraftAttempt = await db.examAttempt.create({
        data: {
          examId: timedExam.id,
          userId: student.id,
          status: AttemptStatus.MCQ_LOCKED_UPLOADING_ESSAY,
          startedAt: new Date("2026-12-01T09:00:00Z"),
          mcqDeadlineAt: new Date("2026-12-01T09:20:00Z"),
          essayDeadlineAt: new Date("2026-12-01T09:25:00Z"),
          mcqLockedAt: new Date("2026-12-01T09:20:05Z"),
        },
      });

      const practiceAttempt = await db.examAttempt.create({
        data: {
          examId: practiceExam.id,
          userId: student.id,
          status: AttemptStatus.IN_PROGRESS,
          startedAt: new Date("2026-12-01T09:00:00Z"),
        },
      });

      const finalizedCount = await finalizeExpiredOrphanAttempts(db, {
        tenantId: tenant.id,
        now: new Date("2026-12-01T10:00:00Z"),
      });
      expect(finalizedCount).toBe(2);

      const timedRow = await db.examAttempt.findUniqueOrThrow({
        where: { id: timedAttempt.id },
      });
      expect(timedRow.status).toBe(AttemptStatus.GRADED);
      expect(timedRow.autoScore).toBe(0);
      expect(timedRow.totalScore).toBe(0);

      const nullDraftRow = await db.examAttempt.findUniqueOrThrow({
        where: { id: nullDraftAttempt.id },
      });
      expect(nullDraftRow.status).toBe(AttemptStatus.GRADED);
      expect(nullDraftRow.autoScore).toBe(0);
      expect(nullDraftRow.totalScore).toBe(0);
      expect(nullDraftRow.mcqLockedAt).toEqual(new Date("2026-12-01T09:20:05Z"));

      const practiceRow = await db.examAttempt.findUniqueOrThrow({
        where: { id: practiceAttempt.id },
      });
      expect(practiceRow.status).toBe(AttemptStatus.IN_PROGRESS);
    });

    it("rejects explicit empty or whitespace examId/userId in finalizeExpiredOrphanAttempts", async () => {
      const tenant = await createTenant("orphan-empty-id");

      await expectError(
        finalizeExpiredOrphanAttempts(db, {
          tenantId: tenant.id,
          examId: "",
        }),
        ExamValidationError,
        400,
        "INVALID_ID"
      );

      await expectError(
        finalizeExpiredOrphanAttempts(db, {
          tenantId: tenant.id,
          userId: "   ",
        }),
        ExamValidationError,
        400,
        "INVALID_ID"
      );
    });
  });

  describe("cross-tenant and cross-student isolation", () => {
    it("isolates startOrResume, syncDraft, and finalizeExpiredOrphanAttempts across tenants and students", async () => {
      const tenantA = await createTenant("iso-a");
      const tenantB = await createTenant("iso-b");

      const studentA1 = await createUser({ tenantId: tenantA.id, fullName: "A1" });
      const studentA2 = await createUser({ tenantId: tenantA.id, fullName: "A2" });
      const studentB = await createUser({ tenantId: tenantB.id, fullName: "B1" });
      const teacherA = await createUser({
        tenantId: tenantA.id,
        role: UserRole.TEACHER,
        fullName: "GV A",
      });

      const examA = await createExam(db, {
        tenantId: tenantA.id,
        title: "Đề Tenant A",
        mode: ExamMode.TIMED_EXAM,
        isPublicTrial: true,
        examPdfKey: `tenants/${tenantA.id}/exams/2026/12/a.pdf`,
        durationMinutes: 10,
        questionsSchema: questionsObjectiveOnly,
        answerKey: sampleAnswerKey,
        isPublished: true,
      });

      // Teacher cannot start student attempt; Tenant B student cannot start Tenant A exam
      await expectError(
        startOrResumeExamAttempt(db, {
          tenantId: tenantA.id,
          userId: teacherA.id,
          examId: examA.id,
          now: new Date("2026-12-01T09:00:00Z"),
        }),
        ExamAccessError,
        403
      );
      await expectError(
        startOrResumeExamAttempt(db, {
          tenantId: tenantB.id,
          userId: studentB.id,
          examId: examA.id,
          now: new Date("2026-12-01T09:00:00Z"),
        }),
        ExamNotFoundError,
        404
      );
      await expectError(
        startOrResumeExamAttempt(db, {
          tenantId: tenantA.id,
          userId: studentB.id,
          examId: examA.id,
          now: new Date("2026-12-01T09:00:00Z"),
        }),
        ExamAccessError,
        403
      );

      const attemptA1 = await startOrResumeExamAttempt(db, {
        tenantId: tenantA.id,
        userId: studentA1.id,
        examId: examA.id,
        now: new Date("2026-12-01T09:00:00Z"),
      });

      // Same-tenant Student A2 cannot sync A1's attempt -> 404
      await expectError(
        syncExamAttemptDraft(db, {
          tenantId: tenantA.id,
          userId: studentA2.id,
          attemptId: attemptA1.id,
          answers: { part1: { "1": "A" } },
          now: new Date("2026-12-01T09:01:00Z"),
        }),
        ExamNotFoundError,
        404
      );

      // Tenant B cannot sync A1's attempt -> 404
      await expectError(
        syncExamAttemptDraft(db, {
          tenantId: tenantB.id,
          userId: studentB.id,
          attemptId: attemptA1.id,
          answers: { part1: { "1": "A" } },
          now: new Date("2026-12-01T09:01:00Z"),
        }),
        ExamNotFoundError,
        404
      );

      // Tenant B orphan finalizer cannot touch Tenant A's expired attempt
      expect(
        await finalizeExpiredOrphanAttempts(db, {
          tenantId: tenantB.id,
          now: new Date("2026-12-01T10:00:00Z"),
        })
      ).toBe(0);

      const stillOpen = await db.examAttempt.findUniqueOrThrow({
        where: { id: attemptA1.id },
      });
      expect(stillOpen.status).toBe(AttemptStatus.IN_PROGRESS);
    });
  });

  describe("lockExamAttemptMcq (2-phase MCQ lock)", () => {
    it("transitions Part IV exam with grace > 0 to MCQ_LOCKED_UPLOADING_ESSAY, rejects subsequent draft edits, and stays idempotent", async () => {
      const tenant = await createTenant("lock-mcq-p4");
      const student = await createUser({ tenantId: tenant.id });
      const exam = await createExam(db, {
        tenantId: tenant.id,
        title: "Đề 2 pha tự luận",
        mode: ExamMode.TIMED_EXAM,
        isPublicTrial: true,
        examPdfKey: `tenants/${tenant.id}/exams/2026/12/lock-p4.pdf`,
        durationMinutes: 30,
        essayUploadGraceMinutes: 5,
        questionsSchema: questionsWithPart4,
        answerKey: sampleAnswerKey,
        isPublished: true,
      });

      const started = await startOrResumeExamAttempt(db, {
        tenantId: tenant.id,
        userId: student.id,
        examId: exam.id,
        now: new Date("2026-12-01T09:00:00Z"),
      });

      // Q1=A (1.0), Q2=C (1.0), Part2=[T,F,T,T]=3/4 => 0.5*2=1.0, Part3="-2,5" (1.0) => autoScore = 4.0
      const lockTime = new Date("2026-12-01T09:30:10Z"); // within +30s grace
      const locked = await lockExamAttemptMcq(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: started.id,
        answers: {
          part1: { "1": "A", "2": "C" },
          part2: { "1": [true, false, true, true] },
          part3: { "1": "-2,5" },
        },
        now: lockTime,
      });

      expect(locked.status).toBe(AttemptStatus.MCQ_LOCKED_UPLOADING_ESSAY);
      expect(locked.mcqLockedAt).toEqual(lockTime);
      expect(locked.autoScore).toBe(4.0);
      expect(locked.submittedAt).toBeNull();
      expect(locked.submittedResult).toBeUndefined();
      expect(locked.answers).toEqual({
        part1: { "1": "A", "2": "C" },
        part2: { "1": [true, false, true, true] },
        part3: { "1": "-2,5" },
      });

      // Draft edits after MCQ lock must be rejected
      await expectError(
        syncExamAttemptDraft(db, {
          tenantId: tenant.id,
          userId: student.id,
          attemptId: started.id,
          answers: { part1: { "1": "B" } },
          now: new Date("2026-12-01T09:31:00Z"),
        }),
        ExamAccessError,
        403,
        "MCQ_ALREADY_LOCKED"
      );

      // Idempotent 2nd lock call with different answers must NOT overwrite answersJson or mcqLockedAt
      const secondLock = await lockExamAttemptMcq(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: started.id,
        answers: { part1: { "1": "D", "2": "D" } },
        now: new Date("2026-12-01T09:32:00Z"),
      });

      expect(secondLock.status).toBe(AttemptStatus.MCQ_LOCKED_UPLOADING_ESSAY);
      expect(secondLock.mcqLockedAt).toEqual(lockTime);
      expect(secondLock.autoScore).toBe(4.0);
      expect(secondLock.answers).toEqual(locked.answers);
    });

    it("ignores client answers when past mcqDeadlineAt + 30s and preserves server draft", async () => {
      const tenant = await createTenant("lock-mcq-late");
      const student = await createUser({ tenantId: tenant.id });
      const exam = await createExam(db, {
        tenantId: tenant.id,
        title: "Đề khóa trễ quá 30s",
        mode: ExamMode.TIMED_EXAM,
        isPublicTrial: true,
        examPdfKey: `tenants/${tenant.id}/exams/2026/12/lock-late.pdf`,
        durationMinutes: 30,
        essayUploadGraceMinutes: 5,
        questionsSchema: questionsWithPart4,
        answerKey: sampleAnswerKey,
        isPublished: true,
      });

      const started = await startOrResumeExamAttempt(db, {
        tenantId: tenant.id,
        userId: student.id,
        examId: exam.id,
        now: new Date("2026-12-01T09:00:00Z"),
      });

      // Server draft only has Q1=A (1.0)
      await syncExamAttemptDraft(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: started.id,
        answers: { part1: { "1": "A" } },
        now: new Date("2026-12-01T09:20:00Z"),
      });

      // Call lock at +35s (> 30s MCQ grace, <= essayDeadlineAt + 30s) with extra answers -> must ignore client answers
      const locked = await lockExamAttemptMcq(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: started.id,
        answers: {
          part1: { "1": "A", "2": "C" },
          part2: { "1": [true, false, true, false] },
          part3: { "1": "-2.5" },
        },
        now: new Date("2026-12-01T09:30:35Z"),
      });

      expect(locked.status).toBe(AttemptStatus.MCQ_LOCKED_UPLOADING_ESSAY);
      expect(locked.answers).toEqual({ part1: { "1": "A" } });
      expect(locked.autoScore).toBe(1.0);
    });

    it("finalizes straight with submittedResult when no Part IV, essayUploadGraceMinutes=0, or past essayDeadlineAt + 30s", async () => {
      const tenant = await createTenant("lock-mcq-final");
      const student = await createUser({ tenantId: tenant.id });

      const objExam = await createExam(db, {
        tenantId: tenant.id,
        title: "Đề chỉ trắc nghiệm",
        mode: ExamMode.TIMED_EXAM,
        isPublicTrial: true,
        examPdfKey: `tenants/${tenant.id}/exams/2026/12/obj-lock.pdf`,
        durationMinutes: 30,
        maxAttempts: 2,
        questionsSchema: questionsObjectiveOnly,
        answerKey: sampleAnswerKey,
        isPublished: true,
      });

      const att1 = await startOrResumeExamAttempt(db, {
        tenantId: tenant.id,
        userId: student.id,
        examId: objExam.id,
        now: new Date("2026-12-01T09:00:00Z"),
      });

      const finalizedObj = await lockExamAttemptMcq(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: att1.id,
        answers: { part1: { "1": "A", "2": "C" } }, // 5.0
        now: new Date("2026-12-01T09:15:00Z"),
      });

      expect(finalizedObj.status).toBe(AttemptStatus.GRADED);
      expect(finalizedObj.autoScore).toBe(5.0);
      expect(finalizedObj.totalScore).toBe(5.0);
      expect(finalizedObj.submittedResult).toBeDefined();
      expect(finalizedObj.submittedResult?.attempt.status).toBe(AttemptStatus.GRADED);
      expect(finalizedObj.submittedResult?.grading.autoScore).toBe(5.0);

      // Calling lockExamAttemptMcq on already finalized attempt returns session + submittedResult idempotently
      const idempotentFinal = await lockExamAttemptMcq(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: att1.id,
        now: new Date("2026-12-01T09:16:00Z"),
      });
      expect(idempotentFinal.status).toBe(AttemptStatus.GRADED);
      expect(idempotentFinal.submittedResult?.attempt.submittedAt).toEqual(
        new Date("2026-12-01T09:15:00Z")
      );

      // Part IV with essayUploadGraceMinutes = 0 -> finalizes straight to WAITING_ESSAY
      const zeroGraceExam = await createExam(db, {
        tenantId: tenant.id,
        title: "Đề tự luận không bù giờ",
        mode: ExamMode.TIMED_EXAM,
        isPublicTrial: true,
        examPdfKey: `tenants/${tenant.id}/exams/2026/12/zero-grace.pdf`,
        durationMinutes: 30,
        essayUploadGraceMinutes: 0,
        questionsSchema: questionsWithPart4,
        answerKey: sampleAnswerKey,
        isPublished: true,
      });

      const att2 = await startOrResumeExamAttempt(db, {
        tenantId: tenant.id,
        userId: student.id,
        examId: zeroGraceExam.id,
        now: new Date("2026-12-01T09:00:00Z"),
      });
      const finalizedZeroGrace = await lockExamAttemptMcq(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: att2.id,
        answers: { part1: { "1": "A" } },
        now: new Date("2026-12-01T09:10:00Z"),
      });
      expect(finalizedZeroGrace.status).toBe(AttemptStatus.WAITING_ESSAY);
      expect(finalizedZeroGrace.totalScore).toBeNull();
      expect(finalizedZeroGrace.submittedResult?.attempt.status).toBe(
        AttemptStatus.WAITING_ESSAY
      );

      // Part IV with grace = 5m, but lock called after essayDeadlineAt + 30s -> finalizes straight to WAITING_ESSAY
      const expiredGraceExam = await createExam(db, {
        tenantId: tenant.id,
        title: "Đề quá hạn tự luận",
        mode: ExamMode.TIMED_EXAM,
        isPublicTrial: true,
        examPdfKey: `tenants/${tenant.id}/exams/2026/12/exp-grace.pdf`,
        durationMinutes: 30,
        essayUploadGraceMinutes: 5,
        questionsSchema: questionsWithPart4,
        answerKey: sampleAnswerKey,
        isPublished: true,
      });

      const att3 = await startOrResumeExamAttempt(db, {
        tenantId: tenant.id,
        userId: student.id,
        examId: expiredGraceExam.id,
        now: new Date("2026-12-01T09:00:00Z"),
      });
      await syncExamAttemptDraft(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: att3.id,
        answers: { part1: { "1": "A", "2": "C" } },
        now: new Date("2026-12-01T09:15:00Z"),
      });
      // essayDeadlineAt = 09:35:00; +35s = 09:35:35
      const finalizedExpiredGrace = await lockExamAttemptMcq(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: att3.id,
        answers: { part3: { "1": "-2.5" } }, // past mcqDeadlineAt + 30s -> ignored
        now: new Date("2026-12-01T09:35:35Z"),
      });
      expect(finalizedExpiredGrace.status).toBe(AttemptStatus.WAITING_ESSAY);
      expect(finalizedExpiredGrace.autoScore).toBe(2.0);
      expect(finalizedExpiredGrace.answers).toEqual({
        part1: { "1": "A", "2": "C" },
      });
      expect(finalizedExpiredGrace.submittedResult?.attempt.status).toBe(
        AttemptStatus.WAITING_ESSAY
      );
    });
  });

  describe("submitExamAttempt (Review Focus #2 & #5)", () => {
    it("grades GDPT 2018 accurately, is idempotent on sequential and concurrent double-submit, and enforces ON_PASS_OR_MAX_ATTEMPTS reveal gating", async () => {
      const tenant = await createTenant("submit-pass");
      const student = await createUser({ tenantId: tenant.id });

      const exam = await createExam(db, {
        tenantId: tenant.id,
        title: "Đề luyện tập ngưỡng đạt",
        mode: ExamMode.PRACTICE,
        isPublicTrial: true,
        examPdfKey: `tenants/${tenant.id}/exams/2026/12/pass.pdf`,
        solutionPdfKey: `tenants/${tenant.id}/solutions/2026/12/pass-sol.pdf`,
        solutionYoutubeUrl: "https://youtu.be/dQw4w9WgXcQ",
        solutionRevealRule: SolutionRevealRule.ON_PASS_OR_MAX_ATTEMPTS,
        passScore: 8.0,
        maxAttempts: 3,
        trueFalseScoringMode: TrueFalseScoringMode.PROGRESSIVE_2018,
        questionsSchema: questionsObjectiveOnly,
        answerKey: sampleAnswerKey,
        isPublished: true,
      });

      // Attempt 1: Q1=A (2.5), Q2=B wrong (0), Part2=[T,F,T,T] 3/4 (1.5), Part3="-2.5" (2.0) => 6.0 < 8.0
      const att1 = await startOrResumeExamAttempt(db, {
        tenantId: tenant.id,
        userId: student.id,
        examId: exam.id,
        now: new Date("2026-12-01T09:00:00Z"),
      });

      const sub1Time = new Date("2026-12-01T09:10:00Z");
      const result1 = await submitExamAttempt(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: att1.id,
        answers: {
          part1: { "1": "A", "2": "B" },
          part2: { "1": [true, false, true, true] },
          part3: { "1": "-2.5" },
        },
        now: sub1Time,
      });

      expect(result1.attempt.status).toBe(AttemptStatus.GRADED);
      expect(result1.attempt.autoScore).toBe(6.0);
      expect(result1.attempt.totalScore).toBe(6.0);
      expect(result1.attempt.submittedAt).toEqual(sub1Time);
      expect(result1.grading).toEqual({
        autoScore: 6.0,
        maxAutoScore: 10.0,
        maxEssayScore: 0,
        totalMaxScore: 10.0,
        part1Score: 2.5,
        part2Score: 1.5,
        part3Score: 2.0,
        hasPart4: false,
        itemResults: [
          { part: 1, questionNumber: 1, score: 2.5, maxScore: 2.5, isCorrect: true },
          { part: 1, questionNumber: 2, score: 0, maxScore: 2.5, isCorrect: false },
          {
            part: 2,
            questionNumber: 1,
            score: 1.5,
            maxScore: 3.0,
            isCorrect: false,
            correctSubCount: 3,
          },
          { part: 3, questionNumber: 1, score: 2.0, maxScore: 2.0, isCorrect: true },
        ],
      });
      // Review Focus #5: no expected answer key leaked in itemResults or top-level fields
      expect(JSON.stringify(result1.grading.itemResults)).not.toContain("-2,5");
      expect(result1.attemptProgress).toEqual({
        attemptsUsed: 1,
        maxAttempts: 3,
        remainingAttempts: 2,
        latestOrBestScore: 6.0,
      });
      expect(result1.reveal.canReveal).toBe(false);
      expect(result1.reveal.reason).toBe("PASS_OR_ATTEMPTS_REQUIRED");
      expect(result1.answerKey).toBeNull();
      expect(result1.solutionPdfUrl).toBeNull();
      expect(result1.solutionYoutubeEmbedUrl).toBeNull();

      // Idempotent 2nd submit on Attempt 1 (even with different answers/now) returns exact old score & submittedAt
      const result1Repeat = await submitExamAttempt(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: att1.id,
        answers: {
          part1: { "1": "A", "2": "C" },
          part2: { "1": [true, false, true, false] },
          part3: { "1": "-2,5" },
        },
        now: new Date("2026-12-01T09:11:00Z"),
      });
      expect(result1Repeat.attempt.autoScore).toBe(6.0);
      expect(result1Repeat.attempt.submittedAt).toEqual(sub1Time);
      expect(result1Repeat.attemptProgress.attemptsUsed).toBe(1);
      expect(result1Repeat.reveal.canReveal).toBe(false);
      expect(result1Repeat.answerKey).toBeNull();

      // Attempt 2: Q1=A (2.5), Q2=C (2.5), Part2=[T,F,T,T] (1.5), Part3="-2,5" (2.0) => 8.5 >= 8.0
      const att2 = await startOrResumeExamAttempt(db, {
        tenantId: tenant.id,
        userId: student.id,
        examId: exam.id,
        now: new Date("2026-12-01T09:20:00Z"),
      });

      const sub2Time = new Date("2026-12-01T09:25:00Z");
      const [concurrentA, concurrentB] = await Promise.all([
        submitExamAttempt(db, {
          tenantId: tenant.id,
          userId: student.id,
          attemptId: att2.id,
          answers: {
            part1: { "1": "A", "2": "C" },
            part2: { "1": [true, false, true, true] },
            part3: { "1": "-2,5" },
          },
          now: sub2Time,
        }),
        submitExamAttempt(db, {
          tenantId: tenant.id,
          userId: student.id,
          attemptId: att2.id,
          answers: {
            part1: { "1": "A", "2": "C" },
            part2: { "1": [true, false, true, true] },
            part3: { "1": "-2,5" },
          },
          now: sub2Time,
        }),
      ]);

      for (const res of [concurrentA, concurrentB]) {
        expect(res.attempt.status).toBe(AttemptStatus.GRADED);
        expect(res.attempt.autoScore).toBe(8.5);
        expect(res.attempt.totalScore).toBe(8.5);
        expect(res.attemptProgress).toEqual({
          attemptsUsed: 2,
          maxAttempts: 3,
          remainingAttempts: 1,
          latestOrBestScore: 8.5,
        });
        expect(res.reveal.canReveal).toBe(true);
        expect(res.reveal.reason).toBe("PASS_SCORE_MET");
        expect(res.answerKey).toEqual(sampleAnswerKey);
        expect(res.solutionPdfUrl).toContain("X-Amz-Signature");
        expect(res.solutionYoutubeEmbedUrl).toBe(
          "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0"
        );
      }
    });

    it("never overwrites answersJson when MCQ_LOCKED_UPLOADING_ESSAY or past mcqDeadlineAt + 30s, and enforces AFTER_ALL_GROUPS_CLOSE reveal gating", async () => {
      const tenant = await createTenant("submit-cross-shift");
      const tree = await seedCourseTree(tenant.id);
      const group2 = await createClassGroup(db, {
        tenantId: tenant.id,
        courseId: tree.course.id,
        name: "Ca 2 (Chiều)",
        autoApproveJoin: true,
      });

      const student1 = await createUser({ tenantId: tenant.id, fullName: "HS Ca 1" });
      await joinClassByCode(db, {
        tenantId: tenant.id,
        userId: student1.id,
        joinCode: tree.defaultClassGroup.joinCode,
      });

      const exam = await createExam(db, {
        tenantId: tenant.id,
        courseId: tree.course.id,
        lessonId: tree.lesson.id,
        title: "Đề kiểm tra 2 ca",
        mode: ExamMode.TIMED_EXAM,
        examPdfKey: `tenants/${tenant.id}/exams/2026/12/2ca.pdf`,
        solutionPdfKey: `tenants/${tenant.id}/solutions/2026/12/2ca-sol.pdf`,
        solutionRevealRule: SolutionRevealRule.AFTER_ALL_GROUPS_CLOSE,
        openAt: new Date("2026-12-01T09:00:00Z"),
        closeAt: new Date("2026-12-01T10:00:00Z"),
        durationMinutes: 60,
        essayUploadGraceMinutes: 5,
        maxAttempts: 1,
        questionsSchema: questionsWithPart4,
        answerKey: sampleAnswerKey,
        isPublished: true,
      });

      await upsertClassExamOverrides(db, {
        tenantId: tenant.id,
        examId: exam.id,
        overrides: [
          {
            classGroupId: group2.id,
            openAt: new Date("2026-12-01T13:00:00Z"),
            closeAt: new Date("2026-12-01T14:00:00Z"),
            isHidden: false,
          },
        ],
      });

      const started = await startOrResumeExamAttempt(db, {
        tenantId: tenant.id,
        userId: student1.id,
        examId: exam.id,
        now: new Date("2026-12-01T09:10:00Z"),
      });

      // Lock MCQ with Q1=A only (1.0)
      await lockExamAttemptMcq(db, {
        tenantId: tenant.id,
        userId: student1.id,
        attemptId: started.id,
        answers: { part1: { "1": "A" } },
        now: new Date("2026-12-01T10:00:00Z"),
      });

      // Submit at 10:02:00 with tampered MCQ answers -> must keep Q1=A only!
      // And Ca 2 closes at 14:00 + 5m grace = 14:05 -> reveal must be FALSE!
      const submitted = await submitExamAttempt(db, {
        tenantId: tenant.id,
        userId: student1.id,
        attemptId: started.id,
        answers: {
          part1: { "1": "A", "2": "C" },
          part2: { "1": [true, false, true, false] },
          part3: { "1": "-2.5" },
        },
        now: new Date("2026-12-01T10:02:00Z"),
      });

      expect(submitted.attempt.status).toBe(AttemptStatus.WAITING_ESSAY);
      expect(submitted.attempt.answers).toEqual({ part1: { "1": "A" } });
      expect(submitted.attempt.autoScore).toBe(1.0);
      expect(submitted.attempt.totalScore).toBeNull();
      expect(submitted.grading.hasPart4).toBe(true);
      expect(submitted.grading.maxEssayScore).toBe(5.0);
      expect(submitted.reveal.canReveal).toBe(false);
      expect(submitted.reveal.reason).toBe("BEFORE_CLOSE_WINDOW");
      expect(submitted.reveal.revealAt).toEqual(new Date("2026-12-01T14:05:00Z"));
      expect(submitted.answerKey).toBeNull();
      expect(submitted.solutionPdfUrl).toBeNull();

      // At 14:04:59 -> STILL hidden
      const beforeAllClose = await getStudentExamAttemptDetail(db, {
        tenantId: tenant.id,
        userId: student1.id,
        attemptId: started.id,
        now: new Date("2026-12-01T14:04:59Z"),
      });
      expect(beforeAllClose.kind).toBe("SUBMITTED");
      if (beforeAllClose.kind === "SUBMITTED") {
        expect(beforeAllClose.result.reveal.canReveal).toBe(false);
        expect(beforeAllClose.result.answerKey).toBeNull();
        expect(beforeAllClose.result.solutionPdfUrl).toBeNull();
      }

      // At 14:05:00 -> revealed!
      const afterAllClose = await getStudentExamAttemptDetail(db, {
        tenantId: tenant.id,
        userId: student1.id,
        attemptId: started.id,
        now: new Date("2026-12-01T14:05:00Z"),
      });
      expect(afterAllClose.kind).toBe("SUBMITTED");
      if (afterAllClose.kind === "SUBMITTED") {
        expect(afterAllClose.result.reveal.canReveal).toBe(true);
        expect(afterAllClose.result.reveal.reason).toBe("ALL_GROUPS_CLOSED");
        expect(afterAllClose.result.answerKey).toEqual(sampleAnswerKey);
        expect(afterAllClose.result.solutionPdfUrl).toContain("X-Amz-Signature");
      }
    });

    it("ignores late client answers on submitExamAttempt when IN_PROGRESS past mcqDeadlineAt + 30s", async () => {
      const tenant = await createTenant("submit-late-inprog");
      const student = await createUser({ tenantId: tenant.id });
      const exam = await createExam(db, {
        tenantId: tenant.id,
        title: "Đề nộp trễ quá 30s",
        mode: ExamMode.TIMED_EXAM,
        isPublicTrial: true,
        examPdfKey: `tenants/${tenant.id}/exams/2026/12/late-sub.pdf`,
        durationMinutes: 30,
        questionsSchema: questionsObjectiveOnly,
        answerKey: sampleAnswerKey,
        isPublished: true,
      });

      const started = await startOrResumeExamAttempt(db, {
        tenantId: tenant.id,
        userId: student.id,
        examId: exam.id,
        now: new Date("2026-12-01T09:00:00Z"),
      });

      await syncExamAttemptDraft(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: started.id,
        answers: { part1: { "1": "A" } }, // 2.5
        now: new Date("2026-12-01T09:15:00Z"),
      });

      // mcqDeadlineAt = 09:30:00; +31s = 09:30:31 -> late client answers ignored
      const submitted = await submitExamAttempt(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: started.id,
        answers: {
          part1: { "1": "A", "2": "C" },
          part2: { "1": [true, false, true, false] },
          part3: { "1": "-2.5" },
        },
        now: new Date("2026-12-01T09:30:31Z"),
      });

      expect(submitted.attempt.status).toBe(AttemptStatus.GRADED);
      expect(submitted.attempt.answers).toEqual({ part1: { "1": "A" } });
      expect(submitted.attempt.autoScore).toBe(2.5);
    });
  });

  describe("recordAttemptTabEvent (Review Focus #4: camera exemption, advisory lock & autoSubmitOnMaxTab)", () => {
    it("exempts MCQ_LOCKED_UPLOADING_ESSAY and <=90s camera window on Part IV, rejects >90s / extension attempts / spoofed future / non-Part-IV, and caps logs at 100", async () => {
      const tenant = await createTenant("tab-cam");
      const student = await createUser({ tenantId: tenant.id });

      const part4Exam = await createExam(db, {
        tenantId: tenant.id,
        title: "Đề tự luận anti-cheat",
        mode: ExamMode.TIMED_EXAM,
        isPublicTrial: true,
        examPdfKey: `tenants/${tenant.id}/exams/2026/12/tab-p4.pdf`,
        durationMinutes: 30,
        essayUploadGraceMinutes: 5,
        maxTabSwitches: 5,
        autoSubmitOnMaxTab: true,
        questionsSchema: questionsWithPart4,
        answerKey: sampleAnswerKey,
        isPublished: true,
      });

      const attempt = await startOrResumeExamAttempt(db, {
        tenantId: tenant.id,
        userId: student.id,
        examId: part4Exam.id,
        now: new Date("2026-12-01T09:00:00Z"),
      });

      // 1. CAMERA_EXEMPTION_START at 09:01:00 -> exempted=true, count=0
      const camStart = await recordAttemptTabEvent(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: attempt.id,
        eventType: "CAMERA_EXEMPTION_START",
        now: new Date("2026-12-01T09:01:00Z"),
      });
      expect(camStart).toEqual({
        tabSwitchCount: 0,
        maxTabSwitches: 5,
        autoSubmitted: false,
        exempted: true,
        attemptStatus: AttemptStatus.IN_PROGRESS,
      });

      // 2. Anti-abuse check in chronological order:
      // Client sends another CAMERA_EXEMPTION_START at 09:02:20 WITHOUT CAMERA_EXEMPTION_END;
      // at 09:02:30.000 (exact 90s from original start 09:01:00) -> still exempted=true,
      // at 09:02:30.001 (90_001ms from original unclosed start 09:01:00) -> REJECTED!
      await recordAttemptTabEvent(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: attempt.id,
        eventType: "CAMERA_EXEMPTION_START",
        now: new Date("2026-12-01T09:02:20Z"),
      });
      const within90s = await recordAttemptTabEvent(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: attempt.id,
        eventType: "VISIBILITY_HIDDEN",
        isCameraExemption: true,
        now: new Date("2026-12-01T09:02:30.000Z"),
      });
      expect(within90s.exempted).toBe(true);
      expect(within90s.tabSwitchCount).toBe(0);

      const extendedPast90s = await recordAttemptTabEvent(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: attempt.id,
        eventType: "VISIBILITY_HIDDEN",
        isCameraExemption: true,
        cameraExemptionStartedAt: new Date("2026-12-01T09:02:20Z"),
        now: new Date("2026-12-01T09:02:30.001Z"),
      });
      expect(extendedPast90s.exempted).toBe(false);
      expect(extendedPast90s.tabSwitchCount).toBe(1);

      // 3. CAMERA_EXEMPTION_END closes cleanly and allows a fresh 90s window
      const camStartFresh = await recordAttemptTabEvent(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: attempt.id,
        eventType: "CAMERA_EXEMPTION_START",
        now: new Date("2026-12-01T09:02:40Z"),
      });
      expect(camStartFresh.exempted).toBe(true);
      const camEndFresh = await recordAttemptTabEvent(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: attempt.id,
        eventType: "CAMERA_EXEMPTION_END",
        now: new Date("2026-12-01T09:02:50Z"),
      });
      expect(camEndFresh.exempted).toBe(true);
      expect(camEndFresh.tabSwitchCount).toBe(1);

      // 4. Spoofed future cameraExemptionStartedAt (> now + 5_000) -> NOT exempted, count=2
      const spoofedFuture = await recordAttemptTabEvent(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: attempt.id,
        eventType: "WINDOW_BLUR",
        isCameraExemption: true,
        cameraExemptionStartedAt: new Date("2026-12-01T09:03:20Z"),
        now: new Date("2026-12-01T09:03:00Z"),
      });
      expect(spoofedFuture.exempted).toBe(false);
      expect(spoofedFuture.tabSwitchCount).toBe(2);

      // 5. Missing cameraExemptionStartedAt with no unclosed server CAMERA_EXEMPTION_START -> NOT exempted, count=3
      const missingStart = await recordAttemptTabEvent(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: attempt.id,
        eventType: "VISIBILITY_HIDDEN",
        isCameraExemption: true,
        now: new Date("2026-12-01T09:03:10Z"),
      });
      expect(missingStart.exempted).toBe(false);
      expect(missingStart.tabSwitchCount).toBe(3);

      // 6. Paired concurrent blur + visibilitychange -> serialized via pg_advisory_xact_lock -> count reaches 5 (no lost increment)
      const [conc1, conc2] = await Promise.all([
        recordAttemptTabEvent(db, {
          tenantId: tenant.id,
          userId: student.id,
          attemptId: attempt.id,
          eventType: "WINDOW_BLUR",
          now: new Date("2026-12-01T09:04:00Z"),
        }),
        recordAttemptTabEvent(db, {
          tenantId: tenant.id,
          userId: student.id,
          attemptId: attempt.id,
          eventType: "VISIBILITY_HIDDEN",
          now: new Date("2026-12-01T09:04:00Z"),
        }),
      ]);
      expect(Math.max(conc1.tabSwitchCount, conc2.tabSwitchCount)).toBe(5);
      expect(conc1.autoSubmitted).toBe(false);
      expect(conc2.autoSubmitted).toBe(false);

      // 7. Transition to MCQ_LOCKED_UPLOADING_ESSAY -> VISIBILITY_HIDDEN WITHOUT camera flags is STILL exempted!
      await lockExamAttemptMcq(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: attempt.id,
        answers: { part1: { "1": "A" } },
        now: new Date("2026-12-01T09:30:00Z"),
      });
      const graceTab = await recordAttemptTabEvent(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: attempt.id,
        eventType: "VISIBILITY_HIDDEN",
        now: new Date("2026-12-01T09:32:00Z"),
      });
      expect(graceTab).toEqual({
        tabSwitchCount: 5,
        maxTabSwitches: 5,
        autoSubmitted: false,
        exempted: true,
        attemptStatus: AttemptStatus.MCQ_LOCKED_UPLOADING_ESSAY,
      });

      // 8. Objective-only TIMED_EXAM (non-Part-IV) -> camera exemption claim rejected + log cap at 100
      const objExam = await createExam(db, {
        tenantId: tenant.id,
        title: "Đề không tự luận + giới hạn log",
        mode: ExamMode.TIMED_EXAM,
        durationMinutes: 60,
        isPublicTrial: true,
        examPdfKey: `tenants/${tenant.id}/exams/2026/12/tab-obj.pdf`,
        maxTabSwitches: 50,
        autoSubmitOnMaxTab: false,
        questionsSchema: questionsObjectiveOnly,
        answerKey: sampleAnswerKey,
        isPublished: true,
      });
      const objAtt = await startOrResumeExamAttempt(db, {
        tenantId: tenant.id,
        userId: student.id,
        examId: objExam.id,
      });

      const nonPart4Cam = await recordAttemptTabEvent(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: objAtt.id,
        eventType: "VISIBILITY_HIDDEN",
        isCameraExemption: true,
        cameraExemptionStartedAt: new Date("2026-12-01T09:00:00Z"),
        now: new Date("2026-12-01T09:00:10Z"),
      });
      expect(nonPart4Cam.exempted).toBe(false);
      expect(nonPart4Cam.tabSwitchCount).toBe(1);

      for (let i = 0; i < 105; i++) {
        await recordAttemptTabEvent(db, {
          tenantId: tenant.id,
          userId: student.id,
          attemptId: objAtt.id,
          eventType: "WINDOW_BLUR",
          now: new Date(Date.UTC(2026, 11, 1, 9, 1, i)),
        });
      }
      const objRow = await db.examAttempt.findUniqueOrThrow({
        where: { id: objAtt.id },
        select: { tabSwitchCount: true, tabSwitchLogsJson: true },
      });
      expect(objRow.tabSwitchCount).toBe(106);
      expect(Array.isArray(objRow.tabSwitchLogsJson)).toBe(true);
      expect((objRow.tabSwitchLogsJson as unknown[]).length).toBe(MAX_TAB_SWITCH_LOGS);
    });

    it("auto-submits and grades from server draft when non-exempt tab switches exceed maxTabSwitches with autoSubmitOnMaxTab=true", async () => {
      const tenant = await createTenant("tab-autosubmit");
      const student = await createUser({ tenantId: tenant.id });

      const exam = await createExam(db, {
        tenantId: tenant.id,
        title: "Đề tự nộp khi chuyển tab",
        mode: ExamMode.TIMED_EXAM,
        isPublicTrial: true,
        examPdfKey: `tenants/${tenant.id}/exams/2026/12/tab-auto.pdf`,
        durationMinutes: 30,
        maxTabSwitches: 2,
        autoSubmitOnMaxTab: true,
        questionsSchema: questionsObjectiveOnly,
        answerKey: sampleAnswerKey,
        isPublished: true,
      });

      const attempt = await startOrResumeExamAttempt(db, {
        tenantId: tenant.id,
        userId: student.id,
        examId: exam.id,
        now: new Date("2026-12-01T09:00:00Z"),
      });

      await syncExamAttemptDraft(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: attempt.id,
        answers: { part1: { "1": "A", "2": "C" } }, // 5.0
        now: new Date("2026-12-01T09:02:00Z"),
      });

      const sw1 = await recordAttemptTabEvent(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: attempt.id,
        eventType: "VISIBILITY_HIDDEN",
        now: new Date("2026-12-01T09:03:00Z"),
      });
      expect(sw1.tabSwitchCount).toBe(1);
      expect(sw1.autoSubmitted).toBe(false);

      const sw2 = await recordAttemptTabEvent(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: attempt.id,
        eventType: "WINDOW_BLUR",
        now: new Date("2026-12-01T09:04:00Z"),
      });
      expect(sw2.tabSwitchCount).toBe(2);
      expect(sw2.autoSubmitted).toBe(false);

      // 3rd switch > maxTabSwitches (2) -> autoSubmitted=true!
      const sw3Time = new Date("2026-12-01T09:05:00Z");
      const sw3 = await recordAttemptTabEvent(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: attempt.id,
        eventType: "VISIBILITY_HIDDEN",
        now: sw3Time,
      });
      expect(sw3).toEqual({
        tabSwitchCount: 3,
        maxTabSwitches: 2,
        autoSubmitted: true,
        exempted: false,
        attemptStatus: AttemptStatus.GRADED,
      });

      const dbRow = await db.examAttempt.findUniqueOrThrow({
        where: { id: attempt.id },
      });
      expect(dbRow.autoScore).toBe(5.0);
      expect(dbRow.totalScore).toBe(5.0);
      expect(dbRow.submittedAt).toEqual(sw3Time);
      expect(dbRow.mcqLockedAt).toEqual(sw3Time);

      // Subsequent tab event on finalized attempt is a no-op
      const afterFinal = await recordAttemptTabEvent(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: attempt.id,
        eventType: "VISIBILITY_HIDDEN",
        now: new Date("2026-12-01T09:06:00Z"),
      });
      expect(afterFinal).toEqual({
        tabSwitchCount: 3,
        maxTabSwitches: 2,
        autoSubmitted: false,
        exempted: true,
        attemptStatus: AttemptStatus.GRADED,
      });
    });

    it("rejects client-only camera timestamps without server start and prevents orphaned >90s starts from poisoning fresh sessions", async () => {
      const tenant = await createTenant("tab-cam-hardening");
      const student = await createUser({ tenantId: tenant.id });

      const exam = await createExam(db, {
        tenantId: tenant.id,
        title: "Đề tự luận camera hardening",
        mode: ExamMode.TIMED_EXAM,
        isPublicTrial: true,
        examPdfKey: `tenants/${tenant.id}/exams/2026/12/tab-cam-harden.pdf`,
        durationMinutes: 30,
        essayUploadGraceMinutes: 5,
        maxTabSwitches: 5,
        autoSubmitOnMaxTab: true,
        questionsSchema: questionsWithPart4,
        answerKey: sampleAnswerKey,
        isPublished: true,
      });

      const attempt = await startOrResumeExamAttempt(db, {
        tenantId: tenant.id,
        userId: student.id,
        examId: exam.id,
        now: new Date("2026-12-01T09:00:00Z"),
      });

      // (a) Client supplies isCameraExemption + valid cameraExemptionStartedAt WITHOUT prior server CAMERA_EXEMPTION_START -> rejected
      const clientOnlyAttempt = await recordAttemptTabEvent(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: attempt.id,
        eventType: "VISIBILITY_HIDDEN",
        isCameraExemption: true,
        cameraExemptionStartedAt: new Date("2026-12-01T09:00:30Z"),
        now: new Date("2026-12-01T09:00:40Z"),
      });
      expect(clientOnlyAttempt.exempted).toBe(false);
      expect(clientOnlyAttempt.tabSwitchCount).toBe(1);

      // (b) Orphaned unclosed CAMERA_EXEMPTION_START (>90s ago, no CAMERA_EXEMPTION_END) must NOT poison a fresh CAMERA_EXEMPTION_START later
      await recordAttemptTabEvent(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: attempt.id,
        eventType: "CAMERA_EXEMPTION_START",
        now: new Date("2026-12-01T09:01:00Z"),
      });

      // >90s later (120s gap), student starts a brand-new camera upload session
      const freshStart = await recordAttemptTabEvent(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: attempt.id,
        eventType: "CAMERA_EXEMPTION_START",
        now: new Date("2026-12-01T09:03:00Z"),
      });
      expect(freshStart.exempted).toBe(true);

      const hiddenInFreshWindow = await recordAttemptTabEvent(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: attempt.id,
        eventType: "VISIBILITY_HIDDEN",
        isCameraExemption: true,
        cameraExemptionStartedAt: new Date("2026-12-01T09:03:00Z"),
        now: new Date("2026-12-01T09:03:25Z"),
      });
      expect(hiddenInFreshWindow.exempted).toBe(true);
      expect(hiddenInFreshWindow.tabSwitchCount).toBe(1);

      // Chained <=90s rolling start inside the fresh session still stays clamped to 09:03:00 and expires at 09:04:30.001
      await recordAttemptTabEvent(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: attempt.id,
        eventType: "CAMERA_EXEMPTION_START",
        now: new Date("2026-12-01T09:04:00Z"),
      });
      const expiredFreshChain = await recordAttemptTabEvent(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: attempt.id,
        eventType: "VISIBILITY_HIDDEN",
        isCameraExemption: true,
        cameraExemptionStartedAt: new Date("2026-12-01T09:04:00Z"),
        now: new Date("2026-12-01T09:04:30.001Z"),
      });
      expect(expiredFreshChain.exempted).toBe(false);
      expect(expiredFreshChain.tabSwitchCount).toBe(2);
    });
  });

  describe("listStudentExamAttempts & getStudentExamAttemptDetail", () => {
    it("finalizes expired orphans first, returns safe list metadata, and returns ACTIVE vs SUBMITTED details", async () => {
      const tenant = await createTenant("list-detail");
      const student = await createUser({ tenantId: tenant.id });

      const exam = await createExam(db, {
        tenantId: tenant.id,
        title: "Đề lịch sử làm bài",
        mode: ExamMode.TIMED_EXAM,
        isPublicTrial: true,
        examPdfKey: `tenants/${tenant.id}/exams/2026/12/list.pdf`,
        solutionPdfKey: `tenants/${tenant.id}/solutions/2026/12/list-sol.pdf`,
        solutionRevealRule: SolutionRevealRule.IMMEDIATELY,
        durationMinutes: 20,
        maxAttempts: 3,
        maxTabSwitches: 4,
        autoSubmitOnMaxTab: true,
        questionsSchema: questionsObjectiveOnly,
        answerKey: sampleAnswerKey,
        isPublished: true,
      });

      const att1 = await startOrResumeExamAttempt(db, {
        tenantId: tenant.id,
        userId: student.id,
        examId: exam.id,
        now: new Date("2026-12-01T09:00:00Z"),
      });
      await syncExamAttemptDraft(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: att1.id,
        answers: { part1: { "1": "A" } },
        now: new Date("2026-12-01T09:10:00Z"),
      });

      // Before orphan expiry -> detail returns ACTIVE
      const activeDetail = await getStudentExamAttemptDetail(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: att1.id,
        now: new Date("2026-12-01T09:15:00Z"),
      });
      expect(activeDetail.kind).toBe("ACTIVE");
      if (activeDetail.kind === "ACTIVE") {
        expect(activeDetail.session.id).toBe(att1.id);
        expect(activeDetail.session.answers).toEqual({ part1: { "1": "A" } });
      }

      // Past orphan expiry (09:20 + 60s = 09:21:00) -> listStudentExamAttempts finalizes orphan first!
      const listAfterOrphan = await listStudentExamAttempts(db, {
        tenantId: tenant.id,
        userId: student.id,
        examId: exam.id,
        now: new Date("2026-12-01T09:22:00Z"),
      });

      expect(listAfterOrphan.examId).toBe(exam.id);
      expect(listAfterOrphan.maxAttempts).toBe(3);
      expect(listAfterOrphan.mode).toBe(ExamMode.TIMED_EXAM);
      expect(listAfterOrphan.durationMinutes).toBe(20);
      expect(listAfterOrphan.maxTabSwitches).toBe(4);
      expect(listAfterOrphan.autoSubmitOnMaxTab).toBe(true);
      expect(listAfterOrphan.solutionRevealRule).toBe(SolutionRevealRule.IMMEDIATELY);
      expect(listAfterOrphan.hasPart4).toBe(false);
      expect(listAfterOrphan.attemptsUsed).toBe(1);
      expect(listAfterOrphan.remainingAttempts).toBe(2);
      expect(listAfterOrphan.activeAttempt).toBeNull();
      expect(listAfterOrphan.attempts).toHaveLength(1);
      expect(listAfterOrphan.attempts[0]?.status).toBe(AttemptStatus.GRADED);
      expect(listAfterOrphan.attempts[0]?.autoScore).toBe(2.5);
      // Never leak answerKeyJson or solutionPdfKey
      expect(JSON.stringify(listAfterOrphan)).not.toContain("list-sol.pdf");
      expect(JSON.stringify(listAfterOrphan)).not.toContain("-2,5");

      // Start attempt 2 -> activeAttempt populated
      const att2 = await startOrResumeExamAttempt(db, {
        tenantId: tenant.id,
        userId: student.id,
        examId: exam.id,
        now: new Date("2026-12-01T09:25:00Z"),
      });

      const listWithActive = await listStudentExamAttempts(db, {
        tenantId: tenant.id,
        userId: student.id,
        examId: exam.id,
        now: new Date("2026-12-01T09:26:00Z"),
      });
      expect(listWithActive.attemptsUsed).toBe(1);
      expect(listWithActive.remainingAttempts).toBe(2);
      expect(listWithActive.activeAttempt?.id).toBe(att2.id);
      expect(listWithActive.attempts).toHaveLength(2);

      // Detail on submitted att1 -> SUBMITTED with revealed solution (IMMEDIATELY + attemptsUsed >= 1)
      const submittedDetail = await getStudentExamAttemptDetail(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: att1.id,
        now: new Date("2026-12-01T09:26:00Z"),
      });
      expect(submittedDetail.kind).toBe("SUBMITTED");
      if (submittedDetail.kind === "SUBMITTED") {
        expect(submittedDetail.result.attempt.id).toBe(att1.id);
        expect(submittedDetail.result.reveal.canReveal).toBe(true);
        expect(submittedDetail.result.answerKey).toEqual(sampleAnswerKey);
        expect(submittedDetail.result.solutionPdfUrl).toContain("X-Amz-Signature");
      }
    });

    it("isolates lock, submit, tab events, list, and detail across tenants and students", async () => {
      const tenantA = await createTenant("t2-iso-a");
      const tenantB = await createTenant("t2-iso-b");

      const studentA1 = await createUser({ tenantId: tenantA.id });
      const studentA2 = await createUser({ tenantId: tenantA.id });
      const studentB = await createUser({ tenantId: tenantB.id });

      const examA = await createExam(db, {
        tenantId: tenantA.id,
        title: "Đề cô lập Task 2",
        mode: ExamMode.PRACTICE,
        isPublicTrial: true,
        examPdfKey: `tenants/${tenantA.id}/exams/2026/12/t2-iso.pdf`,
        questionsSchema: questionsWithPart4,
        answerKey: sampleAnswerKey,
        isPublished: true,
      });

      const attA1 = await startOrResumeExamAttempt(db, {
        tenantId: tenantA.id,
        userId: studentA1.id,
        examId: examA.id,
      });

      // Same-tenant other student & cross-tenant student get 404 on attemptId endpoints
      for (const actor of [
        { tenantId: tenantA.id, userId: studentA2.id },
        { tenantId: tenantB.id, userId: studentB.id },
      ]) {
        await expectError(
          lockExamAttemptMcq(db, { ...actor, attemptId: attA1.id }),
          ExamNotFoundError,
          404
        );
        await expectError(
          submitExamAttempt(db, { ...actor, attemptId: attA1.id }),
          ExamNotFoundError,
          404
        );
        await expectError(
          recordAttemptTabEvent(db, {
            ...actor,
            attemptId: attA1.id,
            eventType: "VISIBILITY_HIDDEN",
          }),
          ExamNotFoundError,
          404
        );
        await expectError(
          getStudentExamAttemptDetail(db, { ...actor, attemptId: attA1.id }),
          ExamNotFoundError,
          404
        );
      }

      // Cross-tenant listStudentExamAttempts -> 404
      await expectError(
        listStudentExamAttempts(db, {
          tenantId: tenantB.id,
          userId: studentB.id,
          examId: examA.id,
        }),
        ExamNotFoundError,
        404
      );
    });

    it("tracks answersUpdatedAt independently from updatedAt across draft sync, essay photo upload, non-auto-submit tab-event, early lock-mcq, and submit", async () => {
      const tenant = await createTenant("answers-ts");
      const student = await createUser({ tenantId: tenant.id });

      const exam = await createExam(db, {
        tenantId: tenant.id,
        title: "Đề kiểm tra answersUpdatedAt",
        mode: ExamMode.TIMED_EXAM,
        durationMinutes: 60,
        essayUploadGraceMinutes: 10,
        isPublicTrial: true,
        examPdfKey: `tenants/${tenant.id}/exams/2026/12/ans-ts.pdf`,
        maxTabSwitches: 3,
        autoSubmitOnMaxTab: true,
        questionsSchema: questionsWithPart4,
        answerKey: sampleAnswerKey,
        isPublished: true,
      });

      const startAt = new Date("2026-12-01T09:00:00Z");
      const session = await startOrResumeExamAttempt(db, {
        tenantId: tenant.id,
        userId: student.id,
        examId: exam.id,
        now: startAt,
      });
      expect(session.answersUpdatedAt).toEqual(startAt);

      const draftAt = new Date("2026-12-01T09:01:00Z");
      const draftResult = await syncExamAttemptDraft(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: session.id,
        answers: { part1: { "1": "B" } },
        now: draftAt,
      });
      expect(draftResult.answersUpdatedAt).toEqual(draftAt);

      // Essay photo upload bumps updatedAt (via @updatedAt) but MUST NOT advance answersUpdatedAt
      const { updateStudentAttemptEssayPhotos } = await import(
        "@/modules/exams/essay-grading"
      );
      await updateStudentAttemptEssayPhotos(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: session.id,
        photoKeys: [`tenants/${tenant.id}/essays/2026/12/page1.webp`],
        now: new Date("2026-12-01T09:02:00Z"),
      });

      // Non-auto-submit tab-event with optional answers MUST NOT write answersJson or bump answersUpdatedAt
      const tabRes = await recordAttemptTabEvent(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: session.id,
        eventType: "VISIBILITY_HIDDEN",
        answers: { part1: { "1": "A" } },
        now: new Date("2026-12-01T09:03:00Z"),
      });
      expect(tabRes.autoSubmitted).toBe(false);
      expect(tabRes.tabSwitchCount).toBe(1);

      const resumedAfterEssayAndTab = await startOrResumeExamAttempt(db, {
        tenantId: tenant.id,
        userId: student.id,
        examId: exam.id,
        now: new Date("2026-12-01T09:04:00Z"),
      });
      expect(resumedAfterEssayAndTab.answersUpdatedAt).toEqual(draftAt);
      expect(resumedAfterEssayAndTab.answers).toEqual({ part1: { "1": "B" } });

      // Early manual lock-mcq before mcqDeadlineAt updates answersUpdatedAt and enters Phase 2
      const lockAt = new Date("2026-12-01T09:05:00Z");
      const locked = await lockExamAttemptMcq(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: session.id,
        answers: { part1: { "1": "A" }, part3: { "1": "-2.5" } },
        now: lockAt,
      });
      expect(locked.status).toBe(AttemptStatus.MCQ_LOCKED_UPLOADING_ESSAY);
      expect(locked.answersUpdatedAt).toEqual(lockAt);
      expect(locked.autoScore).toBe(2);
    });

    it("exempts PRACTICE mode from tab-switch penalties & auto-submit while preserving 404 isolation", async () => {
      const tenant = await createTenant("practice-tab");
      const student = await createUser({ tenantId: tenant.id });
      const peer = await createUser({ tenantId: tenant.id });

      const practiceExam = await createExam(db, {
        tenantId: tenant.id,
        title: "Đề luyện tập không chống gian lận",
        mode: ExamMode.PRACTICE,
        isPublicTrial: true,
        examPdfKey: `tenants/${tenant.id}/exams/2026/12/prac-tab.pdf`,
        maxTabSwitches: 1,
        autoSubmitOnMaxTab: true,
        questionsSchema: questionsObjectiveOnly,
        answerKey: sampleAnswerKey,
        isPublished: true,
      });

      const attempt = await startOrResumeExamAttempt(db, {
        tenantId: tenant.id,
        userId: student.id,
        examId: practiceExam.id,
      });

      for (let i = 0; i < 3; i++) {
        const res = await recordAttemptTabEvent(db, {
          tenantId: tenant.id,
          userId: student.id,
          attemptId: attempt.id,
          eventType: "VISIBILITY_HIDDEN",
          now: new Date(Date.UTC(2026, 11, 1, 10, i)),
        });
        expect(res).toEqual({
          tabSwitchCount: 0,
          maxTabSwitches: 1,
          autoSubmitted: false,
          exempted: true,
          attemptStatus: AttemptStatus.IN_PROGRESS,
        });
      }

      const dbRow = await db.examAttempt.findUniqueOrThrow({
        where: { id: attempt.id },
        select: { status: true, tabSwitchCount: true },
      });
      expect(dbRow.status).toBe(AttemptStatus.IN_PROGRESS);
      expect(dbRow.tabSwitchCount).toBe(0);

      await expectError(
        recordAttemptTabEvent(db, {
          tenantId: tenant.id,
          userId: peer.id,
          attemptId: attempt.id,
          eventType: "WINDOW_BLUR",
        }),
        ExamNotFoundError,
        404
      );
    });

    it("flushes and grades passed answers in recordAttemptTabEvent when autoSubmitOnMaxTab triggers", async () => {
      const tenant = await createTenant("tab-flush-autosubmit");
      const student = await createUser({ tenantId: tenant.id });

      const exam = await createExam(db, {
        tenantId: tenant.id,
        title: "Đề tự nộp kèm đáp án nháp cuối",
        mode: ExamMode.TIMED_EXAM,
        durationMinutes: 45,
        isPublicTrial: true,
        examPdfKey: `tenants/${tenant.id}/exams/2026/12/tab-flush.pdf`,
        maxTabSwitches: 1,
        autoSubmitOnMaxTab: true,
        questionsSchema: questionsObjectiveOnly,
        answerKey: sampleAnswerKey,
        isPublished: true,
      });

      const attempt = await startOrResumeExamAttempt(db, {
        tenantId: tenant.id,
        userId: student.id,
        examId: exam.id,
        now: new Date("2026-12-01T09:00:00Z"),
      });

      // Switch 1 (<= maxTabSwitches=1): must NOT persist passed answers
      const first = await recordAttemptTabEvent(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: attempt.id,
        eventType: "VISIBILITY_HIDDEN",
        answers: { part1: { "1": "B" } },
        now: new Date("2026-12-01T09:01:00Z"),
      });
      expect(first.autoSubmitted).toBe(false);
      const midRow = await db.examAttempt.findUniqueOrThrow({
        where: { id: attempt.id },
        select: { answersJson: true },
      });
      expect(midRow.answersJson).toEqual({});

      // Switch 2 (> maxTabSwitches=1): auto-submits AND flushes latest <45s answers
      const autoSubAt = new Date("2026-12-01T09:02:00Z");
      const second = await recordAttemptTabEvent(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: attempt.id,
        eventType: "WINDOW_BLUR",
        answers: { part1: { "1": "A" }, part3: { "1": "-2.5" } },
        now: autoSubAt,
      });
      expect(second.autoSubmitted).toBe(true);
      expect(second.attemptStatus).toBe(AttemptStatus.GRADED);

      const finalRow = await db.examAttempt.findUniqueOrThrow({
        where: { id: attempt.id },
        select: { autoScore: true, totalScore: true, answersJson: true, answersUpdatedAt: true },
      });
      expect(finalRow.autoScore).toBe(4.5);
      expect(finalRow.totalScore).toBe(4.5);
      expect(finalRow.answersJson).toEqual({
        part1: { "1": "A" },
        part3: { "1": "-2.5" },
      });
      expect(finalRow.answersUpdatedAt).toEqual(autoSubAt);
    });

    it("auto-finalizes 1-phase and auto-locks 2-phase attempts in listStudentExamAttempts between +30s and +60s past mcqDeadlineAt", async () => {
      const tenant = await createTenant("list-30s-60s");
      const student = await createUser({ tenantId: tenant.id });

      const onePhaseExam = await createExam(db, {
        tenantId: tenant.id,
        title: "Đề 1 pha +35s",
        mode: ExamMode.TIMED_EXAM,
        isPublicTrial: true,
        examPdfKey: `tenants/${tenant.id}/exams/2026/12/1p-35s.pdf`,
        durationMinutes: 20,
        questionsSchema: questionsObjectiveOnly,
        answerKey: sampleAnswerKey,
        isPublished: true,
      });

      const twoPhaseExam = await createExam(db, {
        tenantId: tenant.id,
        title: "Đề 2 pha +35s",
        mode: ExamMode.TIMED_EXAM,
        isPublicTrial: true,
        examPdfKey: `tenants/${tenant.id}/exams/2026/12/2p-35s.pdf`,
        durationMinutes: 20,
        essayUploadGraceMinutes: 5,
        questionsSchema: questionsWithPart4,
        answerKey: sampleAnswerKey,
        isPublished: true,
      });

      const att1 = await startOrResumeExamAttempt(db, {
        tenantId: tenant.id,
        userId: student.id,
        examId: onePhaseExam.id,
        now: new Date("2026-12-01T09:00:00Z"),
      });
      await syncExamAttemptDraft(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: att1.id,
        answers: { part1: { "1": "A" } }, // 2.5
        now: new Date("2026-12-01T09:10:00Z"),
      });

      // +35s past mcqDeadlineAt (09:20:35) -> 1-phase auto-finalized!
      const onePhaseList = await listStudentExamAttempts(db, {
        tenantId: tenant.id,
        userId: student.id,
        examId: onePhaseExam.id,
        now: new Date("2026-12-01T09:20:35Z"),
      });
      expect(onePhaseList.activeAttempt).toBeNull();
      expect(onePhaseList.attemptsUsed).toBe(1);
      expect(onePhaseList.attempts[0]?.status).toBe(AttemptStatus.GRADED);
      expect(onePhaseList.attempts[0]?.autoScore).toBe(2.5);

      const att2 = await startOrResumeExamAttempt(db, {
        tenantId: tenant.id,
        userId: student.id,
        examId: twoPhaseExam.id,
        now: new Date("2026-12-01T09:00:00Z"),
      });
      await syncExamAttemptDraft(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: att2.id,
        answers: { part1: { "1": "A" } }, // 1.0
        now: new Date("2026-12-01T09:10:00Z"),
      });

      // +35s past mcqDeadlineAt (09:20:35) -> 2-phase auto-transitions to MCQ_LOCKED_UPLOADING_ESSAY!
      const twoPhaseList = await listStudentExamAttempts(db, {
        tenantId: tenant.id,
        userId: student.id,
        examId: twoPhaseExam.id,
        now: new Date("2026-12-01T09:20:35Z"),
      });
      expect(twoPhaseList.activeAttempt?.status).toBe(
        AttemptStatus.MCQ_LOCKED_UPLOADING_ESSAY
      );
      expect(twoPhaseList.activeAttempt?.autoScore).toBe(1.0);
    });

    it("allows resuming an open attempt if monthly tuition grace expires mid-exam, then blocks starting new attempts", async () => {
      const tenant = await createTenant("mid-exam-paywall");
      const tree = await seedCourseTree(tenant.id);
      const student = await createUser({ tenantId: tenant.id });
      await joinClassByCode(db, {
        tenantId: tenant.id,
        userId: student.id,
        joinCode: tree.defaultClassGroup.joinCode,
      });

      await db.classGroup.update({
        where: { id: tree.defaultClassGroup.id },
        data: { billingMode: BillingMode.MONTHLY, tuitionAmount: 500_000 },
      });

      // Settled prior cycle + unsettled current cycle whose grace ends at 2026-12-01T09:15:00Z
      const pastCycle = await db.billingCycle.create({
        data: {
          classGroupId: tree.defaultClassGroup.id,
          title: "Kỳ T11",
          periodMonth: "2026-11",
          amount: 500_000,
          dueDate: new Date("2026-11-10T00:00:00Z"),
          graceDays: 5,
        },
      });
      await db.tuitionInvoice.create({
        data: {
          tenantId: tenant.id,
          userId: student.id,
          classGroupId: tree.defaultClassGroup.id,
          billingCycleId: pastCycle.id,
          transferCode: `WDH-${tenant.id.slice(-6)}-1`,
          amount: 500_000,
          status: InvoiceStatus.APPROVED,
        },
      });
      const currentCycle = await db.billingCycle.create({
        data: {
          classGroupId: tree.defaultClassGroup.id,
          title: "Kỳ T12",
          periodMonth: "2026-12",
          amount: 500_000,
          dueDate: new Date("2026-11-26T09:15:00Z"),
          graceDays: 5,
        },
      });
      await db.tuitionInvoice.create({
        data: {
          tenantId: tenant.id,
          userId: student.id,
          classGroupId: tree.defaultClassGroup.id,
          billingCycleId: currentCycle.id,
          transferCode: `WDH-${tenant.id.slice(-6)}-2`,
          amount: 500_000,
          status: InvoiceStatus.UNPAID,
        },
      });

      const exam = await createExam(db, {
        tenantId: tenant.id,
        courseId: tree.course.id,
        lessonId: tree.lesson.id,
        title: "Đề giữa kỳ học phí",
        mode: ExamMode.TIMED_EXAM,
        examPdfKey: `tenants/${tenant.id}/exams/2026/12/paywall-mid.pdf`,
        durationMinutes: 60,
        maxAttempts: 3,
        questionsSchema: questionsObjectiveOnly,
        answerKey: sampleAnswerKey,
        isPublished: true,
      });

      // Start within grace (09:00 < 09:15)
      const started = await startOrResumeExamAttempt(db, {
        tenantId: tenant.id,
        userId: student.id,
        examId: exam.id,
        now: new Date("2026-12-01T09:00:00Z"),
      });

      // Grace expires at 09:15 -> resuming open attempt at 09:20 still succeeds!
      const resumedAfterExpiry = await startOrResumeExamAttempt(db, {
        tenantId: tenant.id,
        userId: student.id,
        examId: exam.id,
        now: new Date("2026-12-01T09:20:00Z"),
      });
      expect(resumedAfterExpiry.id).toBe(started.id);
      expect(resumedAfterExpiry.isResumed).toBe(true);

      // Submit attempt -> starting a 2nd attempt after paywall expiry must be blocked (403)
      await submitExamAttempt(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: started.id,
        answers: { part1: { "1": "A" } },
        now: new Date("2026-12-01T09:25:00Z"),
      });

      await expectError(
        startOrResumeExamAttempt(db, {
          tenantId: tenant.id,
          userId: student.id,
          examId: exam.id,
          now: new Date("2026-12-01T09:26:00Z"),
        }),
        TuitionPaymentRequiredError,
        403
      );
    });

    it("gates submitted attempt reveal by durationMinutes + grace when hardCutoffAtClose=false", async () => {
      const tenant = await createTenant("no-hard-cutoff-reveal");
      const student = await createUser({ tenantId: tenant.id });

      const exam = await createExam(db, {
        tenantId: tenant.id,
        title: "Đề không cắt cứng",
        mode: ExamMode.TIMED_EXAM,
        isPublicTrial: true,
        examPdfKey: `tenants/${tenant.id}/exams/2026/12/nhc.pdf`,
        solutionPdfKey: `tenants/${tenant.id}/solutions/2026/12/nhc-sol.pdf`,
        solutionRevealRule: SolutionRevealRule.AFTER_ALL_GROUPS_CLOSE,
        openAt: new Date("2026-12-01T08:00:00Z"),
        closeAt: new Date("2026-12-01T10:00:00Z"),
        durationMinutes: 60,
        hardCutoffAtClose: false,
        essayUploadGraceMinutes: 5,
        questionsSchema: questionsWithPart4,
        answerKey: sampleAnswerKey,
        isPublished: true,
      });

      const att = await startOrResumeExamAttempt(db, {
        tenantId: tenant.id,
        userId: student.id,
        examId: exam.id,
        now: new Date("2026-12-01T09:00:00Z"),
      });
      await submitExamAttempt(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: att.id,
        answers: { part1: { "1": "A" } },
        now: new Date("2026-12-01T09:20:00Z"),
      });

      // At 10:06:00 (after closeAt + 5m grace, but BEFORE 10:00 + 60m + 5m = 11:05) -> locked
      const lockedDetail = await getStudentExamAttemptDetail(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: att.id,
        now: new Date("2026-12-01T10:06:00Z"),
      });
      expect(lockedDetail.kind).toBe("SUBMITTED");
      if (lockedDetail.kind === "SUBMITTED") {
        expect(lockedDetail.result.reveal.canReveal).toBe(false);
        expect(lockedDetail.result.reveal.revealAt).toEqual(
          new Date("2026-12-01T11:05:00Z")
        );
        expect(lockedDetail.result.answerKey).toBeNull();
        expect(lockedDetail.result.solutionPdfUrl).toBeNull();
      }

      // At 11:05:00 -> revealed
      const unlockedDetail = await getStudentExamAttemptDetail(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: att.id,
        now: new Date("2026-12-01T11:05:00Z"),
      });
      expect(unlockedDetail.kind).toBe("SUBMITTED");
      if (unlockedDetail.kind === "SUBMITTED") {
        expect(unlockedDetail.result.reveal.canReveal).toBe(true);
        expect(unlockedDetail.result.answerKey).toEqual(sampleAnswerKey);
        expect(unlockedDetail.result.solutionPdfUrl).toContain("X-Amz-Signature");
      }
    });
  });
});
