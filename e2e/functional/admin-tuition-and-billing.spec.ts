import { expect, test } from "@playwright/test";
import {
  BankRoutingMode,
  BillingMode,
  EnrollmentStatus,
  InvoiceStatus,
} from "@prisma/client";
import {
  clearQaRateLimits,
  getQaRuntime,
  getVnDateIso,
  loginTenantUserViaUi,
  seedBulkTuitionInvoices,
  withQaDb,
} from "../helpers/qa-client";

const TUITION_COURSE_1_SLUG = "qa-m4-tuition-spec-course-1";
const TUITION_COURSE_2_SLUG = "qa-m4-tuition-spec-course-2";
const TUITION_COURSE_3_SLUG = "qa-m4-tuition-spec-course-3";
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
      await db.course.deleteMany({
        where: {
          tenantId: runtime.seed.tenantA.id,
          slug: {
            in: [
              TUITION_COURSE_1_SLUG,
              TUITION_COURSE_2_SLUG,
              TUITION_COURSE_3_SLUG,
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
      await page.locator("#tuition-class-filter").selectOption(fixture.cg.id);
      await page.locator("#tuition-status-filter").selectOption("ALL");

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
});
