import { afterEach, describe, expect, it } from "vitest";
import {
  AttemptStatus,
  EnrollmentStatus,
  ExamMode,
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
  ORPHAN_FINALIZE_GRACE_MS,
  computeAttemptDeadlines,
  finalizeExpiredOrphanAttempts,
  startOrResumeExamAttempt,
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

  afterEach(async () => {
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
    it("exports exact server grace constants and ExamConflictError (409 ATTEMPT_CONFLICT)", async () => {
      expect(AUTO_SUBMIT_SERVER_GRACE_MS).toBe(30_000);
      expect(ORPHAN_FINALIZE_GRACE_MS).toBe(60_000);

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
});
