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
import { joinClassByCode } from "@/modules/courses/roster";
import { createClassGroup, createCourse } from "@/modules/courses/service";
import {
  getStudentExamAttemptDetail,
  listStudentExamAttempts,
  lockExamAttemptMcq,
  startOrResumeExamAttempt,
  submitExamAttempt,
  syncExamAttemptDraft,
} from "@/modules/exams/attempts";
import {
  ExamAccessError,
  ExamConflictError,
  ExamNotFoundError,
  ExamValidationError,
} from "@/modules/exams/errors";
import {
  MAX_ESSAY_PHOTOS,
  MAX_TEACHER_COMMENT_LENGTH,
  getStudentAttemptEssayPhotoUrls,
  getTeacherSubmissionDetail,
  gradeTeacherEssaySubmission,
  listTeacherExamSubmissions,
  normalizeEssayPhotoKeysFromDb,
  normalizeEssayScoresFromDb,
  signEssayPhotoUrlsForTenant,
  updateStudentAttemptEssayPhotos,
} from "@/modules/exams/essay-grading";
import type {
  ExamAnswerKey,
  ExamQuestionsSchema,
} from "@/modules/exams/schema";
import {
  createExam,
  getTeacherExamDetail,
  listTeacherExams,
  upsertClassExamOverrides,
  validateExamR2Key,
} from "@/modules/exams/service";
import { PUT as studentAttemptEssaysPut } from "@/app/api/student/attempts/[attemptId]/essays/route";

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

describe("Part IV essay photo R2 management & student API (Task 1)", () => {
  const createdTenantIds: string[] = [];
  const createdUserIds: string[] = [];
  const originalEnv = { ...process.env };

  function uniqueSlug(prefix: string) {
    return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  }

  function setTestR2Env() {
    process.env.APP_URL = "https://webchambai.vn";
    process.env.BASE_DOMAIN = "webchambai.vn";
    process.env.SESSION_SECRET =
      "test-session-secret-that-is-longer-than-32-characters";
    process.env.R2_ACCOUNT_ID = "test-account-id";
    process.env.R2_ACCESS_KEY_ID = "test-access-key-id";
    process.env.R2_SECRET_ACCESS_KEY = "test-secret-access-key";
    process.env.R2_BUCKET_NAME = "webchambai-private";
  }

  function clearTestR2Env() {
    delete process.env.R2_ACCOUNT_ID;
    delete process.env.R2_ACCESS_KEY_ID;
    delete process.env.R2_SECRET_ACCESS_KEY;
    delete process.env.R2_BUCKET_NAME;
  }

  async function createTenant(prefix = "essay-t") {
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
    schoolGrade?: string;
    isActive?: boolean;
  }) {
    const rand = String(Math.floor(10000000 + Math.random() * 89999999));
    const user = await db.user.create({
      data: {
        tenantId: input.tenantId,
        role: input.role ?? UserRole.STUDENT,
        phone: `09${rand}`,
        fullName: input.fullName ?? "Học sinh Tự luận",
        schoolGrade: input.schoolGrade ?? null,
        isActive: input.isActive ?? true,
      },
    });
    createdUserIds.push(user.id);
    return user;
  }

  async function createUserWithSession(input: {
    tenantId: string;
    tenantSlug: string;
    role: UserRole;
    fullName?: string;
  }) {
    const user = await createUser({
      tenantId: input.tenantId,
      role: input.role,
      fullName: input.fullName,
    });
    const session = await createSession(db, {
      userId: user.id,
      tenantId: input.tenantId,
      role: input.role,
    });
    const cookieHeader = `${getTenantSessionCookieName(input.tenantSlug)}=${session.rawToken}`;
    return { user, cookieHeader };
  }

  function makeTenantPutRequest(
    slug: string,
    attemptId: string,
    options?: {
      cookieHeader?: string;
      jsonBody?: unknown;
      rawBody?: BodyInit;
    }
  ): Request {
    const host = `${slug}.webchambai.vn`;
    const headers = new Headers({ host });
    if (options?.cookieHeader) {
      headers.set("cookie", options.cookieHeader);
    }
    let body: BodyInit | undefined = options?.rawBody;
    if (options?.jsonBody !== undefined) {
      headers.set("content-type", "application/json");
      body = JSON.stringify(options.jsonBody);
    }
    return new Request(`https://${host}/api/student/attempts/${attemptId}/essays`, {
      method: "PUT",
      headers,
      body,
    });
  }

  const questionsWithPart4: ExamQuestionsSchema = {
    part1: [
      { questionNumber: 1, maxScore: 1.0 },
      { questionNumber: 2, maxScore: 1.0 },
    ],
    part2: [{ questionNumber: 1, maxScore: 2.0 }],
    part3: [{ questionNumber: 1, maxScore: 1.0 }],
    part4: [
      { questionNumber: 1, maxScore: 3.0, title: "Bài hình học" },
      { questionNumber: 2, maxScore: 2.0, title: "Bài đại số" },
    ],
  };

  const questionsObjectiveOnly: ExamQuestionsSchema = {
    part1: [
      { questionNumber: 1, maxScore: 5.0 },
      { questionNumber: 2, maxScore: 5.0 },
    ],
    part2: [],
    part3: [],
    part4: [],
  };

  const sampleAnswerKey: ExamAnswerKey = {
    part1: { "1": "A", "2": "B" },
    part2: { "1": [true, false, true, false] },
    part3: { "1": ["42"] },
  };

  const objectiveOnlyAnswerKey: ExamAnswerKey = {
    part1: { "1": "A", "2": "B" },
    part2: {},
    part3: {},
  };

  beforeEach(() => {
    setTestR2Env();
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

  describe("DB normalizers, validateExamR2Key widening & R2 signing helper", () => {
    it("exports MAX_ESSAY_PHOTOS = 10 and safely normalizes essay photo keys and scores", () => {
      expect(MAX_ESSAY_PHOTOS).toBe(10);

      expect(normalizeEssayPhotoKeysFromDb(null)).toEqual([]);
      expect(normalizeEssayPhotoKeysFromDb(undefined)).toEqual([]);
      expect(normalizeEssayPhotoKeysFromDb("not-an-array")).toEqual([]);
      expect(
        normalizeEssayPhotoKeysFromDb([
          "tenants/t1/essays/2026/12/a.jpg",
          "",
          "   ",
          123,
          null,
          { key: "x" },
          "tenants/t1/essays/2026/12/b.png",
        ])
      ).toEqual([
        "tenants/t1/essays/2026/12/a.jpg",
        "tenants/t1/essays/2026/12/b.png",
      ]);

      expect(normalizeEssayScoresFromDb(null)).toBeNull();
      expect(normalizeEssayScoresFromDb(undefined)).toBeNull();
      expect(normalizeEssayScoresFromDb([1, 2])).toBeNull();
      expect(normalizeEssayScoresFromDb({})).toBeNull();
      expect(
        normalizeEssayScoresFromDb({
          "1": Number.NaN,
          "2": Number.POSITIVE_INFINITY,
          "3": "2.5",
          "4": null,
        })
      ).toBeNull();
      expect(
        normalizeEssayScoresFromDb({
          "1": 2.5,
          "2": 0,
          "3": "bad",
          "4": Number.POSITIVE_INFINITY,
          "": 1,
        })
      ).toEqual({ "1": 2.5, "2": 0 });
    });

    it("widens validateExamR2Key to accept essays folder while rejecting cross-tenant and wrong folders", () => {
      expect(
        validateExamR2Key("tenantA", "tenants/tenantA/essays/2026/12/p1.jpg", "essays")
      ).toBe("tenants/tenantA/essays/2026/12/p1.jpg");

      expect(() =>
        validateExamR2Key("tenantA", "tenants/tenantB/essays/2026/12/p1.jpg", "essays")
      ).toThrowError(ExamAccessError);

      expect(() =>
        validateExamR2Key("tenantA", "tenants/tenantA/exams/2026/12/p1.pdf", "essays")
      ).toThrowError(ExamValidationError);
    });

    it("short-circuits signEssayPhotoUrlsForTenant on empty array without R2 env vars and signs non-empty keys", async () => {
      clearTestR2Env();
      await expect(signEssayPhotoUrlsForTenant("tenantA", [])).resolves.toEqual([]);

      setTestR2Env();
      const signed = await signEssayPhotoUrlsForTenant(
        "tenantA",
        [
          "tenants/tenantA/essays/2026/12/1.jpg",
          "tenants/tenantA/essays/2026/12/2.webp",
        ],
        600
      );
      expect(signed).toHaveLength(2);
      expect(signed[0]?.key).toBe("tenants/tenantA/essays/2026/12/1.jpg");
      expect(signed[0]?.url).toContain("X-Amz-Signature");
      expect(signed[0]?.url).toContain("X-Amz-Expires=600");
      expect(signed[1]?.key).toBe("tenants/tenantA/essays/2026/12/2.webp");
      expect(signed[1]?.url).toContain("X-Amz-Signature");
      expect(signed[1]?.url).toContain("X-Amz-Expires=600");
    });
  });

  describe("updateStudentAttemptEssayPhotos & getStudentAttemptEssayPhotoUrls", () => {
    it("saves 1–10 photos in IN_PROGRESS and MCQ_LOCKED_UPLOADING_ESSAY without mutating answersJson, mcqLockedAt, or autoScore, deduplicating preserving order, and supports clearing to []", async () => {
      const tenant = await createTenant("essay-happy");
      const student = await createUser({ tenantId: tenant.id });

      const exam = await createExam(db, {
        tenantId: tenant.id,
        title: "Đề Toán có Tự luận",
        mode: ExamMode.TIMED_EXAM,
        isPublicTrial: true,
        examPdfKey: `tenants/${tenant.id}/exams/2026/12/exam.pdf`,
        durationMinutes: 60,
        essayUploadGraceMinutes: 10,
        questionsSchema: questionsWithPart4,
        answerKey: sampleAnswerKey,
        isPublished: true,
      });

      const startedAt = new Date("2026-12-01T08:00:00Z");
      const attempt = await startOrResumeExamAttempt(db, {
        tenantId: tenant.id,
        userId: student.id,
        examId: exam.id,
        now: startedAt,
      });

      const initialAnswers = {
        part1: { "1": "A" as const, "2": "B" as const },
        part2: { "1": [true, false, true, false] as [boolean, boolean, boolean, boolean] },
        part3: { "1": "42" },
      };
      await syncExamAttemptDraft(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: attempt.id,
        answers: initialAnswers,
        now: new Date("2026-12-01T08:20:00Z"),
      });

      // 1. Upload during IN_PROGRESS (including duplicates to test order-preserving deduplication)
      const k1 = `tenants/${tenant.id}/essays/2026/12/p1.jpg`;
      const k2 = `tenants/${tenant.id}/essays/2026/12/p2.jpg`;
      const k3 = `tenants/${tenant.id}/essays/2026/12/p3.png`;
      const inProgressRes = await updateStudentAttemptEssayPhotos(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: attempt.id,
        photoKeys: [k2, k1, k2, k3, k1],
        now: new Date("2026-12-01T08:25:00Z"),
      });
      expect(inProgressRes.attemptId).toBe(attempt.id);
      expect(inProgressRes.essayPhotoKeys).toEqual([k2, k1, k3]);
      expect(inProgressRes.photoUrls.map((item) => item.key)).toEqual([k2, k1, k3]);
      expect(inProgressRes.photoUrls[0]?.url).toContain("X-Amz-Signature");

      const afterInProgress = await db.examAttempt.findUniqueOrThrow({
        where: { id: attempt.id },
      });
      expect(afterInProgress.status).toBe(AttemptStatus.IN_PROGRESS);
      expect(afterInProgress.answersJson).toEqual(initialAnswers);
      expect(afterInProgress.mcqLockedAt).toBeNull();
      expect(afterInProgress.autoScore).toBeNull();

      // 2. Lock MCQ -> MCQ_LOCKED_UPLOADING_ESSAY
      const lockTime = new Date("2026-12-01T09:00:00Z");
      const locked = await lockExamAttemptMcq(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: attempt.id,
        now: lockTime,
      });
      expect(locked.status).toBe(AttemptStatus.MCQ_LOCKED_UPLOADING_ESSAY);
      expect(locked.autoScore).toBe(5);

      // 3. Upload 10 photos during MCQ_LOCKED_UPLOADING_ESSAY (within essayDeadlineAt 09:10 + 30s)
      const tenKeys = Array.from(
        { length: 10 },
        (_, index) => `tenants/${tenant.id}/essays/2026/12/page-${index + 1}.jpg`
      );
      const lockedRes = await updateStudentAttemptEssayPhotos(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: attempt.id,
        photoKeys: tenKeys,
        now: new Date("2026-12-01T09:05:00Z"),
      });
      expect(lockedRes.essayPhotoKeys).toEqual(tenKeys);
      expect(lockedRes.photoUrls).toHaveLength(10);

      const fetched = await getStudentAttemptEssayPhotoUrls(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: attempt.id,
      });
      expect(fetched.attemptId).toBe(attempt.id);
      expect(fetched.essayPhotoKeys).toEqual(tenKeys);
      expect(fetched.photoUrls).toHaveLength(10);

      const afterLockedUpdate = await db.examAttempt.findUniqueOrThrow({
        where: { id: attempt.id },
      });
      expect(afterLockedUpdate.status).toBe(AttemptStatus.MCQ_LOCKED_UPLOADING_ESSAY);
      expect(afterLockedUpdate.answersJson).toEqual(initialAnswers);
      expect(afterLockedUpdate.mcqLockedAt).toEqual(lockTime);
      expect(afterLockedUpdate.autoScore).toBe(5);

      // 4. Clear photos back to [] even without R2 env vars
      clearTestR2Env();
      const cleared = await updateStudentAttemptEssayPhotos(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: attempt.id,
        photoKeys: [],
        now: new Date("2026-12-01T09:06:00Z"),
      });
      expect(cleared).toEqual({
        attemptId: attempt.id,
        essayPhotoKeys: [],
        photoUrls: [],
      });

      const fetchedEmpty = await getStudentAttemptEssayPhotoUrls(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: attempt.id,
      });
      expect(fetchedEmpty).toEqual({
        attemptId: attempt.id,
        essayPhotoKeys: [],
        photoUrls: [],
      });
    });

    it("rejects >10 photos before deduplication, cross-tenant keys, wrong folder prefixes, and non-Part-IV exams (Review Focus #1)", async () => {
      const tenantA = await createTenant("rf1-a");
      const tenantB = await createTenant("rf1-b");
      const studentA = await createUser({ tenantId: tenantA.id });

      const examPart4 = await createExam(db, {
        tenantId: tenantA.id,
        title: "Đề có Part IV",
        mode: ExamMode.PRACTICE,
        isPublicTrial: true,
        examPdfKey: `tenants/${tenantA.id}/exams/2026/12/p4.pdf`,
        questionsSchema: questionsWithPart4,
        answerKey: sampleAnswerKey,
        isPublished: true,
      });
      const examNoPart4 = await createExam(db, {
        tenantId: tenantA.id,
        title: "Đề chỉ trắc nghiệm",
        mode: ExamMode.PRACTICE,
        isPublicTrial: true,
        examPdfKey: `tenants/${tenantA.id}/exams/2026/12/mcq.pdf`,
        questionsSchema: questionsObjectiveOnly,
        answerKey: objectiveOnlyAnswerKey,
        isPublished: true,
      });

      const attemptPart4 = await startOrResumeExamAttempt(db, {
        tenantId: tenantA.id,
        userId: studentA.id,
        examId: examPart4.id,
      });
      const attemptNoPart4 = await startOrResumeExamAttempt(db, {
        tenantId: tenantA.id,
        userId: studentA.id,
        examId: examNoPart4.id,
      });

      // 11 unique keys -> 400 TOO_MANY_ESSAY_PHOTOS
      const elevenKeys = Array.from(
        { length: 11 },
        (_, i) => `tenants/${tenantA.id}/essays/2026/12/p${i + 1}.jpg`
      );
      await expectError(
        updateStudentAttemptEssayPhotos(db, {
          tenantId: tenantA.id,
          userId: studentA.id,
          attemptId: attemptPart4.id,
          photoKeys: elevenKeys,
        }),
        ExamValidationError,
        400,
        "TOO_MANY_ESSAY_PHOTOS"
      );

      // 11 items with duplicates (only 9 unique) -> still rejected BEFORE deduplication!
      const elevenWithDupes = [
        ...Array.from(
          { length: 9 },
          (_, i) => `tenants/${tenantA.id}/essays/2026/12/d${i + 1}.jpg`
        ),
        `tenants/${tenantA.id}/essays/2026/12/d1.jpg`,
        `tenants/${tenantA.id}/essays/2026/12/d2.jpg`,
      ];
      await expectError(
        updateStudentAttemptEssayPhotos(db, {
          tenantId: tenantA.id,
          userId: studentA.id,
          attemptId: attemptPart4.id,
          photoKeys: elevenWithDupes,
        }),
        ExamValidationError,
        400,
        "TOO_MANY_ESSAY_PHOTOS"
      );

      // Cross-tenant key & prefix-collision key -> 403 CROSS_TENANT_R2_KEY
      await expectError(
        updateStudentAttemptEssayPhotos(db, {
          tenantId: tenantA.id,
          userId: studentA.id,
          attemptId: attemptPart4.id,
          photoKeys: [`tenants/${tenantB.id}/essays/2026/12/steal.jpg`],
        }),
        ExamAccessError,
        403,
        "CROSS_TENANT_R2_KEY"
      );
      await expectError(
        updateStudentAttemptEssayPhotos(db, {
          tenantId: tenantA.id,
          userId: studentA.id,
          attemptId: attemptPart4.id,
          photoKeys: [`tenants/${tenantA.id}2/essays/2026/12/collide.jpg`],
        }),
        ExamAccessError,
        403,
        "CROSS_TENANT_R2_KEY"
      );

      // Wrong folder (exams/ instead of essays/) & malformed traversal -> 400 INVALID_EXAM_R2_KEY
      await expectError(
        updateStudentAttemptEssayPhotos(db, {
          tenantId: tenantA.id,
          userId: studentA.id,
          attemptId: attemptPart4.id,
          photoKeys: [`tenants/${tenantA.id}/exams/2026/12/exam.pdf`],
        }),
        ExamValidationError,
        400,
        "INVALID_EXAM_R2_KEY"
      );
      await expectError(
        updateStudentAttemptEssayPhotos(db, {
          tenantId: tenantA.id,
          userId: studentA.id,
          attemptId: attemptPart4.id,
          photoKeys: [`tenants/${tenantA.id}/essays/../exams/2026/12/exam.pdf`],
        }),
        ExamValidationError,
        400,
        "INVALID_EXAM_R2_KEY"
      );

      // Non-Part-IV exam -> 400 EXAM_HAS_NO_PART4
      await expectError(
        updateStudentAttemptEssayPhotos(db, {
          tenantId: tenantA.id,
          userId: studentA.id,
          attemptId: attemptNoPart4.id,
          photoKeys: [`tenants/${tenantA.id}/essays/2026/12/p1.jpg`],
        }),
        ExamValidationError,
        400,
        "EXAM_HAS_NO_PART4"
      );
    });

    it("enforces WAITING_ESSAY/GRADED rejection and essayDeadlineAt/mcqDeadlineAt + 30s grace deadlines (Review Focus #2)", async () => {
      const tenant = await createTenant("rf2-deadline");
      const student = await createUser({ tenantId: tenant.id });

      // Exam A: TIMED_EXAM with 10m essayUploadGraceMinutes
      const timedGraceExam = await createExam(db, {
        tenantId: tenant.id,
        title: "Đề có grace 10p",
        mode: ExamMode.TIMED_EXAM,
        isPublicTrial: true,
        examPdfKey: `tenants/${tenant.id}/exams/2026/12/g10.pdf`,
        durationMinutes: 30,
        essayUploadGraceMinutes: 10,
        questionsSchema: questionsWithPart4,
        answerKey: sampleAnswerKey,
        isPublished: true,
      });

      const attGrace = await startOrResumeExamAttempt(db, {
        tenantId: tenant.id,
        userId: student.id,
        examId: timedGraceExam.id,
        now: new Date("2026-12-01T10:00:00Z"),
      });
      // mcqDeadlineAt = 10:30:00, essayDeadlineAt = 10:40:00
      // Exact grace boundary 10:40:30.000Z succeeds
      const atBoundary = await updateStudentAttemptEssayPhotos(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: attGrace.id,
        photoKeys: [`tenants/${tenant.id}/essays/2026/12/edge.jpg`],
        now: new Date("2026-12-01T10:40:30.000Z"),
      });
      expect(atBoundary.essayPhotoKeys).toHaveLength(1);

      // 1ms past grace (10:40:30.001Z) -> 403 ESSAY_UPLOAD_DEADLINE_PASSED
      await expectError(
        updateStudentAttemptEssayPhotos(db, {
          tenantId: tenant.id,
          userId: student.id,
          attemptId: attGrace.id,
          photoKeys: [`tenants/${tenant.id}/essays/2026/12/late.jpg`],
          now: new Date("2026-12-01T10:40:30.001Z"),
        }),
        ExamAccessError,
        403,
        "ESSAY_UPLOAD_DEADLINE_PASSED"
      );

      // Submitting puts attempt into WAITING_ESSAY -> 403 ATTEMPT_ALREADY_SUBMITTED,
      // while getStudentAttemptEssayPhotoUrls still allows reading submitted photos
      const submitted = await submitExamAttempt(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: attGrace.id,
        now: new Date("2026-12-01T10:35:00Z"),
      });
      expect(submitted.attempt.status).toBe(AttemptStatus.WAITING_ESSAY);
      const readAfterSubmit = await getStudentAttemptEssayPhotoUrls(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: attGrace.id,
      });
      expect(readAfterSubmit.essayPhotoKeys).toEqual([
        `tenants/${tenant.id}/essays/2026/12/edge.jpg`,
      ]);
      expect(readAfterSubmit.photoUrls).toHaveLength(1);

      await expectError(
        updateStudentAttemptEssayPhotos(db, {
          tenantId: tenant.id,
          userId: student.id,
          attemptId: attGrace.id,
          photoKeys: [`tenants/${tenant.id}/essays/2026/12/after-submit.jpg`],
          now: new Date("2026-12-01T10:36:00Z"),
        }),
        ExamAccessError,
        403,
        "ATTEMPT_ALREADY_SUBMITTED"
      );

      // Also verify GRADED status -> 403 ATTEMPT_ALREADY_SUBMITTED
      await db.examAttempt.update({
        where: { id: attGrace.id },
        data: { status: AttemptStatus.GRADED },
      });
      await expectError(
        updateStudentAttemptEssayPhotos(db, {
          tenantId: tenant.id,
          userId: student.id,
          attemptId: attGrace.id,
          photoKeys: [`tenants/${tenant.id}/essays/2026/12/after-grade.jpg`],
          now: new Date("2026-12-01T10:36:00Z"),
        }),
        ExamAccessError,
        403,
        "ATTEMPT_ALREADY_SUBMITTED"
      );

      // Exam B: TIMED_EXAM with essayUploadGraceMinutes = 0 -> falls back to mcqDeadlineAt + 30s
      const timedZeroGraceExam = await createExam(db, {
        tenantId: tenant.id,
        title: "Đề grace 0p",
        mode: ExamMode.TIMED_EXAM,
        isPublicTrial: true,
        examPdfKey: `tenants/${tenant.id}/exams/2026/12/g0.pdf`,
        durationMinutes: 20,
        essayUploadGraceMinutes: 0,
        questionsSchema: questionsWithPart4,
        answerKey: sampleAnswerKey,
        isPublished: true,
      });

      const attZeroGrace = await startOrResumeExamAttempt(db, {
        tenantId: tenant.id,
        userId: student.id,
        examId: timedZeroGraceExam.id,
        now: new Date("2026-12-01T11:00:00Z"),
      });
      // mcqDeadlineAt = 11:20:00, essayDeadlineAt = null
      expect(attZeroGrace.essayDeadlineAt).toBeNull();

      await expect(
        updateStudentAttemptEssayPhotos(db, {
          tenantId: tenant.id,
          userId: student.id,
          attemptId: attZeroGrace.id,
          photoKeys: [`tenants/${tenant.id}/essays/2026/12/zero-ok.jpg`],
          now: new Date("2026-12-01T11:20:30.000Z"),
        })
      ).resolves.toMatchObject({ attemptId: attZeroGrace.id });

      await expectError(
        updateStudentAttemptEssayPhotos(db, {
          tenantId: tenant.id,
          userId: student.id,
          attemptId: attZeroGrace.id,
          photoKeys: [`tenants/${tenant.id}/essays/2026/12/zero-late.jpg`],
          now: new Date("2026-12-01T11:20:30.001Z"),
        }),
        ExamAccessError,
        403,
        "ESSAY_UPLOAD_DEADLINE_PASSED"
      );
    });

    it("enforces strict tenant, student ownership, and STUDENT role isolation (Review Focus #4)", async () => {
      const tenantA = await createTenant("iso-a");
      const tenantB = await createTenant("iso-b");
      const studentA1 = await createUser({ tenantId: tenantA.id, role: UserRole.STUDENT });
      const studentA2 = await createUser({ tenantId: tenantA.id, role: UserRole.STUDENT });
      const teacherA = await createUser({ tenantId: tenantA.id, role: UserRole.TEACHER });
      const studentB = await createUser({ tenantId: tenantB.id, role: UserRole.STUDENT });

      const examA = await createExam(db, {
        tenantId: tenantA.id,
        title: "Đề cô lập",
        mode: ExamMode.PRACTICE,
        isPublicTrial: true,
        examPdfKey: `tenants/${tenantA.id}/exams/2026/12/iso.pdf`,
        questionsSchema: questionsWithPart4,
        answerKey: sampleAnswerKey,
        isPublished: true,
      });
      const attemptA1 = await startOrResumeExamAttempt(db, {
        tenantId: tenantA.id,
        userId: studentA1.id,
        examId: examA.id,
      });

      for (const actor of [
        { tenantId: tenantA.id, userId: studentA2.id },
        { tenantId: tenantB.id, userId: studentB.id },
      ]) {
        await expectError(
          updateStudentAttemptEssayPhotos(db, {
            ...actor,
            attemptId: attemptA1.id,
            photoKeys: [`tenants/${actor.tenantId}/essays/2026/12/x.jpg`],
          }),
          ExamNotFoundError,
          404
        );
        await expectError(
          getStudentAttemptEssayPhotoUrls(db, {
            ...actor,
            attemptId: attemptA1.id,
          }),
          ExamNotFoundError,
          404
        );
      }

      // TEACHER cannot invoke student essay endpoints
      await expectError(
        updateStudentAttemptEssayPhotos(db, {
          tenantId: tenantA.id,
          userId: teacherA.id,
          attemptId: attemptA1.id,
          photoKeys: [`tenants/${tenantA.id}/essays/2026/12/t.jpg`],
        }),
        ExamAccessError,
        403
      );
      await expectError(
        getStudentAttemptEssayPhotoUrls(db, {
          tenantId: tenantA.id,
          userId: teacherA.id,
          attemptId: attemptA1.id,
        }),
        ExamAccessError,
        403
      );
    });
  });

  describe("PUT /api/student/attempts/[attemptId]/essays route handler", () => {
    it("handles auth, role guard, Zod validation, domain guards, and Cache-Control: no-store", async () => {
      const tenantA = await createTenant("api-a");
      const tenantB = await createTenant("api-b");
      const studentA = await createUserWithSession({
        tenantId: tenantA.id,
        tenantSlug: tenantA.slug,
        role: UserRole.STUDENT,
      });
      const teacherA = await createUserWithSession({
        tenantId: tenantA.id,
        tenantSlug: tenantA.slug,
        role: UserRole.TEACHER,
      });
      const studentB = await createUserWithSession({
        tenantId: tenantB.id,
        tenantSlug: tenantB.slug,
        role: UserRole.STUDENT,
      });

      const examA = await createExam(db, {
        tenantId: tenantA.id,
        title: "Đề Route API Tự luận",
        mode: ExamMode.PRACTICE,
        isPublicTrial: true,
        examPdfKey: `tenants/${tenantA.id}/exams/2026/12/api.pdf`,
        questionsSchema: questionsWithPart4,
        answerKey: sampleAnswerKey,
        isPublished: true,
      });

      const attempt = await startOrResumeExamAttempt(db, {
        tenantId: tenantA.id,
        userId: studentA.user.id,
        examId: examA.id,
      });

      // Unauthenticated -> 401
      const unauthRes = await studentAttemptEssaysPut(
        makeTenantPutRequest(tenantA.slug, attempt.id, {
          jsonBody: { photoKeys: [] },
        }),
        { params: Promise.resolve({ attemptId: attempt.id }) }
      );
      expect(unauthRes.status).toBe(401);

      // TEACHER -> 403
      const teacherRes = await studentAttemptEssaysPut(
        makeTenantPutRequest(tenantA.slug, attempt.id, {
          cookieHeader: teacherA.cookieHeader,
          jsonBody: { photoKeys: [] },
        }),
        { params: Promise.resolve({ attemptId: attempt.id }) }
      );
      expect(teacherRes.status).toBe(403);

      // Invalid payload -> 400
      const invalidPayloadRes = await studentAttemptEssaysPut(
        makeTenantPutRequest(tenantA.slug, attempt.id, {
          cookieHeader: studentA.cookieHeader,
          jsonBody: { photoKeys: [123] },
        }),
        { params: Promise.resolve({ attemptId: attempt.id }) }
      );
      expect(invalidPayloadRes.status).toBe(400);

      // Valid STUDENT PUT -> 200 with Cache-Control: no-store
      const key1 = `tenants/${tenantA.id}/essays/2026/12/route-1.jpg`;
      const okRes = await studentAttemptEssaysPut(
        makeTenantPutRequest(tenantA.slug, attempt.id, {
          cookieHeader: studentA.cookieHeader,
          jsonBody: { photoKeys: [key1, key1] },
        }),
        { params: Promise.resolve({ attemptId: attempt.id }) }
      );
      expect(okRes.status).toBe(200);
      expect(okRes.headers.get("cache-control")).toBe("no-store");
      const okJson = await okRes.json();
      expect(okJson.attemptId).toBe(attempt.id);
      expect(okJson.essayPhotoKeys).toEqual([key1]);
      expect(okJson.photoUrls).toHaveLength(1);
      expect(okJson.photoUrls[0].url).toContain("X-Amz-Signature");

      // PRACTICE exam remains editable even days later
      const latePracticeRes = await studentAttemptEssaysPut(
        makeTenantPutRequest(tenantA.slug, attempt.id, {
          cookieHeader: studentA.cookieHeader,
          jsonBody: { photoKeys: [key1] },
        }),
        { params: Promise.resolve({ attemptId: attempt.id }) }
      );
      expect(latePracticeRes.status).toBe(200);

      // 11 keys via route -> 400 TOO_MANY_ESSAY_PHOTOS
      const tooManyRes = await studentAttemptEssaysPut(
        makeTenantPutRequest(tenantA.slug, attempt.id, {
          cookieHeader: studentA.cookieHeader,
          jsonBody: {
            photoKeys: Array.from(
              { length: 11 },
              (_, idx) => `tenants/${tenantA.id}/essays/2026/12/m${idx}.jpg`
            ),
          },
        }),
        { params: Promise.resolve({ attemptId: attempt.id }) }
      );
      expect(tooManyRes.status).toBe(400);
      expect((await tooManyRes.json()).code).toBe("TOO_MANY_ESSAY_PHOTOS");

      // Wrong folder via route -> 400 INVALID_EXAM_R2_KEY
      const wrongFolderRes = await studentAttemptEssaysPut(
        makeTenantPutRequest(tenantA.slug, attempt.id, {
          cookieHeader: studentA.cookieHeader,
          jsonBody: {
            photoKeys: [`tenants/${tenantA.id}/exams/2026/12/bad.pdf`],
          },
        }),
        { params: Promise.resolve({ attemptId: attempt.id }) }
      );
      expect(wrongFolderRes.status).toBe(400);
      expect((await wrongFolderRes.json()).code).toBe("INVALID_EXAM_R2_KEY");

      // Cross-tenant R2 key via route -> 403 CROSS_TENANT_R2_KEY
      const crossKeyRes = await studentAttemptEssaysPut(
        makeTenantPutRequest(tenantA.slug, attempt.id, {
          cookieHeader: studentA.cookieHeader,
          jsonBody: {
            photoKeys: [`tenants/${tenantB.id}/essays/2026/12/other.jpg`],
          },
        }),
        { params: Promise.resolve({ attemptId: attempt.id }) }
      );
      expect(crossKeyRes.status).toBe(403);
      expect((await crossKeyRes.json()).code).toBe("CROSS_TENANT_R2_KEY");

      // Cross-tenant attempt access -> 404
      const crossTenantRes = await studentAttemptEssaysPut(
        makeTenantPutRequest(tenantB.slug, attempt.id, {
          cookieHeader: studentB.cookieHeader,
          jsonBody: {
            photoKeys: [`tenants/${tenantB.id}/essays/2026/12/x.jpg`],
          },
        }),
        { params: Promise.resolve({ attemptId: attempt.id }) }
      );
      expect(crossTenantRes.status).toBe(404);
    });
  });

  describe("Teacher Part IV essay grading & student graded visibility (Task 2)", () => {
    it("listTeacherExamSubmissions auto-finalizes expired orphans, computes class-scoped counts, sorts WAITING_ESSAY oldest-first then GRADED newest-first, and filters by classGroupId & statusFilter", async () => {
      const tenant = await createTenant("t2-list");
      const otherTenant = await createTenant("t2-list-other");

      const { course, defaultClassGroup: groupA } = await createCourse(db, {
        tenantId: tenant.id,
        title: "Toán 12 Nâng cao",
        defaultClassName: "12A1",
        autoApproveJoin: true,
        isPublished: true,
      });
      const groupB = await createClassGroup(db, {
        tenantId: tenant.id,
        courseId: course.id,
        name: "12A2",
        autoApproveJoin: true,
      });

      const s1 = await createUser({
        tenantId: tenant.id,
        fullName: "Nguyễn An",
        schoolGrade: "12A1",
      });
      const s2 = await createUser({
        tenantId: tenant.id,
        fullName: "Trần Bình",
        schoolGrade: "12A1",
      });
      const s3 = await createUser({
        tenantId: tenant.id,
        fullName: "Lê Châu",
        schoolGrade: "12A2",
      });
      const s4 = await createUser({
        tenantId: tenant.id,
        fullName: "Phạm Dũng",
        schoolGrade: "12A2",
      });
      const s5Active = await createUser({
        tenantId: tenant.id,
        fullName: "Hoàng Em",
        schoolGrade: "12A1",
      });

      await joinClassByCode(db, {
        tenantId: tenant.id,
        userId: s1.id,
        joinCode: groupA.joinCode,
      });
      await joinClassByCode(db, {
        tenantId: tenant.id,
        userId: s2.id,
        joinCode: groupA.joinCode,
      });
      await joinClassByCode(db, {
        tenantId: tenant.id,
        userId: s3.id,
        joinCode: groupB.joinCode,
      });
      await joinClassByCode(db, {
        tenantId: tenant.id,
        userId: s4.id,
        joinCode: groupB.joinCode,
      });
      await joinClassByCode(db, {
        tenantId: tenant.id,
        userId: s5Active.id,
        joinCode: groupA.joinCode,
      });

      const exam = await createExam(db, {
        tenantId: tenant.id,
        courseId: course.id,
        title: "Kiểm tra Giải tích Chương 1",
        mode: ExamMode.TIMED_EXAM,
        examPdfKey: `tenants/${tenant.id}/exams/2026/12/gt1.pdf`,
        openAt: new Date("2026-12-01T07:00:00Z"),
        closeAt: new Date("2026-12-01T20:00:00Z"),
        durationMinutes: 30,
        essayUploadGraceMinutes: 5,
        maxAttempts: 2,
        questionsSchema: questionsWithPart4,
        answerKey: sampleAnswerKey,
        isPublished: true,
      });

      // s1 (12A1): submitted earliest -> WAITING_ESSAY
      const att1 = await startOrResumeExamAttempt(db, {
        tenantId: tenant.id,
        userId: s1.id,
        examId: exam.id,
        classGroupId: groupA.id,
        now: new Date("2026-12-01T08:00:00Z"),
      });
      await updateStudentAttemptEssayPhotos(db, {
        tenantId: tenant.id,
        userId: s1.id,
        attemptId: att1.id,
        photoKeys: [`tenants/${tenant.id}/essays/2026/12/s1-1.jpg`],
        now: new Date("2026-12-01T08:10:00Z"),
      });
      await submitExamAttempt(db, {
        tenantId: tenant.id,
        userId: s1.id,
        attemptId: att1.id,
        answers: { part1: { "1": "A" } },
        now: new Date("2026-12-01T08:15:00Z"),
      });

      // s2 (12A1): already GRADED older (08:20)
      const att2 = await startOrResumeExamAttempt(db, {
        tenantId: tenant.id,
        userId: s2.id,
        examId: exam.id,
        classGroupId: groupA.id,
        now: new Date("2026-12-01T08:05:00Z"),
      });
      await submitExamAttempt(db, {
        tenantId: tenant.id,
        userId: s2.id,
        attemptId: att2.id,
        answers: { part1: { "1": "A", "2": "B" } },
        now: new Date("2026-12-01T08:20:00Z"),
      });
      await gradeTeacherEssaySubmission(db, {
        tenantId: tenant.id,
        examId: exam.id,
        attemptId: att2.id,
        essayScores: { "1": 2.5, "2": 1.5 },
        teacherComment: "Trình bày sạch đẹp",
        now: new Date("2026-12-01T08:25:00Z"),
      });

      // s3 (12A2): already GRADED newer (09:00)
      const att3 = await startOrResumeExamAttempt(db, {
        tenantId: tenant.id,
        userId: s3.id,
        examId: exam.id,
        classGroupId: groupB.id,
        now: new Date("2026-12-01T08:40:00Z"),
      });
      await submitExamAttempt(db, {
        tenantId: tenant.id,
        userId: s3.id,
        attemptId: att3.id,
        answers: { part1: { "1": "A" } },
        now: new Date("2026-12-01T09:00:00Z"),
      });
      await gradeTeacherEssaySubmission(db, {
        tenantId: tenant.id,
        examId: exam.id,
        attemptId: att3.id,
        essayScores: { "1": 3, "2": 2 },
        now: new Date("2026-12-01T09:05:00Z"),
      });

      // s4 (12A2): orphan started at 08:30 (mcqDeadline 09:00, essayDeadline 09:05), expired > 60s at 09:30 -> auto-finalized as WAITING_ESSAY (newest waiting)
      const att4Orphan = await startOrResumeExamAttempt(db, {
        tenantId: tenant.id,
        userId: s4.id,
        examId: exam.id,
        classGroupId: groupB.id,
        now: new Date("2026-12-01T08:30:00Z"),
      });
      await syncExamAttemptDraft(db, {
        tenantId: tenant.id,
        userId: s4.id,
        attemptId: att4Orphan.id,
        answers: { part1: { "1": "A" } },
        now: new Date("2026-12-01T08:45:00Z"),
      });

      // s5Active (12A1): started at 09:15 (mcqDeadline 09:45, essayDeadline 09:50) -> still IN_PROGRESS at 09:30
      const att5Active = await startOrResumeExamAttempt(db, {
        tenantId: tenant.id,
        userId: s5Active.id,
        examId: exam.id,
        classGroupId: groupA.id,
        now: new Date("2026-12-01T09:15:00Z"),
      });

      const listAll = await listTeacherExamSubmissions(db, {
        tenantId: tenant.id,
        examId: exam.id,
        now: new Date("2026-12-01T09:30:00Z"),
      });

      // s4Orphan was auto-finalized at 09:30 (WAITING_ESSAY); att5Active stayed IN_PROGRESS and is excluded
      expect(listAll.exam).toEqual({
        id: exam.id,
        title: "Kiểm tra Giải tích Chương 1",
        mode: ExamMode.TIMED_EXAM,
        totalMaxScore: 10,
        maxAutoScore: 5,
        maxEssayScore: 5,
        hasPart4: true,
        part4Questions: questionsWithPart4.part4,
      });
      expect(listAll.classGroups.map((g) => g.id)).toEqual([
        groupA.id,
        groupB.id,
      ]);
      expect(listAll.counts).toEqual({
        waitingEssay: 2,
        graded: 2,
        total: 4,
      });

      // Sort order: WAITING_ESSAY oldest-first (att1 @ 08:15, att4Orphan @ 09:30), then GRADED newest-first (att3 @ 09:00, att2 @ 08:20)
      expect(listAll.submissions.map((s) => s.attemptId)).toEqual([
        att1.id,
        att4Orphan.id,
        att3.id,
        att2.id,
      ]);
      expect(listAll.submissions[0]).toMatchObject({
        attemptId: att1.id,
        status: AttemptStatus.WAITING_ESSAY,
        essayPhotoCount: 1,
        hasTeacherComment: false,
        student: { id: s1.id, fullName: "Nguyễn An", schoolGrade: "12A1" },
        classGroup: { id: groupA.id, name: "12A1" },
      });
      expect(listAll.submissions[3]).toMatchObject({
        attemptId: att2.id,
        status: AttemptStatus.GRADED,
        hasTeacherComment: true,
      });

      const stillActive = await db.examAttempt.findUniqueOrThrow({
        where: { id: att5Active.id },
      });
      expect(stillActive.status).toBe(AttemptStatus.IN_PROGRESS);

      // Filter by statusFilter = WAITING_ESSAY keeps full counts
      const waitingOnly = await listTeacherExamSubmissions(db, {
        tenantId: tenant.id,
        examId: exam.id,
        statusFilter: "WAITING_ESSAY",
        now: new Date("2026-12-01T09:30:00Z"),
      });
      expect(waitingOnly.counts).toEqual({ waitingEssay: 2, graded: 2, total: 4 });
      expect(waitingOnly.submissions.map((s) => s.attemptId)).toEqual([
        att1.id,
        att4Orphan.id,
      ]);

      // Filter by classGroupId scopes both counts and submissions to groupA
      const groupAOnly = await listTeacherExamSubmissions(db, {
        tenantId: tenant.id,
        examId: exam.id,
        classGroupId: groupA.id,
        statusFilter: "GRADED",
        now: new Date("2026-12-01T09:30:00Z"),
      });
      expect(groupAOnly.counts).toEqual({ waitingEssay: 1, graded: 1, total: 2 });
      expect(groupAOnly.submissions.map((s) => s.attemptId)).toEqual([att2.id]);

      // Invalid statusFilter -> 400
      await expectError(
        listTeacherExamSubmissions(db, {
          tenantId: tenant.id,
          examId: exam.id,
          statusFilter: "IN_PROGRESS" as "ALL",
        }),
        ExamValidationError,
        400
      );

      // Cross-tenant examId -> 404
      await expectError(
        listTeacherExamSubmissions(db, {
          tenantId: otherTenant.id,
          examId: exam.id,
        }),
        ExamNotFoundError,
        404
      );
    });

    it("gradeTeacherEssaySubmission validates Part IV parity/bounds/comments, grades & re-grades cleanly, rejects open attempts (409), and updates waitingEssayCount (Review Focus #3)", async () => {
      const tenant = await createTenant("t2-grade");
      const otherTenant = await createTenant("t2-grade-other");
      const student = await createUser({ tenantId: tenant.id });

      const examPart4 = await createExam(db, {
        tenantId: tenant.id,
        title: "Đề chấm tự luận chi tiết",
        mode: ExamMode.TIMED_EXAM,
        isPublicTrial: true,
        examPdfKey: `tenants/${tenant.id}/exams/2026/12/grade.pdf`,
        durationMinutes: 45,
        essayUploadGraceMinutes: 5,
        questionsSchema: questionsWithPart4,
        answerKey: sampleAnswerKey,
        isPublished: true,
      });

      const examNoPart4 = await createExam(db, {
        tenantId: tenant.id,
        title: "Đề không có tự luận",
        mode: ExamMode.PRACTICE,
        isPublicTrial: true,
        examPdfKey: `tenants/${tenant.id}/exams/2026/12/no-p4.pdf`,
        questionsSchema: questionsObjectiveOnly,
        answerKey: objectiveOnlyAnswerKey,
        isPublished: true,
      });

      // Open attempt (IN_PROGRESS) -> 409 ATTEMPT_NOT_SUBMITTED
      const openAttempt = await startOrResumeExamAttempt(db, {
        tenantId: tenant.id,
        userId: student.id,
        examId: examPart4.id,
        now: new Date("2026-12-01T10:00:00Z"),
      });
      await updateStudentAttemptEssayPhotos(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: openAttempt.id,
        photoKeys: [
          `tenants/${tenant.id}/essays/2026/12/page1.jpg`,
          `tenants/${tenant.id}/essays/2026/12/page2.jpg`,
        ],
        now: new Date("2026-12-01T10:10:00Z"),
      });

      await expectError(
        gradeTeacherEssaySubmission(db, {
          tenantId: tenant.id,
          examId: examPart4.id,
          attemptId: openAttempt.id,
          essayScores: { "1": 2, "2": 1 },
          now: new Date("2026-12-01T10:20:00Z"),
        }),
        ExamConflictError,
        409,
        "ATTEMPT_NOT_SUBMITTED"
      );

      // Lock MCQ -> preserves essayPhotoKeys & essayPhotoUrls, still open (MCQ_LOCKED_UPLOADING_ESSAY) -> 409 ATTEMPT_NOT_SUBMITTED
      const lockedMcq = await lockExamAttemptMcq(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: openAttempt.id,
        answers: {
          part1: { "1": "A", "2": "B" },
          part2: { "1": [true, false, true, false] },
          part3: { "1": "999" }, // wrong, so autoScore = 1 + 1 + 2 = 4
        },
        now: new Date("2026-12-01T10:45:00Z"),
      });
      expect(lockedMcq.essayPhotoKeys).toHaveLength(2);
      expect(lockedMcq.essayPhotoUrls).toHaveLength(2);

      await expectError(
        gradeTeacherEssaySubmission(db, {
          tenantId: tenant.id,
          examId: examPart4.id,
          attemptId: openAttempt.id,
          essayScores: { "1": 2, "2": 1 },
          now: new Date("2026-12-01T10:47:00Z"),
        }),
        ExamConflictError,
        409,
        "ATTEMPT_NOT_SUBMITTED"
      );

      // Submit attempt -> WAITING_ESSAY; verify waitingEssayCount = 1 in listTeacherExams & getTeacherExamDetail
      const submitted = await submitExamAttempt(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: openAttempt.id,
        now: new Date("2026-12-01T10:48:00Z"),
      });
      expect(submitted.attempt.status).toBe(AttemptStatus.WAITING_ESSAY);
      expect(submitted.attempt.autoScore).toBe(4);

      const summaryBefore = await listTeacherExams(db, tenant.id);
      const examSummaryBefore = summaryBefore.find((e) => e.id === examPart4.id);
      expect(examSummaryBefore?.waitingEssayCount).toBe(1);
      const detailBefore = await getTeacherExamDetail(db, {
        tenantId: tenant.id,
        examId: examPart4.id,
      });
      expect(detailBefore.waitingEssayCount).toBe(1);

      // Validation errors (400)
      await expectError(
        gradeTeacherEssaySubmission(db, {
          tenantId: tenant.id,
          examId: examPart4.id,
          attemptId: openAttempt.id,
          essayScores: [1, 2] as unknown as Record<string, number>,
        }),
        ExamValidationError,
        400
      );
      await expectError(
        gradeTeacherEssaySubmission(db, {
          tenantId: tenant.id,
          examId: examPart4.id,
          attemptId: openAttempt.id,
          essayScores: JSON.parse('{"__proto__": 1, "1": 2, "2": 1}') as Record<string, number>,
        }),
        ExamValidationError,
        400
      );
      await expectError(
        gradeTeacherEssaySubmission(db, {
          tenantId: tenant.id,
          examId: examPart4.id,
          attemptId: openAttempt.id,
          essayScores: { "1": 2 }, // missing "2"
        }),
        ExamValidationError,
        400
      );
      await expectError(
        gradeTeacherEssaySubmission(db, {
          tenantId: tenant.id,
          examId: examPart4.id,
          attemptId: openAttempt.id,
          essayScores: { "1": 2, "2": 1, "3": 1 }, // extra key
        }),
        ExamValidationError,
        400
      );
      await expectError(
        gradeTeacherEssaySubmission(db, {
          tenantId: tenant.id,
          examId: examPart4.id,
          attemptId: openAttempt.id,
          essayScores: { "1": -0.5, "2": 1 }, // < 0
        }),
        ExamValidationError,
        400
      );
      await expectError(
        gradeTeacherEssaySubmission(db, {
          tenantId: tenant.id,
          examId: examPart4.id,
          attemptId: openAttempt.id,
          essayScores: { "1": 3.25, "2": 1 }, // > maxScore (3.0)
        }),
        ExamValidationError,
        400
      );
      await expectError(
        gradeTeacherEssaySubmission(db, {
          tenantId: tenant.id,
          examId: examPart4.id,
          attemptId: openAttempt.id,
          essayScores: { "1": Number.NaN, "2": 1 },
        }),
        ExamValidationError,
        400
      );
      await expectError(
        gradeTeacherEssaySubmission(db, {
          tenantId: tenant.id,
          examId: examPart4.id,
          attemptId: openAttempt.id,
          essayScores: { "1": 2, "2": 1 },
          teacherComment: "x".repeat(MAX_TEACHER_COMMENT_LENGTH + 1),
        }),
        ExamValidationError,
        400
      );
      await expectError(
        gradeTeacherEssaySubmission(db, {
          tenantId: tenant.id,
          examId: examNoPart4.id,
          attemptId: openAttempt.id,
          essayScores: { "1": 1 },
        }),
        ExamValidationError,
        400,
        "EXAM_HAS_NO_PART4"
      );

      // Cross-tenant -> 404
      await expectError(
        gradeTeacherEssaySubmission(db, {
          tenantId: otherTenant.id,
          examId: examPart4.id,
          attemptId: openAttempt.id,
          essayScores: { "1": 2, "2": 1 },
        }),
        ExamNotFoundError,
        404
      );
      await expectError(
        getTeacherSubmissionDetail(db, {
          tenantId: otherTenant.id,
          examId: examPart4.id,
          attemptId: openAttempt.id,
        }),
        ExamNotFoundError,
        404
      );

      // Valid grading with fractional scores (2.75 + 1.5 = 4.25 -> total 4 + 4.25 = 8.25)
      const graded = await gradeTeacherEssaySubmission(db, {
        tenantId: tenant.id,
        examId: examPart4.id,
        attemptId: openAttempt.id,
        essayScores: { "1": 2.75, "2": 1.5 },
        teacherComment: "  Ý 2 làm tốt, cần ghi rõ điều kiện ở ý 1.  ",
      });

      expect(graded.status).toBe(AttemptStatus.GRADED);
      expect(graded.autoScore).toBe(4);
      expect(graded.essayScore).toBe(4.25);
      expect(graded.totalScore).toBe(8.25);
      expect(graded.essayScores).toEqual({ "1": 2.75, "2": 1.5 });
      expect(graded.teacherComment).toBe(
        "Ý 2 làm tốt, cần ghi rõ điều kiện ở ý 1."
      );
      expect(graded.essayPhotoKeys).toHaveLength(2);
      expect(graded.essayPhotoUrls).toHaveLength(2);
      expect(graded.essayPhotoUrls[0]?.url).toContain("X-Amz-Signature");

      // waitingEssayCount drops to 0
      const summaryAfter = await listTeacherExams(db, tenant.id);
      expect(
        summaryAfter.find((e) => e.id === examPart4.id)?.waitingEssayCount
      ).toBe(0);
      const detailAfter = await getTeacherExamDetail(db, {
        tenantId: tenant.id,
        examId: examPart4.id,
      });
      expect(detailAfter.waitingEssayCount).toBe(0);

      // Re-grading an already GRADED attempt with blank comment clears teacherComment to null
      const regraded = await gradeTeacherEssaySubmission(db, {
        tenantId: tenant.id,
        examId: examPart4.id,
        attemptId: openAttempt.id,
        essayScores: { "1": 3, "2": 1.75 },
        teacherComment: "   ",
      });
      expect(regraded.status).toBe(AttemptStatus.GRADED);
      expect(regraded.essayScore).toBe(4.75);
      expect(regraded.totalScore).toBe(8.75);
      expect(regraded.teacherComment).toBeNull();

      // getTeacherSubmissionDetail & gradeTeacherEssaySubmission auto-finalize expired orphan attempt
      const sOrphan = await createUser({ tenantId: tenant.id });
      const orphanAtt = await startOrResumeExamAttempt(db, {
        tenantId: tenant.id,
        userId: sOrphan.id,
        examId: examPart4.id,
        now: new Date("2026-12-01T12:00:00Z"),
      });
      // mcqDeadline = 12:45, essayDeadline = 12:50; expired past 60s grace at 12:55
      const detailAfterOrphan = await getTeacherSubmissionDetail(db, {
        tenantId: tenant.id,
        examId: examPart4.id,
        attemptId: orphanAtt.id,
        now: new Date("2026-12-01T12:55:00Z"),
      });
      expect(detailAfterOrphan.status).toBe(AttemptStatus.WAITING_ESSAY);
      expect(detailAfterOrphan.part4Questions).toEqual(questionsWithPart4.part4);

      const sOrphan2 = await createUser({ tenantId: tenant.id });
      const orphanAtt2 = await startOrResumeExamAttempt(db, {
        tenantId: tenant.id,
        userId: sOrphan2.id,
        examId: examPart4.id,
        now: new Date("2026-12-01T13:00:00Z"),
      });
      const gradedOrphan = await gradeTeacherEssaySubmission(db, {
        tenantId: tenant.id,
        examId: examPart4.id,
        attemptId: orphanAtt2.id,
        essayScores: { "1": 1.5, "2": 1 },
        now: new Date("2026-12-01T13:55:00Z"),
      });
      expect(gradedOrphan.status).toBe(AttemptStatus.GRADED);
      expect(gradedOrphan.essayScore).toBe(2.5);
      expect(gradedOrphan.totalScore).toBe(2.5);
    });

    it("exposes essayScore, essayScores, totalScore, teacherComment, and signed essayPhotoUrls to student after GRADED while respecting reveal=false gating", async () => {
      const tenant = await createTenant("t2-student-view");
      const { course, defaultClassGroup: group } = await createCourse(db, {
        tenantId: tenant.id,
        title: "Lý 12",
        defaultClassName: "12L1",
        autoApproveJoin: true,
        isPublished: true,
      });
      const student = await createUser({ tenantId: tenant.id });
      await joinClassByCode(db, {
        tenantId: tenant.id,
        userId: student.id,
        joinCode: group.joinCode,
      });

      const exam = await createExam(db, {
        tenantId: tenant.id,
        courseId: course.id,
        title: "Đề mở đáp án sau khi đóng",
        mode: ExamMode.TIMED_EXAM,
        examPdfKey: `tenants/${tenant.id}/exams/2026/12/reveal.pdf`,
        solutionPdfKey: `tenants/${tenant.id}/solutions/2026/12/sol.pdf`,
        solutionYoutubeUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
        solutionRevealRule: SolutionRevealRule.AFTER_ALL_GROUPS_CLOSE,
        openAt: new Date("2026-12-01T08:00:00Z"),
        closeAt: new Date("2026-12-01T22:00:00Z"),
        durationMinutes: 60,
        essayUploadGraceMinutes: 10,
        questionsSchema: questionsWithPart4,
        answerKey: sampleAnswerKey,
        isPublished: true,
      });

      await upsertClassExamOverrides(db, {
        tenantId: tenant.id,
        examId: exam.id,
        overrides: [
          {
            classGroupId: group.id,
            openAt: new Date("2026-12-01T08:00:00Z"),
            closeAt: new Date("2026-12-01T22:00:00Z"),
          },
        ],
      });

      const session = await startOrResumeExamAttempt(db, {
        tenantId: tenant.id,
        userId: student.id,
        examId: exam.id,
        classGroupId: group.id,
        now: new Date("2026-12-01T09:00:00Z"),
      });

      const photoKey = `tenants/${tenant.id}/essays/2026/12/student-work.jpg`;
      await updateStudentAttemptEssayPhotos(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: session.id,
        photoKeys: [photoKey],
        now: new Date("2026-12-01T09:10:00Z"),
      });

      // Resuming & listing attempts exposes essayPhotoKeys and signed essayPhotoUrls
      const resumed = await startOrResumeExamAttempt(db, {
        tenantId: tenant.id,
        userId: student.id,
        examId: exam.id,
        classGroupId: group.id,
        now: new Date("2026-12-01T09:12:00Z"),
      });
      expect(resumed.essayPhotoKeys).toEqual([photoKey]);
      expect(resumed.essayPhotoUrls).toHaveLength(1);
      expect(resumed.essayPhotoUrls[0]?.url).toContain("X-Amz-Signature");

      const listBeforeSubmit = await listStudentExamAttempts(db, {
        tenantId: tenant.id,
        userId: student.id,
        examId: exam.id,
        classGroupId: group.id,
        now: new Date("2026-12-01T09:15:00Z"),
      });
      expect(listBeforeSubmit.activeAttempt?.essayPhotoKeys).toEqual([photoKey]);
      expect(listBeforeSubmit.activeAttempt?.essayPhotoUrls).toHaveLength(1);

      await submitExamAttempt(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: session.id,
        answers: {
          part1: { "1": "A", "2": "B" },
          part2: { "1": [true, false, true, false] },
          part3: { "1": "42" },
        },
        now: new Date("2026-12-01T09:30:00Z"),
      });

      await gradeTeacherEssaySubmission(db, {
        tenantId: tenant.id,
        examId: exam.id,
        attemptId: session.id,
        essayScores: { "1": 2.5, "2": 1.5 },
        teacherComment: "Bài làm cẩn thận, đạt điểm cao.",
      });

      // Still before closeAt (22:00) -> reveal.canReveal === false
      const detail = await getStudentExamAttemptDetail(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: session.id,
        now: new Date("2026-12-01T12:00:00Z"),
      });
      expect(detail.kind).toBe("SUBMITTED");
      if (detail.kind !== "SUBMITTED") {
        throw new Error("Expected SUBMITTED detail");
      }

      expect(detail.result.reveal.canReveal).toBe(false);
      expect(detail.result.answerKey).toBeNull();
      expect(detail.result.solutionPdfUrl).toBeNull();
      expect(detail.result.solutionYoutubeEmbedUrl).toBeNull();

      expect(detail.result.attempt.status).toBe(AttemptStatus.GRADED);
      expect(detail.result.attempt.autoScore).toBe(5);
      expect(detail.result.attempt.essayScore).toBe(4);
      expect(detail.result.attempt.totalScore).toBe(9);
      expect(detail.result.attempt.essayScores).toEqual({ "1": 2.5, "2": 1.5 });
      expect(detail.result.attempt.teacherComment).toBe(
        "Bài làm cẩn thận, đạt điểm cao."
      );
      expect(detail.result.attempt.essayPhotoKeys).toEqual([photoKey]);
      expect(detail.result.attempt.essayPhotoUrls).toHaveLength(1);
      expect(detail.result.attempt.essayPhotoUrls[0]?.url).toContain(
        "X-Amz-Signature"
      );
    });

    it("unlocks manual teacherComment on MCQ-only exams (with empty essayScores: {}) while rejecting non-empty essayScores, and persists/recomputes autoComment", async () => {
      const tenant = await createTenant("t2-mcq-comment");
      const student = await createUser({ tenantId: tenant.id });

      const mcqOnlySchema: ExamQuestionsSchema = {
        part1: [
          { questionNumber: 1, maxScore: 0.5 },
          { questionNumber: 2, maxScore: 0.5 },
        ],
        part2: [{ questionNumber: 1, maxScore: 1 }],
        part3: [{ questionNumber: 1, maxScore: 1 }],
        part4: [],
      };
      const mcqOnlyKey: ExamAnswerKey = {
        part1: { "1": "A", "2": "B" },
        part2: { "1": [true, false, true, false] },
        part3: { "1": ["42"] },
      };

      const mcqExam = await createExam(db, {
        tenantId: tenant.id,
        title: "Đề trắc nghiệm toàn phần",
        mode: ExamMode.PRACTICE,
        isPublicTrial: true,
        examPdfKey: `tenants/${tenant.id}/exams/2026/12/mcq-only.pdf`,
        questionsSchema: mcqOnlySchema,
        answerKey: mcqOnlyKey,
        isPublished: true,
      });

      const att = await startOrResumeExamAttempt(db, {
        tenantId: tenant.id,
        userId: student.id,
        examId: mcqExam.id,
        now: new Date("2026-12-01T10:00:00Z"),
      });

      const submitted = await submitExamAttempt(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: att.id,
        answers: {
          part1: { "1": "A", "2": "C" },
          part2: { "1": [false, true, false, true] },
          part3: { "1": "0" },
        },
        now: new Date("2026-12-01T10:05:00Z"),
      });

      expect(submitted.attempt.status).toBe(AttemptStatus.GRADED);
      expect(submitted.attempt.autoComment).toBeTruthy();

      // Non-empty essayScores on !hasPart4 must still fail with EXAM_HAS_NO_PART4
      await expectError(
        gradeTeacherEssaySubmission(db, {
          tenantId: tenant.id,
          examId: mcqExam.id,
          attemptId: att.id,
          essayScores: { "1": 1 },
          teacherComment: "Không hợp lệ",
        }),
        ExamValidationError,
        400,
        "EXAM_HAS_NO_PART4"
      );

      // Empty essayScores: {} saves manual teacherComment cleanly on !hasPart4
      const commented = await gradeTeacherEssaySubmission(db, {
        tenantId: tenant.id,
        examId: mcqExam.id,
        attemptId: att.id,
        essayScores: {},
        teacherComment: "Cần ôn kỹ phần Đúng/Sai và trả lời ngắn nhé.",
      });
      expect(commented.teacherComment).toBe(
        "Cần ôn kỹ phần Đúng/Sai và trả lời ngắn nhé."
      );
      expect(commented.autoComment).toBeTruthy();

      const submissionDetail = await getTeacherSubmissionDetail(db, {
        tenantId: tenant.id,
        examId: mcqExam.id,
        attemptId: att.id,
      });
      expect(submissionDetail.hasPart4).toBe(false);
      expect(submissionDetail.teacherComment).toBe(
        "Cần ôn kỹ phần Đúng/Sai và trả lời ngắn nhé."
      );
      expect(submissionDetail.autoComment).toBeTruthy();

      const studentDetail = await getStudentExamAttemptDetail(db, {
        tenantId: tenant.id,
        userId: student.id,
        attemptId: att.id,
      });
      expect(studentDetail.kind).toBe("SUBMITTED");
      if (studentDetail.kind === "SUBMITTED") {
        expect(studentDetail.result.attempt.teacherComment).toBe(
          "Cần ôn kỹ phần Đúng/Sai và trả lời ngắn nhé."
        );
        expect(studentDetail.result.attempt.autoComment).toBeTruthy();
      }
    });
  });
});
