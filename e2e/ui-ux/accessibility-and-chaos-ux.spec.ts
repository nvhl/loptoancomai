import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import {
  AttemptStatus,
  AttendanceStatus,
  BankRoutingMode,
  BillingMode,
  EnrollmentStatus,
  ExamMode,
  InvoiceStatus,
  Prisma,
  SolutionRevealRule,
  TrueFalseScoringMode,
  UserRole,
} from "@prisma/client";
import { hashPassword } from "@/modules/auth/password";
import {
  getTodayVnDateString,
  parseVnDateStringToDbDate,
} from "@/modules/attendance/dates";
import { getVnPeriodMonth } from "@/modules/tuition/bank-routing";
import {
  authenticateOrphanGoogleStudentContext,
  buildSyntheticPngBuffer,
  clearQaRateLimits,
  createSessionCookieForUser,
  createStudentWithPassword,
  getQaRuntime,
  loginSuperAdminViaUi,
  loginTenantUserViaUi,
  visitTenantEntry,
  withQaDb,
} from "../helpers/qa-client";

const CHAOS_STUDENT_PHONE = "0918888901";
const CHAOS_FORCED_PW_PHONE = "0918888902";
const CHAOS_STUDENT_PASS = "ChaosQa@2026";
const OFFLINE_EXAM_TITLE = "Đề Offline Mid-Exam Chaos 10 Câu";
const CAMERA_EXAM_TITLE = "Đề Camera Exemption Chaos 4 Phần";
const IDEMPOTENCY_EXAM_TITLE = "Đề Double-Click Submit Chaos";
const CHAOS_COURSE_SLUG = "qa-chaos-ux-course";

function toJsonInput(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

async function runAxeAuditOnPage(
  page: Page,
  screenLabel: string
): Promise<void> {
  type AxePageParam = ConstructorParameters<typeof AxeBuilder>[0]["page"];
  const results = await new AxeBuilder({
    page: page as unknown as AxePageParam,
  })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();

  const actionableViolations = results.violations.map((v) => ({
    id: v.id,
    impact: v.impact,
    help: v.help,
    nodes: v.nodes.slice(0, 4).map((n) => ({
      target: n.target,
      html: n.html.slice(0, 180),
      failureSummary: n.failureSummary,
    })),
  }));

  expect(
    actionableViolations,
    `Axe WCAG 2.2 AA violations on ${screenLabel}:\n${JSON.stringify(actionableViolations, null, 2)}`
  ).toEqual([]);
}

interface ChaosFixtureIds {
  studentId: string;
  courseId: string;
  classGroupId: string;
  offlineExamId: string;
  cameraExamId: string;
  idempotencyExamId: string;
  unpaidInvoiceId: string;
  attendanceSessionId: string;
}

test.describe("Task 4B: WCAG 2.2 AA Axe Audit & Chaos UX Recovery", () => {
  let fixtures: ChaosFixtureIds;

  async function cleanupChaosFixtures(): Promise<void> {
    const runtime = getQaRuntime();
    await clearQaRateLimits(runtime.databaseUrl);
    await withQaDb(runtime.databaseUrl, async (db) => {
      await db.course.deleteMany({
        where: {
          tenantId: runtime.seed.tenantA.id,
          slug: CHAOS_COURSE_SLUG,
        },
      });
      await db.exam.deleteMany({
        where: {
          tenantId: runtime.seed.tenantA.id,
          title: {
            in: [
              OFFLINE_EXAM_TITLE,
              CAMERA_EXAM_TITLE,
              IDEMPOTENCY_EXAM_TITLE,
            ],
          },
        },
      });
      await db.user.deleteMany({
        where: {
          tenantId: runtime.seed.tenantA.id,
          OR: [
            { phone: { in: [CHAOS_STUDENT_PHONE, CHAOS_FORCED_PW_PHONE] } },
            { googleId: { startsWith: "qa-orphan-google-" } },
          ],
        },
      });
      await db.session.deleteMany({
        where: {
          userId: {
            in: [
              runtime.seed.tenantA.teacher.userId,
              runtime.seed.tenantA.students.hs1.userId,
              runtime.seed.superAdmin.userId,
            ],
          },
        },
      });
    });
  }

  async function setupChaosFixtures(): Promise<ChaosFixtureIds> {
    const runtime = getQaRuntime();
    const tenantA = runtime.seed.tenantA;
    const passHash = await hashPassword(CHAOS_STUDENT_PASS);
    const now = Date.now();
    const periodMonth = getVnPeriodMonth(new Date(now));

    return withQaDb(runtime.databaseUrl, async (db) => {
      const student = await db.user.create({
        data: {
          tenantId: tenantA.id,
          phone: CHAOS_STUDENT_PHONE,
          passwordHash: passHash,
          fullName: "Phạm Minh Chaos UX",
          schoolGrade: "12A5",
          role: UserRole.STUDENT,
          mustChangePassword: false,
          isActive: true,
        },
      });

      const course = await db.course.create({
        data: {
          tenantId: tenantA.id,
          title: "Khóa Chaos UX QA",
          slug: CHAOS_COURSE_SLUG,
          gradeLevel: "Lớp 12",
          isPublished: true,
          sortOrder: 99,
        },
      });
      const term = await db.term.create({
        data: {
          courseId: course.id,
          title: "Học kỳ Chaos",
          isPublished: true,
          sortOrder: 1,
        },
      });
      const chapter = await db.chapter.create({
        data: {
          termId: term.id,
          title: "Chương Chaos",
          isPublished: true,
          sortOrder: 1,
        },
      });
      const lesson = await db.lesson.create({
        data: {
          chapterId: chapter.id,
          title: "Bài Chaos",
          isFreePreview: true,
          isPublished: true,
          sortOrder: 1,
        },
      });
      const classGroup = await db.classGroup.create({
        data: {
          tenantId: tenantA.id,
          courseId: course.id,
          name: "Ca Chaos UX",
          joinCode: "CHAOS1",
          billingMode: BillingMode.MONTHLY,
          tuitionAmount: 500_000,
          bankRoutingMode: BankRoutingMode.FIXED,
          fixedBankAccountId: tenantA.bankAccounts[0]?.id ?? null,
          autoApproveJoin: true,
          isActive: true,
        },
      });

      await db.enrollment.create({
        data: {
          userId: student.id,
          classGroupId: classGroup.id,
          status: EnrollmentStatus.ACTIVE,
        },
      });

      // Seed UNPAID invoice for Slow-3G double-click receipt upload test
      const cycle = await db.billingCycle.create({
        data: {
          classGroupId: classGroup.id,
          title: `Học phí Chaos ${periodMonth}`,
          amount: 500_000,
          dueDate: new Date(now + 7 * 86_400_000),
          graceDays: 5,
          periodMonth,
        },
      });
      const invoice = await db.tuitionInvoice.create({
        data: {
          tenantId: tenantA.id,
          userId: student.id,
          classGroupId: classGroup.id,
          billingCycleId: cycle.id,
          amount: 500_000,
          transferCode: `HP CHAOS${String(now).slice(-5)}`,
          status: InvoiceStatus.UNPAID,
          bankAccountId: tenantA.bankAccounts[0]?.id ?? null,
        },
      });

      // Seed attendance session for Slow-3G double-click roll-call test
      const attSession = await db.classSession.create({
        data: {
          tenantId: tenantA.id,
          classGroupId: classGroup.id,
          sessionDate: parseVnDateStringToDbDate(getTodayVnDateString()),
          note: "Buổi Chaos UX",
        },
      });
      await db.attendanceRecord.create({
        data: {
          tenantId: tenantA.id,
          sessionId: attSession.id,
          studentId: student.id,
          status: AttendanceStatus.PRESENT,
        },
      });

      // 10-question MCQ exam for Offline Mid-Exam Chaos
      const tenPart1 = Array.from({ length: 10 }, (_, idx) => ({
        questionNumber: idx + 1,
        maxScore: 1,
      }));
      const tenKeyPart1: Record<string, "A"> = {};
      for (let i = 1; i <= 10; i += 1) {
        tenKeyPart1[String(i)] = "A";
      }
      const offlineExam = await db.exam.create({
        data: {
          tenantId: tenantA.id,
          courseId: course.id,
          lessonId: lesson.id,
          title: OFFLINE_EXAM_TITLE,
          mode: ExamMode.TIMED_EXAM,
          isFreePreview: true,
          examPdfKey: tenantA.exams.gdpt2018.examPdfKey,
          solutionRevealRule: SolutionRevealRule.IMMEDIATELY,
          openAt: new Date(now - 3_600_000),
          closeAt: new Date(now + 7 * 86_400_000),
          durationMinutes: 45,
          hardCutoffAtClose: true,
          essayUploadGraceMinutes: 0,
          maxAttempts: 3,
          maxTabSwitches: 5,
          trueFalseScoringMode: TrueFalseScoringMode.PROGRESSIVE_2018,
          questionsSchemaJson: toJsonInput({
            part1: tenPart1,
            part2: [],
            part3: [],
            part4: [],
          }),
          answerKeyJson: toJsonInput({
            part1: tenKeyPart1,
            part2: {},
            part3: {},
          }),
          totalMaxScore: 10,
          isPublished: true,
        },
      });

      // 4-part timed exam for Camera Exemption vs Tab Switch test
      const cameraExam = await db.exam.create({
        data: {
          tenantId: tenantA.id,
          courseId: course.id,
          lessonId: lesson.id,
          title: CAMERA_EXAM_TITLE,
          mode: ExamMode.TIMED_EXAM,
          isFreePreview: true,
          examPdfKey: tenantA.exams.gdpt2018.examPdfKey,
          solutionRevealRule: SolutionRevealRule.IMMEDIATELY,
          openAt: new Date(now - 3_600_000),
          closeAt: new Date(now + 7 * 86_400_000),
          durationMinutes: 60,
          hardCutoffAtClose: true,
          essayUploadGraceMinutes: 5,
          maxAttempts: 3,
          maxTabSwitches: 5,
          autoSubmitOnMaxTab: false,
          trueFalseScoringMode: TrueFalseScoringMode.PROGRESSIVE_2018,
          questionsSchemaJson: toJsonInput({
            part1: [{ questionNumber: 1, maxScore: 5 }],
            part2: [],
            part3: [],
            part4: [
              { questionNumber: 1, maxScore: 5, title: "Tự luận Chaos" },
            ],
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

      // Simple exam for Slow-3G Double-Click Submit Idempotency
      const idempotencyExam = await db.exam.create({
        data: {
          tenantId: tenantA.id,
          courseId: course.id,
          lessonId: lesson.id,
          title: IDEMPOTENCY_EXAM_TITLE,
          mode: ExamMode.PRACTICE,
          isFreePreview: true,
          examPdfKey: tenantA.exams.gdpt2018.examPdfKey,
          solutionRevealRule: SolutionRevealRule.IMMEDIATELY,
          durationMinutes: 30,
          maxAttempts: 3,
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

      return {
        studentId: student.id,
        courseId: course.id,
        classGroupId: classGroup.id,
        offlineExamId: offlineExam.id,
        cameraExamId: cameraExam.id,
        idempotencyExamId: idempotencyExam.id,
        unpaidInvoiceId: invoice.id,
        attendanceSessionId: attSession.id,
      };
    });
  }

  test.beforeAll(async () => {
    await cleanupChaosFixtures();
    fixtures = await setupChaosFixtures();
  });

  test.beforeEach(async () => {
    await clearQaRateLimits(getQaRuntime().databaseUrl);
  });

  test.afterAll(async () => {
    await cleanupChaosFixtures();
  });

  test("1. WCAG 2.2 AA Automated Axe Audit across 11 core screens (0 violations)", async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    const runtime = getQaRuntime();
    const tenantA = runtime.seed.tenantA;

    const publicCtx = await browser.newContext();
    const publicPage = await publicCtx.newPage();
    const studentCtx = await browser.newContext();
    const studentPage = await studentCtx.newPage();
    const teacherCtx = await browser.newContext();
    const teacherPage = await teacherCtx.newPage();

    try {
      // Public screens (1-3): /, /lich-hoc, /login
      await visitTenantEntry(publicPage, tenantA.slug, "/");
      await runAxeAuditOnPage(publicPage, "/");

      await publicPage.goto("/lich-hoc", { waitUntil: "networkidle" });
      await runAxeAuditOnPage(publicPage, "/lich-hoc");

      await publicPage.goto("/login", { waitUntil: "networkidle" });
      await runAxeAuditOnPage(publicPage, "/login");

      // Student screens (4-6): /student, /student/exams/[id], /student/tuition
      await loginTenantUserViaUi(studentPage, {
        tenantSlug: tenantA.slug,
        phone: CHAOS_STUDENT_PHONE,
        password: CHAOS_STUDENT_PASS,
        expectedUrl: /\/student/,
      });
      await runAxeAuditOnPage(studentPage, "/student");

      // /student/exams/[id] pre-start + active exam room
      await studentPage.goto(
        `/student/exams/${fixtures.cameraExamId}?classGroupId=${fixtures.classGroupId}`,
        { waitUntil: "networkidle" }
      );
      await runAxeAuditOnPage(studentPage, "/student/exams/[id] (pre-start)");

      await studentPage
        .getByRole("button", { name: "Bắt đầu làm bài" })
        .click();
      await expect(
        studentPage.getByText("Phần I · Trắc nghiệm nhiều lựa chọn")
      ).toBeVisible();
      await runAxeAuditOnPage(studentPage, "/student/exams/[id] (active room)");

      await studentPage.goto("/student/tuition", { waitUntil: "networkidle" });
      await runAxeAuditOnPage(studentPage, "/student/tuition");

      // Admin screens (7-11): /admin, /admin/courses, /admin/tuition, /admin/attendance, /admin/reports
      await loginTenantUserViaUi(teacherPage, {
        tenantSlug: tenantA.slug,
        phone: tenantA.teacher.phone,
        password: tenantA.teacher.password,
        expectedUrl: /\/admin/,
      });
      await runAxeAuditOnPage(teacherPage, "/admin");

      await teacherPage.goto("/admin/courses", { waitUntil: "networkidle" });
      await runAxeAuditOnPage(teacherPage, "/admin/courses");

      await teacherPage.goto("/admin/tuition", { waitUntil: "networkidle" });
      await runAxeAuditOnPage(teacherPage, "/admin/tuition");

      await teacherPage.goto("/admin/attendance", { waitUntil: "networkidle" });
      await runAxeAuditOnPage(teacherPage, "/admin/attendance");

      await teacherPage.goto("/admin/reports", { waitUntil: "networkidle" });
      await runAxeAuditOnPage(teacherPage, "/admin/reports (analytics tab)");

      await teacherPage
        .getByRole("button", { name: "Bảng tổng hợp làm bài" })
        .click();
      await expect(
        teacherPage.locator("#matrix-course-select")
      ).toBeVisible();
      await runAxeAuditOnPage(teacherPage, "/admin/reports (matrix tab)");
    } finally {
      await publicCtx.close();
      await studentCtx.close();
      await teacherCtx.close();
    }
  });

  test("2. Offline Mid-Exam Chaos: 5 online + 5 offline -> localStorage holds 10 -> reconnect & reload -> submit grades all 10", async ({
    browser,
  }) => {
    test.setTimeout(90_000);
    const runtime = getQaRuntime();
    const tenantA = runtime.seed.tenantA;

    const studentCtx = await browser.newContext();
    const page = await studentCtx.newPage();

    try {
      await loginTenantUserViaUi(page, {
        tenantSlug: tenantA.slug,
        phone: CHAOS_STUDENT_PHONE,
        password: CHAOS_STUDENT_PASS,
        expectedUrl: /\/student/,
      });

      await page.goto(
        `/student/exams/${fixtures.offlineExamId}?classGroupId=${fixtures.classGroupId}`,
        { waitUntil: "networkidle" }
      );
      await page.getByRole("button", { name: "Bắt đầu làm bài" }).click();
      await expect(
        page.getByText("Phần I · Trắc nghiệm nhiều lựa chọn")
      ).toBeVisible();

      const attemptRow = await withQaDb(runtime.databaseUrl, async (db) => {
        return db.examAttempt.findFirstOrThrow({
          where: {
            examId: fixtures.offlineExamId,
            userId: fixtures.studentId,
            status: AttemptStatus.IN_PROGRESS,
          },
          select: { id: true },
        });
      });

      // Select first 5 questions while online
      for (let q = 1; q <= 5; q += 1) {
        await page
          .getByRole("button", { name: `Câu ${q} Phần I chọn A` })
          .click();
      }
      await expect(page.locator("body")).toContainText("Đã làm 5/10 câu");

      // Go offline mid-exam
      await studentCtx.setOffline(true);

      // Select remaining 5 questions while offline
      for (let q = 6; q <= 10; q += 1) {
        await page
          .getByRole("button", { name: `Câu ${q} Phần I chọn A` })
          .click();
      }
      await expect(page.locator("body")).toContainText("Đã làm 10/10 câu");
      await expect(page.locator("body")).toContainText(
        "Mất mạng · Đã lưu trên máy"
      );

      // Wait briefly while offline and assert localStorage draft keeps all 10 answers
      await page.waitForTimeout(1_000);
      const draftKey = `wdh_draft_${tenantA.slug}_${attemptRow.id}`;
      const offlineDraftJson = await page.evaluate(
        (key: string) => window.localStorage.getItem(key),
        draftKey
      );
      expect(offlineDraftJson).toBeTruthy();
      const parsedOfflineDraft = JSON.parse(offlineDraftJson!) as {
        answers?: { part1?: Record<string, string> };
      };
      expect(Object.keys(parsedOfflineDraft.answers?.part1 ?? {})).toHaveLength(
        10
      );
      for (let q = 1; q <= 10; q += 1) {
        expect(parsedOfflineDraft.answers?.part1?.[String(q)]).toBe("A");
      }

      // Restore connectivity, reload before manual submit to verify localStorage recovery + sync
      await studentCtx.setOffline(false);
      await page.reload({ waitUntil: "networkidle" });
      await expect(page.locator("body")).toContainText("Đã làm 10/10 câu");

      // Trigger online sync & submit
      const syncPromise = page
        .waitForResponse(
          (res) =>
            res.url().includes(`/api/student/attempts/${attemptRow.id}/draft`) &&
            res.request().method() === "PATCH",
          { timeout: 3_000 }
        )
        .catch(() => null);
      await page.evaluate(() => {
        window.dispatchEvent(new Event("online"));
      });
      await syncPromise;

      await page.getByRole("button", { name: "Nộp bài" }).first().click();
      await expect(page.locator("#submit-confirm-title")).toBeVisible();
      await expect(page.locator("body")).toContainText("10/10");

      await Promise.all([
        page.waitForResponse(
          (res) =>
            res.url().includes(`/api/student/attempts/${attemptRow.id}/submit`) &&
            res.status() === 200
        ),
        page.getByRole("button", { name: "Xác nhận nộp bài" }).click(),
      ]);

      await expect(page.locator("body")).toContainText("Đã chấm điểm");
      await expect(page.locator("body")).toContainText("10/10");

      const gradedAttempt = await withQaDb(runtime.databaseUrl, async (db) => {
        return db.examAttempt.findUniqueOrThrow({
          where: { id: attemptRow.id },
          select: {
            status: true,
            totalScore: true,
            autoScore: true,
            answersJson: true,
          },
        });
      });

      expect(gradedAttempt.status).toBe(AttemptStatus.GRADED);
      expect(gradedAttempt.autoScore).toBe(10);
      expect(gradedAttempt.totalScore).toBe(10);
      const savedAnswers = gradedAttempt.answersJson as {
        part1?: Record<string, string>;
      };
      expect(Object.keys(savedAnswers.part1 ?? {})).toHaveLength(10);
    } finally {
      await studentCtx.setOffline(false).catch(() => undefined);
      await studentCtx.close();
    }
  });

  test("3. Camera Exemption vs Tab Switch: exempts 90s upload window, counts MCQ tab switch (1), exempts MCQ_LOCKED_UPLOADING_ESSAY", async ({
    browser,
  }) => {
    test.setTimeout(90_000);
    const runtime = getQaRuntime();
    const tenantA = runtime.seed.tenantA;

    const studentCtx = await browser.newContext();
    const page = await studentCtx.newPage();

    try {
      // Ensure fresh IN_PROGRESS attempt isolated from Test 1 Axe navigation
      await withQaDb(runtime.databaseUrl, async (db) => {
        await db.examAttempt.deleteMany({
          where: {
            examId: fixtures.cameraExamId,
            userId: fixtures.studentId,
          },
        });
      });

      await loginTenantUserViaUi(page, {
        tenantSlug: tenantA.slug,
        phone: CHAOS_STUDENT_PHONE,
        password: CHAOS_STUDENT_PASS,
        expectedUrl: /\/student/,
      });

      await page.goto(
        `/student/exams/${fixtures.cameraExamId}?classGroupId=${fixtures.classGroupId}`,
        { waitUntil: "networkidle" }
      );
      const startBtn = page.getByRole("button", { name: "Bắt đầu làm bài" });
      if (await startBtn.isVisible()) {
        await startBtn.click();
      }
      await expect(
        page.getByText("Phần I · Trắc nghiệm nhiều lựa chọn")
      ).toBeVisible();

      const attemptRow = await withQaDb(runtime.databaseUrl, async (db) => {
        return db.examAttempt.findFirstOrThrow({
          where: {
            examId: fixtures.cameraExamId,
            userId: fixtures.studentId,
            status: AttemptStatus.IN_PROGRESS,
          },
          select: { id: true, tabSwitchCount: true },
        });
      });
      expect(attemptRow.tabSwitchCount).toBe(0);

      // Step 3A: Click Part IV upload button -> activates beginCameraExemption(90s)
      const [fileChooser] = await Promise.all([
        page.waitForEvent("filechooser"),
        page.waitForResponse(
          (res) =>
            res.url().includes(`/api/student/attempts/${attemptRow.id}/tab-event`) &&
            res.request().method() === "POST" &&
            (res.request().postData() ?? "").includes("CAMERA_EXEMPTION_START")
        ),
        page.getByRole("button", { name: "Chọn ảnh từ máy" }).click(),
      ]);

      // Simulate blur + visibilitychange while camera exemption is active -> tabSwitchCount stays 0
      await page.evaluate(() => {
        Object.defineProperty(document, "visibilityState", {
          value: "hidden",
          configurable: true,
        });
        window.dispatchEvent(new Event("blur"));
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await page.waitForTimeout(400);

      const afterExemptCount = await withQaDb(runtime.databaseUrl, async (db) => {
        const row = await db.examAttempt.findUniqueOrThrow({
          where: { id: attemptRow.id },
          select: { tabSwitchCount: true },
        });
        return row.tabSwitchCount;
      });
      expect(afterExemptCount).toBe(0);
      await expect(page.locator("body")).not.toContainText("Chuyển tab:");

      // Step 3B: Complete file selection -> ends camera exemption (CAMERA_EXEMPTION_END)
      await Promise.all([
        page.waitForResponse(
          (res) =>
            res.url().includes(`/api/student/attempts/${attemptRow.id}/tab-event`) &&
            res.request().method() === "POST" &&
            (res.request().postData() ?? "").includes("CAMERA_EXEMPTION_END")
        ),
        page.waitForResponse(
          (res) =>
            res.url().includes(`/api/student/attempts/${attemptRow.id}/essays`) &&
            res.request().method() === "PUT" &&
            res.status() === 200
        ),
        fileChooser.setFiles({
          name: "camera-exempt-proof.png",
          mimeType: "image/png",
          buffer: buildSyntheticPngBuffer(72, 72),
        }),
      ]);

      // Restore visibilityState to visible first, then simulate leaving screen during MCQ phase
      await page.evaluate(() => {
        Object.defineProperty(document, "visibilityState", {
          value: "visible",
          configurable: true,
        });
        document.dispatchEvent(new Event("visibilitychange"));
      });

      await Promise.all([
        page.waitForResponse(
          (res) =>
            res.url().includes(`/api/student/attempts/${attemptRow.id}/tab-event`) &&
            res.request().method() === "POST" &&
            (res.request().postData() ?? "").includes("VISIBILITY_HIDDEN")
        ),
        page.evaluate(() => {
          Object.defineProperty(document, "visibilityState", {
            value: "hidden",
            configurable: true,
          });
          document.dispatchEvent(new Event("visibilitychange"));
        }),
      ]);

      await expect(page.locator("body")).toContainText("Chuyển tab: 1 lần");
      const countAfterMcqSwitch = await withQaDb(
        runtime.databaseUrl,
        async (db) => {
          const row = await db.examAttempt.findUniqueOrThrow({
            where: { id: attemptRow.id },
            select: { tabSwitchCount: true },
          });
          return row.tabSwitchCount;
        }
      );
      expect(countAfterMcqSwitch).toBe(1);

      // Step 3C: Lock MCQ into MCQ_LOCKED_UPLOADING_ESSAY -> visibilitychange keeps tabSwitchCount at 1
      const lockStatus = await page.evaluate(async (id: string) => {
        const res = await fetch(`/api/student/attempts/${id}/lock-mcq`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ answers: { part1: { "1": "A" } } }),
        });
        return res.status;
      }, attemptRow.id);
      expect(lockStatus).toBe(200);

      await page.reload({ waitUntil: "networkidle" });
      await expect(page.locator("body")).toContainText(
        "Đã khóa phần Trắc nghiệm"
      );

      const phase2TabApiResult = await page.evaluate(async (id: string) => {
        Object.defineProperty(document, "visibilityState", {
          value: "hidden",
          configurable: true,
        });
        document.dispatchEvent(new Event("visibilitychange"));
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
          exempted?: boolean;
          attemptStatus: string;
        };
      }, attemptRow.id);

      expect(phase2TabApiResult.attemptStatus).toBe("MCQ_LOCKED_UPLOADING_ESSAY");
      expect(phase2TabApiResult.exempted).toBe(true);
      expect(phase2TabApiResult.tabSwitchCount).toBe(1);
      await expect(page.locator("body")).toContainText("Chuyển tab: 1 lần");
    } finally {
      await studentCtx.close();
    }
  });

  test("4. Slow-3G (400ms latency) Double-Click Idempotency: Exam Submit, Tuition Receipt & Attendance Roll-Call", async ({
    browser,
  }) => {
    test.setTimeout(90_000);
    const runtime = getQaRuntime();
    const tenantA = runtime.seed.tenantA;

    const studentCtx = await browser.newContext();
    const studentPage = await studentCtx.newPage();
    const teacherCtx = await browser.newContext();
    const teacherPage = await teacherCtx.newPage();

    try {
      await loginTenantUserViaUi(studentPage, {
        tenantSlug: tenantA.slug,
        phone: CHAOS_STUDENT_PHONE,
        password: CHAOS_STUDENT_PASS,
        expectedUrl: /\/student/,
      });

      await loginTenantUserViaUi(teacherPage, {
        tenantSlug: tenantA.slug,
        phone: tenantA.teacher.phone,
        password: tenantA.teacher.password,
        expectedUrl: /\/admin/,
      });

      // Enable 400ms latency Slow-3G emulation via CDP on both student and teacher pages
      const studentCdp = await studentCtx.newCDPSession(studentPage);
      await studentCdp.send("Network.enable");
      await studentCdp.send("Network.emulateNetworkConditions", {
        offline: false,
        latency: 400,
        downloadThroughput: (500 * 1024) / 8,
        uploadThroughput: (500 * 1024) / 8,
      });

      const teacherCdp = await teacherCtx.newCDPSession(teacherPage);
      await teacherCdp.send("Network.enable");
      await teacherCdp.send("Network.emulateNetworkConditions", {
        offline: false,
        latency: 400,
        downloadThroughput: (500 * 1024) / 8,
        uploadThroughput: (500 * 1024) / 8,
      });

      // 4A. Double-click Exam Submit
      await studentPage.goto(
        `/student/exams/${fixtures.idempotencyExamId}?classGroupId=${fixtures.classGroupId}`,
        { waitUntil: "networkidle" }
      );
      await studentPage.getByRole("button", { name: "Bắt đầu làm bài" }).click();
      await studentPage
        .getByRole("button", { name: "Câu 1 Phần I chọn A" })
        .click();

      const submitAttempt = await withQaDb(runtime.databaseUrl, async (db) => {
        return db.examAttempt.findFirstOrThrow({
          where: {
            examId: fixtures.idempotencyExamId,
            userId: fixtures.studentId,
            status: AttemptStatus.IN_PROGRESS,
          },
          select: { id: true },
        });
      });

      let examSubmitReqCount = 0;
      studentPage.on("request", (req) => {
        if (
          req.url().includes(`/api/student/attempts/${submitAttempt.id}/submit`) &&
          req.method() === "POST"
        ) {
          examSubmitReqCount += 1;
        }
      });

      await studentPage.getByRole("button", { name: "Nộp bài" }).first().click();
      const confirmSubmitBtn = studentPage
        .getByRole("dialog")
        .getByRole("button", {
          name: /Xác nhận nộp bài|Đang nộp bài/,
        });
      await expect(confirmSubmitBtn).toBeEnabled();

      const submitDonePromise = studentPage.waitForResponse(
        (res) =>
          res.url().includes(`/api/student/attempts/${submitAttempt.id}/submit`) &&
          res.status() === 200
      );
      await confirmSubmitBtn.dblclick();
      await expect(confirmSubmitBtn).toBeDisabled();
      await submitDonePromise;
      await expect(studentPage.locator("body")).toContainText("Đã chấm điểm");
      expect(examSubmitReqCount).toBe(1);

      // 4B. Double-click Tuition Receipt Upload
      await studentPage.goto("/student/tuition", { waitUntil: "networkidle" });
      await studentPage
        .getByRole("button", { name: "Đóng học phí (VietQR)" })
        .first()
        .click();
      await expect(
        studentPage.getByRole("dialog", {
          name: /Chuyển khoản VietQR/i,
        })
      ).toBeVisible();

      await studentPage.locator("#tuition-receipt-file-input").setInputFiles({
        name: "bill-slow3g.png",
        mimeType: "image/png",
        buffer: buildSyntheticPngBuffer(80, 80),
      });

      let receiptReqCount = 0;
      studentPage.on("request", (req) => {
        if (
          req.url().includes(
            `/api/student/tuition/invoices/${fixtures.unpaidInvoiceId}/receipt`
          ) &&
          req.method() === "POST"
        ) {
          receiptReqCount += 1;
        }
      });

      const sendReceiptBtn = studentPage.getByRole("button", {
        name: /Gửi xác nhận đã đóng|Đang/,
      });
      await expect(sendReceiptBtn).toBeEnabled();

      const receiptDonePromise = studentPage.waitForResponse(
        (res) =>
          res.url().includes(
            `/api/student/tuition/invoices/${fixtures.unpaidInvoiceId}/receipt`
          ) && res.status() === 200
      );
      await sendReceiptBtn.dblclick();
      await expect(sendReceiptBtn).toBeDisabled();
      await receiptDonePromise;
      await expect(studentPage.locator("body")).toContainText(
        "Đã gửi ảnh minh chứng thành công"
      );
      expect(receiptReqCount).toBe(1);

      // 4C. Double-click Attendance Roll-Call Save
      await teacherPage.goto("/admin/attendance", { waitUntil: "networkidle" });
      await teacherPage
        .locator("#attendance-class-select")
        .selectOption(fixtures.classGroupId);
      await expect(teacherPage.locator("body")).toContainText(
        "Phạm Minh Chaos UX"
      );

      let attendancePatchCount = 0;
      teacherPage.on("request", (req) => {
        if (
          req.url().includes(
            `/api/admin/attendance/sessions/${fixtures.attendanceSessionId}`
          ) &&
          req.method() === "PATCH"
        ) {
          attendancePatchCount += 1;
        }
      });

      const studentArticle = teacherPage
        .locator("article")
        .filter({ hasText: "Phạm Minh Chaos UX" })
        .first();
      const absentBtn = studentArticle.getByRole("button", {
        name: "Vắng KP",
        exact: true,
      });
      await expect(absentBtn).toBeEnabled();

      const attDonePromise = teacherPage.waitForResponse(
        (res) =>
          res.url().includes(
            `/api/admin/attendance/sessions/${fixtures.attendanceSessionId}`
          ) &&
          res.request().method() === "PATCH" &&
          res.status() === 200
      );
      await absentBtn.dblclick();
      await expect(absentBtn).toBeDisabled();
      await attDonePromise;
      await expect(studentArticle).toContainText("Vắng không phép");
      expect(attendancePatchCount).toBe(1);
    } finally {
      await studentCtx.close();
      await teacherCtx.close();
    }
  });

  test("5. WCAG 2.2 AA Automated Axe Audit on extended Auth, Trial, Student Course, Admin & Super-Admin routes (0 violations)", async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    const runtime = getQaRuntime();
    const tenantA = runtime.seed.tenantA;

    const publicCtx = await browser.newContext();
    const publicPage = await publicCtx.newPage();
    const googleCtx = await browser.newContext();
    const googlePage = await googleCtx.newPage();
    const forcedPwCtx = await browser.newContext();
    const forcedPwPage = await forcedPwCtx.newPage();
    const studentCtx = await browser.newContext();
    const studentPage = await studentCtx.newPage();
    const teacherCtx = await browser.newContext();
    const teacherPage = await teacherCtx.newPage();
    const superAdminCtx = await browser.newContext();
    const superAdminPage = await superAdminCtx.newPage();

    let orphanGoogleId: string | null = null;

    try {
      // 1-2. Public routes: /register & /trial-exams/[id]
      await visitTenantEntry(publicPage, tenantA.slug, "/register");
      await runAxeAuditOnPage(publicPage, "/register");

      await publicPage.goto(`/trial-exams/${tenantA.exams.trial.id}`, {
        waitUntil: "networkidle",
      });
      await runAxeAuditOnPage(publicPage, "/trial-exams/[id]");

      // Also switch to mobile "Phiếu trả lời" tab at 375x667 to Axe-audit Part I–III controls
      await publicPage.setViewportSize({ width: 375, height: 667 });
      const trialSheetTab = publicPage.getByRole("button", {
        name: "Phiếu trả lời",
      });
      await expect(trialSheetTab).toBeVisible();
      await trialSheetTab.click();
      await expect(
        publicPage.getByText("Phần I · Trắc nghiệm 4 lựa chọn")
      ).toBeVisible();
      await runAxeAuditOnPage(
        publicPage,
        "/trial-exams/[id] (375x667 Phiếu trả lời)"
      );

      // 3. /complete-profile (orphan Google student)
      const orphan = await authenticateOrphanGoogleStudentContext(
        googleCtx,
        runtime,
        {
          tenantId: tenantA.id,
          tenantSlug: tenantA.slug,
          fullName: "Axe Audit Google Student",
        }
      );
      orphanGoogleId = orphan.googleId;
      await googlePage.goto("/complete-profile", { waitUntil: "networkidle" });
      await runAxeAuditOnPage(googlePage, "/complete-profile");

      // 4. /change-password (mustChangePassword: true session)
      const forcedPwStudent = await withQaDb(runtime.databaseUrl, async (db) => {
        return createStudentWithPassword(db, {
          tenantId: tenantA.id,
          phone: CHAOS_FORCED_PW_PHONE,
          password: CHAOS_STUDENT_PASS,
          fullName: "Axe Audit Forced Password Student",
          mustChangePassword: true,
        });
      });
      await createSessionCookieForUser(forcedPwCtx, runtime, {
        userId: forcedPwStudent.userId,
        tenantId: tenantA.id,
        tenantSlug: tenantA.slug,
        role: UserRole.STUDENT,
      });
      await forcedPwPage.goto("/change-password", { waitUntil: "networkidle" });
      await expect(forcedPwPage.locator("body")).toContainText(
        "Vui lòng đặt mật khẩu cá nhân mới trước khi tiếp tục."
      );
      await runAxeAuditOnPage(
        forcedPwPage,
        "/change-password (mustChangePassword)"
      );

      // 5-6. Student routes: /change-password (voluntary) & /student/classes/[id]
      await loginTenantUserViaUi(studentPage, {
        tenantSlug: tenantA.slug,
        phone: CHAOS_STUDENT_PHONE,
        password: CHAOS_STUDENT_PASS,
        expectedUrl: /\/student/,
      });
      await studentPage.goto("/change-password", { waitUntil: "networkidle" });
      await runAxeAuditOnPage(studentPage, "/change-password");

      await studentPage.goto(`/student/classes/${fixtures.classGroupId}`, {
        waitUntil: "networkidle",
      });
      await runAxeAuditOnPage(studentPage, "/student/classes/[id]");

      // 6-8. Admin routes: /admin/courses/[id], /admin/exams/[id]/grading, /admin/branding
      await loginTenantUserViaUi(teacherPage, {
        tenantSlug: tenantA.slug,
        phone: tenantA.teacher.phone,
        password: tenantA.teacher.password,
        expectedUrl: /\/admin/,
      });
      await teacherPage.goto(`/admin/courses/${fixtures.courseId}`, {
        waitUntil: "networkidle",
      });
      await runAxeAuditOnPage(teacherPage, "/admin/courses/[id]");

      await teacherPage.goto(`/admin/exams/${fixtures.cameraExamId}/grading`, {
        waitUntil: "networkidle",
      });
      await runAxeAuditOnPage(teacherPage, "/admin/exams/[id]/grading");

      await teacherPage.goto("/admin/branding", { waitUntil: "networkidle" });
      await runAxeAuditOnPage(teacherPage, "/admin/branding");

      // 9. /super-admin
      await loginSuperAdminViaUi(
        superAdminPage,
        runtime.seed.superAdmin.phone,
        runtime.seed.superAdmin.password
      );
      await runAxeAuditOnPage(superAdminPage, "/super-admin");
    } finally {
      if (orphanGoogleId) {
        await withQaDb(runtime.databaseUrl, async (db) => {
          await db.user.deleteMany({
            where: { tenantId: tenantA.id, googleId: orphanGoogleId! },
          });
        }).catch(() => undefined);
      }
      await withQaDb(runtime.databaseUrl, async (db) => {
        await db.user.deleteMany({
          where: { tenantId: tenantA.id, phone: CHAOS_FORCED_PW_PHONE },
        });
      }).catch(() => undefined);
      await publicCtx.close();
      await googleCtx.close();
      await forcedPwCtx.close();
      await studentCtx.close();
      await teacherCtx.close();
      await superAdminCtx.close();
    }
  });
});
