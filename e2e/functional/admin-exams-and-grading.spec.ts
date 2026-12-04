import { expect, test } from "@playwright/test";
import {
  AttemptStatus,
  ExamMode,
  Prisma,
  SolutionRevealRule,
  TrueFalseScoringMode,
} from "@prisma/client";
import {
  clearQaRateLimits,
  formatDatetimeLocal,
  getQaRuntime,
  loginTenantUserViaUi,
  seedBulkGradingAttempts,
  withQaDb,
} from "../helpers/qa-client";

const REGRADE_EXAM_TITLE = "Đề QA Regrade M3 #25";
const GRADING_QUEUE_EXAM_TITLE = "Đề QA Grading Queue M3 #26";
const SUBMITTED_BADGE_EXAM_TITLE = "Đề QA Submitted Badge M3 #26";
const OVERRIDE_GUARD_EXAM_TITLE = "Đề QA Overrides Guard M3 #28";
const DIRTY_CLONE_EXAM_TITLE = "Đề QA Dirty & Clone M3 #32";
const BULK_GRADING_EXAM_TITLE = "Đề QA Bulk Grading 28 HS #33";
const SECOND_COURSE_SLUG = "qa-m3-second-course-exams";
const BULK_GRADING_PHONE_PREFIX = "09420";

function toJsonInput(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

test.describe("Admin Exams & Grading Upgrades (Items #25, #26, #28, #32, #33-grading)", () => {
  test.skip(
    ({ isMobile }) => isMobile,
    "Admin exams & grading functional suite runs on desktop-chrome"
  );

  async function cleanupSpecData(): Promise<void> {
    const runtime = getQaRuntime();
    await clearQaRateLimits(runtime.databaseUrl);
    await withQaDb(runtime.databaseUrl, async (db) => {
      await db.exam.deleteMany({
        where: {
          tenantId: runtime.seed.tenantA.id,
          title: {
            in: [
              REGRADE_EXAM_TITLE,
              GRADING_QUEUE_EXAM_TITLE,
              SUBMITTED_BADGE_EXAM_TITLE,
              OVERRIDE_GUARD_EXAM_TITLE,
              DIRTY_CLONE_EXAM_TITLE,
              `${DIRTY_CLONE_EXAM_TITLE} (Bản sao)`,
              BULK_GRADING_EXAM_TITLE,
            ],
          },
        },
      });
      await db.exam.deleteMany({
        where: {
          tenantId: runtime.seed.tenantA.id,
          title: { contains: DIRTY_CLONE_EXAM_TITLE },
        },
      });
      await db.course.deleteMany({
        where: {
          tenantId: runtime.seed.tenantA.id,
          slug: SECOND_COURSE_SLUG,
        },
      });
      await db.user.deleteMany({
        where: {
          tenantId: runtime.seed.tenantA.id,
          phone: { startsWith: BULK_GRADING_PHONE_PREFIX },
        },
      });
      await db.session.deleteMany({
        where: {
          userId: {
            in: [
              runtime.seed.tenantA.teacher.userId,
              runtime.seed.tenantA.students.hs1.userId,
              runtime.seed.tenantA.students.hs2.userId,
            ],
          },
        },
      });
    });
  }

  test.beforeAll(async () => {
    await cleanupSpecData();
  });

  test.beforeEach(async () => {
    await clearQaRateLimits(getQaRuntime().databaseUrl);
  });

  test.afterAll(async () => {
    await cleanupSpecData();
  });

  test("1. [P1 C-3] Exam edit surfaces attemptCount warning & opt-in regradeExistingAttempts updates Part I-III while preserving Part IV essayScoresJson (#25)", async ({
    browser,
  }) => {
    test.setTimeout(90_000);
    const runtime = getQaRuntime();
    const tenantA = runtime.seed.tenantA;

    const fixture = await withQaDb(runtime.databaseUrl, async (db) => {
      const exam = await db.exam.create({
        data: {
          tenantId: tenantA.id,
          courseId: tenantA.course.id,
          lessonId: tenantA.course.lessonId,
          title: REGRADE_EXAM_TITLE,
          mode: ExamMode.PRACTICE,
          examPdfKey: tenantA.exams.gdpt2018.examPdfKey,
          solutionRevealRule: SolutionRevealRule.IMMEDIATELY,
          durationMinutes: 45,
          maxAttempts: 2,
          trueFalseScoringMode: TrueFalseScoringMode.PROGRESSIVE_2018,
          questionsSchemaJson: toJsonInput({
            part1: [
              { questionNumber: 1, maxScore: 3 },
              { questionNumber: 2, maxScore: 3 },
            ],
            part2: [],
            part3: [],
            part4: [{ questionNumber: 1, maxScore: 4, title: "Câu tự luận" }],
          }),
          answerKeyJson: toJsonInput({
            part1: { "1": "A", "2": "B" },
            part2: {},
            part3: {},
          }),
          totalMaxScore: 10,
          isPublished: true,
        },
      });

      const attempt = await db.examAttempt.create({
        data: {
          examId: exam.id,
          userId: tenantA.students.hs1.userId,
          classGroupId: tenantA.classGroups.ca1.id,
          status: AttemptStatus.GRADED,
          startedAt: new Date(Date.now() - 3_600_000),
          submittedAt: new Date(Date.now() - 3_000_000),
          // Student chose B for Q1 (wrong under A, right under B!) and B for Q2 (right)
          answersJson: toJsonInput({
            part1: { "1": "B", "2": "B" },
            part2: {},
            part3: {},
          }),
          autoScore: 3,
          essayScore: 2.5,
          essayScoresJson: toJsonInput({ "1": 2.5 }),
          totalScore: 5.5,
        },
      });

      return { exam, attempt };
    });

    const teacherCtx = await browser.newContext();
    const page = await teacherCtx.newPage();

    try {
      await loginTenantUserViaUi(page, {
        tenantSlug: tenantA.slug,
        phone: tenantA.teacher.phone,
        password: tenantA.teacher.password,
        expectedUrl: /\/admin/,
      });

      await page.goto(`/admin/exams/${fixture.exam.id}`, {
        waitUntil: "networkidle",
      });

      // Verify attempt count warning is rendered before editing answer key
      await expect(page.locator("body")).toContainText(
        /1 lượt|đã có.*lượt làm/i
      );

      // Change Q1 answer key from A -> B WITHOUT checking regradeExistingAttempts
      await page
        .getByRole("group", { name: "Đáp án Phần I câu 1" })
        .getByRole("button", { name: "B", exact: true })
        .click();

      await page.getByRole("button", { name: "Lưu thay đổi" }).click();
      await expect(
        page.getByRole("status").filter({ hasText: /Đã lưu/i })
      ).toBeVisible();

      // Attempt autoScore must remain 3 (not regraded without opt-in)
      const unchangedAttempt = await withQaDb(
        runtime.databaseUrl,
        async (db) => {
          return db.examAttempt.findUniqueOrThrow({
            where: { id: fixture.attempt.id },
            select: {
              autoScore: true,
              essayScore: true,
              essayScoresJson: true,
              totalScore: true,
            },
          });
        }
      );
      expect(unchangedAttempt.autoScore).toBe(3);
      expect(unchangedAttempt.essayScore).toBe(2.5);
      expect(unchangedAttempt.totalScore).toBe(5.5);

      // Now check regrade opt-in checkbox and save -> autoScore updates to 6 while essayScoresJson stays { "1": 2.5 }
      const regradeCheckbox = page.locator("#exam-regrade-existing");
      await regradeCheckbox.check();

      await page.getByRole("button", { name: "Lưu thay đổi" }).click();
      await expect(
        page.getByRole("status").filter({ hasText: /Đã lưu/i })
      ).toBeVisible();

      const regradedAttempt = await withQaDb(runtime.databaseUrl, async (db) => {
        return db.examAttempt.findUniqueOrThrow({
          where: { id: fixture.attempt.id },
          select: {
            autoScore: true,
            essayScore: true,
            essayScoresJson: true,
            totalScore: true,
          },
        });
      });
      expect(regradedAttempt.autoScore).toBe(6);
      expect(regradedAttempt.essayScore).toBe(2.5);
      expect(regradedAttempt.essayScoresJson).toEqual({ "1": 2.5 });
      expect(regradedAttempt.totalScore).toBe(8.5);
    } finally {
      await teacherCtx.close();
    }
  });

  test("2. [P1 C-4] Grading queue SUBMITTED status badge, dirty-switch confirmation & next-student advance across all filters (#26)", async ({
    browser,
  }) => {
    test.setTimeout(90_000);
    const runtime = getQaRuntime();
    const tenantA = runtime.seed.tenantA;

    const fixture = await withQaDb(runtime.databaseUrl, async (db) => {
      const submittedOnlyExam = await db.exam.create({
        data: {
          tenantId: tenantA.id,
          courseId: tenantA.course.id,
          lessonId: tenantA.course.lessonId,
          title: SUBMITTED_BADGE_EXAM_TITLE,
          mode: ExamMode.PRACTICE,
          examPdfKey: tenantA.exams.gdpt2018.examPdfKey,
          solutionRevealRule: SolutionRevealRule.IMMEDIATELY,
          durationMinutes: 30,
          maxAttempts: 2,
          trueFalseScoringMode: TrueFalseScoringMode.PROGRESSIVE_2018,
          questionsSchemaJson: toJsonInput({
            part1: [{ questionNumber: 1, maxScore: 10 }],
            part2: [],
            part3: [],
            part4: [],
          }),
          answerKeyJson: toJsonInput({
            part1: { "1": "A" },
            part2: {},
            part3: {},
          }),
          totalMaxScore: 10,
          isPublished: true,
        },
      });
      await db.examAttempt.create({
        data: {
          examId: submittedOnlyExam.id,
          userId: tenantA.students.hs1.userId,
          classGroupId: tenantA.classGroups.ca1.id,
          status: AttemptStatus.SUBMITTED,
          startedAt: new Date(Date.now() - 3_600_000),
          submittedAt: new Date(Date.now() - 3_000_000),
          autoScore: 10,
          totalScore: 10,
        },
      });

      const part4Exam = await db.exam.create({
        data: {
          tenantId: tenantA.id,
          courseId: tenantA.course.id,
          lessonId: tenantA.course.lessonId,
          title: GRADING_QUEUE_EXAM_TITLE,
          mode: ExamMode.TIMED_EXAM,
          examPdfKey: tenantA.exams.gdpt2018.examPdfKey,
          solutionRevealRule: SolutionRevealRule.AFTER_ALL_GROUPS_CLOSE,
          durationMinutes: 60,
          maxAttempts: 2,
          trueFalseScoringMode: TrueFalseScoringMode.PROGRESSIVE_2018,
          questionsSchemaJson: toJsonInput({
            part1: [{ questionNumber: 1, maxScore: 5 }],
            part2: [],
            part3: [],
            part4: [{ questionNumber: 1, maxScore: 5, title: "Tự luận Q26" }],
          }),
          answerKeyJson: toJsonInput({
            part1: { "1": "A" },
            part2: {},
            part3: {},
          }),
          totalMaxScore: 10,
          isPublished: true,
        },
      });

      await db.examAttempt.create({
        data: {
          examId: part4Exam.id,
          userId: tenantA.students.hs1.userId,
          classGroupId: tenantA.classGroups.ca1.id,
          status: AttemptStatus.WAITING_ESSAY,
          startedAt: new Date(Date.now() - 5_000_000),
          submittedAt: new Date(Date.now() - 4_000_000),
          autoScore: 5,
        },
      });
      await db.examAttempt.create({
        data: {
          examId: part4Exam.id,
          userId: tenantA.students.hs2.userId,
          classGroupId: tenantA.classGroups.ca2.id,
          status: AttemptStatus.WAITING_ESSAY,
          startedAt: new Date(Date.now() - 4_500_000),
          submittedAt: new Date(Date.now() - 3_500_000),
          autoScore: 5,
        },
      });

      return { submittedOnlyExam, part4Exam };
    });

    const teacherCtx = await browser.newContext();
    const page = await teacherCtx.newPage();

    try {
      await loginTenantUserViaUi(page, {
        tenantSlug: tenantA.slug,
        phone: tenantA.teacher.phone,
        password: tenantA.teacher.password,
        expectedUrl: /\/admin/,
      });

      // 2A. SUBMITTED attempt must NOT falsely render "Đã chấm xong" alongside "0/1"
      await page.goto(`/admin/exams/${fixture.submittedOnlyExam.id}/grading`, {
        waitUntil: "networkidle",
      });
      const headerBarText = await page.locator("body").innerText();
      expect(headerBarText).not.toMatch(/Đã chấm xong[\s\S]{0,60}Đã chấm 0\/1/);

      // 2B. Part IV grading queue: dirty row switch prompts confirmation -> Cancel preserves edit -> Save & Next advances
      await page.goto(`/admin/exams/${fixture.part4Exam.id}/grading`, {
        waitUntil: "networkidle",
      });
      await expect(page.locator("#part4-score-1")).toBeVisible();

      const firstStudentName = await page
        .locator("section[aria-label='Bảng nhập điểm Phần IV và lời phê'] h2")
        .innerText();
      const otherStudentName =
        firstStudentName === tenantA.students.hs1.fullName
          ? tenantA.students.hs2.fullName
          : tenantA.students.hs1.fullName;

      await page.locator("#part4-score-1").fill("4");
      await page.locator("#teacher-comment-input").fill("Nhận xét chưa lưu");

      // Click second student row while dirty -> must prompt confirmation (either window.confirm or inline modal)
      let confirmPromptSeen = false;
      const dialogHandler = async (dialog: import("@playwright/test").Dialog) => {
        confirmPromptSeen = true;
        await dialog.dismiss();
      };
      page.on("dialog", dialogHandler);

      await page
        .locator("section[aria-label='Danh sách bài nộp của học sinh'] button")
        .filter({ hasText: otherStudentName })
        .first()
        .click();

      // If custom modal is rendered instead of window.confirm, click Cancel button inside dialog
      if (!confirmPromptSeen) {
        const cancelModalBtn = page
          .getByRole("dialog")
          .getByRole("button", { name: /Hủy|Ở lại/i });
        if (await cancelModalBtn.isVisible().catch(() => false)) {
          confirmPromptSeen = true;
          await cancelModalBtn.click();
        }
      }
      page.off("dialog", dialogHandler);
      expect(confirmPromptSeen).toBe(true);

      // First student stays selected with unsaved score "4"
      await expect(page.locator("#part4-score-1")).toHaveValue("4");

      // Click "Lưu & Chuyển bài tiếp" -> saves S1 and opens S2
      await page
        .getByRole("button", { name: "Lưu & Chuyển bài tiếp" })
        .click();
      await expect(
        page.locator("section[aria-label='Bảng nhập điểm Phần IV và lời phê'] h2")
      ).toContainText(otherStudentName);

      // Grade S2 as well so both are GRADED
      await page.locator("#part4-score-1").fill("4.5");
      await page
        .getByRole("button", { name: "Lưu & Chuyển bài tiếp" })
        .click();
      await expect(page.locator("body")).toContainText(/Hoàn tất|Đã lưu/i);

      // 2C. Switch to "Tất cả" filter -> "Lưu & Chuyển bài tiếp" still advances across rows without stalling
      await page.getByRole("button", { name: /^Tất cả(?:\s|$)/i }).click();
      const firstRowInAll = await page
        .locator("section[aria-label='Bảng nhập điểm Phần IV và lời phê'] h2")
        .innerText();
      await page
        .locator("#teacher-comment-input")
        .fill("Cập nhật nhận xét trong filter Tất cả");
      await Promise.all([
        page.waitForResponse(
          (res) =>
            res
              .url()
              .includes(`/api/admin/exams/${fixture.part4Exam.id}/submissions/`) &&
            res.url().endsWith("/grade") &&
            res.request().method() === "PATCH" &&
            res.status() === 200
        ),
        page.getByRole("button", { name: "Lưu & Chuyển bài tiếp" }).click(),
      ]);
      await expect(
        page.locator("section[aria-label='Bảng nhập điểm Phần IV và lời phê'] h2")
      ).not.toHaveText(firstRowInAll);
    } finally {
      await teacherCtx.close();
    }
  });

  test("3. [P1 H-7, M-14] ClassOverridesPanel unsaved parent dates block, courseId wipe guard, beforeunload, Clone Exam & Regex modal reset (#28, #32)", async ({
    browser,
  }) => {
    test.setTimeout(90_000);
    const runtime = getQaRuntime();
    const tenantA = runtime.seed.tenantA;

    const fixture = await withQaDb(runtime.databaseUrl, async (db) => {
      const course2 = await db.course.create({
        data: {
          tenantId: tenantA.id,
          title: "Khóa 2 Exam Wipe Guard M3",
          slug: SECOND_COURSE_SLUG,
          gradeLevel: "Lớp 11",
          isPublished: true,
          sortOrder: 94,
        },
      });

      const now = Date.now();
      const exam = await db.exam.create({
        data: {
          tenantId: tenantA.id,
          courseId: tenantA.course.id,
          lessonId: tenantA.course.lessonId,
          title: OVERRIDE_GUARD_EXAM_TITLE,
          mode: ExamMode.TIMED_EXAM,
          examPdfKey: tenantA.exams.gdpt2018.examPdfKey,
          solutionRevealRule: SolutionRevealRule.AFTER_ALL_GROUPS_CLOSE,
          openAt: new Date(now - 3_600_000),
          closeAt: new Date(now + 48 * 3_600_000),
          durationMinutes: 60,
          maxAttempts: 2,
          trueFalseScoringMode: TrueFalseScoringMode.PROGRESSIVE_2018,
          questionsSchemaJson: toJsonInput({
            part1: [{ questionNumber: 1, maxScore: 10 }],
            part2: [],
            part3: [],
            part4: [],
          }),
          answerKeyJson: toJsonInput({
            part1: { "1": "A" },
            part2: {},
            part3: {},
          }),
          totalMaxScore: 10,
          isPublished: true,
        },
      });
      await db.classExamOverride.create({
        data: {
          examId: exam.id,
          classGroupId: tenantA.classGroups.ca1.id,
          openAt: new Date(now - 1_800_000),
          closeAt: new Date(now + 24 * 3_600_000),
          isHidden: false,
        },
      });
      await db.examAttempt.create({
        data: {
          examId: exam.id,
          userId: tenantA.students.hs1.userId,
          classGroupId: tenantA.classGroups.ca1.id,
          status: AttemptStatus.SUBMITTED,
          startedAt: new Date(now - 3_600_000),
          submittedAt: new Date(now - 3_000_000),
          answersJson: toJsonInput({
            part1: { "1": "A" },
            part2: {},
            part3: {},
          }),
          autoScore: 10,
          totalScore: 10,
        },
      });

      return { course2, exam };
    });

    const teacherCtx = await browser.newContext();
    const page = await teacherCtx.newPage();

    try {
      await loginTenantUserViaUi(page, {
        tenantSlug: tenantA.slug,
        phone: tenantA.teacher.phone,
        password: tenantA.teacher.password,
        expectedUrl: /\/admin/,
      });

      await page.goto(`/admin/exams/${fixture.exam.id}`, {
        waitUntil: "networkidle",
      });
      await expect(
        page.getByText(/Cảnh báo: Đề thi đã có 1 lượt làm bài/i)
      ).toBeVisible();

      // 3A. (#28) Dirty parent openAt/closeAt blocks saving overrides while hasUnsavedSchedule is true
      let overridePutIssued = false;
      page.on("request", (req) => {
        if (req.url().includes("/overrides") && req.method() === "PUT") {
          overridePutIssued = true;
        }
      });

      const originalCloseAt = await page.locator("#exam-close-at").inputValue();
      await page
        .locator("#exam-close-at")
        .fill(formatDatetimeLocal(new Date(Date.now() + 72 * 3_600_000)));
      await expect(
        page
          .locator('[role="alert"]:not(#__next-route-announcer__)')
          .filter({ hasText: /Lưu đề thi trước khi lưu lịch riêng/i })
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Lưu lịch theo ca" })
      ).toBeDisabled();
      expect(overridePutIssued).toBe(false);

      // Restore original closeAt so parent is clean, then verify solutionRevealRule dirty also blocks overrides
      await page.locator("#exam-close-at").fill(originalCloseAt);
      await expect(
        page.getByRole("button", { name: "Lưu lịch theo ca" })
      ).toBeEnabled();

      const originalRevealRule = await page
        .locator("#exam-reveal-rule")
        .inputValue();
      await page.locator("#exam-reveal-rule").selectOption("MANUAL");
      await expect(
        page
          .locator('[role="alert"]:not(#__next-route-announcer__)')
          .filter({ hasText: /Lưu đề thi trước khi lưu lịch riêng/i })
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Lưu lịch theo ca" })
      ).toBeDisabled();
      await page.locator("#exam-reveal-rule").selectOption(originalRevealRule);
      await expect(
        page.getByRole("button", { name: "Lưu lịch theo ca" })
      ).toBeEnabled();

      let courseWipeConfirmSeen = false;
      const courseDialogHandler = async (
        dialog: import("@playwright/test").Dialog
      ) => {
        courseWipeConfirmSeen = true;
        await dialog.dismiss();
      };
      page.on("dialog", courseDialogHandler);
      await page.locator("#exam-course").selectOption(fixture.course2.id);
      if (!courseWipeConfirmSeen) {
        const cancelWipe = page
          .getByRole("dialog")
          .getByRole("button", { name: /Hủy/i });
        if (await cancelWipe.isVisible().catch(() => false)) {
          courseWipeConfirmSeen = true;
          await cancelWipe.click();
        }
      }
      page.off("dialog", courseDialogHandler);
      expect(courseWipeConfirmSeen).toBe(true);
      await expect(page.locator("#exam-course")).toHaveValue(tenantA.course.id);

      // 3B. (#32) Reopening RegexAnswerPasteModal resets stale inputs
      await page.getByRole("button", { name: "Dán nhanh đáp án" }).click();
      await page.locator("#regex-part1-text").fill("1A 2B");
      await page
        .getByRole("dialog", { name: /Dán nhanh đáp án/i })
        .getByRole("button", { name: /Đóng|Hủy/i })
        .first()
        .click();

      await page.getByRole("button", { name: "Dán nhanh đáp án" }).click();
      await expect(page.locator("#regex-part1-text")).toHaveValue("");
      await expect(page.locator("#regex-part2-text")).toHaveValue("");
      await expect(page.locator("#regex-part3-text")).toHaveValue("");
      await page.keyboard.press("Escape");

      // 3C. (#32) Dirty ExamBuilderWorkspace triggers beforeunload; clears after save
      await page.locator("#exam-title").fill(DIRTY_CLONE_EXAM_TITLE);
      let beforeUnloadFired = false;
      const unloadDialogHandler = async (
        dialog: import("@playwright/test").Dialog
      ) => {
        if (dialog.type() === "beforeunload") {
          beforeUnloadFired = true;
        }
        await dialog.dismiss();
      };
      page.on("dialog", unloadDialogHandler);
      await page.goto("/admin/exams").catch(() => undefined);
      page.off("dialog", unloadDialogHandler);
      expect(beforeUnloadFired).toBe(true);

      // Save changes with a short youtu.be URL -> re-syncs normalized watch?v= URL so beforeunload does NOT fire (Gap A1)
      await page
        .locator("#solution-youtube-url")
        .fill("https://youtu.be/dQw4w9WgXcQ");
      await page.getByRole("button", { name: "Lưu thay đổi" }).click();
      await expect(
        page.getByRole("status").filter({ hasText: /Đã lưu/i })
      ).toBeVisible();
      await expect(page.locator("#solution-youtube-url")).toHaveValue(
        "https://www.youtube.com/watch?v=dQw4w9WgXcQ"
      );

      let beforeUnloadAfterSaveFired = false;
      const cleanUnloadDialogHandler = async (
        dialog: import("@playwright/test").Dialog
      ) => {
        if (dialog.type() === "beforeunload") {
          beforeUnloadAfterSaveFired = true;
        }
        await dialog.dismiss();
      };
      page.on("dialog", cleanUnloadDialogHandler);
      await page.goto("/admin/exams", { waitUntil: "networkidle" });
      page.off("dialog", cleanUnloadDialogHandler);
      expect(beforeUnloadAfterSaveFired).toBe(false);
      await expect(page.locator("body")).toContainText(DIRTY_CLONE_EXAM_TITLE);

      // 3D. (#32, Gap B2) Clone Exam with >= 1 attempt creates independent unpublished 0-attempt copy without warning
      await page
        .getByRole("button", { name: `Nhân bản đề ${DIRTY_CLONE_EXAM_TITLE}` })
        .click();

      await expect(
        page.getByRole("status").filter({ hasText: /Bản sao|Đã nhân bản/i })
      ).toBeVisible();
      const { clonedExamCount, clonedExam, clonedAttemptCount } = await withQaDb(
        runtime.databaseUrl,
        async (db) => {
          const count = await db.exam.count({
            where: {
              tenantId: tenantA.id,
              title: { contains: DIRTY_CLONE_EXAM_TITLE },
            },
          });
          const cloned = await db.exam.findFirstOrThrow({
            where: {
              tenantId: tenantA.id,
              id: { not: fixture.exam.id },
              title: { contains: DIRTY_CLONE_EXAM_TITLE },
            },
            select: { id: true, title: true, isPublished: true },
          });
          const attemptCount = await db.examAttempt.count({
            where: { examId: cloned.id },
          });
          return {
            clonedExamCount: count,
            clonedExam: cloned,
            clonedAttemptCount: attemptCount,
          };
        }
      );
      expect(clonedExamCount).toBeGreaterThanOrEqual(2);
      expect(clonedExam.isPublished).toBe(false);
      expect(clonedAttemptCount).toBe(0);

      await page.goto(`/admin/exams/${clonedExam.id}`, {
        waitUntil: "networkidle",
      });
      await expect(page.locator("#exam-title")).toHaveValue(clonedExam.title);
      await expect(page.getByText(/Cảnh báo: Đề thi đã có/i)).toHaveCount(0);
    } finally {
      await teacherCtx.close();
    }
  });

  test("4. [P1 M-16a] Grading queue pagination >= 26 submissions & #grading-student-search resets to page 1 (#33-grading)", async ({
    browser,
  }) => {
    test.setTimeout(90_000);
    const runtime = getQaRuntime();
    const tenantA = runtime.seed.tenantA;

    const fixture = await withQaDb(runtime.databaseUrl, async (db) => {
      const exam = await db.exam.create({
        data: {
          tenantId: tenantA.id,
          courseId: tenantA.course.id,
          lessonId: tenantA.course.lessonId,
          title: BULK_GRADING_EXAM_TITLE,
          mode: ExamMode.TIMED_EXAM,
          examPdfKey: tenantA.exams.gdpt2018.examPdfKey,
          solutionRevealRule: SolutionRevealRule.AFTER_ALL_GROUPS_CLOSE,
          durationMinutes: 60,
          maxAttempts: 2,
          trueFalseScoringMode: TrueFalseScoringMode.PROGRESSIVE_2018,
          questionsSchemaJson: toJsonInput({
            part1: [{ questionNumber: 1, maxScore: 5 }],
            part2: [],
            part3: [],
            part4: [{ questionNumber: 1, maxScore: 5, title: "Tự luận" }],
          }),
          answerKeyJson: toJsonInput({
            part1: { "1": "A" },
            part2: {},
            part3: {},
          }),
          totalMaxScore: 10,
          isPublished: true,
        },
      });

      await seedBulkGradingAttempts(db, {
        tenantId: tenantA.id,
        examId: exam.id,
        classGroupId: tenantA.classGroups.ca1.id,
        count: 28,
        phonePrefix: BULK_GRADING_PHONE_PREFIX,
        namePrefix: "Thí Sinh Chấm",
        status: AttemptStatus.WAITING_ESSAY,
      });

      return { exam };
    });

    const teacherCtx = await browser.newContext();
    const page = await teacherCtx.newPage();

    try {
      await loginTenantUserViaUi(page, {
        tenantSlug: tenantA.slug,
        phone: tenantA.teacher.phone,
        password: tenantA.teacher.password,
        expectedUrl: /\/admin/,
      });

      await page.goto(`/admin/exams/${fixture.exam.id}/grading`, {
        waitUntil: "networkidle",
      });

      await expect(page.locator("body")).toContainText("28 chờ chấm");

      const listSection = page.locator(
        "section[aria-label='Danh sách bài nộp của học sinh']"
      );
      const page1Items = await listSection.locator("ul li").count();
      expect(page1Items).toBeGreaterThan(0);
      expect(page1Items).toBeLessThan(28);

      // Navigate to page 2
      await listSection
        .getByRole("button", { name: /Trang sau|Sau|Tiếp|^2$/i })
        .first()
        .click();
      const page2Items = await listSection.locator("ul li").count();
      expect(page2Items).toBeGreaterThan(0);

      // Search while on page 2 -> resets cleanly to page 1
      await page.locator("#grading-student-search").fill("Thí Sinh Chấm 01");
      await expect(listSection).toContainText("Thí Sinh Chấm 01");
      await expect(listSection.locator("ul li")).toHaveCount(1);
    } finally {
      await teacherCtx.close();
    }
  });
});
