import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
import * as r2Module from "@/modules/storage/r2";
import { CourseValidationError } from "@/modules/courses/errors";
import {
  createChapter,
  createLesson,
  createTerm,
  updateChapter,
  updateLesson,
} from "@/modules/courses/curriculum";
import { joinClassByCode, updateEnrollmentStatus } from "@/modules/courses/roster";
import { createClassGroup, createCourse, updateCourse } from "@/modules/courses/service";
import {
  ExamAccessError,
  ExamNotFoundError,
  ExamValidationError,
} from "@/modules/exams/errors";
import type { ExamAnswerKey, ExamQuestionsSchema } from "@/modules/exams/schema";
import {
  extractSyncedFormFieldsFromExamDetail,
  isExamBuilderFormDirty,
  type ExamDetailDto,
} from "@/app/(admin)/admin/exams/_components/types";
import {
  cleanupOrphanedExamAssetKey,
  cloneExam,
  createExam,
  deleteExam,
  getStudentExamSafeAccess,
  getTeacherExamAssetUrls,
  getTeacherExamDetail,
  listTeacherCoursesForExamPicker,
  listTeacherExams,
  updateExam,
  upsertClassExamOverrides,
  validateExamR2Key,
} from "@/modules/exams/service";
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

describe("exams service, cross-tenant isolation & safe student access", () => {
  const createdTenantIds: string[] = [];
  const createdUserIds: string[] = [];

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

  function uniqueSlug(prefix: string) {
    return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  }

  async function createTenant(prefix = "exam-ten") {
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
        fullName: input.fullName ?? "Học sinh kiểm thử",
        isActive: input.isActive ?? true,
      },
    });
    createdUserIds.push(user.id);
    return user;
  }

  async function seedCourseTree(
    tenantId: string,
    options?: {
      title?: string;
      isPublished?: boolean;
      defaultJoinCode?: string;
      autoApproveJoin?: boolean;
    }
  ) {
    const { course, defaultClassGroup } = await createCourse(db, {
      tenantId,
      title: options?.title ?? "Toán 12 Luyện Đề",
      isPublished: options?.isPublished ?? true,
      defaultClassName: "Ca 1 (Sáng)",
      defaultJoinCode: options?.defaultJoinCode,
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
      title: "Bài 1: Khảo sát hàm số",
      sortOrder: 1,
      isPublished: true,
    });

    return { course, defaultClassGroup, term, chapter, lesson };
  }

  const sampleQuestionsWithPart4: ExamQuestionsSchema = {
    part1: [
      { questionNumber: 1, maxScore: 0.25 },
      { questionNumber: 2, maxScore: 0.25 },
    ],
    part2: [{ questionNumber: 1, maxScore: 1.0 }],
    part3: [{ questionNumber: 1, maxScore: 0.5 }],
    part4: [{ questionNumber: 1, maxScore: 8.0, title: "Câu tự luận 1" }],
  };

  const sampleAnswerKey: ExamAnswerKey = {
    part1: { "1": "A", "2": "C" },
    part2: { "1": [true, false, true, false] },
    part3: { "1": ["-2,5", "-2.5"] },
  };

  const sampleObjectiveOnlyQuestions: ExamQuestionsSchema = {
    part1: [
      { questionNumber: 1, maxScore: 2.5 },
      { questionNumber: 2, maxScore: 2.5 },
    ],
    part2: [{ questionNumber: 1, maxScore: 3.0 }],
    part3: [{ questionNumber: 1, maxScore: 2.0 }],
    part4: [],
  };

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

  describe("CRUD, course/lesson binding, picker & validation", () => {
    it("creates, lists, inspects, updates (preserving/clearing stale overrides), and deletes exams", async () => {
      const tenant = await createTenant("crud");
      const tree1 = await seedCourseTree(tenant.id, { title: "Khóa Toán 12" });
      const group2 = await createClassGroup(db, {
        tenantId: tenant.id,
        courseId: tree1.course.id,
        name: "Ca 2 (Tối)",
        autoApproveJoin: true,
      });
      const tree2 = await seedCourseTree(tenant.id, { title: "Khóa Lý 12" });

      // 1. Create exam passing only lessonId -> auto-binds courseId
      const exam1 = await createExam(db, {
        tenantId: tenant.id,
        lessonId: tree1.lesson.id,
        title: "  Đề kiểm tra Chương 1  ",
        mode: ExamMode.TIMED_EXAM,
        examPdfKey: `tenants/${tenant.id}/exams/2026/11/de-1.pdf`,
        solutionPdfKey: `tenants/${tenant.id}/solutions/2026/11/giai-1.pdf`,
        solutionYoutubeUrl: "https://youtu.be/dQw4w9WgXcQ?t=15",
        solutionRevealRule: SolutionRevealRule.AFTER_ALL_GROUPS_CLOSE,
        openAt: new Date("2026-12-01T08:00:00Z"),
        closeAt: new Date("2026-12-01T10:00:00Z"),
        durationMinutes: 90,
        essayUploadGraceMinutes: 5,
        maxAttempts: 1,
        maxTabSwitches: 3,
        autoSubmitOnMaxTab: true,
        trueFalseScoringMode: TrueFalseScoringMode.PROGRESSIVE_2018,
        questionsSchema: sampleQuestionsWithPart4,
        answerKey: sampleAnswerKey,
        isPublished: true,
      });

      expect(exam1.tenantId).toBe(tenant.id);
      expect(exam1.courseId).toBe(tree1.course.id);
      expect(exam1.lessonId).toBe(tree1.lesson.id);
      expect(exam1.title).toBe("Đề kiểm tra Chương 1");
      expect(exam1.solutionYoutubeUrl).toBe(
        "https://www.youtube.com/watch?v=dQw4w9WgXcQ"
      );
      expect(exam1.totalMaxScore).toBe(10);
      expect(exam1.hasPart4).toBe(true);
      expect(exam1.autoSubmitOnMaxTab).toBe(true);

      // 2. Create standalone public trial exam (courseId=null, lessonId=null)
      const trialExam = await createExam(db, {
        tenantId: tenant.id,
        title: "Đề thi thử THPT Quốc gia số 01",
        isPublicTrial: true,
        isFreePreview: true,
        mode: ExamMode.PRACTICE,
        examPdfKey: `tenants/${tenant.id}/exams/2026/11/trial-1.pdf`,
        solutionRevealRule: SolutionRevealRule.ON_PASS_OR_MAX_ATTEMPTS,
        passScore: 8.0,
        maxAttempts: 3,
        questionsSchema: sampleObjectiveOnlyQuestions,
        answerKey: sampleAnswerKey,
        isPublished: true,
      });

      expect(trialExam.courseId).toBeNull();
      expect(trialExam.lessonId).toBeNull();
      expect(trialExam.isPublicTrial).toBe(true);
      expect(trialExam.passScore).toBe(8.0);
      expect(trialExam.totalMaxScore).toBe(10);
      expect(trialExam.hasPart4).toBe(false);

      // 3. List & filter exams
      const allExams = await listTeacherExams(db, tenant.id);
      expect(allExams).toHaveLength(2);

      const onlyTrials = await listTeacherExams(db, tenant.id, {
        isPublicTrial: true,
      });
      expect(onlyTrials.map((e) => e.id)).toEqual([trialExam.id]);

      const onlyCourse1 = await listTeacherExams(db, tenant.id, {
        courseId: tree1.course.id,
        mode: ExamMode.TIMED_EXAM,
        search: "chương 1",
      });
      expect(onlyCourse1.map((e) => e.id)).toEqual([exam1.id]);

      // 4. Picker returns Course -> Term -> Chapter -> Lesson hierarchy scoped to tenant
      const otherTenant = await createTenant("picker-other");
      await seedCourseTree(otherTenant.id, { title: "Khóa Tenant Khác" });
      const picker = await listTeacherCoursesForExamPicker(db, tenant.id);
      expect(picker).toHaveLength(2);
      expect(picker.some((c) => c.title === "Khóa Tenant Khác")).toBe(false);
      expect(picker[0].terms[0].chapters[0].lessons[0]).toMatchObject({
        id: tree1.lesson.id,
        title: "Bài 1: Khảo sát hàm số",
      });

      // 5. Add override and verify detail includes courseClassGroups + classOverrides
      await upsertClassExamOverrides(db, {
        tenantId: tenant.id,
        examId: exam1.id,
        overrides: [
          {
            classGroupId: tree1.defaultClassGroup.id,
            openAt: new Date("2026-12-01T08:00:00Z"),
            closeAt: new Date("2026-12-01T10:00:00Z"),
            isHidden: false,
          },
          {
            classGroupId: group2.id,
            openAt: new Date("2026-12-01T14:00:00Z"),
            closeAt: new Date("2026-12-01T16:00:00Z"),
            isHidden: false,
          },
        ],
      });

      const detail1 = await getTeacherExamDetail(db, {
        tenantId: tenant.id,
        examId: exam1.id,
      });
      expect(detail1.course?.id).toBe(tree1.course.id);
      expect(detail1.lesson?.id).toBe(tree1.lesson.id);
      expect(detail1.courseClassGroups.map((g) => g.id)).toEqual([
        tree1.defaultClassGroup.id,
        group2.id,
      ]);
      expect(detail1.classOverrides).toHaveLength(2);

      // 6. Updating without changing courseId preserves classOverrides
      const patchedSameCourse = await updateExam(db, {
        tenantId: tenant.id,
        examId: exam1.id,
        title: "Đề kiểm tra Chương 1 (Đã sửa)",
        solutionYoutubeUrl: "",
      });
      expect(patchedSameCourse.title).toBe("Đề kiểm tra Chương 1 (Đã sửa)");
      expect(patchedSameCourse.solutionYoutubeUrl).toBeNull();
      expect(
        await db.classExamOverride.count({ where: { examId: exam1.id } })
      ).toBe(2);

      // 7. Changing courseId deletes stale ClassExamOverride rows inside $transaction
      const movedExam = await updateExam(db, {
        tenantId: tenant.id,
        examId: exam1.id,
        courseId: tree2.course.id,
        lessonId: null,
      });
      expect(movedExam.courseId).toBe(tree2.course.id);
      expect(movedExam.lessonId).toBeNull();
      expect(
        await db.classExamOverride.count({ where: { examId: exam1.id } })
      ).toBe(0);

      // 8. Teacher preview asset URLs
      const assets = await getTeacherExamAssetUrls(db, {
        tenantId: tenant.id,
        examId: exam1.id,
      });
      expect(assets.examPdfUrl).toContain("r2.cloudflarestorage.com");
      expect(assets.examPdfUrl).toContain(tenant.id);
      expect(assets.solutionPdfUrl).toContain("r2.cloudflarestorage.com");
      expect(assets.solutionYoutubeEmbedUrl).toBeNull();

      const trialAssets = await getTeacherExamAssetUrls(db, {
        tenantId: tenant.id,
        examId: trialExam.id,
      });
      expect(trialAssets.solutionPdfUrl).toBeNull();

      // 9. Delete exam
      const del = await deleteExam(db, {
        tenantId: tenant.id,
        examId: exam1.id,
      });
      expect(del).toEqual({ id: exam1.id, deleted: true });
      await expectError(
        getTeacherExamDetail(db, { tenantId: tenant.id, examId: exam1.id }),
        ExamNotFoundError,
        404
      );
    });

    it("enforces title, numeric bounds, date ordering, passScore, ON_PASS_OR_MAX_ATTEMPTS, and course/lesson match", async () => {
      const tenant = await createTenant("val");
      const treeA = await seedCourseTree(tenant.id, { title: "Khóa A" });
      const treeB = await seedCourseTree(tenant.id, { title: "Khóa B" });

      const baseInput = {
        tenantId: tenant.id,
        title: "Đề chuẩn",
        examPdfKey: `tenants/${tenant.id}/exams/2026/11/base.pdf`,
        questionsSchema: sampleObjectiveOnlyQuestions,
        answerKey: sampleAnswerKey,
      };

      // Invalid title
      await expectError(
        createExam(db, { ...baseInput, title: " A " }),
        ExamValidationError,
        400
      );
      await expectError(
        createExam(db, { ...baseInput, title: "A".repeat(201) }),
        ExamValidationError,
        400
      );

      // openAt >= closeAt
      await expectError(
        createExam(db, {
          ...baseInput,
          openAt: new Date("2026-12-01T10:00:00Z"),
          closeAt: new Date("2026-12-01T10:00:00Z"),
        }),
        ExamValidationError,
        400
      );

      // Numeric bounds
      for (const badNum of [
        { durationMinutes: 0 },
        { durationMinutes: 601 },
        { durationMinutes: 15.5 },
        { essayUploadGraceMinutes: -1 },
        { essayUploadGraceMinutes: 61 },
        { maxAttempts: 0 },
        { maxAttempts: 101 },
        { maxTabSwitches: -1 },
        { maxTabSwitches: 101 },
      ]) {
        await expectError(
          createExam(db, { ...baseInput, ...badNum }),
          ExamValidationError,
          400
        );
      }

      // passScore <= 0 or > totalMaxScore (10)
      await expectError(
        createExam(db, { ...baseInput, passScore: 0 }),
        ExamValidationError,
        400
      );
      await expectError(
        createExam(db, { ...baseInput, passScore: 10.5 }),
        ExamValidationError,
        400
      );

      // ON_PASS_OR_MAX_ATTEMPTS requires mode === PRACTICE and valid passScore
      await expectError(
        createExam(db, {
          ...baseInput,
          mode: ExamMode.TIMED_EXAM,
          solutionRevealRule: SolutionRevealRule.ON_PASS_OR_MAX_ATTEMPTS,
          passScore: 8,
        }),
        ExamValidationError,
        400
      );
      await expectError(
        createExam(db, {
          ...baseInput,
          mode: ExamMode.PRACTICE,
          solutionRevealRule: SolutionRevealRule.ON_PASS_OR_MAX_ATTEMPTS,
          passScore: null,
        }),
        ExamValidationError,
        400
      );

      // Invalid YouTube URL
      await expectError(
        createExam(db, {
          ...baseInput,
          solutionYoutubeUrl: "javascript:alert(1)",
        }),
        CourseValidationError,
        400
      );

      // Course & lesson from different courses in same tenant -> 400
      await expectError(
        createExam(db, {
          ...baseInput,
          courseId: treeA.course.id,
          lessonId: treeB.lesson.id,
        }),
        ExamValidationError,
        400
      );

      // Update merged-state checks: changing mode to TIMED_EXAM or lowering totalMaxScore below passScore fails
      const validPractice = await createExam(db, {
        ...baseInput,
        mode: ExamMode.PRACTICE,
        solutionRevealRule: SolutionRevealRule.ON_PASS_OR_MAX_ATTEMPTS,
        passScore: 8,
      });

      await expectError(
        updateExam(db, {
          tenantId: tenant.id,
          examId: validPractice.id,
          mode: ExamMode.TIMED_EXAM,
        }),
        ExamValidationError,
        400
      );

      await expectError(
        updateExam(db, {
          tenantId: tenant.id,
          examId: validPractice.id,
          questionsSchema: {
            part1: [{ questionNumber: 1, maxScore: 5 }],
            part2: [],
            part3: [],
            part4: [],
          },
          answerKey: { part1: { "1": "A" }, part2: {}, part3: {} },
        }),
        ExamValidationError,
        400
      );
    });

    it("rejects updateExam shifting openAt/closeAt into an inverted ClassExamOverride window and preserves DB state", async () => {
      const tenant = await createTenant("upd-ovr");
      const tree = await seedCourseTree(tenant.id, { title: "Khóa Lịch Ca" });
      const group2 = await createClassGroup(db, {
        tenantId: tenant.id,
        courseId: tree.course.id,
        name: "Ca 2 (Chiều)",
      });

      const initialOpen = new Date("2026-12-01T08:00:00Z");
      const initialClose = new Date("2026-12-01T15:00:00Z");
      const exam = await createExam(db, {
        tenantId: tenant.id,
        courseId: tree.course.id,
        title: "Đề kiểm tra theo ca",
        openAt: initialOpen,
        closeAt: initialClose,
        examPdfKey: `tenants/${tenant.id}/exams/2026/11/ovr-check.pdf`,
        questionsSchema: sampleObjectiveOnlyQuestions,
        answerKey: sampleAnswerKey,
      });

      // Ca 1 (Sáng) inherits openAt (08:00) with custom closeAt 10:00
      // Ca 2 (Chiều) has custom openAt 13:00 and inherits closeAt (15:00)
      await upsertClassExamOverrides(db, {
        tenantId: tenant.id,
        examId: exam.id,
        overrides: [
          {
            classGroupId: tree.defaultClassGroup.id,
            openAt: null,
            closeAt: new Date("2026-12-01T10:00:00Z"),
          },
          {
            classGroupId: group2.id,
            openAt: new Date("2026-12-01T13:00:00Z"),
            closeAt: null,
          },
        ],
      });

      // Shifting base openAt to 11:00 inverts Ca 1 (Sáng): 11:00 >= 10:00
      const openErr = await expectError(
        updateExam(db, {
          tenantId: tenant.id,
          examId: exam.id,
          title: "Đổi tên không được lưu",
          openAt: new Date("2026-12-01T11:00:00Z"),
        }),
        ExamValidationError,
        400,
        "INVALID_TIME_WINDOW"
      );
      expect(openErr.message).toContain(tree.defaultClassGroup.name);

      // Shifting base closeAt to 12:00 inverts Ca 2 (Chiều): 13:00 >= 12:00
      const closeErr = await expectError(
        updateExam(db, {
          tenantId: tenant.id,
          examId: exam.id,
          title: "Đổi tên không được lưu 2",
          closeAt: new Date("2026-12-01T12:00:00Z"),
        }),
        ExamValidationError,
        400,
        "INVALID_TIME_WINDOW"
      );
      expect(closeErr.message).toContain(group2.name);

      // Verify transaction rolled back and preserved DB state
      const preserved = await getTeacherExamDetail(db, {
        tenantId: tenant.id,
        examId: exam.id,
      });
      expect(preserved.title).toBe("Đề kiểm tra theo ca");
      expect(preserved.openAt).toEqual(initialOpen);
      expect(preserved.closeAt).toEqual(initialClose);
      expect(preserved.classOverrides).toHaveLength(2);
    });
  });

  describe("Review Focus #4: Cross-tenant IDOR & R2 prefix guards", () => {
    it("blocks cross-tenant R2 keys (403 CROSS_TENANT_R2_KEY), malformed keys (400), and cross-tenant Course/Lesson/Exam/ClassGroup IDOR (404)", async () => {
      const tenantA = await createTenant("idor-a");
      const tenantB = await createTenant("idor-b");
      const treeA = await seedCourseTree(tenantA.id);
      const treeB = await seedCourseTree(tenantB.id);

      const examA = await createExam(db, {
        tenantId: tenantA.id,
        courseId: treeA.course.id,
        lessonId: treeA.lesson.id,
        title: "Đề bảo mật Tenant A",
        examPdfKey: `tenants/${tenantA.id}/exams/2026/11/a.pdf`,
        solutionPdfKey: `tenants/${tenantA.id}/solutions/2026/11/a-sol.pdf`,
        questionsSchema: sampleObjectiveOnlyQuestions,
        answerKey: sampleAnswerKey,
      });

      // 1. validateExamR2Key & createExam reject cross-tenant R2 keys and prefix collisions (403 CROSS_TENANT_R2_KEY)
      await expectError(
        createExam(db, {
          tenantId: tenantB.id,
          title: "Đề trộm PDF Tenant A",
          examPdfKey: `tenants/${tenantA.id}/exams/2026/11/a.pdf`,
          questionsSchema: sampleObjectiveOnlyQuestions,
          answerKey: sampleAnswerKey,
        }),
        ExamAccessError,
        403,
        "CROSS_TENANT_R2_KEY"
      );

      await expectError(
        createExam(db, {
          tenantId: tenantB.id,
          title: "Đề prefix collision",
          examPdfKey: `tenants/${tenantB.id}2/exams/2026/11/a.pdf`,
          questionsSchema: sampleObjectiveOnlyQuestions,
          answerKey: sampleAnswerKey,
        }),
        ExamAccessError,
        403,
        "CROSS_TENANT_R2_KEY"
      );

      await expectError(
        createExam(db, {
          tenantId: tenantB.id,
          title: "Đề trộm lời giải Tenant A",
          examPdfKey: `tenants/${tenantB.id}/exams/2026/11/b.pdf`,
          solutionPdfKey: `tenants/${tenantA.id}/solutions/2026/11/a-sol.pdf`,
          questionsSchema: sampleObjectiveOnlyQuestions,
          answerKey: sampleAnswerKey,
        }),
        ExamAccessError,
        403,
        "CROSS_TENANT_R2_KEY"
      );

      // 2. Malformed R2 keys -> 400 ExamValidationError
      for (const badKey of [
        "",
        "   ",
        `tenants/${tenantB.id}/exams/`,
        `tenants/${tenantB.id}/solutions/2026/11/wrong-folder.pdf`,
        `tenants/${tenantB.id}/exams/../solutions/evil.pdf`,
        `tenants\\${tenantB.id}\\exams\\evil.pdf`,
        `tenants/${tenantB.id}/exams/has space.pdf`,
        `tenants/${tenantB.id}/exams/${"x".repeat(1020)}.pdf`,
      ]) {
        expect(() => validateExamR2Key(tenantB.id, badKey, "exams")).toThrow(
          ExamValidationError
        );
      }

      // 3. Tenant B cannot bind Tenant A's courseId or lessonId -> 404 ExamNotFoundError
      await expectError(
        createExam(db, {
          tenantId: tenantB.id,
          courseId: treeA.course.id,
          title: "Gắn nhầm khóa Tenant A",
          examPdfKey: `tenants/${tenantB.id}/exams/2026/11/b.pdf`,
          questionsSchema: sampleObjectiveOnlyQuestions,
          answerKey: sampleAnswerKey,
        }),
        ExamNotFoundError,
        404
      );

      await expectError(
        createExam(db, {
          tenantId: tenantB.id,
          lessonId: treeA.lesson.id,
          title: "Gắn nhầm bài Tenant A",
          examPdfKey: `tenants/${tenantB.id}/exams/2026/11/b.pdf`,
          questionsSchema: sampleObjectiveOnlyQuestions,
          answerKey: sampleAnswerKey,
        }),
        ExamNotFoundError,
        404
      );

      // 4. Tenant B cannot read, update, delete, get assets, or override Tenant A's exam -> 404
      await expectError(
        getTeacherExamDetail(db, { tenantId: tenantB.id, examId: examA.id }),
        ExamNotFoundError,
        404
      );
      await expectError(
        updateExam(db, {
          tenantId: tenantB.id,
          examId: examA.id,
          title: "Sửa trái phép",
        }),
        ExamNotFoundError,
        404
      );
      await expectError(
        deleteExam(db, { tenantId: tenantB.id, examId: examA.id }),
        ExamNotFoundError,
        404
      );
      await expectError(
        getTeacherExamAssetUrls(db, { tenantId: tenantB.id, examId: examA.id }),
        ExamNotFoundError,
        404
      );

      // 5. Overrides reject foreign classGroupId -> 404
      const examB = await createExam(db, {
        tenantId: tenantB.id,
        courseId: treeB.course.id,
        title: "Đề Tenant B",
        examPdfKey: `tenants/${tenantB.id}/exams/2026/11/b.pdf`,
        questionsSchema: sampleObjectiveOnlyQuestions,
        answerKey: sampleAnswerKey,
      });

      await expectError(
        upsertClassExamOverrides(db, {
          tenantId: tenantB.id,
          examId: examB.id,
          overrides: [
            {
              classGroupId: treeA.defaultClassGroup.id,
              openAt: new Date("2026-12-01T08:00:00Z"),
              closeAt: new Date("2026-12-01T10:00:00Z"),
            },
          ],
        }),
        ExamNotFoundError,
        404
      );
    });
  });

  describe("upsertClassExamOverrides", () => {
    it("saves, updates, and clears class overrides while rejecting standalone exams, wrong-course groups, duplicates, and invalid windows", async () => {
      const tenant = await createTenant("ovr");
      const tree1 = await seedCourseTree(tenant.id, { title: "Khóa 1" });
      const group2 = await createClassGroup(db, {
        tenantId: tenant.id,
        courseId: tree1.course.id,
        name: "Ca 2",
      });
      const tree2 = await seedCourseTree(tenant.id, { title: "Khóa 2" });

      const standaloneExam = await createExam(db, {
        tenantId: tenant.id,
        title: "Đề tự do",
        isPublicTrial: true,
        examPdfKey: `tenants/${tenant.id}/exams/2026/11/free.pdf`,
        questionsSchema: sampleObjectiveOnlyQuestions,
        answerKey: sampleAnswerKey,
      });

      await expectError(
        upsertClassExamOverrides(db, {
          tenantId: tenant.id,
          examId: standaloneExam.id,
          overrides: [{ classGroupId: tree1.defaultClassGroup.id }],
        }),
        ExamValidationError,
        400
      );

      const courseExam = await createExam(db, {
        tenantId: tenant.id,
        courseId: tree1.course.id,
        title: "Đề theo ca",
        openAt: new Date("2026-12-01T08:00:00Z"),
        closeAt: new Date("2026-12-01T10:00:00Z"),
        examPdfKey: `tenants/${tenant.id}/exams/2026/11/shift.pdf`,
        questionsSchema: sampleObjectiveOnlyQuestions,
        answerKey: sampleAnswerKey,
      });

      // Wrong course classGroupId -> 404
      await expectError(
        upsertClassExamOverrides(db, {
          tenantId: tenant.id,
          examId: courseExam.id,
          overrides: [{ classGroupId: tree2.defaultClassGroup.id }],
        }),
        ExamNotFoundError,
        404
      );

      // Duplicate classGroupId -> 400
      await expectError(
        upsertClassExamOverrides(db, {
          tenantId: tenant.id,
          examId: courseExam.id,
          overrides: [
            { classGroupId: tree1.defaultClassGroup.id },
            { classGroupId: tree1.defaultClassGroup.id },
          ],
        }),
        ExamValidationError,
        400
      );

      // Explicit openAt >= closeAt -> 400
      await expectError(
        upsertClassExamOverrides(db, {
          tenantId: tenant.id,
          examId: courseExam.id,
          overrides: [
            {
              classGroupId: tree1.defaultClassGroup.id,
              openAt: new Date("2026-12-01T12:00:00Z"),
              closeAt: new Date("2026-12-01T11:00:00Z"),
            },
          ],
        }),
        ExamValidationError,
        400
      );

      // Effective openAt >= exam.closeAt when override closeAt is null -> 400
      await expectError(
        upsertClassExamOverrides(db, {
          tenantId: tenant.id,
          examId: courseExam.id,
          overrides: [
            {
              classGroupId: tree1.defaultClassGroup.id,
              openAt: new Date("2026-12-01T10:30:00Z"),
              closeAt: null,
            },
          ],
        }),
        ExamValidationError,
        400
      );

      // Save two overrides then replace with one
      const saved = await upsertClassExamOverrides(db, {
        tenantId: tenant.id,
        examId: courseExam.id,
        overrides: [
          {
            classGroupId: tree1.defaultClassGroup.id,
            openAt: new Date("2026-12-01T08:00:00Z"),
            closeAt: new Date("2026-12-01T09:30:00Z"),
            isHidden: false,
          },
          {
            classGroupId: group2.id,
            openAt: null,
            closeAt: null,
            isHidden: true,
          },
        ],
      });
      expect(saved).toHaveLength(2);

      const replaced = await upsertClassExamOverrides(db, {
        tenantId: tenant.id,
        examId: courseExam.id,
        overrides: [
          {
            classGroupId: group2.id,
            openAt: new Date("2026-12-01T13:00:00Z"),
            closeAt: new Date("2026-12-01T15:00:00Z"),
            isHidden: false,
          },
        ],
      });
      expect(replaced).toHaveLength(1);
      expect(replaced[0].classGroupId).toBe(group2.id);

      const cleared = await upsertClassExamOverrides(db, {
        tenantId: tenant.id,
        examId: courseExam.id,
        overrides: [],
      });
      expect(cleared).toHaveLength(0);
    });
  });

  describe("Review Focus #5: getStudentExamSafeAccess security gates", () => {
    it("blocks unpublished, unenrolled, pending, suspended, locked-chapter, hidden-shift, and cross-tenant students; protects BEFORE_OPEN and AFTER_ALL_GROUPS_CLOSE", async () => {
      const tenantA = await createTenant("stud-a");
      const tenantB = await createTenant("stud-b");

      const tree = await seedCourseTree(tenantA.id, {
        defaultJoinCode: "EXAMCA1",
        autoApproveJoin: true,
      });
      const groupB = await createClassGroup(db, {
        tenantId: tenantA.id,
        courseId: tree.course.id,
        name: "Ca Tối",
        joinCode: "EXAMCA2",
        autoApproveJoin: true,
      });
      const manualGroup = await createClassGroup(db, {
        tenantId: tenantA.id,
        courseId: tree.course.id,
        name: "Ca Chờ Duyệt",
        joinCode: "EXAMWAIT",
        autoApproveJoin: false,
      });

      const activeStudentA = await createUser({
        tenantId: tenantA.id,
        fullName: "HS Ca 1",
      });
      const activeStudentB = await createUser({
        tenantId: tenantA.id,
        fullName: "HS Ca 2",
      });
      const pendingStudent = await createUser({
        tenantId: tenantA.id,
        fullName: "HS Chờ duyệt",
      });
      const suspendedStudent = await createUser({
        tenantId: tenantA.id,
        fullName: "HS Tạm khóa",
      });
      const unenrolledStudent = await createUser({
        tenantId: tenantA.id,
        fullName: "HS Ngoài lớp",
      });
      const foreignStudent = await createUser({
        tenantId: tenantB.id,
        fullName: "HS Tenant B",
      });

      await joinClassByCode(db, {
        tenantId: tenantA.id,
        userId: activeStudentA.id,
        joinCode: "EXAMCA1",
      });
      await joinClassByCode(db, {
        tenantId: tenantA.id,
        userId: activeStudentB.id,
        joinCode: "EXAMCA2",
      });
      await joinClassByCode(db, {
        tenantId: tenantA.id,
        userId: pendingStudent.id,
        joinCode: "EXAMWAIT",
      });
      const suspEnrollment = await joinClassByCode(db, {
        tenantId: tenantA.id,
        userId: suspendedStudent.id,
        joinCode: "EXAMCA1",
      });
      await updateEnrollmentStatus(db, {
        tenantId: tenantA.id,
        enrollmentId: suspEnrollment.id,
        status: EnrollmentStatus.SUSPENDED,
      });

      const exam = await createExam(db, {
        tenantId: tenantA.id,
        courseId: tree.course.id,
        lessonId: tree.lesson.id,
        title: "Đề kiểm tra giữa kỳ (Có tự luận)",
        mode: ExamMode.TIMED_EXAM,
        examPdfKey: `tenants/${tenantA.id}/exams/2026/11/midterm.pdf`,
        solutionPdfKey: `tenants/${tenantA.id}/solutions/2026/11/midterm-sol.pdf`,
        solutionYoutubeUrl: "https://youtu.be/dQw4w9WgXcQ",
        solutionRevealRule: SolutionRevealRule.AFTER_ALL_GROUPS_CLOSE,
        openAt: new Date("2026-12-01T08:00:00Z"),
        closeAt: new Date("2026-12-01T10:00:00Z"),
        essayUploadGraceMinutes: 5,
        questionsSchema: sampleQuestionsWithPart4,
        answerKey: sampleAnswerKey,
        isPublished: false,
      });

      // Ca 1: 08:00 -> 10:00; Ca 2: 13:00 -> 14:00 (grace 5m => reveal at 14:05); Ca Chờ Duyệt: hidden
      await upsertClassExamOverrides(db, {
        tenantId: tenantA.id,
        examId: exam.id,
        overrides: [
          {
            classGroupId: tree.defaultClassGroup.id,
            openAt: new Date("2026-12-01T08:00:00Z"),
            closeAt: new Date("2026-12-01T10:00:00Z"),
            isHidden: false,
          },
          {
            classGroupId: groupB.id,
            openAt: new Date("2026-12-01T13:00:00Z"),
            closeAt: new Date("2026-12-01T14:00:00Z"),
            isHidden: false,
          },
          {
            classGroupId: manualGroup.id,
            isHidden: true,
          },
        ],
      });

      // 1. Unpublished exam -> 403
      await expectError(
        getStudentExamSafeAccess(db, {
          tenantId: tenantA.id,
          userId: activeStudentA.id,
          examId: exam.id,
          now: new Date("2026-12-01T09:00:00Z"),
        }),
        ExamAccessError,
        403
      );

      await updateExam(db, {
        tenantId: tenantA.id,
        examId: exam.id,
        isPublished: true,
      });

      // 2. Cross-tenant access -> 404 (exam not found in Tenant B) or 403 (Tenant B user in Tenant A)
      await expectError(
        getStudentExamSafeAccess(db, {
          tenantId: tenantB.id,
          userId: foreignStudent.id,
          examId: exam.id,
          now: new Date("2026-12-01T09:00:00Z"),
        }),
        ExamNotFoundError,
        404
      );
      await expectError(
        getStudentExamSafeAccess(db, {
          tenantId: tenantA.id,
          userId: foreignStudent.id,
          examId: exam.id,
          now: new Date("2026-12-01T09:00:00Z"),
        }),
        ExamAccessError,
        403
      );

      // 3. Unenrolled, pending, suspended -> 403
      for (const blocked of [unenrolledStudent, pendingStudent, suspendedStudent]) {
        await expectError(
          getStudentExamSafeAccess(db, {
            tenantId: tenantA.id,
            userId: blocked.id,
            examId: exam.id,
            now: new Date("2026-12-01T09:00:00Z"),
          }),
          ExamAccessError,
          403
        );
      }

      // 4. BEFORE_OPEN for Ca 2 at 12:30 -> examPdfUrl MUST be null, solutions null
      const beforeOpen = await getStudentExamSafeAccess(db, {
        tenantId: tenantA.id,
        userId: activeStudentB.id,
        examId: exam.id,
        classGroupId: groupB.id,
        now: new Date("2026-12-01T12:30:00Z"),
      });
      expect(beforeOpen.availability).toBe("BEFORE_OPEN");
      expect(beforeOpen.examPdfUrl).toBeNull();
      expect(beforeOpen.reveal.canReveal).toBe(false);
      expect(beforeOpen.answerKey).toBeNull();
      expect(beforeOpen.solutionPdfUrl).toBeNull();
      expect(beforeOpen.solutionYoutubeEmbedUrl).toBeNull();

      // 5. OPEN for Ca 1 at 09:00 -> examPdfUrl issued, answers/solutions strictly null
      const openCa1 = await getStudentExamSafeAccess(db, {
        tenantId: tenantA.id,
        userId: activeStudentA.id,
        examId: exam.id,
        now: new Date("2026-12-01T09:00:00Z"),
      });
      expect(openCa1.availability).toBe("OPEN");
      expect(openCa1.examPdfUrl).toContain("r2.cloudflarestorage.com");
      expect(openCa1.questionsSchema).toEqual(sampleQuestionsWithPart4);
      expect(openCa1.reveal.canReveal).toBe(false);
      expect(openCa1.answerKey).toBeNull();
      expect(openCa1.solutionPdfUrl).toBeNull();
      expect(openCa1.solutionYoutubeEmbedUrl).toBeNull();
      expect(openCa1).not.toHaveProperty("examPdfKey");
      expect(openCa1).not.toHaveProperty("solutionPdfKey");
      expect(openCa1).not.toHaveProperty("solutionYoutubeUrl");
      expect(openCa1).not.toHaveProperty("answerKeyJson");

      // 6. Ca 1 closed at 10:30, Ca 2 still pending, and at 14:04 (during 5-min Part IV grace) -> still locked!
      const afterCa1BeforeCa2 = await getStudentExamSafeAccess(db, {
        tenantId: tenantA.id,
        userId: activeStudentA.id,
        examId: exam.id,
        now: new Date("2026-12-01T10:30:00Z"),
      });
      expect(afterCa1BeforeCa2.availability).toBe("CLOSED");
      expect(afterCa1BeforeCa2.reveal.canReveal).toBe(false);
      expect(afterCa1BeforeCa2.reveal.reason).toBe("BEFORE_CLOSE_WINDOW");
      expect(afterCa1BeforeCa2.reveal.revealAt).toEqual(
        new Date("2026-12-01T14:05:00Z")
      );
      expect(afterCa1BeforeCa2.answerKey).toBeNull();
      expect(afterCa1BeforeCa2.solutionPdfUrl).toBeNull();

      const duringGrace = await getStudentExamSafeAccess(db, {
        tenantId: tenantA.id,
        userId: activeStudentA.id,
        examId: exam.id,
        now: new Date("2026-12-01T14:04:59Z"),
      });
      expect(duringGrace.reveal.canReveal).toBe(false);
      expect(duringGrace.answerKey).toBeNull();

      // 7. At 14:05:00 (after latest close + 5m Part IV grace) -> unlocked with answerKey + solution URLs
      const afterGrace = await getStudentExamSafeAccess(db, {
        tenantId: tenantA.id,
        userId: activeStudentA.id,
        examId: exam.id,
        now: new Date("2026-12-01T14:05:00Z"),
      });
      expect(afterGrace.reveal.canReveal).toBe(true);
      expect(afterGrace.reveal.reason).toBe("ALL_GROUPS_CLOSED");
      expect(afterGrace.answerKey).toEqual(sampleAnswerKey);
      expect(afterGrace.solutionPdfUrl).toContain("r2.cloudflarestorage.com");
      expect(afterGrace.solutionYoutubeEmbedUrl).toBe(
        "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0"
      );

      // 8. Locked chapter, unpublished lesson, or unpublished course -> 403
      await updateChapter(db, {
        tenantId: tenantA.id,
        chapterId: tree.chapter.id,
        unlockLocked: true,
      });
      await expectError(
        getStudentExamSafeAccess(db, {
          tenantId: tenantA.id,
          userId: activeStudentA.id,
          examId: exam.id,
          now: new Date("2026-12-01T09:00:00Z"),
        }),
        ExamAccessError,
        403
      );
      await updateChapter(db, {
        tenantId: tenantA.id,
        chapterId: tree.chapter.id,
        unlockLocked: false,
      });

      await updateLesson(db, {
        tenantId: tenantA.id,
        lessonId: tree.lesson.id,
        isPublished: false,
      });
      await expectError(
        getStudentExamSafeAccess(db, {
          tenantId: tenantA.id,
          userId: activeStudentA.id,
          examId: exam.id,
          now: new Date("2026-12-01T09:00:00Z"),
        }),
        ExamAccessError,
        403
      );
      await updateLesson(db, {
        tenantId: tenantA.id,
        lessonId: tree.lesson.id,
        isPublished: true,
      });

      await updateCourse(db, {
        tenantId: tenantA.id,
        courseId: tree.course.id,
        isPublished: false,
      });
      await expectError(
        getStudentExamSafeAccess(db, {
          tenantId: tenantA.id,
          userId: activeStudentA.id,
          examId: exam.id,
          now: new Date("2026-12-01T09:00:00Z"),
        }),
        ExamAccessError,
        403
      );
      await updateCourse(db, {
        tenantId: tenantA.id,
        courseId: tree.course.id,
        isPublished: true,
      });

      // 9. Hidden shift -> 403 even if active enrollment exists
      await upsertClassExamOverrides(db, {
        tenantId: tenantA.id,
        examId: exam.id,
        overrides: [
          {
            classGroupId: tree.defaultClassGroup.id,
            isHidden: true,
          },
        ],
      });
      await expectError(
        getStudentExamSafeAccess(db, {
          tenantId: tenantA.id,
          userId: activeStudentA.id,
          examId: exam.id,
          now: new Date("2026-12-01T09:00:00Z"),
        }),
        ExamAccessError,
        403
      );
    });

    it("evaluates ON_PASS_OR_MAX_ATTEMPTS from ExamAttempt records and allows isPublicTrial without enrollment", async () => {
      const tenant = await createTenant("pass-rule");
      const student = await createUser({ tenantId: tenant.id });

      const practiceExam = await createExam(db, {
        tenantId: tenant.id,
        title: "Đề luyện tập đạt 8 điểm",
        mode: ExamMode.PRACTICE,
        isPublicTrial: true,
        examPdfKey: `tenants/${tenant.id}/exams/2026/11/practice.pdf`,
        solutionPdfKey: `tenants/${tenant.id}/solutions/2026/11/practice-sol.pdf`,
        solutionRevealRule: SolutionRevealRule.ON_PASS_OR_MAX_ATTEMPTS,
        passScore: 8.0,
        maxAttempts: 2,
        questionsSchema: sampleObjectiveOnlyQuestions,
        answerKey: sampleAnswerKey,
        isPublished: true,
      });

      // Attempt IN_PROGRESS does not count; SUBMITTED 6.5 < 8.0 -> locked
      await db.examAttempt.create({
        data: {
          examId: practiceExam.id,
          userId: student.id,
          status: AttemptStatus.IN_PROGRESS,
          autoScore: 10,
        },
      });
      await db.examAttempt.create({
        data: {
          examId: practiceExam.id,
          userId: student.id,
          status: AttemptStatus.SUBMITTED,
          autoScore: 6.5,
          totalScore: 6.5,
        },
      });

      const firstCheck = await getStudentExamSafeAccess(db, {
        tenantId: tenant.id,
        userId: student.id,
        examId: practiceExam.id,
      });
      expect(firstCheck.attemptProgress).toEqual({
        attemptsUsed: 1,
        latestOrBestScore: 6.5,
      });
      expect(firstCheck.reveal).toEqual({
        canReveal: false,
        revealAt: null,
        reason: "PASS_OR_ATTEMPTS_REQUIRED",
      });
      expect(firstCheck.answerKey).toBeNull();
      expect(firstCheck.solutionPdfUrl).toBeNull();

      // Second attempt GRADED 8.5 >= 8.0 -> PASS_SCORE_MET
      await db.examAttempt.create({
        data: {
          examId: practiceExam.id,
          userId: student.id,
          status: AttemptStatus.GRADED,
          autoScore: 8.5,
          totalScore: 8.5,
        },
      });

      const passedCheck = await getStudentExamSafeAccess(db, {
        tenantId: tenant.id,
        userId: student.id,
        examId: practiceExam.id,
      });
      expect(passedCheck.attemptProgress).toEqual({
        attemptsUsed: 2,
        latestOrBestScore: 8.5,
      });
      expect(passedCheck.reveal).toEqual({
        canReveal: true,
        revealAt: null,
        reason: "PASS_SCORE_MET",
      });
      expect(passedCheck.answerKey).toEqual(sampleAnswerKey);
      expect(passedCheck.solutionPdfUrl).toContain("r2.cloudflarestorage.com");
    });

    it("never leaks answerKey or solutions when BEFORE_OPEN even if solutionRevealRule is IMMEDIATELY", async () => {
      const tenant = await createTenant("before-open-imm");
      const student = await createUser({ tenantId: tenant.id });

      const upcomingTrial = await createExam(db, {
        tenantId: tenant.id,
        title: "Đề sắp mở",
        isPublicTrial: true,
        mode: ExamMode.PRACTICE,
        examPdfKey: `tenants/${tenant.id}/exams/2026/11/upcoming.pdf`,
        solutionPdfKey: `tenants/${tenant.id}/solutions/2026/11/upcoming-sol.pdf`,
        solutionYoutubeUrl: "https://youtu.be/dQw4w9WgXcQ",
        solutionRevealRule: SolutionRevealRule.IMMEDIATELY,
        openAt: new Date("2026-12-05T08:00:00Z"),
        closeAt: new Date("2026-12-05T10:00:00Z"),
        questionsSchema: sampleObjectiveOnlyQuestions,
        answerKey: sampleAnswerKey,
        isPublished: true,
      });

      const access = await getStudentExamSafeAccess(db, {
        tenantId: tenant.id,
        userId: student.id,
        examId: upcomingTrial.id,
        now: new Date("2026-12-05T07:55:00Z"),
      });

      expect(access.availability).toBe("BEFORE_OPEN");
      expect(access.examPdfUrl).toBeNull();
      expect(access.reveal.canReveal).toBe(false);
      expect(access.answerKey).toBeNull();
      expect(access.solutionPdfUrl).toBeNull();
      expect(access.solutionYoutubeEmbedUrl).toBeNull();
    });

    it("gates IMMEDIATELY reveal rule behind at least 1 finished submission (SUBMIT_REQUIRED before submit, IMMEDIATELY after submit)", async () => {
      const tenant = await createTenant("imm-gate");
      const student = await createUser({ tenantId: tenant.id });

      const immediateExam = await createExam(db, {
        tenantId: tenant.id,
        title: "Đề mở đáp án ngay sau nộp",
        isPublicTrial: true,
        mode: ExamMode.PRACTICE,
        examPdfKey: `tenants/${tenant.id}/exams/2026/11/imm.pdf`,
        solutionPdfKey: `tenants/${tenant.id}/solutions/2026/11/imm-sol.pdf`,
        solutionYoutubeUrl: "https://youtu.be/dQw4w9WgXcQ",
        solutionRevealRule: SolutionRevealRule.IMMEDIATELY,
        openAt: new Date("2026-12-01T08:00:00Z"),
        closeAt: new Date("2026-12-01T10:00:00Z"),
        questionsSchema: sampleObjectiveOnlyQuestions,
        answerKey: sampleAnswerKey,
        isPublished: true,
      });

      // An IN_PROGRESS attempt must still be locked with SUBMIT_REQUIRED
      await db.examAttempt.create({
        data: {
          examId: immediateExam.id,
          userId: student.id,
          status: AttemptStatus.IN_PROGRESS,
        },
      });

      const beforeSubmit = await getStudentExamSafeAccess(db, {
        tenantId: tenant.id,
        userId: student.id,
        examId: immediateExam.id,
        now: new Date("2026-12-01T09:00:00Z"),
      });
      expect(beforeSubmit.availability).toBe("OPEN");
      expect(beforeSubmit.examPdfUrl).toContain("r2.cloudflarestorage.com");
      expect(beforeSubmit.attemptProgress).toEqual({
        attemptsUsed: 0,
        latestOrBestScore: null,
      });
      expect(beforeSubmit.reveal).toEqual({
        canReveal: false,
        revealAt: null,
        reason: "SUBMIT_REQUIRED",
      });
      expect(beforeSubmit.answerKey).toBeNull();
      expect(beforeSubmit.solutionPdfUrl).toBeNull();
      expect(beforeSubmit.solutionYoutubeEmbedUrl).toBeNull();

      // After submitting a finished attempt, solutions unlock under IMMEDIATELY
      await db.examAttempt.create({
        data: {
          examId: immediateExam.id,
          userId: student.id,
          status: AttemptStatus.SUBMITTED,
          autoScore: 7.5,
          totalScore: 7.5,
          submittedAt: new Date("2026-12-01T09:15:00Z"),
        },
      });

      const afterSubmit = await getStudentExamSafeAccess(db, {
        tenantId: tenant.id,
        userId: student.id,
        examId: immediateExam.id,
        now: new Date("2026-12-01T09:16:00Z"),
      });
      expect(afterSubmit.attemptProgress).toEqual({
        attemptsUsed: 1,
        latestOrBestScore: 7.5,
      });
      expect(afterSubmit.reveal).toEqual({
        canReveal: true,
        revealAt: null,
        reason: "IMMEDIATELY",
      });
      expect(afterSubmit.answerKey).toEqual(sampleAnswerKey);
      expect(afterSubmit.solutionPdfUrl).toContain("r2.cloudflarestorage.com");
      expect(afterSubmit.solutionYoutubeEmbedUrl).toBe(
        "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0"
      );
    });

    it("exposes attemptCount/finishedAttemptCount and performs opt-in objective re-grading while preserving Part IV and answersUpdatedAt", async () => {
      const tenant = await createTenant("regrade-ten");
      const student1 = await createUser({ tenantId: tenant.id, fullName: "HS 1" });
      const student2 = await createUser({ tenantId: tenant.id, fullName: "HS 2" });
      const student3 = await createUser({ tenantId: tenant.id, fullName: "HS 3" });
      const student4 = await createUser({ tenantId: tenant.id, fullName: "HS 4" });

      const initialSchema: ExamQuestionsSchema = {
        part1: [
          { questionNumber: 1, maxScore: 2 },
          { questionNumber: 2, maxScore: 2 },
        ],
        part2: [{ questionNumber: 1, maxScore: 2 }],
        part3: [{ questionNumber: 1, maxScore: 1 }],
        part4: [{ questionNumber: 1, maxScore: 3, title: "Tự luận" }],
      };
      const initialKey: ExamAnswerKey = {
        part1: { "1": "A", "2": "B" },
        part2: { "1": [true, true, false, false] },
        part3: { "1": ["5"] },
      };

      const exam = await createExam(db, {
        tenantId: tenant.id,
        title: "Đề chấm lại",
        mode: ExamMode.TIMED_EXAM,
        examPdfKey: `tenants/${tenant.id}/exams/2026/12/regrade.pdf`,
        trueFalseScoringMode: TrueFalseScoringMode.PROGRESSIVE_2018,
        questionsSchema: initialSchema,
        answerKey: initialKey,
        isPublished: true,
      });

      const preservedUpdatedAt = new Date("2026-12-01T10:00:00.000Z");
      const answersPayload = {
        part1: { "1": "B", "2": "B" },
        part2: { "1": [true, false, false, false] }, // 3/4 correct (0.5 * 2 = 1 in PROGRESSIVE_2018; 0.75 * 2 = 1.5 in EQUAL_SPLIT)
        part3: { "1": "5" },
      };

      // Graded Part IV attempt (essayScore: 2.5 preserved)
      const gradedAttempt = await db.examAttempt.create({
        data: {
          examId: exam.id,
          userId: student1.id,
          status: AttemptStatus.GRADED,
          answersJson: answersPayload,
          answersUpdatedAt: preservedUpdatedAt,
          essayScoresJson: { "1": 2.5 },
          essayScore: 2.5,
          teacherComment: "Bài làm cẩn thận",
          autoScore: 4,
          totalScore: 6.5,
          submittedAt: new Date("2026-12-01T10:05:00Z"),
        },
      });
      // WAITING_ESSAY attempt
      const waitingAttempt = await db.examAttempt.create({
        data: {
          examId: exam.id,
          userId: student2.id,
          status: AttemptStatus.WAITING_ESSAY,
          answersJson: answersPayload,
          answersUpdatedAt: preservedUpdatedAt,
          autoScore: 4,
          totalScore: null,
          submittedAt: new Date("2026-12-01T10:05:00Z"),
        },
      });
      // MCQ_LOCKED_UPLOADING_ESSAY attempt
      const lockedAttempt = await db.examAttempt.create({
        data: {
          examId: exam.id,
          userId: student3.id,
          status: AttemptStatus.MCQ_LOCKED_UPLOADING_ESSAY,
          answersJson: answersPayload,
          answersUpdatedAt: preservedUpdatedAt,
          autoScore: 4,
          totalScore: null,
        },
      });
      // IN_PROGRESS attempt (untouched)
      const openAttempt = await db.examAttempt.create({
        data: {
          examId: exam.id,
          userId: student4.id,
          status: AttemptStatus.IN_PROGRESS,
          answersJson: answersPayload,
          answersUpdatedAt: preservedUpdatedAt,
          autoScore: null,
          totalScore: null,
        },
      });

      const detail = await getTeacherExamDetail(db, {
        tenantId: tenant.id,
        examId: exam.id,
      });
      expect(detail.attemptCount).toBe(4);
      expect(detail.finishedAttemptCount).toBe(2);

      // Update key & scoring mode WITHOUT regradeExistingAttempts -> scores untouched
      const nextKey: ExamAnswerKey = {
        part1: { "1": "B", "2": "B" },
        part2: { "1": [true, true, false, false] },
        part3: { "1": ["5"] },
      };
      const noRegrade = await updateExam(db, {
        tenantId: tenant.id,
        examId: exam.id,
        trueFalseScoringMode: TrueFalseScoringMode.EQUAL_SPLIT,
        answerKey: nextKey,
      });
      expect(noRegrade.regradedAttemptCount).toBe(0);
      expect(
        (await db.examAttempt.findUniqueOrThrow({ where: { id: gradedAttempt.id } }))
          .totalScore
      ).toBe(6.5);

      // Opt-in regradeExistingAttempts: true -> Part1: 2+2=4, Part2: 1.5 (EQUAL_SPLIT 3/4*2), Part3: 1 => autoScore = 6.5
      const regraded = await updateExam(db, {
        tenantId: tenant.id,
        examId: exam.id,
        regradeExistingAttempts: true,
      });
      expect(regraded.regradedAttemptCount).toBe(3);

      const gradedAfter = await db.examAttempt.findUniqueOrThrow({
        where: { id: gradedAttempt.id },
      });
      expect(gradedAfter.autoScore).toBe(6.5);
      expect(gradedAfter.essayScore).toBe(2.5);
      expect(gradedAfter.essayScoresJson).toEqual({ "1": 2.5 });
      expect(gradedAfter.teacherComment).toBe("Bài làm cẩn thận");
      expect(gradedAfter.totalScore).toBe(9);
      expect(gradedAfter.status).toBe(AttemptStatus.GRADED);
      expect(gradedAfter.answersJson).toEqual(answersPayload);
      expect(gradedAfter.answersUpdatedAt?.toISOString()).toBe(
        preservedUpdatedAt.toISOString()
      );
      expect(gradedAfter.autoComment).toBeTruthy();

      const waitingAfter = await db.examAttempt.findUniqueOrThrow({
        where: { id: waitingAttempt.id },
      });
      expect(waitingAfter.autoScore).toBe(6.5);
      expect(waitingAfter.totalScore).toBeNull();
      expect(waitingAfter.status).toBe(AttemptStatus.WAITING_ESSAY);
      expect(waitingAfter.answersUpdatedAt?.toISOString()).toBe(
        preservedUpdatedAt.toISOString()
      );

      const lockedAfter = await db.examAttempt.findUniqueOrThrow({
        where: { id: lockedAttempt.id },
      });
      expect(lockedAfter.autoScore).toBe(6.5);
      expect(lockedAfter.totalScore).toBeNull();
      expect(lockedAfter.status).toBe(AttemptStatus.MCQ_LOCKED_UPLOADING_ESSAY);
      expect(lockedAfter.answersUpdatedAt?.toISOString()).toBe(
        preservedUpdatedAt.toISOString()
      );

      const openAfter = await db.examAttempt.findUniqueOrThrow({
        where: { id: openAttempt.id },
      });
      expect(openAfter.autoScore).toBeNull();
      expect(openAfter.totalScore).toBeNull();

      // Removing Part IV transitions WAITING_ESSAY -> GRADED cleanly
      await updateExam(db, {
        tenantId: tenant.id,
        examId: exam.id,
        questionsSchema: {
          part1: initialSchema.part1,
          part2: initialSchema.part2,
          part3: initialSchema.part3,
          part4: [],
        },
        regradeExistingAttempts: true,
      });
      const waitingPromoted = await db.examAttempt.findUniqueOrThrow({
        where: { id: waitingAttempt.id },
      });
      expect(waitingPromoted.status).toBe(AttemptStatus.GRADED);
      expect(waitingPromoted.totalScore).toBe(6.5);
    });

    it("clones an exam safely as an unpublished 0-attempt copy and guards shared R2 keys on delete/update", async () => {
      const deleteSpy = vi
        .spyOn(r2Module, "deleteObjectFromR2BestEffort")
        .mockResolvedValue(undefined);

      try {
        const tenantA = await createTenant("clone-a");
        const tenantB = await createTenant("clone-b");
        const treeA = await seedCourseTree(tenantA.id);
        const studentA = await createUser({ tenantId: tenantA.id });

        const longTitle = "Đề ".repeat(65).trim(); // 195 chars -> forces truncation with " (Bản sao)"
        const examPdfKey = `tenants/${tenantA.id}/exams/2026/12/source.pdf`;
        const solutionPdfKey = `tenants/${tenantA.id}/solutions/2026/12/source-sol.pdf`;

        const source = await createExam(db, {
          tenantId: tenantA.id,
          courseId: treeA.course.id,
          lessonId: treeA.lesson.id,
          title: longTitle,
          mode: ExamMode.TIMED_EXAM,
          examPdfKey,
          solutionPdfKey,
          questionsSchema: sampleObjectiveOnlyQuestions,
          answerKey: sampleAnswerKey,
          isPublished: true,
        });
        await db.examAttempt.create({
          data: {
            examId: source.id,
            userId: studentA.id,
            status: AttemptStatus.SUBMITTED,
            autoScore: 8,
            totalScore: 8,
          },
        });
        await upsertClassExamOverrides(db, {
          tenantId: tenantA.id,
          examId: source.id,
          overrides: [
            {
              classGroupId: treeA.defaultClassGroup.id,
              isHidden: true,
            },
          ],
        });

        await expectError(
          cloneExam(db, { tenantId: tenantB.id, examId: source.id }),
          ExamNotFoundError,
          404
        );

        const cloned = await cloneExam(db, {
          tenantId: tenantA.id,
          examId: source.id,
        });
        expect(cloned.id).not.toBe(source.id);
        expect(cloned.title.endsWith(" (Bản sao)")).toBe(true);
        expect(cloned.title.length).toBeLessThanOrEqual(200);
        expect(cloned.isPublished).toBe(false);
        expect(cloned.attemptCount).toBe(0);
        expect(cloned.overrideCount).toBe(0);
        expect(cloned.courseId).toBe(treeA.course.id);

        // Deleting source while clone still references the R2 keys must NOT delete R2 objects
        await deleteExam(db, { tenantId: tenantA.id, examId: source.id });
        expect(deleteSpy).not.toHaveBeenCalled();

        // Replacing solutionPdfKey on clone deletes old solutionPdfKey (now unreferenced)
        await updateExam(db, {
          tenantId: tenantA.id,
          examId: cloned.id,
          solutionPdfKey: null,
        });
        expect(deleteSpy).toHaveBeenCalledTimes(1);
        expect(deleteSpy).toHaveBeenCalledWith(tenantA.id, solutionPdfKey);

        // Deleting clone removes final reference to examPdfKey -> R2 deleted
        deleteSpy.mockClear();
        await deleteExam(db, { tenantId: tenantA.id, examId: cloned.id });
        expect(deleteSpy).toHaveBeenCalledTimes(1);
        expect(deleteSpy).toHaveBeenCalledWith(tenantA.id, examPdfKey);
      } finally {
        deleteSpy.mockRestore();
      }
    });

    it("normalizes short youtu.be URL on updateExam and clears ExamBuilderWorkspace dirty state after re-sync", async () => {
      const tenant = await createTenant("exam-yt-sync");
      const tree = await seedCourseTree(tenant.id);
      const exam = await createExam(db, {
        tenantId: tenant.id,
        courseId: tree.course.id,
        lessonId: tree.lesson.id,
        title: "Đề YouTube Sync",
        examPdfKey: `tenants/${tenant.id}/exams/2026/12/yt.pdf`,
        questionsSchema: sampleObjectiveOnlyQuestions,
        answerKey: sampleAnswerKey,
      });

      const updated = await updateExam(db, {
        tenantId: tenant.id,
        examId: exam.id,
        solutionYoutubeUrl: "https://youtu.be/dQw4w9WgXcQ",
      });
      expect(updated.solutionYoutubeUrl).toBe(
        "https://www.youtube.com/watch?v=dQw4w9WgXcQ"
      );

      const detail = await getTeacherExamDetail(db, {
        tenantId: tenant.id,
        examId: exam.id,
      });
      const detailDto: ExamDetailDto = {
        ...detail,
        openAt: detail.openAt ? detail.openAt.toISOString() : null,
        closeAt: detail.closeAt ? detail.closeAt.toISOString() : null,
        createdAt: detail.createdAt.toISOString(),
        updatedAt: detail.updatedAt.toISOString(),
        classOverrides: detail.classOverrides.map((ov) => ({
          ...ov,
          openAt: ov.openAt ? ov.openAt.toISOString() : null,
          closeAt: ov.closeAt ? ov.closeAt.toISOString() : null,
          createdAt: ov.createdAt.toISOString(),
          updatedAt: ov.updatedAt.toISOString(),
        })),
        courseClassGroups: detail.courseClassGroups.map((cg) => ({
          ...cg,
          createdAt: cg.createdAt.toISOString(),
        })),
      };

      const staleClientFields = {
        ...extractSyncedFormFieldsFromExamDetail(detailDto),
        solutionYoutubeUrl: "https://youtu.be/dQw4w9WgXcQ",
      };
      expect(
        isExamBuilderFormDirty({
          mode: "edit",
          savedExam: detailDto,
          initialBinding: {
            courseId: detailDto.courseId ?? "",
            lessonId: detailDto.lessonId ?? "",
          },
          current: staleClientFields,
        })
      ).toBe(true);

      const resyncedClientFields = extractSyncedFormFieldsFromExamDetail(detailDto);
      expect(
        isExamBuilderFormDirty({
          mode: "edit",
          savedExam: detailDto,
          initialBinding: {
            courseId: detailDto.courseId ?? "",
            lessonId: detailDto.lessonId ?? "",
          },
          current: resyncedClientFields,
        })
      ).toBe(false);
    });

    it("rejects V8 calendar rollover and invalid ISO date strings on createExam, updateExam, and upsertClassExamOverrides", async () => {
      const tenant = await createTenant("rollover-dates");
      const tree = await seedCourseTree(tenant.id);
      const validExam = await createExam(db, {
        tenantId: tenant.id,
        courseId: tree.course.id,
        lessonId: tree.lesson.id,
        title: "Đề hợp lệ kiểm tra ngày",
        examPdfKey: `tenants/${tenant.id}/exams/2026/12/valid-dates.pdf`,
        questionsSchema: sampleObjectiveOnlyQuestions,
        answerKey: sampleAnswerKey,
      });

      const invalidDateStrings = [
        "2026-02-30",
        "2026-02-30T16:59:59.999Z",
        "2026-04-31",
        "2025-02-29T10:00:00Z",
        "not-a-date",
      ];

      for (const badDate of invalidDateStrings) {
        await expectError(
          createExam(db, {
            tenantId: tenant.id,
            title: "Đề ngày lỗi",
            examPdfKey: `tenants/${tenant.id}/exams/2026/12/bad-open.pdf`,
            questionsSchema: sampleObjectiveOnlyQuestions,
            answerKey: sampleAnswerKey,
            openAt: badDate,
          }),
          ExamValidationError,
          400,
          "INVALID_DATE"
        );

        await expectError(
          updateExam(db, {
            tenantId: tenant.id,
            examId: validExam.id,
            closeAt: badDate,
          }),
          ExamValidationError,
          400,
          "INVALID_DATE"
        );

        await expectError(
          upsertClassExamOverrides(db, {
            tenantId: tenant.id,
            examId: validExam.id,
            overrides: [
              {
                classGroupId: tree.defaultClassGroup.id,
                openAt: badDate,
              },
            ],
          }),
          ExamValidationError,
          400,
          "INVALID_DATE"
        );
      }
    });

    it("bypasses paywall in getStudentExamSafeAccess only while a non-expired open attempt exists, and gates reveal when hardCutoffAtClose=false", async () => {
      const tenant = await createTenant("svc-paywall-nhc");
      const tree = await seedCourseTree(tenant.id);
      const student = await createUser({ tenantId: tenant.id });
      await joinClassByCode(db, {
        tenantId: tenant.id,
        userId: student.id,
        joinCode: tree.defaultClassGroup.joinCode,
      });

      await db.classGroup.update({
        where: { id: tree.defaultClassGroup.id },
        data: { billingMode: BillingMode.ONE_TIME, tuitionAmount: 500_000 },
      });

      const exam = await createExam(db, {
        tenantId: tenant.id,
        courseId: tree.course.id,
        lessonId: tree.lesson.id,
        title: "Đề kiểm tra paywall & không cắt cứng",
        mode: ExamMode.TIMED_EXAM,
        examPdfKey: `tenants/${tenant.id}/exams/2026/12/pw-nhc.pdf`,
        solutionPdfKey: `tenants/${tenant.id}/solutions/2026/12/pw-nhc-sol.pdf`,
        solutionRevealRule: SolutionRevealRule.AFTER_OWN_GROUP_CLOSE,
        openAt: new Date("2026-12-01T08:00:00Z"),
        closeAt: new Date("2026-12-01T10:00:00Z"),
        durationMinutes: 60,
        hardCutoffAtClose: false,
        essayUploadGraceMinutes: 5,
        questionsSchema: sampleQuestionsWithPart4,
        answerKey: sampleAnswerKey,
        isPublished: true,
      });

      // No open attempt + unpaid ONE_TIME -> 403
      await expectError(
        getStudentExamSafeAccess(db, {
          tenantId: tenant.id,
          userId: student.id,
          examId: exam.id,
          now: new Date("2026-12-01T09:00:00Z"),
        }),
        TuitionPaymentRequiredError,
        403
      );

      // Non-expired IN_PROGRESS attempt -> allowed, and reveal stays locked at closeAt + 5m until closeAt + 60m + 5m
      const openAttempt = await db.examAttempt.create({
        data: {
          examId: exam.id,
          userId: student.id,
          classGroupId: tree.defaultClassGroup.id,
          status: AttemptStatus.IN_PROGRESS,
          startedAt: new Date("2026-12-01T09:50:00Z"),
          mcqDeadlineAt: new Date("2026-12-01T10:50:00Z"),
          essayDeadlineAt: new Date("2026-12-01T10:55:00Z"),
        },
      });

      const accessWhileOpen = await getStudentExamSafeAccess(db, {
        tenantId: tenant.id,
        userId: student.id,
        examId: exam.id,
        now: new Date("2026-12-01T10:10:00Z"),
      });
      expect(accessWhileOpen.id).toBe(exam.id);
      expect(accessWhileOpen.reveal.canReveal).toBe(false);
      expect(accessWhileOpen.reveal.revealAt).toEqual(
        new Date("2026-12-01T11:05:00Z")
      );
      expect(accessWhileOpen.answerKey).toBeNull();

      // Finish attempt -> paywall blocks access again!
      await db.examAttempt.update({
        where: { id: openAttempt.id },
        data: { status: AttemptStatus.WAITING_ESSAY, submittedAt: new Date("2026-12-01T10:15:00Z") },
      });

      await expectError(
        getStudentExamSafeAccess(db, {
          tenantId: tenant.id,
          userId: student.id,
          examId: exam.id,
          now: new Date("2026-12-01T10:16:00Z"),
        }),
        TuitionPaymentRequiredError,
        403
      );

      // Settle tuition -> reveal unlocks only at 11:05:00
      await db.tuitionInvoice.create({
        data: {
          tenantId: tenant.id,
          userId: student.id,
          classGroupId: tree.defaultClassGroup.id,
          transferCode: `WDH-${tenant.id.slice(-6)}-1`,
          amount: 500_000,
          status: InvoiceStatus.PAID_OFFLINE,
        },
      });

      const unlockedAccess = await getStudentExamSafeAccess(db, {
        tenantId: tenant.id,
        userId: student.id,
        examId: exam.id,
        now: new Date("2026-12-01T11:05:00Z"),
      });
      expect(unlockedAccess.reveal.canReveal).toBe(true);
      expect(unlockedAccess.answerKey).toEqual(sampleAnswerKey);
      expect(unlockedAccess.solutionPdfUrl).toContain("r2.cloudflarestorage.com");
    });

    it("recomputes/clamps Part IV scores, preserves 0-photo SUBMITTED attempts, and clears essay fields when Part IV is removed during regrade", async () => {
      const tenant = await createTenant("regrade-p4-edge");
      const gradedStudent = await createUser({ tenantId: tenant.id, fullName: "Graded HS" });
      const submittedStudent = await createUser({ tenantId: tenant.id, fullName: "Submitted HS" });

      const initialSchema: ExamQuestionsSchema = {
        part1: [{ questionNumber: 1, maxScore: 4 }],
        part2: [],
        part3: [],
        part4: [
          { questionNumber: 1, maxScore: 4, title: "Bài 1" },
          { questionNumber: 2, maxScore: 2, title: "Bài 2" },
        ],
      };
      const initialKey: ExamAnswerKey = {
        part1: { "1": "A" },
        part2: {},
        part3: {},
      };

      const exam = await createExam(db, {
        tenantId: tenant.id,
        title: "Đề regrade Part IV edge",
        mode: ExamMode.PRACTICE,
        examPdfKey: `tenants/${tenant.id}/exams/2026/12/regrade-p4.pdf`,
        questionsSchema: initialSchema,
        answerKey: initialKey,
        isPublished: true,
      });

      const gradedAttempt = await db.examAttempt.create({
        data: {
          examId: exam.id,
          userId: gradedStudent.id,
          status: AttemptStatus.GRADED,
          answersJson: { part1: { "1": "A" } },
          essayScoresJson: { "1": 3.5, "2": 1.5 },
          essayScore: 5.0,
          autoScore: 4,
          totalScore: 9,
          submittedAt: new Date("2026-12-01T10:00:00Z"),
        },
      });

      // Lower Q1 maxScore to 3 and drop Q2 -> essayScore clamps Q1 to 3 and removes Q2
      await updateExam(db, {
        tenantId: tenant.id,
        examId: exam.id,
        questionsSchema: {
          part1: [{ questionNumber: 1, maxScore: 4 }],
          part2: [],
          part3: [],
          part4: [{ questionNumber: 1, maxScore: 3, title: "Bài 1" }],
        },
        regradeExistingAttempts: true,
      });

      const afterClamp = await db.examAttempt.findUniqueOrThrow({
        where: { id: gradedAttempt.id },
      });
      expect(afterClamp.status).toBe(AttemptStatus.GRADED);
      expect(afterClamp.essayScore).toBe(3);
      expect(afterClamp.essayScoresJson).toEqual({ "1": 3 });
      expect(afterClamp.totalScore).toBe(7);

      // Remove Part IV completely -> clears essayScore & essayScoresJson
      await updateExam(db, {
        tenantId: tenant.id,
        examId: exam.id,
        questionsSchema: {
          part1: [{ questionNumber: 1, maxScore: 4 }],
          part2: [],
          part3: [],
          part4: [],
        },
        regradeExistingAttempts: true,
      });

      const afterRemovePart4 = await db.examAttempt.findUniqueOrThrow({
        where: { id: gradedAttempt.id },
      });
      expect(afterRemovePart4.status).toBe(AttemptStatus.GRADED);
      expect(afterRemovePart4.essayScore).toBeNull();
      expect(afterRemovePart4.essayScoresJson).toBeNull();
      expect(afterRemovePart4.totalScore).toBe(4);

      // Create a 0-photo SUBMITTED attempt, then add Part IV -> must preserve SUBMITTED
      const submittedAttempt = await db.examAttempt.create({
        data: {
          examId: exam.id,
          userId: submittedStudent.id,
          status: AttemptStatus.SUBMITTED,
          answersJson: { part1: { "1": "A" } },
          autoScore: 4,
          totalScore: 4,
          submittedAt: new Date("2026-12-01T10:05:00Z"),
        },
      });

      await updateExam(db, {
        tenantId: tenant.id,
        examId: exam.id,
        questionsSchema: initialSchema,
        regradeExistingAttempts: true,
      });

      const afterAddPart4 = await db.examAttempt.findUniqueOrThrow({
        where: { id: submittedAttempt.id },
      });
      expect(afterAddPart4.status).toBe(AttemptStatus.SUBMITTED);
      expect(afterAddPart4.totalScore).toBe(4);
    });

    it("cleans up unreferenced exam/solution R2 keys via cleanupOrphanedExamAssetKey with tenant & reference guards", async () => {
      const deleteSpy = vi
        .spyOn(r2Module, "deleteObjectFromR2BestEffort")
        .mockResolvedValue(undefined);

      try {
        const tenantA = await createTenant("clean-ex-a");
        const tenantB = await createTenant("clean-ex-b");

        const committedExamKey = `tenants/${tenantA.id}/exams/2026/12/committed.pdf`;
        const committedSolKey = `tenants/${tenantA.id}/solutions/2026/12/committed-sol.pdf`;
        const orphanExamKey = `tenants/${tenantA.id}/exams/2026/12/orphan.pdf`;
        const orphanSolKey = `tenants/${tenantA.id}/solutions/2026/12/orphan-sol.pdf`;

        await createExam(db, {
          tenantId: tenantA.id,
          title: "Đề tham chiếu R2",
          examPdfKey: committedExamKey,
          solutionPdfKey: committedSolKey,
          questionsSchema: sampleObjectiveOnlyQuestions,
          answerKey: sampleAnswerKey,
        });

        expect(
          await cleanupOrphanedExamAssetKey(db, {
            tenantId: tenantA.id,
            assetKey: committedExamKey,
          })
        ).toEqual({ deleted: false });
        expect(
          await cleanupOrphanedExamAssetKey(db, {
            tenantId: tenantA.id,
            assetKey: committedSolKey,
          })
        ).toEqual({ deleted: false });
        expect(deleteSpy).not.toHaveBeenCalled();

        await expectError(
          cleanupOrphanedExamAssetKey(db, {
            tenantId: tenantA.id,
            assetKey: `tenants/${tenantB.id}/exams/2026/12/b.pdf`,
          }),
          ExamAccessError,
          403
        );
        await expectError(
          cleanupOrphanedExamAssetKey(db, {
            tenantId: tenantA.id,
            assetKey: `tenants/${tenantA.id}/lessons/2026/12/wrong.pdf`,
          }),
          ExamValidationError,
          400
        );

        expect(
          await cleanupOrphanedExamAssetKey(db, {
            tenantId: tenantA.id,
            assetKey: orphanExamKey,
          })
        ).toEqual({ deleted: true });
        expect(
          await cleanupOrphanedExamAssetKey(db, {
            tenantId: tenantA.id,
            assetKey: orphanSolKey,
          })
        ).toEqual({ deleted: true });
        expect(deleteSpy).toHaveBeenCalledTimes(2);
        expect(deleteSpy).toHaveBeenCalledWith(tenantA.id, orphanExamKey);
        expect(deleteSpy).toHaveBeenCalledWith(tenantA.id, orphanSolKey);
      } finally {
        deleteSpy.mockRestore();
      }
    });
  });
});
