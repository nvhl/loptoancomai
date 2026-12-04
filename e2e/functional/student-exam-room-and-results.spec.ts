import { expect, test } from "@playwright/test";
import {
  AttemptStatus,
  ExamMode,
  Prisma,
  SolutionRevealRule,
  TrueFalseScoringMode,
  UserRole,
} from "@prisma/client";
import {
  type ExamAnswerKey,
  type ExamQuestionsSchema,
  validateExamQuestionsAndKey,
} from "@/modules/exams/schema";
import {
  buildSyntheticPngBuffer,
  clearQaRateLimits,
  createSessionCookieForUser,
  createShortTimedExamFixture,
  createStudentWithPassword,
  deleteObjectInR2Mock,
  getQaRuntime,
  listR2MockObjects,
  loginTenantUserViaUi,
  putObjectInR2Mock,
  withQaDb,
} from "../helpers/qa-client";
import { buildMinimalValidPdf } from "../helpers/qa-seed";

const SPEC_STUDENT_1_PHONE = "0916111101";
const SPEC_STUDENT_PASS = "ExamRoomQa@2026";
const SPEC_EXAM_TITLE_PREFIX = "QA M2 ExamRoom";

const MOBILE_IPHONE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/120.0.0.0 Mobile/15E148 Safari/604.1";
const ZALO_MOBILE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Zalo/24.11.01";

function toJsonValue(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

async function createCustomExamFixture(input: {
  databaseUrl: string;
  tenantId: string;
  courseId: string;
  lessonId: string;
  classGroupId: string;
  title: string;
  mode: ExamMode;
  durationMinutes: number;
  essayUploadGraceMinutes: number;
  maxAttempts: number;
  maxTabSwitches: number;
  autoSubmitOnMaxTab: boolean;
  includePart4: boolean;
  examPdfKey: string;
  solutionPdfKey?: string | null;
  solutionRevealRule?: SolutionRevealRule;
}): Promise<{ id: string; title: string }> {
  const now = Date.now();
  const questionsRaw: ExamQuestionsSchema = {
    part1: [
      { questionNumber: 1, maxScore: 1 },
      { questionNumber: 2, maxScore: 1 },
    ],
    part2: [{ questionNumber: 1, maxScore: 2 }],
    part3: [{ questionNumber: 1, maxScore: input.includePart4 ? 2 : 6 }],
    part4: input.includePart4
      ? [
          {
            questionNumber: 1,
            maxScore: 4,
            title: "Tự luận QA M2",
          },
        ]
      : [],
  };
  const answerKeyRaw: ExamAnswerKey = {
    part1: { "1": "A", "2": "B" },
    part2: { "1": [true, false, true, false] },
    part3: { "1": ["12", "12.0"] },
  };
  const validated = validateExamQuestionsAndKey(questionsRaw, answerKeyRaw);
  const openAt = new Date(now - 3_600_000);
  const closeAt = new Date(now + 7 * 86_400_000);

  return withQaDb(input.databaseUrl, async (db) => {
    const exam = await db.exam.create({
      data: {
        tenantId: input.tenantId,
        courseId: input.courseId,
        lessonId: input.lessonId,
        title: input.title,
        mode: input.mode,
        isPublicTrial: false,
        isFreePreview: false,
        examPdfKey: input.examPdfKey,
        solutionPdfKey: input.solutionPdfKey ?? null,
        solutionYoutubeUrl: null,
        solutionRevealRule:
          input.solutionRevealRule ?? SolutionRevealRule.IMMEDIATELY,
        passScore: 5,
        openAt,
        closeAt,
        durationMinutes: input.durationMinutes,
        hardCutoffAtClose: true,
        essayUploadGraceMinutes: input.essayUploadGraceMinutes,
        maxAttempts: input.maxAttempts,
        maxTabSwitches: input.maxTabSwitches,
        autoSubmitOnMaxTab: input.autoSubmitOnMaxTab,
        trueFalseScoringMode: TrueFalseScoringMode.PROGRESSIVE_2018,
        questionsSchemaJson: toJsonValue(validated.questionsSchema),
        answerKeyJson: toJsonValue(validated.answerKey),
        totalMaxScore: validated.totalMaxScore,
        isPublished: true,
      },
      select: { id: true, title: true },
    });

    await db.classExamOverride.create({
      data: {
        examId: exam.id,
        classGroupId: input.classGroupId,
        openAt,
        closeAt,
        isHidden: false,
      },
    });

    return exam;
  });
}

test.describe("Spec 3 (M2): Student Exam Room Resilience, Drafts, Anti-Cheat, Essay Retry & Results", () => {
  const createdR2Keys: string[] = [];

  async function cleanupSpecArtifacts(): Promise<void> {
    const runtime = getQaRuntime();
    const tenantA = runtime.seed.tenantA;
    await clearQaRateLimits(runtime.databaseUrl);

    const keysToDelete = [...createdR2Keys];
    await withQaDb(runtime.databaseUrl, async (db) => {
      const exams = await db.exam.findMany({
        where: {
          tenantId: tenantA.id,
          title: { startsWith: SPEC_EXAM_TITLE_PREFIX },
        },
        select: { id: true, solutionPdfKey: true },
      });
      for (const exam of exams) {
        if (exam.solutionPdfKey) {
          keysToDelete.push(exam.solutionPdfKey);
        }
      }

      await db.exam.deleteMany({
        where: {
          tenantId: tenantA.id,
          title: { startsWith: SPEC_EXAM_TITLE_PREFIX },
        },
      });
      await db.user.deleteMany({
        where: {
          tenantId: tenantA.id,
          phone: SPEC_STUDENT_1_PHONE,
        },
      });
      await db.session.deleteMany({
        where: {
          userId: {
            in: [
              tenantA.students.hs1.userId,
              tenantA.students.hs2.userId,
            ],
          },
        },
      });
    });

    for (const key of Array.from(new Set(keysToDelete))) {
      await deleteObjectInR2Mock({
        r2BaseUrl: runtime.r2BaseUrl,
        r2Bucket: runtime.r2Bucket,
        key,
      });
    }
    createdR2Keys.length = 0;
  }

  test.beforeAll(async () => {
    await cleanupSpecArtifacts();
  });

  test.beforeEach(async () => {
    const runtime = getQaRuntime();
    await clearQaRateLimits(runtime.databaseUrl);
    await withQaDb(runtime.databaseUrl, (db) =>
      db.session.deleteMany({
        where: {
          user: {
            tenantId: runtime.seed.tenantA.id,
            phone: SPEC_STUDENT_1_PHONE,
          },
        },
      })
    );
  });

  test.afterAll(async () => {
    await cleanupSpecArtifacts();
  });

  test("1. [Item #10] Preserves newer <45s localStorage MCQ draft on reload after PUT essays and POST tab-event", async ({
    browser,
  }, testInfo) => {
    test.skip(
      testInfo.project.name !== "desktop-chrome",
      "Desktop-scoped 2-tier draft persistence test"
    );
    const runtime = getQaRuntime();
    const tenantA = runtime.seed.tenantA;
    const ca2Id = tenantA.classGroups.ca2.id;

    const student = await withQaDb(runtime.databaseUrl, (db) =>
      createStudentWithPassword(db, {
        tenantId: tenantA.id,
        phone: SPEC_STUDENT_1_PHONE,
        password: SPEC_STUDENT_PASS,
        fullName: "Nguyễn Minh Nháp C2",
        classGroupId: ca2Id,
      })
    );

    const exam = await createCustomExamFixture({
      databaseUrl: runtime.databaseUrl,
      tenantId: tenantA.id,
      courseId: tenantA.course.id,
      lessonId: tenantA.course.lessonId,
      classGroupId: ca2Id,
      title: `${SPEC_EXAM_TITLE_PREFIX} Item 10 Draft Preservation`,
      mode: ExamMode.TIMED_EXAM,
      durationMinutes: 30,
      essayUploadGraceMinutes: 5,
      maxAttempts: 2,
      maxTabSwitches: 5,
      autoSubmitOnMaxTab: false,
      includePart4: true,
      examPdfKey: tenantA.exams.gdpt2018.examPdfKey,
    });

    const ctx = await browser.newContext();
    const page = await ctx.newPage();

    try {
      await loginTenantUserViaUi(page, {
        tenantSlug: tenantA.slug,
        phone: student.phone,
        password: SPEC_STUDENT_PASS,
        expectedUrl: /\/student/,
      });

      await page.goto(`/student/exams/${exam.id}?classGroupId=${ca2Id}`, {
        waitUntil: "networkidle",
      });
      await page.getByRole("button", { name: "Bắt đầu làm bài" }).click();
      await expect(
        page.getByRole("button", { name: "Câu 1 Phần I chọn A" })
      ).toBeVisible();

      const attemptRow = await withQaDb(runtime.databaseUrl, (db) =>
        db.examAttempt.findFirstOrThrow({
          where: {
            examId: exam.id,
            userId: student.userId,
            status: AttemptStatus.IN_PROGRESS,
          },
          select: { id: true },
        })
      );

      // Select Q1 -> A and trigger immediate sync via online event so server holds Q1=A
      await page.getByRole("button", { name: "Câu 1 Phần I chọn A" }).click();
      await Promise.all([
        page.waitForResponse(
          (res) =>
            res.url().includes(`/api/student/attempts/${attemptRow.id}/draft`) &&
            res.request().method() === "PATCH" &&
            res.status() === 200
        ),
        page.evaluate(() => window.dispatchEvent(new Event("online"))),
      ]);

      // Track any unexpected PATCH .../draft after Q1 sync
      let draftSyncCountAfterQ1 = 0;
      page.on("request", (req) => {
        if (
          req.url().includes(`/api/student/attempts/${attemptRow.id}/draft`) &&
          req.method() === "PATCH"
        ) {
          draftSyncCountAfterQ1 += 1;
        }
      });

      // Rapidly edit Q2 -> B and Part III Q1 -> "12" locally (<45s unsynced)
      await page.getByRole("button", { name: "Câu 2 Phần I chọn B" }).click();
      await page.locator("#part3-q-1").fill("12");
      expect(draftSyncCountAfterQ1).toBe(0);

      const storageKey = `wdh_draft_${tenantA.slug}_${attemptRow.id}`;
      const localBeforeMutations = await page.evaluate((key: string) => {
        return window.localStorage.getItem(key);
      }, storageKey);
      expect(localBeforeMutations).toBeTruthy();
      expect(localBeforeMutations).toContain('"2":"B"');
      expect(localBeforeMutations).toContain('"1":"12"');

      // Upload essay photo (PUT .../essays) & trigger tab event (POST .../tab-event)
      // Both bump ExamAttempt.updatedAt without touching answersUpdatedAt.
      const r2Before = await listR2MockObjects(runtime.r2BaseUrl);
      await Promise.all([
        page.waitForResponse(
          (res) =>
            res.url().includes(`/api/student/attempts/${attemptRow.id}/essays`) &&
            res.request().method() === "PUT" &&
            res.status() === 200
        ),
        page.locator('input[type="file"][multiple]').setInputFiles({
          name: "essay-c2-preserve.png",
          mimeType: "image/png",
          buffer: buildSyntheticPngBuffer(80, 80),
        }),
      ]);
      await expect(page.locator("body")).toContainText("1/10 ảnh");
      const r2After = await listR2MockObjects(runtime.r2BaseUrl);
      for (const k of r2After.keys) {
        if (!r2Before.keys.includes(k)) {
          createdR2Keys.push(k);
        }
      }

      await Promise.all([
        page.waitForResponse(
          (res) =>
            res
              .url()
              .includes(`/api/student/attempts/${attemptRow.id}/tab-event`) &&
            res.request().method() === "POST" &&
            res.status() === 200
        ),
        page.evaluate(() => {
          Object.defineProperty(document, "visibilityState", {
            value: "hidden",
            configurable: true,
          });
          document.dispatchEvent(new Event("visibilitychange"));
          Object.defineProperty(document, "visibilityState", {
            value: "visible",
            configurable: true,
          });
        }),
      ]);

      // Server answersJson still only has Q1=A before reload
      const serverAttemptBeforeReload = await withQaDb(
        runtime.databaseUrl,
        (db) =>
          db.examAttempt.findUniqueOrThrow({
            where: { id: attemptRow.id },
            select: { answersJson: true },
          })
      );
      expect(JSON.stringify(serverAttemptBeforeReload.answersJson)).not.toContain(
        '"2":"B"'
      );

      // Reload page: newer localStorage MCQ draft must NOT be overwritten by stale server answersJson
      await page.reload({ waitUntil: "networkidle" });

      await expect(
        page.getByRole("button", { name: "Câu 1 Phần I chọn A" })
      ).toHaveAttribute("aria-pressed", "true");
      await expect(
        page.getByRole("button", { name: "Câu 2 Phần I chọn B" })
      ).toHaveAttribute("aria-pressed", "true");
      await expect(page.locator("#part3-q-1")).toHaveValue("12");
      await expect(page.locator("body")).toContainText("1/10 ảnh");
    } finally {
      await ctx.close();
    }
  });

  test("2. [Item #11] PRACTICE mode exempts visibilitychange and blur with zero warnings, zero penalties and no auto-submit", async ({
    browser,
  }, testInfo) => {
    test.skip(
      testInfo.project.name !== "desktop-chrome",
      "Desktop-scoped PRACTICE anti-cheat exemption test"
    );
    const runtime = getQaRuntime();
    const tenantA = runtime.seed.tenantA;
    const ca2Id = tenantA.classGroups.ca2.id;

    const student = await withQaDb(runtime.databaseUrl, (db) =>
      createStudentWithPassword(db, {
        tenantId: tenantA.id,
        phone: SPEC_STUDENT_1_PHONE,
        password: SPEC_STUDENT_PASS,
        fullName: "Nguyễn Minh Luyện Tập",
        classGroupId: ca2Id,
      })
    );

    const practiceExam = await createCustomExamFixture({
      databaseUrl: runtime.databaseUrl,
      tenantId: tenantA.id,
      courseId: tenantA.course.id,
      lessonId: tenantA.course.lessonId,
      classGroupId: ca2Id,
      title: `${SPEC_EXAM_TITLE_PREFIX} Item 11 Practice Exempt`,
      mode: ExamMode.PRACTICE,
      durationMinutes: 30,
      essayUploadGraceMinutes: 0,
      maxAttempts: 3,
      maxTabSwitches: 1,
      autoSubmitOnMaxTab: true,
      includePart4: false,
      examPdfKey: tenantA.exams.gdpt2018.examPdfKey,
    });

    const ctx = await browser.newContext();
    const page = await ctx.newPage();

    try {
      await loginTenantUserViaUi(page, {
        tenantSlug: tenantA.slug,
        phone: student.phone,
        password: SPEC_STUDENT_PASS,
        expectedUrl: /\/student/,
      });

      await page.goto(
        `/student/exams/${practiceExam.id}?classGroupId=${ca2Id}`,
        { waitUntil: "networkidle" }
      );
      await page.getByRole("button", { name: "Bắt đầu làm bài" }).click();
      await expect(page.locator("body")).toContainText("Luyện tập tự do");

      const attemptRow = await withQaDb(runtime.databaseUrl, (db) =>
        db.examAttempt.findFirstOrThrow({
          where: {
            examId: practiceExam.id,
            userId: student.userId,
            status: AttemptStatus.IN_PROGRESS,
          },
          select: { id: true },
        })
      );

      // Dispatch 3 visibilitychange + blur cycles spaced past dedupe window (1.5s)
      for (let cycle = 0; cycle < 3; cycle += 1) {
        await page.evaluate(() => {
          Object.defineProperty(document, "visibilityState", {
            value: "hidden",
            configurable: true,
          });
          document.dispatchEvent(new Event("visibilitychange"));
          window.dispatchEvent(new Event("blur"));
          Object.defineProperty(document, "visibilityState", {
            value: "visible",
            configurable: true,
          });
          document.dispatchEvent(new Event("visibilitychange"));
        });
        if (cycle < 2) {
          await page.waitForTimeout(1_600);
        }
      }

      // Direct server POST .../tab-event in PRACTICE mode must also report exempted=true & count=0
      const serverTabResult = await page.evaluate(async (id: string) => {
        const res = await fetch(`/api/student/attempts/${id}/tab-event`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            eventType: "VISIBILITY_HIDDEN",
            isCameraExemption: false,
          }),
        });
        return (await res.json()) as {
          tabSwitchCount: number;
          autoSubmitted: boolean;
          exempted: boolean;
        };
      }, attemptRow.id);

      expect(serverTabResult.exempted).toBe(true);
      expect(serverTabResult.tabSwitchCount).toBe(0);
      expect(serverTabResult.autoSubmitted).toBe(false);

      await expect(page.locator("body")).not.toContainText("Chuyển tab:");
      await expect(page.locator("body")).not.toContainText(
        "Phát hiện bạn vừa rời khỏi màn hình làm bài"
      );
      await expect(
        page.getByRole("button", { name: "Nộp bài" }).first()
      ).toBeVisible();

      const persistedAttempt = await withQaDb(runtime.databaseUrl, (db) =>
        db.examAttempt.findUniqueOrThrow({
          where: { id: attemptRow.id },
          select: { status: true, tabSwitchCount: true },
        })
      );
      expect(persistedAttempt.status).toBe(AttemptStatus.IN_PROGRESS);
      expect(persistedAttempt.tabSwitchCount).toBe(0);
    } finally {
      await ctx.close();
    }
  });

  test("3. [Item #12] Multi-attempt history inspection switches breakdown, score, teacherComment and 'Đang xem' via GET /api/student/attempts/[id]", async ({
    browser,
  }, testInfo) => {
    test.skip(
      testInfo.project.name !== "desktop-chrome",
      "Desktop-scoped multi-attempt history test"
    );
    const runtime = getQaRuntime();
    const tenantA = runtime.seed.tenantA;
    const ca2Id = tenantA.classGroups.ca2.id;

    const student = await withQaDb(runtime.databaseUrl, (db) =>
      createStudentWithPassword(db, {
        tenantId: tenantA.id,
        phone: SPEC_STUDENT_1_PHONE,
        password: SPEC_STUDENT_PASS,
        fullName: "Nguyễn Minh Nhiều Lượt",
        classGroupId: ca2Id,
      })
    );

    const exam = await createCustomExamFixture({
      databaseUrl: runtime.databaseUrl,
      tenantId: tenantA.id,
      courseId: tenantA.course.id,
      lessonId: tenantA.course.lessonId,
      classGroupId: ca2Id,
      title: `${SPEC_EXAM_TITLE_PREFIX} Item 12 Multi Attempt History`,
      mode: ExamMode.PRACTICE,
      durationMinutes: 30,
      essayUploadGraceMinutes: 0,
      maxAttempts: 3,
      maxTabSwitches: 5,
      autoSubmitOnMaxTab: false,
      includePart4: false,
      examPdfKey: tenantA.exams.gdpt2018.examPdfKey,
      solutionRevealRule: SolutionRevealRule.IMMEDIATELY,
    });

    const ctx = await browser.newContext();
    const page = await ctx.newPage();

    try {
      await loginTenantUserViaUi(page, {
        tenantSlug: tenantA.slug,
        phone: student.phone,
        password: SPEC_STUDENT_PASS,
        expectedUrl: /\/student/,
      });

      await page.goto(`/student/exams/${exam.id}?classGroupId=${ca2Id}`, {
        waitUntil: "networkidle",
      });

      // Attempt 1: only Q1=A (1/10), Q2=D (wrong)
      await page.getByRole("button", { name: "Bắt đầu làm bài" }).click();
      await page.getByRole("button", { name: "Câu 1 Phần I chọn A" }).click();
      await page.getByRole("button", { name: "Câu 2 Phần I chọn D" }).click();
      await page.getByRole("button", { name: "Nộp bài" }).first().click();
      await page.getByRole("button", { name: "Xác nhận nộp bài" }).click();
      await expect(page.locator("body")).toContainText("1/10");

      const attempt1 = await withQaDb(runtime.databaseUrl, async (db) => {
        const row = await db.examAttempt.findFirstOrThrow({
          where: { examId: exam.id, userId: student.userId },
          orderBy: { createdAt: "asc" },
          select: { id: true },
        });
        await db.examAttempt.update({
          where: { id: row.id },
          data: { teacherComment: "Nhận xét lần 1: cần xem lại câu 2" },
        });
        return row;
      });

      // Attempt 2: Q1=A (1), Q2=B (1), Part III Q1="12" (6) -> 8/10
      await page.getByRole("button", { name: /Làm lại/i }).click();
      await page.getByRole("button", { name: "Câu 1 Phần I chọn A" }).click();
      await page.getByRole("button", { name: "Câu 2 Phần I chọn B" }).click();
      await page.locator("#part3-q-1").fill("12");
      await page.getByRole("button", { name: "Nộp bài" }).first().click();
      await page.getByRole("button", { name: "Xác nhận nộp bài" }).click();
      await expect(page.locator("body")).toContainText("8/10");

      const attempt2 = await withQaDb(runtime.databaseUrl, async (db) => {
        const row = await db.examAttempt.findFirstOrThrow({
          where: {
            examId: exam.id,
            userId: student.userId,
            id: { not: attempt1.id },
          },
          select: { id: true },
        });
        await db.examAttempt.update({
          where: { id: row.id },
          data: { teacherComment: "Nhận xét lần 2: tiến bộ vượt bậc" },
        });
        return row;
      });

      await page.reload({ waitUntil: "networkidle" });
      await expect(page.locator("body")).toContainText(
        "Nhận xét lần 2: tiến bộ vượt bậc"
      );

      const historySection = page
        .locator("section")
        .filter({ hasText: "Lịch sử các lượt làm bài" })
        .first();
      await expect(historySection).toBeVisible();

      const attempt2Row = historySection
        .locator("div, button")
        .filter({ hasText: "Lần #2" })
        .filter({ hasText: /8\/10|8 điểm/ })
        .last();
      await expect(attempt2Row).toContainText("Đang xem");

      // Click Attempt 1 in history -> loads GET /api/student/attempts/[attempt1.id]
      const attempt1Row = historySection
        .locator("div, button")
        .filter({ hasText: "Lần #1" })
        .filter({ hasText: /1\/10|1 điểm/ })
        .last();
      const attempt1Btn = attempt1Row.getByRole("button").first();
      const attempt1Trigger =
        (await attempt1Btn.count()) > 0 ? attempt1Btn : attempt1Row;

      await Promise.all([
        page.waitForResponse(
          (res) =>
            res.url().includes(`/api/student/attempts/${attempt1.id}`) &&
            res.request().method() === "GET" &&
            res.status() === 200
        ),
        attempt1Trigger.click(),
      ]);

      await expect(page.locator("body")).toContainText(
        "Nhận xét lần 1: cần xem lại câu 2"
      );
      await expect(page.locator("body")).toContainText("Bạn chọn: D");
      await expect(
        historySection
          .locator("div, button")
          .filter({ hasText: "Lần #1" })
          .filter({ hasText: "Đang xem" })
          .first()
      ).toBeVisible();

      // Switch back to Attempt 2
      const attempt2TriggerBtn = attempt2Row.getByRole("button").first();
      const attempt2Trigger =
        (await attempt2TriggerBtn.count()) > 0
          ? attempt2TriggerBtn
          : attempt2Row;

      await Promise.all([
        page.waitForResponse(
          (res) =>
            res.url().includes(`/api/student/attempts/${attempt2.id}`) &&
            res.request().method() === "GET" &&
            res.status() === 200
        ),
        attempt2Trigger.click(),
      ]);

      await expect(page.locator("body")).toContainText(
        "Nhận xét lần 2: tiến bộ vượt bậc"
      );
      await expect(page.locator("body")).toContainText("Bạn nhập: 12");
    } finally {
      await ctx.close();
    }
  });

  test("4. [Item #13] TIMED_EXAM tab-limit auto-submit flushes unsynced <45s MCQ answers and clears localStorage", async ({
    browser,
  }, testInfo) => {
    test.skip(
      testInfo.project.name !== "desktop-chrome",
      "Desktop-scoped tab-limit auto-submit draft flush test"
    );
    const runtime = getQaRuntime();
    const tenantA = runtime.seed.tenantA;
    const ca2Id = tenantA.classGroups.ca2.id;

    const student = await withQaDb(runtime.databaseUrl, (db) =>
      createStudentWithPassword(db, {
        tenantId: tenantA.id,
        phone: SPEC_STUDENT_1_PHONE,
        password: SPEC_STUDENT_PASS,
        fullName: "Nguyễn Minh Chuyển Tab C6",
        classGroupId: ca2Id,
      })
    );

    const exam = await createCustomExamFixture({
      databaseUrl: runtime.databaseUrl,
      tenantId: tenantA.id,
      courseId: tenantA.course.id,
      lessonId: tenantA.course.lessonId,
      classGroupId: ca2Id,
      title: `${SPEC_EXAM_TITLE_PREFIX} Item 13 Tab AutoSubmit Flush`,
      mode: ExamMode.TIMED_EXAM,
      durationMinutes: 20,
      essayUploadGraceMinutes: 0,
      maxAttempts: 1,
      maxTabSwitches: 2,
      autoSubmitOnMaxTab: true,
      includePart4: false,
      examPdfKey: tenantA.exams.gdpt2018.examPdfKey,
    });

    const ctx = await browser.newContext();
    const page = await ctx.newPage();

    try {
      await loginTenantUserViaUi(page, {
        tenantSlug: tenantA.slug,
        phone: student.phone,
        password: SPEC_STUDENT_PASS,
        expectedUrl: /\/student/,
      });

      await page.goto(`/student/exams/${exam.id}?classGroupId=${ca2Id}`, {
        waitUntil: "networkidle",
      });
      await page.getByRole("button", { name: "Bắt đầu làm bài" }).click();
      await expect(
        page.getByRole("button", { name: "Câu 1 Phần I chọn A" })
      ).toBeVisible();

      const attemptRow = await withQaDb(runtime.databaseUrl, (db) =>
        db.examAttempt.findFirstOrThrow({
          where: {
            examId: exam.id,
            userId: student.userId,
            status: AttemptStatus.IN_PROGRESS,
          },
          select: { id: true },
        })
      );

      // Answer Q1=A (1đ), Q2=B (1đ), Part III Q1="12" (6đ) -> 8/10 without syncing PATCH .../draft
      await page.getByRole("button", { name: "Câu 1 Phần I chọn A" }).click();
      await page.getByRole("button", { name: "Câu 2 Phần I chọn B" }).click();
      await page.locator("#part3-q-1").fill("12");

      const storageKey = `wdh_draft_${tenantA.slug}_${attemptRow.id}`;
      const rawDraftBefore = await page.evaluate((key: string) => {
        return window.localStorage.getItem(key);
      }, storageKey);
      expect(rawDraftBefore).toContain('"1":"12"');

      // Trigger 3 tab switches (> maxTabSwitches: 2) spaced >1.5s to cross dedupe window
      for (let i = 0; i < 3; i += 1) {
        const isLast = i === 2;
        const waitForTab = page.waitForResponse(
          (res) =>
            res
              .url()
              .includes(`/api/student/attempts/${attemptRow.id}/tab-event`) &&
            res.request().method() === "POST"
        );
        await page.evaluate(() => {
          Object.defineProperty(document, "visibilityState", {
            value: "hidden",
            configurable: true,
          });
          document.dispatchEvent(new Event("visibilitychange"));
          Object.defineProperty(document, "visibilityState", {
            value: "visible",
            configurable: true,
          });
        });
        await waitForTab;
        if (!isLast) {
          await page.waitForTimeout(1_600);
        }
      }

      // Graded result MUST contain the flushed 8/10 score (not 0/10)
      await expect(page.locator("body")).toContainText("Đã chấm điểm", {
        timeout: 15_000,
      });
      await expect(page.locator("body")).toContainText("8/10");
      await expect(page.locator("body")).toContainText("Bạn chọn: A");
      await expect(page.locator("body")).toContainText("Bạn nhập: 12");

      await expect
        .poll(
          async () =>
            page.evaluate((key: string) => {
              return window.localStorage.getItem(key);
            }, storageKey),
          { timeout: 10_000 }
        )
        .toBeNull();
    } finally {
      await ctx.close();
    }
  });

  test("5. [Item #14] Mobile/Zalo camera focus-return race (>800ms before setInputFiles) preserves 90s exemption with tabSwitchCount = 0", async ({
    browser,
  }, testInfo) => {
    const runtime = getQaRuntime();
    const tenantA = runtime.seed.tenantA;
    const ca2Id = tenantA.classGroups.ca2.id;

    const student = await withQaDb(runtime.databaseUrl, (db) =>
      createStudentWithPassword(db, {
        tenantId: tenantA.id,
        phone: SPEC_STUDENT_1_PHONE,
        password: SPEC_STUDENT_PASS,
        fullName: "Nguyễn Minh Camera H1",
        classGroupId: ca2Id,
      })
    );

    const exam = await withQaDb(runtime.databaseUrl, (db) =>
      createShortTimedExamFixture(db, {
        tenantId: tenantA.id,
        courseId: tenantA.course.id,
        lessonId: tenantA.course.lessonId,
        classGroupId: ca2Id,
        title: `${SPEC_EXAM_TITLE_PREFIX} Item 14 Camera Focus Race`,
        durationMinutes: 15,
        essayUploadGraceMinutes: 5,
        maxAttempts: 1,
        maxTabSwitches: 1,
        autoSubmitOnMaxTab: true,
        examPdfKey: tenantA.exams.gdpt2018.examPdfKey,
        includePart4: true,
      })
    );

    // When invoked under desktop-chrome, explicitly emulate mobile iPhone viewport/UA
    // so both single-project and multi-project runs cover this mobile race condition.
    const ctx =
      testInfo.project.name === "desktop-chrome"
        ? await browser.newContext({
            viewport: { width: 375, height: 667 },
            isMobile: true,
            hasTouch: true,
            userAgent: MOBILE_IPHONE_UA,
          })
        : await browser.newContext();
    const page = await ctx.newPage();

    try {
      await loginTenantUserViaUi(page, {
        tenantSlug: tenantA.slug,
        phone: student.phone,
        password: SPEC_STUDENT_PASS,
        expectedUrl: /\/student/,
      });

      await page.goto(`/student/exams/${exam.id}?classGroupId=${ca2Id}`, {
        waitUntil: "networkidle",
      });
      await page.getByRole("button", { name: "Bắt đầu làm bài" }).click();
      await expect(
        page.getByRole("button", { name: "Câu 1 Phần I chọn A" })
      ).toBeVisible();

      const attemptRow = await withQaDb(runtime.databaseUrl, (db) =>
        db.examAttempt.findFirstOrThrow({
          where: {
            examId: exam.id,
            userId: student.userId,
            status: AttemptStatus.IN_PROGRESS,
          },
          select: { id: true },
        })
      );

      // Click "Chụp ảnh bài làm" -> activates 90s camera exemption
      const cameraBtn = page.getByRole("button", { name: "Chụp ảnh bài làm" });
      await cameraBtn.scrollIntoViewIfNeeded();
      const [fileChooser] = await Promise.all([
        page.waitForEvent("filechooser"),
        page.waitForResponse(
          (res) =>
            res
              .url()
              .includes(`/api/student/attempts/${attemptRow.id}/tab-event`) &&
            res.request().method() === "POST" &&
            (res.request().postData() ?? "").includes("CAMERA_EXEMPTION_START")
        ),
        cameraBtn.click(),
      ]);

      // Simulate mobile OS returning focus + visibilitychange >800ms BEFORE onChange/setFiles fires
      await page.evaluate(() => {
        Object.defineProperty(document, "visibilityState", {
          value: "visible",
          configurable: true,
        });
        window.dispatchEvent(new Event("focus"));
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await page.waitForTimeout(850);

      // Simulate transient OS blur/hidden after 850ms while user is still picking photo
      await page.evaluate(() => {
        Object.defineProperty(document, "visibilityState", {
          value: "hidden",
          configurable: true,
        });
        document.dispatchEvent(new Event("visibilitychange"));
        window.dispatchEvent(new Event("blur"));
        Object.defineProperty(document, "visibilityState", {
          value: "visible",
          configurable: true,
        });
      });

      const r2Before = await listR2MockObjects(runtime.r2BaseUrl);
      await Promise.all([
        page.waitForResponse(
          (res) =>
            res.url().includes(`/api/student/attempts/${attemptRow.id}/essays`) &&
            res.request().method() === "PUT" &&
            res.status() === 200
        ),
        fileChooser.setFiles({
          name: "mobile-camera-race.png",
          mimeType: "image/png",
          buffer: buildSyntheticPngBuffer(80, 80),
        }),
      ]);
      const r2After = await listR2MockObjects(runtime.r2BaseUrl);
      for (const k of r2After.keys) {
        if (!r2Before.keys.includes(k)) {
          createdR2Keys.push(k);
        }
      }

      await expect(page.locator("body")).toContainText("1/10 ảnh");
      await expect(page.locator("body")).not.toContainText("Chuyển tab:");

      const finalAttempt = await withQaDb(runtime.databaseUrl, (db) =>
        db.examAttempt.findUniqueOrThrow({
          where: { id: attemptRow.id },
          select: { tabSwitchCount: true, status: true },
        })
      );
      expect(finalAttempt.tabSwitchCount).toBe(0);
      expect(finalAttempt.status).toBe(AttemptStatus.IN_PROGRESS);
    } finally {
      await ctx.close();
    }
  });

  test("6. [Item #15] 'Thoát' and pagehide flush unsynced <45s draft to DB so Device B 'Tiếp tục làm' loads latest answers", async ({
    browser,
  }, testInfo) => {
    test.skip(
      testInfo.project.name !== "desktop-chrome",
      "Desktop-scoped multi-device draft flush test"
    );
    const runtime = getQaRuntime();
    const tenantA = runtime.seed.tenantA;
    const ca2Id = tenantA.classGroups.ca2.id;

    const student = await withQaDb(runtime.databaseUrl, (db) =>
      createStudentWithPassword(db, {
        tenantId: tenantA.id,
        phone: SPEC_STUDENT_1_PHONE,
        password: SPEC_STUDENT_PASS,
        fullName: "Nguyễn Minh Hai Thiết Bị H2",
        classGroupId: ca2Id,
      })
    );

    const exam = await createCustomExamFixture({
      databaseUrl: runtime.databaseUrl,
      tenantId: tenantA.id,
      courseId: tenantA.course.id,
      lessonId: tenantA.course.lessonId,
      classGroupId: ca2Id,
      title: `${SPEC_EXAM_TITLE_PREFIX} Item 15 Exit & Pagehide Flush`,
      mode: ExamMode.TIMED_EXAM,
      durationMinutes: 30,
      essayUploadGraceMinutes: 0,
      maxAttempts: 2,
      maxTabSwitches: 5,
      autoSubmitOnMaxTab: false,
      includePart4: false,
      examPdfKey: tenantA.exams.gdpt2018.examPdfKey,
    });

    const ctxA = await browser.newContext();
    const pageA = await ctxA.newPage();
    const ctxB = await browser.newContext();
    const pageB = await ctxB.newPage();

    try {
      await loginTenantUserViaUi(pageA, {
        tenantSlug: tenantA.slug,
        phone: student.phone,
        password: SPEC_STUDENT_PASS,
        expectedUrl: /\/student/,
      });

      await pageA.goto(`/student/exams/${exam.id}?classGroupId=${ca2Id}`, {
        waitUntil: "networkidle",
      });
      await pageA.getByRole("button", { name: "Bắt đầu làm bài" }).click();
      await expect(
        pageA.getByRole("button", { name: "Câu 1 Phần I chọn A" })
      ).toBeVisible();

      const attemptRow = await withQaDb(runtime.databaseUrl, (db) =>
        db.examAttempt.findFirstOrThrow({
          where: {
            examId: exam.id,
            userId: student.userId,
            status: AttemptStatus.IN_PROGRESS,
          },
          select: { id: true },
        })
      );

      // Sub-case A: Select Q1=A (<45s unsynced) and click "Thoát" -> flushes PATCH .../draft
      await pageA.getByRole("button", { name: "Câu 1 Phần I chọn A" }).click();

      const exitTrigger = pageA
        .getByRole("link", { name: "Thoát" })
        .or(pageA.getByRole("button", { name: "Thoát" }))
        .first();
      await Promise.all([
        pageA.waitForResponse(
          (res) =>
            res.url().includes(`/api/student/attempts/${attemptRow.id}/draft`) &&
            res.request().method() === "PATCH" &&
            res.status() === 200
        ),
        pageA.waitForURL(new RegExp(`/student/classes/${ca2Id}`)),
        exitTrigger.click(),
      ]);

      // Device B logs in (within 2-session limit) and opens course -> clicks "Tiếp tục làm"
      await loginTenantUserViaUi(pageB, {
        tenantSlug: tenantA.slug,
        phone: student.phone,
        password: SPEC_STUDENT_PASS,
        expectedUrl: /\/student/,
      });
      await pageB.goto(`/student/classes/${ca2Id}`, {
        waitUntil: "networkidle",
      });
      const continueLink = pageB
        .locator(`a[href*="/student/exams/${exam.id}"]`)
        .filter({ hasText: /Tiếp tục làm/i })
        .first();
      await expect(continueLink).toBeVisible();
      await Promise.all([
        pageB.waitForURL(new RegExp(`/student/exams/${exam.id}`)),
        continueLink.click(),
      ]);
      await pageB.waitForLoadState("networkidle");

      await expect(
        pageB.getByRole("button", { name: "Câu 1 Phần I chọn A" })
      ).toHaveAttribute("aria-pressed", "true");

      // Sub-case B: Device A re-enters exam, edits Q2=B, triggers pagehide -> flushes draft
      await pageA.goto(`/student/exams/${exam.id}?classGroupId=${ca2Id}`, {
        waitUntil: "networkidle",
      });
      await pageA.getByRole("button", { name: "Câu 2 Phần I chọn B" }).click();

      await Promise.all([
        pageA.waitForResponse(
          (res) =>
            res.url().includes(`/api/student/attempts/${attemptRow.id}/draft`) &&
            res.request().method() === "PATCH" &&
            res.status() === 200
        ),
        pageA.evaluate(() => {
          window.dispatchEvent(new Event("pagehide"));
        }),
      ]);

      await pageB.reload({ waitUntil: "networkidle" });
      await expect(
        pageB.getByRole("button", { name: "Câu 1 Phần I chọn A" })
      ).toHaveAttribute("aria-pressed", "true");
      await expect(
        pageB.getByRole("button", { name: "Câu 2 Phần I chọn B" })
      ).toHaveAttribute("aria-pressed", "true");
    } finally {
      await ctxA.close();
      await ctxB.close();
    }
  });

  test("7. [Item #16] Result screen renders teacherComment once, updates retry eligibility dynamically and shows Zalo solutionPdfUrl fallback", async ({
    browser,
  }, testInfo) => {
    test.skip(
      testInfo.project.name !== "desktop-chrome",
      "Spawns explicit desktop and zalo-webview contexts; run once on desktop-chrome"
    );
    const runtime = getQaRuntime();
    const tenantA = runtime.seed.tenantA;
    const ca2Id = tenantA.classGroups.ca2.id;
    const suffix = Date.now().toString(36);
    const solutionKey = `tenants/${tenantA.id}/solutions/2026/01/qa-m2-sol-${suffix}.pdf`;
    createdR2Keys.push(solutionKey);

    await putObjectInR2Mock({
      r2BaseUrl: runtime.r2BaseUrl,
      r2Bucket: runtime.r2Bucket,
      key: solutionKey,
      body: buildMinimalValidPdf("QA M2 Solution PDF"),
      contentType: "application/pdf",
    });

    const student = await withQaDb(runtime.databaseUrl, (db) =>
      createStudentWithPassword(db, {
        tenantId: tenantA.id,
        phone: SPEC_STUDENT_1_PHONE,
        password: SPEC_STUDENT_PASS,
        fullName: "Nguyễn Minh Kết Quả H3",
        classGroupId: ca2Id,
      })
    );

    const exam = await createCustomExamFixture({
      databaseUrl: runtime.databaseUrl,
      tenantId: tenantA.id,
      courseId: tenantA.course.id,
      lessonId: tenantA.course.lessonId,
      classGroupId: ca2Id,
      title: `${SPEC_EXAM_TITLE_PREFIX} Item 16 Result & Zalo PDF`,
      mode: ExamMode.PRACTICE,
      durationMinutes: 30,
      essayUploadGraceMinutes: 0,
      maxAttempts: 2,
      maxTabSwitches: 5,
      autoSubmitOnMaxTab: false,
      includePart4: false,
      examPdfKey: tenantA.exams.gdpt2018.examPdfKey,
      solutionPdfKey: solutionKey,
      solutionRevealRule: SolutionRevealRule.IMMEDIATELY,
    });

    const desktopCtx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    const page = await desktopCtx.newPage();

    try {
      await loginTenantUserViaUi(page, {
        tenantSlug: tenantA.slug,
        phone: student.phone,
        password: SPEC_STUDENT_PASS,
        expectedUrl: /\/student/,
      });

      await page.goto(`/student/exams/${exam.id}?classGroupId=${ca2Id}`, {
        waitUntil: "networkidle",
      });

      // Attempt 1 submit
      await page.getByRole("button", { name: "Bắt đầu làm bài" }).click();
      await page.getByRole("button", { name: "Câu 1 Phần I chọn A" }).click();
      await page.getByRole("button", { name: "Nộp bài" }).first().click();
      await page.getByRole("button", { name: "Xác nhận nộp bài" }).click();
      await expect(page.locator("body")).toContainText("Đã chấm điểm");

      // Retry eligibility updates immediately without page reload
      await expect(
        page.getByRole("button", { name: /Làm lại \(còn 1 lượt\)/i })
      ).toBeVisible();

      // Attach teacherComment to Attempt 1 and verify it renders EXACTLY ONCE
      const uniqueComment = "Bài làm rất tốt QA H-3";
      await withQaDb(runtime.databaseUrl, async (db) => {
        const attempt = await db.examAttempt.findFirstOrThrow({
          where: { examId: exam.id, userId: student.userId },
          orderBy: { createdAt: "desc" },
          select: { id: true },
        });
        await db.examAttempt.update({
          where: { id: attempt.id },
          data: { teacherComment: uniqueComment },
        });
      });

      await page.reload({ waitUntil: "networkidle" });
      await expect(page.locator("body")).toContainText(uniqueComment);
      const commentOccurrences = await page.evaluate((text: string) => {
        return document.body.innerText.split(text).length - 1;
      }, uniqueComment);
      expect(commentOccurrences).toBe(1);

      // Verify Zalo WebView fallback banner for solutionPdfUrl
      const zaloCtx =
        testInfo.project.name === "zalo-webview"
          ? await browser.newContext()
          : await browser.newContext({
              viewport: { width: 390, height: 844 },
              isMobile: true,
              hasTouch: true,
              userAgent: ZALO_MOBILE_UA,
            });
      const zaloPage = await zaloCtx.newPage();
      try {
        await createSessionCookieForUser(zaloCtx, runtime, {
          userId: student.userId,
          tenantId: tenantA.id,
          tenantSlug: tenantA.slug,
          role: UserRole.STUDENT,
          userAgent: ZALO_MOBILE_UA,
        });
        await zaloPage.goto(`/student/exams/${exam.id}?classGroupId=${ca2Id}`, {
          waitUntil: "networkidle",
        });
        await expect(zaloPage.locator("body")).toContainText("Đáp án & Lời giải");
        await expect(
          zaloPage.getByRole("link", { name: "Mở PDF lời giải" })
        ).toBeVisible();
        const previewBtn = zaloPage.getByRole("button", {
          name: "Xem trực tiếp",
        });
        if (await previewBtn.isVisible()) {
          await previewBtn.click();
        }
        await expect(zaloPage.locator("body")).toContainText(
          "Mở bằng Safari / Chrome"
        );
      } finally {
        await zaloCtx.close();
      }

      // Complete Attempt 2 -> remainingAttempts becomes 0 and retry button disappears immediately
      await page
        .getByRole("button", { name: /Làm lại \(còn 1 lượt\)/i })
        .click();
      await page.getByRole("button", { name: "Câu 1 Phần I chọn A" }).click();
      await page.getByRole("button", { name: "Nộp bài" }).first().click();
      await page.getByRole("button", { name: "Xác nhận nộp bài" }).click();
      await expect(page.locator("body")).toContainText("Đã chấm điểm");
      await expect(
        page.getByRole("button", { name: /Làm lại/i })
      ).toHaveCount(0);

      // Increase maxAttempts -> 3 in DB -> revisiting result reflects new retry eligibility
      await withQaDb(runtime.databaseUrl, (db) =>
        db.exam.update({
          where: { id: exam.id },
          data: { maxAttempts: 3 },
        })
      );
      await page.reload({ waitUntil: "networkidle" });
      await expect(
        page.getByRole("button", { name: /Làm lại \(còn 1 lượt\)/i })
      ).toBeVisible();
    } finally {
      await desktopCtx.close();
    }
  });

  test("8. [Item #18] EssayPhotoUploader accurate HEIC/JPEG/PNG copy, partial 3-photo upload on 500, and per-photo retry completes 3/10", async ({
    browser,
  }, testInfo) => {
    test.skip(
      testInfo.project.name !== "desktop-chrome",
      "Desktop-scoped EssayPhotoUploader partial failure & per-photo retry test"
    );
    const runtime = getQaRuntime();
    const tenantA = runtime.seed.tenantA;
    const ca2Id = tenantA.classGroups.ca2.id;

    const student = await withQaDb(runtime.databaseUrl, (db) =>
      createStudentWithPassword(db, {
        tenantId: tenantA.id,
        phone: SPEC_STUDENT_1_PHONE,
        password: SPEC_STUDENT_PASS,
        fullName: "Nguyễn Minh Essay Retry H8",
        classGroupId: ca2Id,
      })
    );

    const exam = await createCustomExamFixture({
      databaseUrl: runtime.databaseUrl,
      tenantId: tenantA.id,
      courseId: tenantA.course.id,
      lessonId: tenantA.course.lessonId,
      classGroupId: ca2Id,
      title: `${SPEC_EXAM_TITLE_PREFIX} Item 18 Essay Per-Photo Retry`,
      mode: ExamMode.TIMED_EXAM,
      durationMinutes: 25,
      essayUploadGraceMinutes: 5,
      maxAttempts: 1,
      maxTabSwitches: 5,
      autoSubmitOnMaxTab: false,
      includePart4: true,
      examPdfKey: tenantA.exams.gdpt2018.examPdfKey,
    });

    const ctx = await browser.newContext();
    const page = await ctx.newPage();

    try {
      await loginTenantUserViaUi(page, {
        tenantSlug: tenantA.slug,
        phone: student.phone,
        password: SPEC_STUDENT_PASS,
        expectedUrl: /\/student/,
      });

      await page.goto(`/student/exams/${exam.id}?classGroupId=${ca2Id}`, {
        waitUntil: "networkidle",
      });
      await page.getByRole("button", { name: "Bắt đầu làm bài" }).click();
      await expect(page.locator("body")).toContainText("Ảnh bài làm Tự luận");

      // Verify accurate HEIC/JPEG/PNG support copy without contradictory unsupported message:
      // idle uploader uses accept="image/*" (never static "không hỗ trợ HEIC"), and surfaces
      // clear iPhone camera/JPG guidance when a HEIC file cannot be decoded by the browser.
      const part4Section = page
        .locator("div, section")
        .filter({
          has: page.getByRole("heading", { name: "Ảnh bài làm Tự luận" }),
        })
        .filter({
          has: page.getByRole("button", { name: "Chụp ảnh bài làm" }),
        })
        .last();
      await expect(part4Section).not.toContainText(/không hỗ trợ HEIC/i);
      await expect(
        page.locator('input[type="file"][multiple]')
      ).toHaveAttribute("accept", "image/*");

      await page.locator('input[type="file"][multiple]').setInputFiles({
        name: "iphone-photo.heic",
        mimeType: "image/heic",
        buffer: Buffer.from("invalid-heic-payload"),
      });
      await expect(part4Section).toContainText(/HEIC/i);
      await expect(part4Section).toContainText(/JPG/i);
      await expect(part4Section).toContainText(/Chụp ảnh bài làm/);
      await page
        .getByRole("button", { name: "Bỏ qua ảnh lỗi iphone-photo.heic" })
        .click();

      // Snapshot R2 before 3-photo upload
      const r2Before = await listR2MockObjects(runtime.r2BaseUrl);

      // Intercept R2 PUT: fail ONLY the 2nd PUT (essay-2.png) with HTTP 500; let 1 & 3 succeed
      let putCallIndex = 0;
      const r2PutPattern = `${runtime.r2BaseUrl}/**`;
      await page.route(r2PutPattern, async (route) => {
        if (route.request().method() === "PUT") {
          putCallIndex += 1;
          if (putCallIndex === 2) {
            await route.fulfill({
              status: 500,
              contentType: "text/plain",
              body: "Simulated R2 PUT 500 for essay-2",
            });
            return;
          }
        }
        await route.continue();
      });

      const png1 = buildSyntheticPngBuffer(72, 72);
      const png2 = buildSyntheticPngBuffer(84, 84);
      const png3 = buildSyntheticPngBuffer(96, 96);

      await page.locator('input[type="file"][multiple]').setInputFiles([
        { name: "essay-1.png", mimeType: "image/png", buffer: png1 },
        { name: "essay-2.png", mimeType: "image/png", buffer: png2 },
        { name: "essay-3.png", mimeType: "image/png", buffer: png3 },
      ]);

      // essay-1 and essay-3 must succeed (2/10), while essay-2 displays per-photo Retry
      await expect(page.locator("body")).toContainText("2/10 ảnh", {
        timeout: 15_000,
      });
      const retryPhotoBtn = page
        .getByRole("button", { name: /thử lại/i })
        .first();
      await expect(retryPhotoBtn).toBeVisible();

      // Remove simulated failure and click per-photo Retry ONLY for essay-2
      await page.unroute(r2PutPattern);
      await Promise.all([
        page.waitForResponse(
          (res) =>
            res.url().includes("/api/student/attempts/") &&
            res.url().endsWith("/essays") &&
            res.request().method() === "PUT" &&
            res.status() === 200
        ),
        retryPhotoBtn.click(),
      ]);

      await expect(page.locator("body")).toContainText("3/10 ảnh");
      await expect(
        page.getByRole("button", { name: /thử lại/i })
      ).toHaveCount(0);

      // Verify all 3 essay WebP keys exist in R2 mock
      const r2After = await listR2MockObjects(runtime.r2BaseUrl);
      const newEssayKeys = r2After.keys.filter(
        (key) =>
          !r2Before.keys.includes(key) &&
          key.startsWith(`tenants/${tenantA.id}/essays/`)
      );
      createdR2Keys.push(...newEssayKeys);
      expect(newEssayKeys).toHaveLength(3);
    } finally {
      await ctx.close();
    }
  });

  test("9. [Item #21] Manual Phase-1 -> Phase-2 early MCQ lock UI locks Part I-III, starts grace countdown and keeps EssayPhotoUploader active", async ({
    browser,
  }, testInfo) => {
    test.skip(
      testInfo.project.name !== "desktop-chrome",
      "Desktop-scoped manual Phase-1 -> Phase-2 early MCQ lock test"
    );
    const runtime = getQaRuntime();
    const tenantA = runtime.seed.tenantA;
    const ca2Id = tenantA.classGroups.ca2.id;

    const student = await withQaDb(runtime.databaseUrl, (db) =>
      createStudentWithPassword(db, {
        tenantId: tenantA.id,
        phone: SPEC_STUDENT_1_PHONE,
        password: SPEC_STUDENT_PASS,
        fullName: "Nguyễn Minh Khóa Sớm H11",
        classGroupId: ca2Id,
      })
    );

    const exam = await createCustomExamFixture({
      databaseUrl: runtime.databaseUrl,
      tenantId: tenantA.id,
      courseId: tenantA.course.id,
      lessonId: tenantA.course.lessonId,
      classGroupId: ca2Id,
      title: `${SPEC_EXAM_TITLE_PREFIX} Item 21 Manual Early MCQ Lock`,
      mode: ExamMode.TIMED_EXAM,
      durationMinutes: 15,
      essayUploadGraceMinutes: 5,
      maxAttempts: 1,
      maxTabSwitches: 5,
      autoSubmitOnMaxTab: false,
      includePart4: true,
      examPdfKey: tenantA.exams.gdpt2018.examPdfKey,
    });

    const ctx = await browser.newContext();
    const page = await ctx.newPage();

    try {
      await loginTenantUserViaUi(page, {
        tenantSlug: tenantA.slug,
        phone: student.phone,
        password: SPEC_STUDENT_PASS,
        expectedUrl: /\/student/,
      });

      await page.goto(`/student/exams/${exam.id}?classGroupId=${ca2Id}`, {
        waitUntil: "networkidle",
      });
      await page.getByRole("button", { name: "Bắt đầu làm bài" }).click();
      await expect(
        page.getByRole("button", { name: "Câu 1 Phần I chọn A" })
      ).toBeVisible();

      const attemptRow = await withQaDb(runtime.databaseUrl, (db) =>
        db.examAttempt.findFirstOrThrow({
          where: {
            examId: exam.id,
            userId: student.userId,
            status: AttemptStatus.IN_PROGRESS,
          },
          select: { id: true },
        })
      );

      await page.getByRole("button", { name: "Câu 1 Phần I chọn A" }).click();

      // Before timer reaches 00:00, click manual Phase-1 -> Phase-2 early lock button & confirm
      const manualLockBtn = page
        .getByRole("button", {
          name: /khóa\s*(?:phần\s*)?trắc nghiệm|chốt\s*(?:phần\s*)?trắc nghiệm|chuyển\s*(?:sang\s*)?(?:pha\s*2|nộp\s*tự luận|tự luận)/i,
        })
        .first();
      await expect(manualLockBtn).toBeVisible();
      await manualLockBtn.click();

      const lockDialog = page.getByRole("dialog");
      await expect(lockDialog).toBeVisible();
      const [lockRes] = await Promise.all([
        page.waitForResponse(
          (res) =>
            res
              .url()
              .includes(`/api/student/attempts/${attemptRow.id}/lock-mcq`) &&
            res.request().method() === "POST"
        ),
        lockDialog
          .getByRole("button", {
            name: /xác nhận|đồng ý|khóa\s*(?:phần\s*)?trắc nghiệm|chốt\s*(?:phần\s*)?trắc nghiệm|chuyển/i,
          })
          .last()
          .click(),
      ]);
      expect(lockRes.status()).toBe(200);

      // Phase-2 grace banner & disabled Part I-III verified
      await expect(page.locator("body")).toContainText(
        "Đã khóa phần Trắc nghiệm"
      );
      await expect(page.locator("body")).toContainText(
        "Thời gian bù giờ chụp & nộp Tự luận"
      );
      await page.getByRole("tab", { name: /^Tất cả$/ }).click();
      await expect(
        page.getByRole("button", { name: "Câu 1 Phần I chọn A" })
      ).toBeDisabled();

      // Subsequent PATCH .../draft must be rejected (403 MCQ_ALREADY_LOCKED)
      const draftAfterLockStatus = await page.evaluate(async (id: string) => {
        const res = await fetch(`/api/student/attempts/${id}/draft`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ answers: { part1: { "1": "B" } } }),
        });
        return res.status;
      }, attemptRow.id);
      expect(draftAfterLockStatus).toBe(403);

      // EssayPhotoUploader remains active in Phase 2 -> upload photo & submit
      const r2Before = await listR2MockObjects(runtime.r2BaseUrl);
      await Promise.all([
        page.waitForResponse(
          (res) =>
            res.url().includes(`/api/student/attempts/${attemptRow.id}/essays`) &&
            res.request().method() === "PUT" &&
            res.status() === 200
        ),
        page.locator('input[type="file"][multiple]').setInputFiles({
          name: "phase2-early-lock.png",
          mimeType: "image/png",
          buffer: buildSyntheticPngBuffer(80, 80),
        }),
      ]);
      const r2After = await listR2MockObjects(runtime.r2BaseUrl);
      for (const k of r2After.keys) {
        if (!r2Before.keys.includes(k)) {
          createdR2Keys.push(k);
        }
      }
      await expect(page.locator("body")).toContainText("1/10 ảnh");

      await page.getByRole("button", { name: "Hoàn tất nộp bài" }).first().click();
      await page.getByRole("button", { name: "Xác nhận nộp bài" }).click();
      await expect(page.locator("body")).toContainText(
        "Đang chờ giáo viên chấm Tự luận"
      );
    } finally {
      await ctx.close();
    }
  });
});
