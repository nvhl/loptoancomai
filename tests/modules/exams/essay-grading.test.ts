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
import {
  lockExamAttemptMcq,
  startOrResumeExamAttempt,
  submitExamAttempt,
  syncExamAttemptDraft,
} from "@/modules/exams/attempts";
import {
  ExamAccessError,
  ExamNotFoundError,
  ExamValidationError,
} from "@/modules/exams/errors";
import {
  MAX_ESSAY_PHOTOS,
  getStudentAttemptEssayPhotoUrls,
  normalizeEssayPhotoKeysFromDb,
  normalizeEssayScoresFromDb,
  signEssayPhotoUrlsForTenant,
  updateStudentAttemptEssayPhotos,
} from "@/modules/exams/essay-grading";
import type {
  ExamAnswerKey,
  ExamQuestionsSchema,
} from "@/modules/exams/schema";
import { createExam, validateExamR2Key } from "@/modules/exams/service";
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
    isActive?: boolean;
  }) {
    const rand = String(Math.floor(10000000 + Math.random() * 89999999));
    const user = await db.user.create({
      data: {
        tenantId: input.tenantId,
        role: input.role ?? UserRole.STUDENT,
        phone: `09${rand}`,
        fullName: input.fullName ?? "Học sinh Tự luận",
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
});
