import { expect, test } from "@playwright/test";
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
import { parseVnDateStringToDbDate } from "@/modules/attendance/dates";
import {
  type ExamAnswerKey,
  type ExamQuestionsSchema,
  validateExamQuestionsAndKey,
} from "@/modules/exams/schema";
import { getVnPeriodMonth } from "@/modules/tuition/bank-routing";
import {
  buildSyntheticPngBuffer,
  clearQaRateLimits,
  createSessionCookieForUser,
  createStudentWithPassword,
  deleteObjectInR2Mock,
  getQaRuntime,
  getVnDateIso,
  listR2MockObjects,
  loginTenantUserViaUi,
  putObjectInR2Mock,
  withQaDb,
} from "../helpers/qa-client";
import { buildMinimalValidPdf } from "../helpers/qa-seed";

const PORTAL_COURSE_SLUG = "qa-m2-portal-course";
const VIEWER_COURSE_SLUG = "qa-m2-viewer-course";
const TUITION_COURSE_SLUG = "qa-m2-tuition-course";
const BADGE_COURSE_SLUG = "qa-m2-badge-course";
const PORTAL_JOIN_CODE = "QAM2PRT";
const VIEWER_JOIN_CODE = "QAM2VW";
const TUITION_JOIN_CODE = "QAM2HP";
const BADGE_JOIN_CODE = "QAM2BG";
const PORTAL_STUDENT_PHONE = "0916222101";
const TUITION_STUDENT_PHONE = "0916222102";
const VIEWER_STUDENT_PHONE = "0916222103";
const BADGE_STUDENT_PHONE = "0916222104";
const SPEC_STUDENT_PASS = "PortalQa@2026";
const PORTAL_EXAM_TITLE = "Đề Thi M2 Portal Progress & Open Indicator";

const ZALO_MOBILE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Zalo/24.11.01";

function toJsonValue(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

test.describe("Spec 4 (M2): Student Portal, Tuition R2 Cleanup, VietQR Escape, Course Viewer Sync & Progress", () => {
  const createdR2Keys: string[] = [];

  async function cleanupSpecArtifacts(): Promise<void> {
    const runtime = getQaRuntime();
    const tenantA = runtime.seed.tenantA;
    await clearQaRateLimits(runtime.databaseUrl);

    const keysToDelete = [...createdR2Keys];
    await withQaDb(runtime.databaseUrl, async (db) => {
      const invoices = await db.tuitionInvoice.findMany({
        where: {
          tenantId: tenantA.id,
          transferCode: { startsWith: "HP QAM2" },
        },
        select: { receiptImageKey: true },
      });
      for (const inv of invoices) {
        if (inv.receiptImageKey) {
          keysToDelete.push(inv.receiptImageKey);
        }
      }

      await db.exam.deleteMany({
        where: {
          tenantId: tenantA.id,
          title: PORTAL_EXAM_TITLE,
        },
      });
      await db.course.deleteMany({
        where: {
          tenantId: tenantA.id,
          slug: {
            in: [
              PORTAL_COURSE_SLUG,
              VIEWER_COURSE_SLUG,
              TUITION_COURSE_SLUG,
              BADGE_COURSE_SLUG,
            ],
          },
        },
      });
      await db.user.deleteMany({
        where: {
          tenantId: tenantA.id,
          phone: {
            in: [
              PORTAL_STUDENT_PHONE,
              TUITION_STUDENT_PHONE,
              VIEWER_STUDENT_PHONE,
              BADGE_STUDENT_PHONE,
            ],
          },
        },
      });
      await db.session.deleteMany({
        where: {
          userId: {
            in: [tenantA.students.hs1.userId, tenantA.students.hs2.userId],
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
            phone: {
              in: [
                PORTAL_STUDENT_PHONE,
                TUITION_STUDENT_PHONE,
                VIEWER_STUDENT_PHONE,
                BADGE_STUDENT_PHONE,
              ],
            },
          },
        },
      })
    );
  });

  test.afterAll(async () => {
    await cleanupSpecArtifacts();
  });

  test("1. [Items #17 & #23] Tuition/Attendance 500 error alerts, failed receipt R2 cleanup, re-upload deletes old R2 key, signed preview & Escape modal close", async ({
    browser,
  }, testInfo) => {
    test.skip(
      testInfo.project.name !== "desktop-chrome",
      "Desktop-scoped tuition error recovery, R2 cleanup & Escape modal test"
    );
    test.setTimeout(90_000);
    const runtime = getQaRuntime();
    const tenantA = runtime.seed.tenantA;
    const bankA1 = tenantA.bankAccounts[0]!;

    const fixture = await withQaDb(runtime.databaseUrl, async (db) => {
      const course = await db.course.create({
        data: {
          tenantId: tenantA.id,
          title: "Khóa Học Phí M2 QA",
          slug: TUITION_COURSE_SLUG,
          gradeLevel: "Lớp 12",
          isPublished: true,
          sortOrder: 81,
        },
      });
      const classGroup = await db.classGroup.create({
        data: {
          tenantId: tenantA.id,
          courseId: course.id,
          name: "Ca Học Phí M2 H-7",
          joinCode: TUITION_JOIN_CODE,
          billingMode: BillingMode.MONTHLY,
          tuitionAmount: 550_000,
          bankRoutingMode: BankRoutingMode.FIXED,
          fixedBankAccountId: bankA1.id,
          autoApproveJoin: true,
          isActive: true,
        },
      });
      const student = await createStudentWithPassword(db, {
        tenantId: tenantA.id,
        phone: TUITION_STUDENT_PHONE,
        password: SPEC_STUDENT_PASS,
        fullName: "Trần Thị Minh Chứng H7",
        classGroupId: classGroup.id,
        enrollmentStatus: EnrollmentStatus.ACTIVE,
      });
      const periodMonth = getVnPeriodMonth(new Date());
      const cycle = await db.billingCycle.create({
        data: {
          classGroupId: classGroup.id,
          title: `Học phí tháng ${periodMonth} M2 QA`,
          amount: 550_000,
          dueDate: new Date(Date.now() + 7 * 86_400_000),
          graceDays: 5,
          periodMonth,
        },
      });
      const invoice = await db.tuitionInvoice.create({
        data: {
          tenantId: tenantA.id,
          userId: student.userId,
          classGroupId: classGroup.id,
          billingCycleId: cycle.id,
          transferCode: `HP QAM2${Date.now().toString().slice(-4)}`,
          amount: 550_000,
          status: InvoiceStatus.UNPAID,
          bankAccountId: bankA1.id,
        },
      });
      return { course, classGroup, student, invoice };
    });

    const ctx = await browser.newContext();
    const page = await ctx.newPage();

    try {
      await loginTenantUserViaUi(page, {
        tenantSlug: tenantA.slug,
        phone: fixture.student.phone,
        password: SPEC_STUDENT_PASS,
        expectedUrl: /\/student/,
      });

      // Part A1: StudentAttendancePanel 500 error shows visible alert (not silent empty state) + retry
      await page.route("**/api/student/attendance**", async (route) => {
        if (route.request().method() === "GET") {
          await route.fulfill({
            status: 500,
            contentType: "application/json",
            body: JSON.stringify({ error: "Lỗi tải dữ liệu chuyên cần QA" }),
          });
          return;
        }
        await route.continue();
      });

      const prevMonthParts = getVnDateIso(-32).slice(0, 7);
      await page.locator("#student-attendance-month").fill(prevMonthParts);
      const attendanceSection = page
        .locator("section")
        .filter({ has: page.locator("#student-attendance-heading") });
      await expect(attendanceSection.getByRole("alert")).toBeVisible();
      await expect(attendanceSection).not.toContainText(
        "Chưa có bản ghi điểm danh nào"
      );

      await page.unroute("**/api/student/attendance**");
      const attRetryBtn = attendanceSection.getByRole("button", {
        name: /thử lại/i,
      });
      if (await attRetryBtn.isVisible().catch(() => false)) {
        await attRetryBtn.click();
        await expect(attendanceSection.getByRole("alert")).toHaveCount(0);
      }

      // Part A2: StudentTuitionWorkspace 500 error shows visible alert (not silent empty state) + retry
      await page.goto("/student/tuition", { waitUntil: "networkidle" });
      await expect(page.locator("body")).toContainText(
        fixture.invoice.transferCode
      );

      await page.route("**/api/student/tuition/invoices", async (route) => {
        if (route.request().method() === "GET") {
          await route.fulfill({
            status: 500,
            contentType: "application/json",
            body: JSON.stringify({ error: "Lỗi tải danh sách học phí QA" }),
          });
          return;
        }
        await route.continue();
      });

      await page.getByRole("button", { name: "Cập nhật trạng thái" }).click();
      await expect(page.getByRole("alert").first()).toBeVisible();
      await expect(page.locator("body")).not.toContainText(
        "Hiện tại bạn chưa có khoản học phí nào cần đóng"
      );

      await page.unroute("**/api/student/tuition/invoices");
      const tuitionRetryBtn = page
        .getByRole("button", { name: /thử lại|cập nhật trạng thái/i })
        .first();
      await tuitionRetryBtn.click();
      await expect(page.locator("body")).toContainText(
        fixture.invoice.transferCode
      );

      // Part B [Item #23]: VietQrPaymentModal dismisses on Escape when idle
      await page
        .getByRole("button", { name: /Đóng học phí \(VietQR\)/i })
        .first()
        .click();
      await expect(page.locator("#vietqr-modal-title")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.locator("#vietqr-modal-title")).toHaveCount(0);

      // Part C [Item #17]: Failed POST .../receipt cleans up uploaded R2 key (zero orphans)
      const r2BeforeFailedReceipt = await listR2MockObjects(runtime.r2BaseUrl);
      await page
        .getByRole("button", { name: /Đóng học phí \(VietQR\)/i })
        .first()
        .click();
      await expect(page.locator("#vietqr-modal-title")).toBeVisible();

      await page.locator("#tuition-receipt-file-input").setInputFiles({
        name: "receipt-fail.png",
        mimeType: "image/png",
        buffer: buildSyntheticPngBuffer(80, 80),
      });

      const receiptPostPattern = `**/api/student/tuition/invoices/${fixture.invoice.id}/receipt`;
      await page.route(receiptPostPattern, async (route) => {
        if (route.request().method() === "POST") {
          await route.fulfill({
            status: 500,
            contentType: "application/json",
            body: JSON.stringify({ error: "Lỗi lưu minh chứng QA 500" }),
          });
          return;
        }
        await route.continue();
      });

      await page.getByRole("button", { name: "Gửi xác nhận đã đóng" }).click();
      await expect(page.getByRole("dialog").getByRole("alert")).toBeVisible();

      await expect
        .poll(
          async () => {
            const snap = await listR2MockObjects(runtime.r2BaseUrl);
            return snap.keys.filter(
              (k) => !r2BeforeFailedReceipt.keys.includes(k)
            );
          },
          { timeout: 10_000 }
        )
        .toEqual([]);

      await page.unroute(receiptPostPattern);

      // Part D [Item #17]: Clean upload receipt-1 -> Reject -> Re-upload receipt-2 deletes receipt-1 key -> signed preview
      await page.locator("#tuition-receipt-file-input").setInputFiles({
        name: "receipt-1.png",
        mimeType: "image/png",
        buffer: buildSyntheticPngBuffer(76, 76),
      });
      await Promise.all([
        page.waitForResponse(
          (res) =>
            res.url().includes(`/invoices/${fixture.invoice.id}/receipt`) &&
            res.request().method() === "POST" &&
            res.status() === 200
        ),
        page.getByRole("button", { name: "Gửi xác nhận đã đóng" }).click(),
      ]);
      await expect(page.locator("#vietqr-modal-title")).toHaveCount(0);

      const r2AfterFirstReceipt = await listR2MockObjects(runtime.r2BaseUrl);
      const firstReceiptKey = r2AfterFirstReceipt.keys.find(
        (k) =>
          !r2BeforeFailedReceipt.keys.includes(k) &&
          k.startsWith(`tenants/${tenantA.id}/`)
      );
      expect(firstReceiptKey).toBeTruthy();
      if (firstReceiptKey) {
        createdR2Keys.push(firstReceiptKey);
      }

      // Teacher rejects invoice so student can re-upload
      await withQaDb(runtime.databaseUrl, (db) =>
        db.tuitionInvoice.update({
          where: { id: fixture.invoice.id },
          data: {
            status: InvoiceStatus.REJECTED,
            rejectReason: "Ảnh bị che mất mã giao dịch QA",
          },
        })
      );

      await page.reload({ waitUntil: "networkidle" });
      await expect(page.locator("body")).toContainText(
        "Ảnh bị che mất mã giao dịch QA"
      );

      await page
        .getByRole("button", { name: /Lấy mã QR & Gửi lại bill/i })
        .click();
      await expect(page.locator("#vietqr-modal-title")).toBeVisible();
      await page.locator("#tuition-receipt-file-input").setInputFiles({
        name: "receipt-2.png",
        mimeType: "image/png",
        buffer: buildSyntheticPngBuffer(92, 92),
      });
      await Promise.all([
        page.waitForResponse(
          (res) =>
            res.url().includes(`/invoices/${fixture.invoice.id}/receipt`) &&
            res.request().method() === "POST" &&
            res.status() === 200
        ),
        page.getByRole("button", { name: "Gửi xác nhận đã đóng" }).click(),
      ]);
      await expect(page.locator("#vietqr-modal-title")).toHaveCount(0);

      // Verify old receipt-1 key was deleted from R2 and new receipt-2 key exists
      await expect
        .poll(
          async () => {
            const snap = await listR2MockObjects(runtime.r2BaseUrl);
            return snap.keys.includes(firstReceiptKey!);
          },
          { timeout: 10_000 }
        )
        .toBe(false);

      const r2AfterReupload = await listR2MockObjects(runtime.r2BaseUrl);
      const secondReceiptKey = r2AfterReupload.keys.find(
        (k) =>
          !r2BeforeFailedReceipt.keys.includes(k) &&
          k !== firstReceiptKey &&
          k.startsWith(`tenants/${tenantA.id}/`)
      );
      expect(secondReceiptKey).toBeTruthy();
      if (secondReceiptKey) {
        createdR2Keys.push(secondReceiptKey);
      }

      // Signed receipt preview renders cleanly (either inline/modal <img> or signed URL link)
      const previewBtn = page.getByRole("button", {
        name: /Xem ảnh minh chứng/i,
      });
      const previewLink = page.getByRole("link", {
        name: /Xem ảnh minh chứng/i,
      });
      if ((await previewBtn.count()) > 0) {
        await previewBtn.first().click();
        const previewImg = page.locator(
          'img[alt*="minh chứng"], [role="dialog"] img'
        );
        await expect(previewImg.first()).toBeVisible();
        await expect(previewImg.first()).toHaveJSProperty("complete", true);
        const naturalWidth = await previewImg
          .first()
          .evaluate((el) => (el as HTMLImageElement).naturalWidth);
        expect(naturalWidth).toBeGreaterThan(0);
      } else {
        await expect(previewLink.first()).toBeVisible();
        const href = await previewLink.first().getAttribute("href");
        expect(href).toBeTruthy();
        const imgRes = await page.request.get(href!);
        expect(imgRes.status()).toBe(200);
        expect(imgRes.headers()["content-type"]).toContain("image/");
      }
    } finally {
      await ctx.close();
    }
  });

  test("2. [Item #19] StudentCourseViewer syncs ?lessonId= in URL, restores on reload, scrolls doc viewer into view & scales image zoom", async ({
    browser,
  }, testInfo) => {
    const runtime = getQaRuntime();
    const tenantA = runtime.seed.tenantA;
    const suffix = Date.now().toString(36);
    const imgDocKey = `tenants/${tenantA.id}/lessons/2026/01/qa-m2-doc-img-${suffix}.png`;
    const pdfDocKey = `tenants/${tenantA.id}/lessons/2026/01/qa-m2-doc-pdf-${suffix}.pdf`;
    createdR2Keys.push(imgDocKey, pdfDocKey);

    await Promise.all([
      putObjectInR2Mock({
        r2BaseUrl: runtime.r2BaseUrl,
        r2Bucket: runtime.r2Bucket,
        key: imgDocKey,
        body: buildSyntheticPngBuffer(120, 120),
        contentType: "image/png",
      }),
      putObjectInR2Mock({
        r2BaseUrl: runtime.r2BaseUrl,
        r2Bucket: runtime.r2Bucket,
        key: pdfDocKey,
        body: buildMinimalValidPdf("QA M2 Lesson 2 PDF"),
        contentType: "application/pdf",
      }),
    ]);

    const fixture = await withQaDb(runtime.databaseUrl, async (db) => {
      const course = await db.course.create({
        data: {
          tenantId: tenantA.id,
          title: "Khóa Học Viewer M2 QA",
          slug: VIEWER_COURSE_SLUG,
          gradeLevel: "Lớp 12",
          isPublished: true,
          sortOrder: 82,
        },
      });
      const term = await db.term.create({
        data: {
          courseId: course.id,
          title: "Học kỳ Viewer M2",
          isPublished: true,
          sortOrder: 1,
        },
      });
      const chapter = await db.chapter.create({
        data: {
          termId: term.id,
          title: "Chương Viewer M2",
          isPublished: true,
          sortOrder: 1,
        },
      });
      const lesson1 = await db.lesson.create({
        data: {
          chapterId: chapter.id,
          title: "Bài 1: Khởi động Viewer QA",
          contentNote: "Nội dung bài 1 QA",
          isPublished: true,
          sortOrder: 1,
        },
      });
      const lesson2 = await db.lesson.create({
        data: {
          chapterId: chapter.id,
          title: "Bài 2: Tài liệu Ảnh & PDF Viewer QA",
          contentNote: "Nội dung bài 2 QA có tài liệu ảnh và PDF",
          isPublished: true,
          sortOrder: 2,
        },
      });
      await db.lessonDocument.createMany({
        data: [
          {
            lessonId: lesson2.id,
            title: "Phiếu bài tập Ảnh (PNG)",
            r2Key: imgDocKey,
            allowDownload: true,
            sortOrder: 1,
          },
          {
            lessonId: lesson2.id,
            title: "Đề cương PDF Bài 2",
            r2Key: pdfDocKey,
            allowDownload: true,
            sortOrder: 2,
          },
        ],
      });
      const classGroup = await db.classGroup.create({
        data: {
          tenantId: tenantA.id,
          courseId: course.id,
          name: "Ca Viewer M2",
          joinCode: VIEWER_JOIN_CODE,
          billingMode: BillingMode.FREE,
          tuitionAmount: 0,
          zaloGroupUrl: "https://zalo.me/g/qaportalzalo",
          autoApproveJoin: true,
          isActive: true,
        },
      });
      const student = await createStudentWithPassword(db, {
        tenantId: tenantA.id,
        phone: VIEWER_STUDENT_PHONE,
        password: SPEC_STUDENT_PASS,
        fullName: "Lê Minh Viewer H9",
        classGroupId: classGroup.id,
        enrollmentStatus: EnrollmentStatus.ACTIVE,
      });

      return { course, lesson1, lesson2, classGroup, student };
    });

    const ctx =
      testInfo.project.name === "desktop-chrome"
        ? await browser.newContext({ viewport: { width: 1440, height: 900 } })
        : await browser.newContext();
    const page = await ctx.newPage();

    try {
      await loginTenantUserViaUi(page, {
        tenantSlug: tenantA.slug,
        phone: fixture.student.phone,
        password: SPEC_STUDENT_PASS,
        expectedUrl: /\/student/,
      });

      await page.goto(`/student/classes/${fixture.classGroup.id}`, {
        waitUntil: "networkidle",
      });
      await expect(page.locator("body")).toContainText(fixture.lesson1.title);

      // Select Lesson 2 -> URL updates with ?lessonId=<lesson2.id>
      const openSidebarBtn = page.getByRole("button", {
        name: "Mở danh sách bài học",
      });
      if (await openSidebarBtn.isVisible()) {
        await openSidebarBtn.click();
      }
      await page
        .getByRole("button", { name: new RegExp(fixture.lesson2.title) })
        .click();

      await expect(page).toHaveURL(
        new RegExp(`lessonId=${fixture.lesson2.id}`)
      );
      await expect(page.locator("body")).toContainText(
        "Nội dung bài 2 QA có tài liệu ảnh và PDF"
      );

      // Reload page (simulating Zalo -> Safari URL handoff) -> Lesson 2 remains active
      await page.reload({ waitUntil: "networkidle" });
      await expect(page).toHaveURL(
        new RegExp(`lessonId=${fixture.lesson2.id}`)
      );
      await expect(page.locator("h2", { hasText: fixture.lesson2.title })).toBeVisible();

      // Open image document -> viewer scrolls into view & image zoom controls scale cleanly
      const imgDocRow = page
        .locator("div")
        .filter({ hasText: "Phiếu bài tập Ảnh (PNG)" })
        .filter({ has: page.getByRole("button", { name: "Xem tài liệu" }) })
        .last();
      await imgDocRow.getByRole("button", { name: "Xem tài liệu" }).click();

      const docImg = page.locator('img[alt="Phiếu bài tập Ảnh (PNG)"]');
      await expect(docImg).toBeVisible();
      await expect(docImg).toHaveJSProperty("complete", true);

      // Verify image viewer scrolled into or near viewport
      await expect
        .poll(async () => {
          return docImg.evaluate((el) => {
            const rect = el.getBoundingClientRect();
            return rect.top < window.innerHeight && rect.bottom > 0;
          });
        })
        .toBe(true);

      const zoomInBtn = page
        .getByRole("button", { name: /phóng to/i })
        .first();
      const zoomOutBtn = page
        .getByRole("button", { name: /thu nhỏ/i })
        .first();
      const zoomResetBtn = page
        .getByRole("button", { name: /đặt lại|100%/i })
        .first();

      await expect(zoomInBtn).toBeVisible();
      const widthBeforeZoom = await docImg.evaluate(
        (el) => (el as HTMLImageElement).getBoundingClientRect().width
      );
      await zoomInBtn.click();
      await expect(page.locator("body")).toContainText(/1[12345]0%/);
      const widthAfterZoomIn = await docImg.evaluate(
        (el) => (el as HTMLImageElement).getBoundingClientRect().width
      );
      expect(widthAfterZoomIn).toBeGreaterThanOrEqual(widthBeforeZoom);

      await zoomOutBtn.click();
      await zoomOutBtn.click();
      await expect(page.locator("body")).toContainText(/[6789]0%/);

      if (await zoomResetBtn.isVisible().catch(() => false)) {
        await zoomResetBtn.click();
        await expect(page.locator("body")).toContainText("100%");
      }

      // Check Zalo Safari/Chrome handoff link carries ?lessonId=<lesson2.id>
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
          userId: fixture.student.userId,
          tenantId: tenantA.id,
          tenantSlug: tenantA.slug,
          role: UserRole.STUDENT,
          userAgent: ZALO_MOBILE_UA,
        });
        await zaloPage.goto(
          `/student/classes/${fixture.classGroup.id}?lessonId=${fixture.lesson2.id}`,
          { waitUntil: "networkidle" }
        );
        const pdfDocRow = zaloPage
          .locator("div")
          .filter({ hasText: "Đề cương PDF Bài 2" })
          .filter({
            has: zaloPage.getByRole("button", { name: "Xem tài liệu" }),
          })
          .last();
        await pdfDocRow.getByRole("button", { name: "Xem tài liệu" }).click();
        const safariLink = zaloPage.getByRole("link", {
          name: "Mở bằng Safari / Chrome",
        });
        await expect(safariLink).toBeVisible();
        const safariHref = await safariLink.getAttribute("href");
        expect(safariHref).toBeTruthy();
        const parsedSafariHref = new URL(safariHref!, "http://127.0.0.1");
        expect(parsedSafariHref.pathname).toBe(`/t/${tenantA.slug}`);
        expect(parsedSafariHref.searchParams.get("next")).toContain(
          `lessonId=${fixture.lesson2.id}`
        );
      } finally {
        await zaloCtx.close();
      }
    } finally {
      await ctx.close();
    }
  });

  test("3. [Items #20, #22 & BrandedScoreCardModal] Header tuition badge, class Zalo/open-exam shortcuts, progress exam links, ScoreCard modal & makeup lesson deduplication", async ({
    browser,
  }, testInfo) => {
    test.skip(
      testInfo.project.name !== "desktop-chrome",
      "Desktop-scoped student dashboard shortcuts, deduplication & progress links test"
    );
    const runtime = getQaRuntime();
    const tenantA = runtime.seed.tenantA;
    const bankA1 = tenantA.bankAccounts[0]!;

    const questionsRaw: ExamQuestionsSchema = {
      part1: [
        { questionNumber: 1, maxScore: 5 },
        { questionNumber: 2, maxScore: 5 },
      ],
      part2: [],
      part3: [],
      part4: [],
    };
    const answerKeyRaw: ExamAnswerKey = {
      part1: { "1": "A", "2": "B" },
      part2: {},
      part3: {},
    };
    const validated = validateExamQuestionsAndKey(questionsRaw, answerKeyRaw);
    const now = Date.now();
    const openAt = new Date(now - 3_600_000);
    const closeAt = new Date(now + 7 * 86_400_000);

    const fixture = await withQaDb(runtime.databaseUrl, async (db) => {
      const course = await db.course.create({
        data: {
          tenantId: tenantA.id,
          title: "Khóa Portal Dashboard M2 QA",
          slug: PORTAL_COURSE_SLUG,
          gradeLevel: "Lớp 12",
          isPublished: true,
          sortOrder: 83,
        },
      });
      const term = await db.term.create({
        data: {
          courseId: course.id,
          title: "Học kỳ Portal M2",
          isPublished: true,
          sortOrder: 1,
        },
      });
      const chapter = await db.chapter.create({
        data: {
          termId: term.id,
          title: "Chương Portal M2",
          isPublished: true,
          sortOrder: 1,
        },
      });
      const makeupLesson = await db.lesson.create({
        data: {
          chapterId: chapter.id,
          title: "Bài giảng xem bù Trùng Lặp M2",
          contentNote: "Nội dung bài học bù",
          isPublished: true,
          sortOrder: 1,
        },
      });
      const classGroup = await db.classGroup.create({
        data: {
          tenantId: tenantA.id,
          courseId: course.id,
          name: "Ca Portal M2 Zalo & Exam",
          joinCode: PORTAL_JOIN_CODE,
          billingMode: BillingMode.MONTHLY,
          tuitionAmount: 500_000,
          bankRoutingMode: BankRoutingMode.FIXED,
          fixedBankAccountId: bankA1.id,
          zaloGroupUrl: "https://zalo.me/g/qaportalzalo",
          autoApproveJoin: true,
          isActive: true,
        },
      });

      const student = await createStudentWithPassword(db, {
        tenantId: tenantA.id,
        phone: PORTAL_STUDENT_PHONE,
        password: SPEC_STUDENT_PASS,
        fullName: "Phạm Minh Portal M2",
        classGroupId: classGroup.id,
        enrollmentStatus: EnrollmentStatus.ACTIVE,
      });

      // Seed 1 APPROVED invoice (unlocks course & should NOT increment unpaid/rejected badge)
      // + 1 UNPAID invoice + 1 REJECTED invoice (2 actionable pending/rejected invoices)
      const suffix = Date.now().toString().slice(-4);
      await db.tuitionInvoice.createMany({
        data: [
          {
            tenantId: tenantA.id,
            userId: student.userId,
            classGroupId: classGroup.id,
            transferCode: `HP QAM2A${suffix}`,
            amount: 500_000,
            status: InvoiceStatus.APPROVED,
            bankAccountId: bankA1.id,
            approvedAt: new Date(now - 3_600_000),
          },
          {
            tenantId: tenantA.id,
            userId: student.userId,
            classGroupId: classGroup.id,
            transferCode: `HP QAM2B${suffix}`,
            amount: 500_000,
            status: InvoiceStatus.UNPAID,
            bankAccountId: bankA1.id,
          },
          {
            tenantId: tenantA.id,
            userId: student.userId,
            classGroupId: classGroup.id,
            transferCode: `HP QAM2C${suffix}`,
            amount: 500_000,
            status: InvoiceStatus.REJECTED,
            bankAccountId: bankA1.id,
            rejectReason: "Cần gửi lại ảnh rõ nét",
          },
        ],
      });

      // Seed 1 OPEN exam with 1 graded attempt (remaining 1/2 so it is both in Progress AND Open!)
      const exam = await db.exam.create({
        data: {
          tenantId: tenantA.id,
          courseId: course.id,
          lessonId: makeupLesson.id,
          title: PORTAL_EXAM_TITLE,
          mode: ExamMode.PRACTICE,
          isPublicTrial: false,
          isFreePreview: false,
          examPdfKey: tenantA.exams.gdpt2018.examPdfKey,
          solutionRevealRule: SolutionRevealRule.IMMEDIATELY,
          openAt,
          closeAt,
          durationMinutes: 30,
          maxAttempts: 2,
          trueFalseScoringMode: TrueFalseScoringMode.PROGRESSIVE_2018,
          questionsSchemaJson: toJsonValue(validated.questionsSchema),
          answerKeyJson: toJsonValue(validated.answerKey),
          totalMaxScore: validated.totalMaxScore,
          isPublished: true,
        },
      });
      await db.classExamOverride.create({
        data: {
          examId: exam.id,
          classGroupId: classGroup.id,
          openAt,
          closeAt,
          isHidden: false,
        },
      });
      await db.examAttempt.create({
        data: {
          examId: exam.id,
          userId: student.userId,
          classGroupId: classGroup.id,
          status: AttemptStatus.GRADED,
          startedAt: new Date(now - 600_000),
          submittedAt: new Date(now - 300_000),
          answersJson: toJsonValue({ part1: { "1": "A", "2": "B" } }),
          essayPhotoKeysJson: toJsonValue([]),
          autoScore: 10,
          totalScore: 10,
          teacherComment: "Làm bài tốt M2 Portal",
        },
      });

      // Seed 2 absences on separate dates pointing to the SAME makeupLesson.id
      const session1 = await db.classSession.create({
        data: {
          tenantId: tenantA.id,
          classGroupId: classGroup.id,
          sessionDate: parseVnDateStringToDbDate(getVnDateIso(-1)),
          lessonId: makeupLesson.id,
          createdById: tenantA.teacher.userId,
        },
      });
      const session2 = await db.classSession.create({
        data: {
          tenantId: tenantA.id,
          classGroupId: classGroup.id,
          sessionDate: parseVnDateStringToDbDate(getVnDateIso(0)),
          lessonId: makeupLesson.id,
          createdById: tenantA.teacher.userId,
        },
      });
      await db.attendanceRecord.createMany({
        data: [
          {
            tenantId: tenantA.id,
            sessionId: session1.id,
            studentId: student.userId,
            status: AttendanceStatus.ABSENT,
            markedById: tenantA.teacher.userId,
          },
          {
            tenantId: tenantA.id,
            sessionId: session2.id,
            studentId: student.userId,
            status: AttendanceStatus.EXCUSED,
            markedById: tenantA.teacher.userId,
          },
        ],
      });

      return { course, makeupLesson, classGroup, student, exam };
    });

    const ctx = await browser.newContext();
    const page = await ctx.newPage();

    try {
      await loginTenantUserViaUi(page, {
        tenantSlug: tenantA.slug,
        phone: fixture.student.phone,
        password: SPEC_STUDENT_PASS,
        expectedUrl: /\/student/,
      });

      // 1. [Item #22] StudentHeaderNav "Học phí" shows pending/rejected badge count = 2
      const navTuitionLink = page
        .getByRole("navigation", { name: "Điều hướng học sinh" })
        .getByRole("link", { name: /Học phí/i });
      await expect(navTuitionLink).toBeVisible();
      await expect(navTuitionLink).toContainText("2");

      // 2. [Item #22] Class card displays Zalo group shortcut & open-exam indicator
      const classCard = page
        .locator("section")
        .filter({ has: page.locator("#enrolled-classes-heading") })
        .locator("div")
        .filter({ hasText: fixture.classGroup.name })
        .filter({
          has: page.locator(`a[href="/student/classes/${fixture.classGroup.id}"]`),
        })
        .last();
      await expect(
        classCard.locator('a[href="https://zalo.me/g/qaportalzalo"]')
      ).toBeVisible();
      await expect(classCard).toContainText(/đề đang mở|1 đề/i);

      // 3. [Item #20] Makeup lessons banner deduplicates 2 absences pointing to same makeupLessonId into 1 card
      const makeupSection = page
        .locator("section")
        .filter({ has: page.locator("#makeup-lessons-heading") });
      await expect(
        makeupSection.locator("#makeup-lessons-heading")
      ).toContainText("(1)");
      await expect(
        makeupSection.getByRole("link", { name: "Xem bài học bù" })
      ).toHaveCount(1);
      await expect(makeupSection).toContainText(fixture.makeupLesson.title);

      // 4. [Baseline Gap + Item #20] StudentProgressPanel BrandedScoreCardModal & clickable exam link
      const progressSection = page
        .locator("section")
        .filter({ has: page.locator("#student-progress-heading") });
      await expect(progressSection).toContainText(PORTAL_EXAM_TITLE);

      // Open BrandedScoreCardModal via "Phiếu điểm" and verify Escape + backdrop dismissal
      await progressSection
        .getByRole("button", { name: /Phiếu điểm/i })
        .first()
        .click();
      const scoreDialog = page.getByRole("dialog", {
        name: "Xuất phiếu điểm gửi Zalo",
      });
      await expect(scoreDialog).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(scoreDialog).toHaveCount(0);

      await progressSection
        .getByRole("button", { name: /Phiếu điểm/i })
        .first()
        .click();
      await expect(scoreDialog).toBeVisible();
      await scoreDialog.click({ position: { x: 8, y: 8 } });
      await expect(scoreDialog).toHaveCount(0);

      await progressSection
        .getByRole("button", { name: /Phiếu điểm/i })
        .first()
        .click();
      await expect(scoreDialog).toBeVisible();
      await expect(scoreDialog).toContainText("Phạm Minh Portal M2");
      await expect(scoreDialog).toContainText(PORTAL_EXAM_TITLE);
      await expect(scoreDialog).toContainText("10");
      await expect(scoreDialog).toContainText("Làm bài tốt M2 Portal");
      await expect(
        scoreDialog.getByRole("button", { name: "Tải ảnh PNG gửi Zalo" })
      ).toBeVisible();
      await scoreDialog
        .getByRole("button", { name: "Đóng", exact: true })
        .last()
        .click();
      await expect(scoreDialog).toHaveCount(0);

      // Click exam row link -> navigates to /student/exams/[examId]?attemptId=...&classGroupId=...
      const examRowLink = progressSection
        .locator(`a[href*="/student/exams/${fixture.exam.id}"]`)
        .first();
      await expect(examRowLink).toBeVisible();
      const examRowHref = await examRowLink.getAttribute("href");
      expect(examRowHref).toContain("attemptId=");
      expect(examRowHref).toContain(`classGroupId=${fixture.classGroup.id}`);
      await Promise.all([
        page.waitForURL(new RegExp(`/student/exams/${fixture.exam.id}`)),
        examRowLink.click(),
      ]);
      await expect(page.locator("body")).toContainText(PORTAL_EXAM_TITLE);
    } finally {
      await ctx.close();
    }
  });

  test("4. [Batch 1 #9] StudentHeaderNav materializes pending tuition badge on /student without visiting /student/tuition", async ({
    browser,
  }, testInfo) => {
    test.skip(
      testInfo.project.name !== "desktop-chrome",
      "Desktop-scoped nav badge materialization check"
    );
    const runtime = getQaRuntime();
    const tenantA = runtime.seed.tenantA;

    const fixture = await withQaDb(runtime.databaseUrl, async (db) => {
      const course = await db.course.create({
        data: {
          tenantId: tenantA.id,
          title: "Khóa Học Phí Badge Materialize QA",
          slug: BADGE_COURSE_SLUG,
          gradeLevel: "Lớp 12",
          isPublished: true,
          sortOrder: 84,
        },
      });
      const classGroup = await db.classGroup.create({
        data: {
          tenantId: tenantA.id,
          courseId: course.id,
          name: "Ca Badge Materialize QA",
          joinCode: BADGE_JOIN_CODE,
          billingMode: BillingMode.ONE_TIME,
          tuitionAmount: 450_000,
          autoApproveJoin: true,
          isActive: true,
        },
      });
      const student = await createStudentWithPassword(db, {
        tenantId: tenantA.id,
        phone: BADGE_STUDENT_PHONE,
        password: SPEC_STUDENT_PASS,
        fullName: "Nguyễn Hải Badge M2",
        classGroupId: classGroup.id,
        enrollmentStatus: EnrollmentStatus.ACTIVE,
      });

      return { course, classGroup, student };
    });

    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    try {
      await loginTenantUserViaUi(page, {
        tenantSlug: tenantA.slug,
        phone: fixture.student.phone,
        password: SPEC_STUDENT_PASS,
        expectedUrl: /\/student/,
      });

      const navTuitionLink = page
        .getByRole("navigation", { name: "Điều hướng học sinh" })
        .getByRole("link", { name: /Học phí/i });
      await expect(navTuitionLink).toBeVisible();
      await expect(navTuitionLink).toContainText("1");
    } finally {
      await ctx.close();
    }
  });
});
