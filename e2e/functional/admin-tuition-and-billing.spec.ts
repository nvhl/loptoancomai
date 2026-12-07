import { expect, test } from "@playwright/test";
import {
  BankRoutingMode,
  BillingMode,
  EnrollmentStatus,
  InvoiceStatus,
} from "@prisma/client";
import {
  buildSyntheticPngBuffer,
  clearQaRateLimits,
  createStudentWithPassword,
  getQaRuntime,
  getVnDateIso,
  loginTenantUserViaUi,
  putObjectInR2Mock,
  seedBulkTuitionInvoices,
  withQaDb,
} from "../helpers/qa-client";

const TUITION_COURSE_1_SLUG = "qa-m4-tuition-spec-course-1";
const TUITION_COURSE_2_SLUG = "qa-m4-tuition-spec-course-2";
const TUITION_COURSE_3_SLUG = "qa-m4-tuition-spec-course-3";
const TUITION_COURSE_4_SLUG = "qa-m5-tuition-bundle-spec-course-4";
const TUITION_COURSE_5_SLUG = "qa-m5-tuition-mobile375-spec-course-5";
const BULK_TUITION_PHONE_PREFIX = "09430";
const BULK_TUITION_TRANSFER_PREFIX = "HP M4BLK";

test.describe("Admin Tuition & Billing Upgrades (Items #34, #35, #36, #37-tuition, #39-tuition)", () => {
  test.skip(
    ({ isMobile }) => isMobile,
    "Admin tuition & billing functional suite runs on desktop-chrome"
  );

  async function cleanupSpecData(): Promise<void> {
    const runtime = getQaRuntime();
    await clearQaRateLimits(runtime.databaseUrl);
    await withQaDb(runtime.databaseUrl, async (db) => {
      await db.tuitionInvoice.deleteMany({
        where: {
          tenantId: runtime.seed.tenantA.id,
          transferCode: { startsWith: BULK_TUITION_TRANSFER_PREFIX },
        },
      });
      await db.tuitionPaymentBatch.deleteMany({
        where: {
          tenantId: runtime.seed.tenantA.id,
          user: { phone: { startsWith: BULK_TUITION_PHONE_PREFIX } },
        },
      });
      await db.course.deleteMany({
        where: {
          tenantId: runtime.seed.tenantA.id,
          slug: {
            in: [
              TUITION_COURSE_1_SLUG,
              TUITION_COURSE_2_SLUG,
              TUITION_COURSE_3_SLUG,
              TUITION_COURSE_4_SLUG,
              TUITION_COURSE_5_SLUG,
            ],
          },
        },
      });
      await db.bankAccount.deleteMany({
        where: {
          tenantId: runtime.seed.tenantA.id,
          accountNumber: { in: ["9988776655", "8877665544"] },
        },
      });
      await db.user.deleteMany({
        where: {
          tenantId: runtime.seed.tenantA.id,
          phone: { startsWith: BULK_TUITION_PHONE_PREFIX },
        },
      });
      await db.session.deleteMany({
        where: {
          userId: runtime.seed.tenantA.teacher.userId,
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

  test("1. [P1 C-2, H-9b] Modal error alert renders above z-50 backdrop & Bulk Approve / PAID_OFFLINE / WAIVED require confirmation (#34, #37-tuition)", async ({
    browser,
  }) => {
    test.setTimeout(90_000);
    const runtime = getQaRuntime();
    const tenantA = runtime.seed.tenantA;

    const fixture = await withQaDb(runtime.databaseUrl, async (db) => {
      const course = await db.course.create({
        data: {
          tenantId: tenantA.id,
          title: "Khóa Học Phí M4 #34 #37",
          slug: TUITION_COURSE_1_SLUG,
          gradeLevel: "Lớp 12",
          isPublished: true,
          sortOrder: 88,
        },
      });
      const cg = await db.classGroup.create({
        data: {
          tenantId: tenantA.id,
          courseId: course.id,
          name: "Ca Học Phí M4",
          joinCode: "M4TUIT",
          billingMode: BillingMode.MONTHLY,
          tuitionAmount: 600_000,
          bankRoutingMode: BankRoutingMode.FIXED,
          fixedBankAccountId: tenantA.bankAccounts[0]!.id,
          isActive: true,
        },
      });
      const cycle = await db.billingCycle.create({
        data: {
          classGroupId: cg.id,
          title: "Đợt thu M4 Test",
          amount: 600_000,
          dueDate: new Date(Date.now() + 7 * 86_400_000),
          graceDays: 5,
          periodMonth: getVnDateIso(0).slice(0, 7),
        },
      });

      const invPendingReview = await db.tuitionInvoice.create({
        data: {
          tenantId: tenantA.id,
          userId: tenantA.students.hs1.userId,
          classGroupId: cg.id,
          billingCycleId: cycle.id,
          bankAccountId: tenantA.bankAccounts[0]!.id,
          transferCode: `${BULK_TUITION_TRANSFER_PREFIX}001`,
          amount: 600_000,
          status: InvoiceStatus.PENDING_REVIEW,
          receiptImageKey: tenantA.course.documentKey,
        },
      });
      const invUnpaid1 = await db.tuitionInvoice.create({
        data: {
          tenantId: tenantA.id,
          userId: tenantA.students.hs2.userId,
          classGroupId: cg.id,
          billingCycleId: cycle.id,
          bankAccountId: tenantA.bankAccounts[0]!.id,
          transferCode: `${BULK_TUITION_TRANSFER_PREFIX}002`,
          amount: 600_000,
          status: InvoiceStatus.UNPAID,
        },
      });

      return { course, cg, cycle, invPendingReview, invUnpaid1 };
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

      await page.goto("/admin/tuition", { waitUntil: "networkidle" });
      await expect(page.locator("#tuition-status-filter")).toHaveValue("ALL");
      await expect(page.locator("table")).toBeVisible();
      await page.locator("#tuition-class-filter").selectOption(fixture.cg.id);
      await page.locator("#tuition-status-filter").selectOption("ALL");
      await page.getByRole("button", { name: "Thẻ màu" }).click();

      // 1A. (#34) Open Detail Modal & trigger PATCH error -> error alert must be visible ABOVE backdrop
      const pendingCard = page
        .locator("article")
        .filter({ hasText: fixture.invPendingReview.transferCode })
        .first();
      await pendingCard.getByRole("button", { name: "Chi tiết" }).click();
      await expect(page.locator("#invoice-detail-title")).toBeVisible();

      const rejectRoute = `**/api/admin/tuition/invoices/${fixture.invPendingReview.id}`;
      await page.route(rejectRoute, async (route) => {
        if (route.request().method() === "PATCH") {
          await route.fulfill({
            status: 400,
            contentType: "application/json",
            body: JSON.stringify({
              error: "Lỗi kiểm tra hiển thị alert trên modal z-50",
            }),
          });
          return;
        }
        await route.continue();
      });

      await page.getByRole("button", { name: /Từ chối minh chứng/i }).click();
      await page.locator("#reject-reason-input").fill("Ảnh mờ test modal");
      await page.getByRole("button", { name: "Gửi từ chối" }).click();

      const modalDialog = page
        .getByRole("dialog")
        .filter({ has: page.locator("#invoice-detail-title") });
      const modalAlert = modalDialog
        .getByRole("alert")
        .filter({ hasText: /Lỗi kiểm tra hiển thị alert/i })
        .first();
      await expect(modalAlert).toBeVisible();

      const alertGeom = await modalAlert.evaluate((el) => {
        const rect = el.getBoundingClientRect();
        const insetX = Math.min(8, rect.width / 4);
        const insetY = Math.min(8, rect.height / 4);
        const samplePoints = [
          { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 },
          { x: rect.left + insetX, y: rect.top + insetY },
          { x: rect.right - insetX, y: rect.bottom - insetY },
        ];
        const allPointsHitAlert = samplePoints.every((pt) => {
          const topEl = document.elementFromPoint(pt.x, pt.y);
          return Boolean(topEl && el.contains(topEl));
        });
        return {
          width: rect.width,
          height: rect.height,
          top: rect.top,
          bottom: rect.bottom,
          viewportHeight: window.innerHeight,
          isTopMostAlert: allPointsHitAlert,
        };
      });
      expect(alertGeom.width).toBeGreaterThan(0);
      expect(alertGeom.height).toBeGreaterThan(0);
      expect(alertGeom.top).toBeGreaterThanOrEqual(0);
      expect(alertGeom.bottom).toBeLessThanOrEqual(alertGeom.viewportHeight);
      expect(alertGeom.isTopMostAlert).toBe(true);

      await page.unroute(rejectRoute);

      // 1B. (#37) PAID_OFFLINE & WAIVED require confirmation
      await page.getByRole("button", { name: "Thu tiền mặt / ngoài" }).click();
      let offlineConfirmSeen = false;
      const cancelBtnOffline = page
        .getByRole("button", { name: /Hủy|Không/i })
        .last();
      if (await cancelBtnOffline.isVisible().catch(() => false)) {
        offlineConfirmSeen = true;
        await cancelBtnOffline.click();
      }
      expect(offlineConfirmSeen).toBe(true);

      const statusAfterCancelOffline = await withQaDb(
        runtime.databaseUrl,
        async (db) => {
          const inv = await db.tuitionInvoice.findUniqueOrThrow({
            where: { id: fixture.invPendingReview.id },
            select: { status: true },
          });
          return inv.status;
        }
      );
      expect(statusAfterCancelOffline).toBe(InvoiceStatus.PENDING_REVIEW);

      // Confirm PAID_OFFLINE -> feedback renders inside modal (above z-50 backdrop)
      await page.getByRole("button", { name: "Thu tiền mặt / ngoài" }).click();
      await page
        .getByRole("dialog")
        .filter({ has: page.locator("#tuition-action-confirm-title") })
        .getByRole("button", { name: "Xác nhận", exact: true })
        .click();
      await expect(
        modalDialog.getByRole("status")
      ).toContainText(/tiền mặt|ngoài/i);

      await page.getByRole("button", { name: "Đóng cửa sổ", exact: true }).click();

      // UNPAID card must NOT allow 1-click approve or bulk selection without receipt
      const unpaidCard = page
        .locator("article")
        .filter({ hasText: fixture.invUnpaid1.transferCode })
        .first();
      await expect(
        unpaidCard.getByRole("button", { name: /Duyệt/i })
      ).toHaveCount(0);
      await expect(unpaidCard.locator("input[type='checkbox']")).toHaveCount(0);
      await unpaidCard.getByRole("button", { name: "Chi tiết" }).click();
      await expect(
        modalDialog.getByRole("button", { name: /Xác nhận thanh toán/i })
      ).toHaveCount(0);
      await page.getByRole("button", { name: "Miễn học phí" }).click();
      await page
        .getByRole("dialog")
        .filter({ has: page.locator("#tuition-action-confirm-title") })
        .getByRole("button", { name: "Hủy", exact: true })
        .click();

      const statusAfterCancelWaived = await withQaDb(
        runtime.databaseUrl,
        async (db) => {
          const inv = await db.tuitionInvoice.findUniqueOrThrow({
            where: { id: fixture.invUnpaid1.id },
            select: { status: true },
          });
          return inv.status;
        }
      );
      expect(statusAfterCancelWaived).toBe(InvoiceStatus.UNPAID);

      await page.getByRole("button", { name: "Miễn học phí" }).click();
      await page
        .getByRole("dialog")
        .filter({ has: page.locator("#tuition-action-confirm-title") })
        .getByRole("button", { name: "Xác nhận", exact: true })
        .click();
      await expect(modalDialog.getByRole("status")).toContainText(
        /miễn học phí/i
      );
      await page.getByRole("button", { name: "Đóng cửa sổ", exact: true }).click();

      // 1C. (#37) Bulk Approve confirmation
      await withQaDb(runtime.databaseUrl, async (db) => {
        await db.tuitionInvoice.updateMany({
          where: {
            id: { in: [fixture.invPendingReview.id, fixture.invUnpaid1.id] },
          },
          data: { status: InvoiceStatus.PENDING_REVIEW },
        });
      });
      await page.reload({ waitUntil: "networkidle" });
      await page.locator("#tuition-class-filter").selectOption(fixture.cg.id);
      await page.getByRole("button", { name: "Thẻ màu" }).click();

      const checkboxes = page.locator("article input[type='checkbox']");
      await checkboxes.nth(0).check();
      await checkboxes.nth(1).check();

      await page.getByRole("button", { name: /Duyệt hàng loạt \(2\)/ }).click();
      await page.getByRole("button", { name: /Hủy|Không/i }).last().click();
      // Still 2 pending after cancel
      const pendingCountAfterCancel = await withQaDb(
        runtime.databaseUrl,
        async (db) => {
          return db.tuitionInvoice.count({
            where: {
              id: { in: [fixture.invPendingReview.id, fixture.invUnpaid1.id] },
              status: InvoiceStatus.PENDING_REVIEW,
            },
          });
        }
      );
      expect(pendingCountAfterCancel).toBe(2);

      // Confirm bulk approve
      await page.getByRole("button", { name: /Duyệt hàng loạt \(2\)/ }).click();
      await page
        .getByRole("button", { name: /Xác nhận|Đồng ý|Duyệt/i })
        .last()
        .click();
      await expect(page.locator("body")).toContainText(/Đã duyệt.*2/i);
    } finally {
      await teacherCtx.close();
    }
  });

  test("2. [P1 H-5, H-8] BankAccount edit/delete guards, tuition fetch 500 retry, BillingCycle dueDate guard & PATCH/DELETE (#35, #36)", async ({
    browser,
  }) => {
    test.setTimeout(90_000);
    const runtime = getQaRuntime();
    const tenantA = runtime.seed.tenantA;

    const fixture = await withQaDb(runtime.databaseUrl, async (db) => {
      const course = await db.course.create({
        data: {
          tenantId: tenantA.id,
          title: "Khóa Bank & Cycle M4 #35 #36",
          slug: TUITION_COURSE_2_SLUG,
          gradeLevel: "Lớp 12",
          isPublished: true,
          sortOrder: 89,
        },
      });
      const fixedBank = await db.bankAccount.create({
        data: {
          tenantId: tenantA.id,
          bankBin: "970422",
          bankShortName: "MB",
          accountNumber: "9988776655",
          accountHolder: "CO MAI FIXED TEST",
          monthlyTargetCap: 15_000_000,
          priorityOrder: 5,
          isActive: true,
        },
      });
      const unusedBank = await db.bankAccount.create({
        data: {
          tenantId: tenantA.id,
          bankBin: "970407",
          bankShortName: "TCB",
          accountNumber: "8877665544",
          accountHolder: "CO MAI UNUSED TEST",
          monthlyTargetCap: 10_000_000,
          priorityOrder: 6,
          isActive: true,
        },
      });
      const cg = await db.classGroup.create({
        data: {
          tenantId: tenantA.id,
          courseId: course.id,
          name: "Ca Monthly Fixed Bank M4",
          joinCode: "M4CYCL",
          billingMode: BillingMode.MONTHLY,
          tuitionAmount: 700_000,
          bankRoutingMode: BankRoutingMode.FIXED,
          fixedBankAccountId: fixedBank.id,
          isActive: true,
        },
      });
      await db.enrollment.create({
        data: {
          userId: tenantA.students.hs1.userId,
          classGroupId: cg.id,
          status: EnrollmentStatus.ACTIVE,
        },
      });
      return { course, fixedBank, unusedBank, cg };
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

      await page.goto("/admin/tuition", { waitUntil: "networkidle" });

      // 2A. (#36) Tuition invoices fetch 500 shows visible error + retry button
      let failFetchOnce = true;
      await page.route("**/api/admin/tuition/invoices**", async (route) => {
        if (route.request().method() === "GET" && failFetchOnce) {
          failFetchOnce = false;
          await route.fulfill({
            status: 500,
            contentType: "application/json",
            body: JSON.stringify({ error: "Lỗi tải danh sách học phí 500" }),
          });
          return;
        }
        await route.continue();
      });

      await page.locator("#tuition-status-filter").selectOption("ALL");
      const activeAlerts = page.locator(
        '[role="alert"]:not(#__next-route-announcer__)'
      );
      await expect(activeAlerts).toContainText(/Lỗi|Không thể tải/i);
      const retryBtn = page.getByRole("button", { name: /Thử lại/i });
      await expect(retryBtn).toBeVisible();
      await retryBtn.click();
      await expect(activeAlerts).toHaveCount(0);

      // 2B. (#35) BankAccount edit UI (PATCH), delete confirmation & FIXED bank guard
      await page.getByRole("tab", { name: /Tài khoản ngân hàng/i }).click();

      const fixedCard = page
        .locator("article")
        .filter({ hasText: fixture.fixedBank.accountNumber })
        .first();
      await fixedCard.getByRole("button", { name: /Sửa/i }).click();
      await fixedCard
        .getByLabel(/Chủ tài khoản|Tên chủ tài khoản/i)
        .fill("CO MAI UPDATED");
      await fixedCard
        .getByLabel(/Trần thu|Hạn mức/i)
        .fill("25000000");
      await fixedCard.getByLabel(/Ưu tiên/i).fill("3");
      await fixedCard.getByRole("button", { name: "Lưu", exact: true }).click();
      await expect(page.getByRole("status")).toContainText(/Đã cập nhật|Đã lưu/i);

      await page.reload({ waitUntil: "networkidle" });
      await page.getByRole("tab", { name: /Tài khoản ngân hàng/i }).click();
      await expect(page.locator("body")).toContainText("CO MAI UPDATED");

      // Attempt deleting FIXED-referenced bank -> confirmation then server blocks cleanly
      await page
        .getByRole("button", {
          name: `Xóa tài khoản ${fixture.fixedBank.accountNumber}`,
        })
        .click();
      await page
        .getByRole("dialog")
        .filter({ has: page.locator("#delete-bank-confirm-title") })
        .getByRole("button", { name: "Xác nhận xóa", exact: true })
        .click();
      await expect(activeAlerts).toBeVisible();

      // Delete unused bank -> cancel keeps it, confirm removes it
      await page
        .getByRole("button", {
          name: `Xóa tài khoản ${fixture.unusedBank.accountNumber}`,
        })
        .click();
      await page
        .getByRole("dialog")
        .filter({ has: page.locator("#delete-bank-confirm-title") })
        .getByRole("button", { name: "Hủy", exact: true })
        .click();
      await expect(page.locator("body")).toContainText(
        fixture.unusedBank.accountNumber
      );

      await page
        .getByRole("button", {
          name: `Xóa tài khoản ${fixture.unusedBank.accountNumber}`,
        })
        .click();
      await page
        .getByRole("dialog")
        .filter({ has: page.locator("#delete-bank-confirm-title") })
        .getByRole("button", { name: "Xác nhận xóa", exact: true })
        .click();
      await expect(page.locator("body")).not.toContainText("CO MAI UNUSED TEST");
      await expect(
        page.locator("article").filter({ hasText: "CO MAI UNUSED TEST" })
      ).toHaveCount(0);

      // 2C. (#36) BillingCyclesPanel dueDate guard + PATCH + DELETE
      await page.getByRole("tab", { name: /Phát hành đợt thu tháng/i }).click();
      await page.locator("#cycle-class-group").selectOption(fixture.cg.id);
      await page.locator("#cycle-period-month").fill("2026-12");
      await page.locator("#cycle-title").fill("Học phí Tháng 12 M4");
      await page.locator("#cycle-due-date").fill("2025-01-01");
      await page
        .getByRole("button", { name: /Phát hành đợt thu/i })
        .click();
      await expect(activeAlerts).toBeVisible();

      // Valid due date succeeds
      await page.locator("#cycle-due-date").fill("2026-12-15");
      await page
        .getByRole("button", { name: /Phát hành đợt thu/i })
        .click();
      await expect(page.locator("body")).toContainText("Học phí Tháng 12 M4");

      const cycleCard = page
        .locator("article")
        .filter({ hasText: "Học phí Tháng 12 M4" })
        .first();

      // Edit cycle (PATCH)
      await cycleCard.getByRole("button", { name: /Sửa/i }).click();
      await cycleCard
        .getByLabel(/Tên khoản thu|Tiêu đề/i)
        .fill("Học phí Tháng 12 Đã Sửa");
      await cycleCard.getByRole("button", { name: "Lưu", exact: true }).click();
      await expect(page.locator("body")).toContainText(
        "Học phí Tháng 12 Đã Sửa"
      );

      // Delete cycle (DELETE) -> confirm -> persists across reload
      const editedCycleCard = page
        .locator("article")
        .filter({ hasText: "Học phí Tháng 12 Đã Sửa" })
        .first();
      await editedCycleCard.getByRole("button", { name: /Xóa/i }).click();
      await page
        .getByRole("dialog")
        .filter({ has: page.locator("#delete-cycle-confirm-title") })
        .getByRole("button", { name: "Xác nhận xóa", exact: true })
        .click();
      await expect(page.getByRole("status")).toContainText(
        'Đã xóa đợt thu "Học phí Tháng 12 Đã Sửa"'
      );
      await expect(
        page.locator("article").filter({ hasText: "Học phí Tháng 12 Đã Sửa" })
      ).toHaveCount(0);

      await page.reload({ waitUntil: "networkidle" });
      await page.getByRole("tab", { name: /Phát hành đợt thu tháng/i }).click();
      await expect(page.locator("body")).not.toContainText(
        "Học phí Tháng 12 Đã Sửa"
      );
    } finally {
      await teacherCtx.close();
    }
  });

  test("3. [P1 M-16b] TuitionReviewTable pagination >= 26 invoices & #tuition-search resets to page 1 (#39-tuition)", async ({
    browser,
  }) => {
    test.setTimeout(90_000);
    const runtime = getQaRuntime();
    const tenantA = runtime.seed.tenantA;

    const fixture = await withQaDb(runtime.databaseUrl, async (db) => {
      const course = await db.course.create({
        data: {
          tenantId: tenantA.id,
          title: "Khóa Phân Trang Học Phí #39",
          slug: TUITION_COURSE_3_SLUG,
          gradeLevel: "Lớp 12",
          isPublished: true,
          sortOrder: 96,
        },
      });
      const cg = await db.classGroup.create({
        data: {
          tenantId: tenantA.id,
          courseId: course.id,
          name: "Ca Phân Trang 28 Hóa Đơn",
          joinCode: "M4PAGE",
          billingMode: BillingMode.MONTHLY,
          tuitionAmount: 600_000,
          bankRoutingMode: BankRoutingMode.FIXED,
          fixedBankAccountId: tenantA.bankAccounts[0]!.id,
          isActive: true,
        },
      });
      const cycle = await db.billingCycle.create({
        data: {
          classGroupId: cg.id,
          title: "Đợt thu Phân Trang 28",
          amount: 600_000,
          dueDate: new Date(Date.now() + 7 * 86_400_000),
          graceDays: 5,
          periodMonth: getVnDateIso(0).slice(0, 7),
        },
      });

      await seedBulkTuitionInvoices(db, {
        tenantId: tenantA.id,
        classGroupId: cg.id,
        billingCycleId: cycle.id,
        bankAccountId: tenantA.bankAccounts[0]!.id,
        count: 28,
        phonePrefix: BULK_TUITION_PHONE_PREFIX,
        namePrefix: "Học Phí Phân Trang",
        transferPrefix: BULK_TUITION_TRANSFER_PREFIX,
        amount: 600_000,
        status: InvoiceStatus.UNPAID,
      });

      return { course, cg, cycle };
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

      await page.goto("/admin/tuition", { waitUntil: "networkidle" });
      await page.locator("#tuition-class-filter").selectOption(fixture.cg.id);
      await page.locator("#tuition-status-filter").selectOption("ALL");
      await page.getByRole("button", { name: "Bảng duyệt" }).click();

      const page1Rows = await page.locator("tbody tr").count();
      expect(page1Rows).toBeGreaterThan(0);
      expect(page1Rows).toBeLessThan(28);

      // Navigate to page 2
      await page
        .getByRole("button", { name: /Trang sau|Sau|Tiếp|^2$/i })
        .first()
        .click();
      const page2Rows = await page.locator("tbody tr").count();
      expect(page2Rows).toBeGreaterThan(0);

      // Search from page 2 -> resets to page 1 cleanly
      const searchInput = page.locator("#tuition-search");
      await searchInput.fill(`${BULK_TUITION_TRANSFER_PREFIX}001`);
      await searchInput.press("Enter");
      await expect(page.locator("tbody")).toContainText(
        `${BULK_TUITION_TRANSFER_PREFIX}001`
      );
      await expect(page.locator("tbody tr")).toHaveCount(1);
    } finally {
      await teacherCtx.close();
    }
  });

  test("4. [Migration 0008] Custom student tuition, DEFER_DEBT partial payment + paywall unlock, multi-month VietQR bundling & grouped batch approval", async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    const runtime = getQaRuntime();
    const tenantA = runtime.seed.tenantA;

    const fixture = await withQaDb(runtime.databaseUrl, async (db) => {
      const course = await db.course.create({
        data: {
          tenantId: tenantA.id,
          title: "Khóa Học Phí Gộp & Ghi Nợ 0008",
          slug: TUITION_COURSE_4_SLUG,
          gradeLevel: "Lớp 12",
          isPublished: true,
          sortOrder: 95,
        },
      });
      const term = await db.term.create({
        data: { courseId: course.id, title: "Học kỳ I", sortOrder: 1 },
      });
      const chapter = await db.chapter.create({
        data: { termId: term.id, title: "Chương 1", sortOrder: 1 },
      });
      const paidLesson = await db.lesson.create({
        data: {
          chapterId: chapter.id,
          title: "Bài Có Phí Mở Khóa Ghi Nợ 0008",
          contentNote: "Nội dung bài học đã được mở khóa nhờ DEFERRED_DEBT",
          isFreePreview: false,
          isPublished: true,
          sortOrder: 1,
        },
      });
      const cg = await db.classGroup.create({
        data: {
          tenantId: tenantA.id,
          courseId: course.id,
          name: "Ca Gộp Nhiều Tháng 0008",
          joinCode: "M5BNDL",
          billingMode: BillingMode.MONTHLY,
          tuitionAmount: 600_000,
          bankRoutingMode: BankRoutingMode.FIXED,
          fixedBankAccountId: tenantA.bankAccounts[0]!.id,
          isActive: true,
        },
      });

      const student = await createStudentWithPassword(db, {
        tenantId: tenantA.id,
        phone: `${BULK_TUITION_PHONE_PREFIX}99901`,
        password: "BundleUser@2026",
        fullName: "Lê Minh Gộp Tháng QA",
        classGroupId: cg.id,
        enrollmentStatus: EnrollmentStatus.ACTIVE,
      });

      const overdueCycle = await db.billingCycle.create({
        data: {
          classGroupId: cg.id,
          title: "Học phí Tháng 10 (Quá hạn)",
          amount: 600_000,
          dueDate: new Date(Date.now() - 20 * 86_400_000),
          graceDays: 3,
          periodMonth: "2026-10",
        },
      });
      const overdueInvoice = await db.tuitionInvoice.create({
        data: {
          tenantId: tenantA.id,
          userId: student.userId,
          classGroupId: cg.id,
          billingCycleId: overdueCycle.id,
          transferCode: `${BULK_TUITION_TRANSFER_PREFIX}801`,
          amount: 500_000,
          status: InvoiceStatus.UNPAID,
        },
      });

      return { course, cg, paidLesson, student, overdueInvoice };
    });

    const teacherCtx = await browser.newContext();
    const studentCtx = await browser.newContext();
    const teacherPage = await teacherCtx.newPage();
    const studentPage = await studentCtx.newPage();

    try {
      await loginTenantUserViaUi(teacherPage, {
        tenantSlug: tenantA.slug,
        phone: tenantA.teacher.phone,
        password: tenantA.teacher.password,
        expectedUrl: /\/admin/,
      });
      await loginTenantUserViaUi(studentPage, {
        tenantSlug: tenantA.slug,
        phone: fixture.student.phone,
        password: "BundleUser@2026",
        expectedUrl: /\/student/,
      });

      // Before deferral: overdue invoice locks the paid lesson
      await studentPage.goto(
        `/student/classes/${fixture.cg.id}?lessonId=${fixture.paidLesson.id}`,
        { waitUntil: "networkidle" }
      );
      await expect(studentPage.locator("body")).not.toContainText(
        "Nội dung bài học đã được mở khóa nhờ DEFERRED_DEBT"
      );

      // 4A. Teacher configures custom tuition (450,000đ) on /admin/courses/[courseId]
      await teacherPage.goto(`/admin/courses/${fixture.course.id}`, {
        waitUntil: "networkidle",
      });
      await teacherPage
        .getByRole("tab", { name: /Lớp học & Danh sách HS/i })
        .click();
      await teacherPage
        .getByRole("button", { name: /\+ HP riêng/i })
        .first()
        .click();
      const customAmountInput = teacherPage
        .locator('input[placeholder="Số tiền VNĐ"]:visible')
        .first();
      await customAmountInput.fill("450000");
      await teacherPage
        .locator('input[placeholder="Ghi chú (tùy chọn)"]:visible')
        .first()
        .fill("Học bổng HS giỏi 0008");
      await teacherPage
        .getByRole("button", { name: "Lưu", exact: true })
        .first()
        .click();
      await expect(teacherPage.locator("body")).toContainText(
        /HP riêng:\s*450\.000\s*đ/
      );

      // 4B. Teacher publishes next month BillingCycle (default 600k) -> student gets 450k custom tuition!
      await teacherPage.goto("/admin/tuition", { waitUntil: "networkidle" });
      await teacherPage
        .getByRole("tab", { name: /Phát hành đợt thu tháng/i })
        .click();
      await teacherPage
        .locator("#cycle-class-group")
        .selectOption(fixture.cg.id);
      await teacherPage.locator("#cycle-period-month").fill("2026-11");
      await teacherPage.locator("#cycle-title").fill("Học phí Tháng 11 Gộp");
      await teacherPage.locator("#cycle-due-date").fill(getVnDateIso(10));
      await teacherPage
        .getByRole("button", { name: /Phát hành đợt thu/i })
        .click();
      await expect(teacherPage.locator("body")).toContainText(
        "Học phí Tháng 11 Gộp"
      );

      // 4C. Teacher opens overdue October invoice and records DEFER_DEBT + partial payment 200,000đ (300,000đ remaining)
      await teacherPage.getByRole("tab", { name: /Duyệt học phí/i }).click();
      await teacherPage
        .locator("#tuition-class-filter")
        .selectOption(fixture.cg.id);
      const octRow = teacherPage
        .locator("tbody tr")
        .filter({ hasText: fixture.overdueInvoice.transferCode })
        .first();
      await octRow.getByRole("button", { name: "Chi tiết" }).click();
      await teacherPage
        .getByRole("button", { name: /Ghi nợ \/ Đóng 1 phần/i })
        .click();
      await teacherPage.locator("#debt-paid-amount-input").fill("200000");
      await teacherPage.locator("#debt-due-date-input").fill(getVnDateIso(14));
      await teacherPage
        .locator("#debt-note-input")
        .fill("Đóng trước 200k, hẹn gộp T11");
      await teacherPage
        .getByRole("button", { name: "Lưu thông tin ghi nợ" })
        .click();
      await expect(teacherPage.locator("body")).toContainText(/300\.000/);
      await teacherPage
        .getByRole("button", { name: "Đóng cửa sổ", exact: true })
        .click();

      // Verify status=DEBT filter isolates the deferred invoice
      await teacherPage.locator("#tuition-status-filter").selectOption("DEBT");
      await expect(teacherPage.locator("tbody tr")).toHaveCount(1);
      await expect(teacherPage.locator("tbody")).toContainText(
        fixture.overdueInvoice.transferCode
      );
      await teacherPage.locator("#tuition-status-filter").selectOption("ALL");

      // Verify student paid lesson is now UNLOCKED via DEFERRED_DEBT!
      await studentPage.goto(
        `/student/classes/${fixture.cg.id}?lessonId=${fixture.paidLesson.id}`,
        { waitUntil: "networkidle" }
      );
      await expect(studentPage.locator("body")).toContainText(
        "Nội dung bài học đã được mở khóa nhờ DEFERRED_DEBT"
      );

      // 4D. Student bundles both months (300k remaining + 450k custom = 750k) into 1 VietQR & uploads 1 receipt
      await studentPage.goto("/student/tuition", { waitUntil: "networkidle" });
      await studentPage
        .getByRole("button", { name: /Chọn tất cả \(2 khoản\)/i })
        .click();
      await studentPage
        .getByRole("button", { name: /Nộp gộp 2 khoản/i })
        .click();
      await expect(studentPage.locator("#vietqr-modal-title")).toContainText(
        "Nộp gộp 2 khoản học phí"
      );
      await expect(studentPage.getByRole("dialog")).toContainText(/750\.000/);
      await expect(studentPage.getByRole("dialog")).toContainText(/HP GOP /);

      await studentPage
        .locator("#tuition-receipt-file-input")
        .setInputFiles({
          name: "bien-lai-gop-2-thang.png",
          mimeType: "image/png",
          buffer: buildSyntheticPngBuffer(80, 80),
        });
      await studentPage
        .getByRole("button", { name: /Gửi biên lai gộp \(2 khoản\)/i })
        .click();
      await expect(studentPage.locator("#vietqr-modal-title")).toHaveCount(0);
      await expect(studentPage.locator("body")).toContainText(
        /Đã gửi ảnh minh chứng thành công/i
      );
      await expect(studentPage.locator("body")).toContainText(
        /Gộp 2 tháng \(HP GOP /i
      );

      // 4E. Teacher sees 1 collapsed grouped row ("Gộp nộp 2 tháng", 750.000 đ), expands sub-rows, and 1-click approves the batch!
      await teacherPage.reload({ waitUntil: "networkidle" });
      await teacherPage
        .locator("#tuition-class-filter")
        .selectOption(fixture.cg.id);
      await expect(teacherPage.locator("tbody tr")).toHaveCount(1);
      const batchRow = teacherPage.locator("tbody tr").first();
      await expect(batchRow).toContainText("Gộp nộp 2 tháng");
      await expect(batchRow).toContainText(/750\.000/);

      await batchRow.getByRole("button", { name: /Xem 2 tháng/i }).click();
      await expect(teacherPage.locator("tbody tr")).toHaveCount(3);

      await batchRow.getByRole("button", { name: /Duyệt gói \(2\)/i }).click();
      await expect(teacherPage.locator("body")).toContainText(
        /Đã xác nhận cả gói nộp gộp \(2 tháng\)/i
      );

      const settledCount = await withQaDb(runtime.databaseUrl, async (db) =>
        db.tuitionInvoice.count({
          where: {
            classGroupId: fixture.cg.id,
            userId: fixture.student.userId,
            status: InvoiceStatus.APPROVED,
          },
        })
      );
      expect(settledCount).toBe(2);
    } finally {
      await teacherCtx.close();
      await studentCtx.close();
    }
  });

  test("5. [Mobile 375x812 UI/UX Gate] Zero horizontal overflow & >= 44px tap targets across /admin/tuition, /admin/courses/[courseId] custom tuition, and /student/tuition modals", async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    const runtime = getQaRuntime();
    const tenantA = runtime.seed.tenantA;

    const fixture = await withQaDb(runtime.databaseUrl, async (db) => {
      const course = await db.course.create({
        data: {
          tenantId: tenantA.id,
          title: "Khóa Mobile 375px Học Phí 0008",
          slug: TUITION_COURSE_5_SLUG,
          gradeLevel: "Lớp 12",
          isPublished: true,
          sortOrder: 94,
        },
      });
      const cg = await db.classGroup.create({
        data: {
          tenantId: tenantA.id,
          courseId: course.id,
          name: "Ca Mobile 375px",
          joinCode: "M5M375",
          billingMode: BillingMode.MONTHLY,
          tuitionAmount: 600_000,
          bankRoutingMode: BankRoutingMode.FIXED,
          fixedBankAccountId: tenantA.bankAccounts[0]!.id,
          isActive: true,
        },
      });

      const s1 = await createStudentWithPassword(db, {
        tenantId: tenantA.id,
        phone: `${BULK_TUITION_PHONE_PREFIX}99911`,
        password: "MobileUser@2026",
        fullName: "Phạm Mobile Gộp Tháng",
        classGroupId: cg.id,
        enrollmentStatus: EnrollmentStatus.ACTIVE,
      });
      const s2 = await createStudentWithPassword(db, {
        tenantId: tenantA.id,
        phone: `${BULK_TUITION_PHONE_PREFIX}99912`,
        password: "MobileUser@2026",
        fullName: "Hoàng Mobile Chờ Duyệt Gói",
        classGroupId: cg.id,
        enrollmentStatus: EnrollmentStatus.ACTIVE,
      });

      const c1 = await db.billingCycle.create({
        data: {
          classGroupId: cg.id,
          title: "Học phí Tháng 09 Mobile",
          amount: 600_000,
          dueDate: new Date(Date.now() - 10 * 86_400_000),
          graceDays: 3,
          periodMonth: "2026-09",
        },
      });
      const c2 = await db.billingCycle.create({
        data: {
          classGroupId: cg.id,
          title: "Học phí Tháng 10 Mobile",
          amount: 600_000,
          dueDate: new Date(Date.now() + 10 * 86_400_000),
          graceDays: 5,
          periodMonth: "2026-10",
        },
      });

      // s1 has 2 payable invoices (1 deferred partial-paid, 1 unpaid)
      const s1Inv1 = await db.tuitionInvoice.create({
        data: {
          tenantId: tenantA.id,
          userId: s1.userId,
          classGroupId: cg.id,
          billingCycleId: c1.id,
          transferCode: `${BULK_TUITION_TRANSFER_PREFIX}811`,
          amount: 500_000,
          paidAmount: 200_000,
          isDeferred: true,
          debtNote: "Ghi nợ 300k test 375px",
          status: InvoiceStatus.UNPAID,
        },
      });
      await db.tuitionInvoice.create({
        data: {
          tenantId: tenantA.id,
          userId: s1.userId,
          classGroupId: cg.id,
          billingCycleId: c2.id,
          transferCode: `${BULK_TUITION_TRANSFER_PREFIX}812`,
          amount: 500_000,
          status: InvoiceStatus.UNPAID,
        },
      });

      // s2 has a PENDING_REVIEW 2-month batch with receipt
      const receiptKey = `tenants/${tenantA.id}/receipts/2026/10/qa-m375-batch.png`;
      const batch = await db.tuitionPaymentBatch.create({
        data: {
          tenantId: tenantA.id,
          userId: s2.userId,
          transferCode: "HP GOP M375QA",
          totalAmount: 1_200_000,
          status: InvoiceStatus.PENDING_REVIEW,
          bankAccountId: tenantA.bankAccounts[0]!.id,
          qrPinnedAt: new Date(),
          receiptImageKey: receiptKey,
        },
      });
      await db.tuitionInvoice.createMany({
        data: [
          {
            tenantId: tenantA.id,
            userId: s2.userId,
            classGroupId: cg.id,
            billingCycleId: c1.id,
            paymentBatchId: batch.id,
            transferCode: `${BULK_TUITION_TRANSFER_PREFIX}813`,
            amount: 600_000,
            status: InvoiceStatus.PENDING_REVIEW,
            bankAccountId: tenantA.bankAccounts[0]!.id,
            receiptImageKey: receiptKey,
          },
          {
            tenantId: tenantA.id,
            userId: s2.userId,
            classGroupId: cg.id,
            billingCycleId: c2.id,
            paymentBatchId: batch.id,
            transferCode: `${BULK_TUITION_TRANSFER_PREFIX}814`,
            amount: 600_000,
            status: InvoiceStatus.PENDING_REVIEW,
            bankAccountId: tenantA.bankAccounts[0]!.id,
            receiptImageKey: receiptKey,
          },
        ],
      });

      return { course, cg, s1, s1Inv1, batch, receiptKey };
    });

    await putObjectInR2Mock({
      r2BaseUrl: runtime.r2BaseUrl,
      r2Bucket: runtime.r2Bucket,
      key: fixture.receiptKey,
      body: buildSyntheticPngBuffer(120, 160),
      contentType: "image/png",
    });

    const assertMobileClean = async (
      p: import("@playwright/test").Page,
      label: string
    ) => {
      const check = await p.evaluate(() => {
        const innerWidth = window.innerWidth;
        const scrollWidth = document.documentElement.scrollWidth;
        const smallTargets: string[] = [];
        const candidates = Array.from(
          document.querySelectorAll<HTMLElement>(
            "button, a[href], input[type='submit'], input[type='button']"
          )
        );
        for (const el of candidates) {
          const style = window.getComputedStyle(el);
          if (
            style.display === "none" ||
            style.visibility === "hidden" ||
            style.opacity === "0"
          ) {
            continue;
          }
          const rect = el.getBoundingClientRect();
          if (rect.width === 0 || rect.height === 0) continue;
          if (el.tagName.toLowerCase() === "a") {
            const insideProse = Boolean(el.closest("p, li, td"));
            const isInline = style.display === "inline";
            const hasPad =
              parseFloat(style.paddingTop) >= 4 ||
              parseFloat(style.paddingBottom) >= 4 ||
              style.borderTopWidth !== "0px";
            if (insideProse && isInline && !hasPad) continue;
          }
          if (rect.height < 43.5) {
            smallTargets.push(
              `${el.tagName.toLowerCase()}("${(el.innerText || el.getAttribute("aria-label") || "").trim().slice(0, 32)}")=${Math.round(rect.height * 10) / 10}px`
            );
          }
        }
        const checkboxes = Array.from(
          document.querySelectorAll<HTMLInputElement>("input[type='checkbox']")
        );
        for (const cb of checkboxes) {
          const style = window.getComputedStyle(cb);
          if (
            style.display === "none" ||
            style.visibility === "hidden" ||
            style.opacity === "0"
          ) {
            continue;
          }
          const cbRect = cb.getBoundingClientRect();
          if (cbRect.width === 0 || cbRect.height === 0) continue;
          const hitEl = cb.closest("label") ?? cb;
          const hitRect = hitEl.getBoundingClientRect();
          if (hitRect.height < 43.5 || hitRect.width < 43.5) {
            smallTargets.push(
              `checkbox("${(cb.getAttribute("aria-label") || hitEl.textContent || "").trim().slice(0, 32)}")=${Math.round(hitRect.width * 10) / 10}x${Math.round(hitRect.height * 10) / 10}px`
            );
          }
        }
        return { innerWidth, scrollWidth, smallTargets };
      });
      expect(
        check.scrollWidth,
        `Horizontal overflow at 375px on ${label}: ${check.scrollWidth} > ${check.innerWidth}`
      ).toBeLessThanOrEqual(check.innerWidth);
      expect(
        check.smallTargets,
        `Tap targets < 44px at 375px on ${label}: ${check.smallTargets.join(", ")}`
      ).toEqual([]);
    };

    const teacherMobileCtx = await browser.newContext({
      viewport: { width: 375, height: 812 },
      isMobile: true,
      hasTouch: true,
    });
    const studentMobileCtx = await browser.newContext({
      viewport: { width: 375, height: 812 },
      isMobile: true,
      hasTouch: true,
    });
    const tPage = await teacherMobileCtx.newPage();
    const sPage = await studentMobileCtx.newPage();

    try {
      await loginTenantUserViaUi(tPage, {
        tenantSlug: tenantA.slug,
        phone: tenantA.teacher.phone,
        password: tenantA.teacher.password,
        expectedUrl: /\/admin/,
      });

      // 1. Mobile 375px /admin/courses/[courseId] custom tuition form
      await tPage.goto(`/admin/courses/${fixture.course.id}`, {
        waitUntil: "networkidle",
      });
      await tPage
        .getByRole("tab", { name: /Lớp học & Danh sách HS/i })
        .click();
      await assertMobileClean(tPage, "/admin/courses/[courseId] roster 375px");
      await tPage.getByRole("button", { name: /\+ HP riêng/i }).first().click();
      await assertMobileClean(
        tPage,
        "/admin/courses/[courseId] custom tuition editor 375px"
      );

      // 2. Mobile 375px /admin/tuition + Single Adjust/Debt modals + Batch modal
      await tPage.goto("/admin/tuition", { waitUntil: "networkidle" });
      await tPage.locator("#tuition-class-filter").selectOption(fixture.cg.id);

      const singleCard = tPage
        .locator("article")
        .filter({ hasText: fixture.s1Inv1.transferCode })
        .first();
      await expect(singleCard).toBeVisible();
      await assertMobileClean(tPage, "/admin/tuition list 375px");
      await singleCard.getByRole("button", { name: "Sửa tiền" }).click();
      await expect(tPage.locator("#invoice-detail-title")).toBeVisible();
      await assertMobileClean(tPage, "/admin/tuition Adjust modal 375px");

      await tPage
        .getByRole("button", { name: /Ghi nợ \/ Đóng 1 phần/i })
        .click();
      await assertMobileClean(tPage, "/admin/tuition Debt modal 375px");
      await tPage
        .getByRole("button", { name: "Đóng cửa sổ", exact: true })
        .click();

      const batchCard = tPage
        .locator("article")
        .filter({ hasText: fixture.batch.transferCode })
        .first();
      await batchCard.getByRole("button", { name: "Xem bill" }).click();
      await expect(tPage.locator("#batch-detail-title")).toBeVisible();
      await tPage.getByRole("button", { name: "Từ chối cả gói" }).click();
      await assertMobileClean(tPage, "/admin/tuition Batch modal 375px");

      // 3. Mobile 375px /student/tuition + Bundled VietQR modal
      await loginTenantUserViaUi(sPage, {
        tenantSlug: tenantA.slug,
        phone: fixture.s1.phone,
        password: "MobileUser@2026",
        expectedUrl: /\/student/,
      });
      await sPage.goto("/student/tuition", { waitUntil: "networkidle" });
      await assertMobileClean(sPage, "/student/tuition list 375px");

      await sPage
        .getByRole("button", { name: /Chọn tất cả \(2 khoản\)/i })
        .click();
      await sPage.getByRole("button", { name: /Nộp gộp 2 khoản/i }).click();
      await expect(sPage.locator("#vietqr-modal-title")).toBeVisible();
      await expect(sPage.locator('img[alt*="QR"]')).toBeVisible();
      await assertMobileClean(
        sPage,
        "/student/tuition Bundled VietQR modal 375px"
      );
    } finally {
      await teacherMobileCtx.close();
      await studentMobileCtx.close();
    }
  });
});
