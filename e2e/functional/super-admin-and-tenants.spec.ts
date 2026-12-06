import { expect, test } from "@playwright/test";
import { UserRole } from "@prisma/client";
import { hashPassword } from "@/modules/auth/password";
import {
  clearQaRateLimits,
  getQaRuntime,
  loginSuperAdminViaUi,
  loginTenantUserViaUi,
  withQaDb,
} from "../helpers/qa-client";

const TEMP_TENANT_SLUG = "loptoansa-qa";
const TEMP_TENANT_RENAMED_SLUG = "loptoansa-qa-v2";
const TEMP_TEACHER_PHONE = "0988777555";
const TEMP_TEACHER_PASS = "SaTeacher@2026";
const TEMP_STUDENT_PHONE = "0918777555";
const TEMP_STUDENT_PASS = "SaStudent@2026";

test.describe("Super-Admin Tenant Management, Security Guards & Search/Users (Items #37-superadmin, #39-superadmin & baseline edit)", () => {
  test.skip(
    ({ isMobile }) => isMobile,
    "Super-Admin functional suite runs on desktop-chrome"
  );

  async function cleanupSpecData(): Promise<void> {
    const runtime = getQaRuntime();
    await clearQaRateLimits(runtime.databaseUrl);
    await withQaDb(runtime.databaseUrl, async (db) => {
      await db.tenant.deleteMany({
        where: {
          slug: {
            in: [TEMP_TENANT_SLUG, TEMP_TENANT_RENAMED_SLUG],
          },
        },
      });
      await db.session.deleteMany({
        where: {
          userId: runtime.seed.superAdmin.userId,
        },
      });
    });
  }

  test.beforeAll(async () => {
    await cleanupSpecData();
  });

  test.beforeEach(async () => {
    await cleanupSpecData();
  });

  test.afterAll(async () => {
    await cleanupSpecData();
  });

  test("1. [P1 H-9b, M-15] TenantManager edit brandName/customDomain, suspend/reactivate confirmations, slug-change warning & reserved slug block (#37, #39)", async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    const runtime = getQaRuntime();

    const saCtx = await browser.newContext();
    const saPage = await saCtx.newPage();
    const checkCtx = await browser.newContext();
    const checkPage = await checkCtx.newPage();

    try {
      await loginSuperAdminViaUi(
        saPage,
        runtime.seed.superAdmin.phone,
        runtime.seed.superAdmin.password
      );

      // 1A. (#39) Reserved slugs must be rejected with clear Vietnamese validation error
      for (const reservedSlug of ["admin", "api", "login", "super-admin", "student"]) {
        await saPage.locator("#create-name").fill(`Test Reserved ${reservedSlug}`);
        await saPage.locator("#create-slug").fill(reservedSlug);
        await saPage.locator("#create-teacher-name").fill("Cô Dự Phòng");
        await saPage.locator("#create-teacher-phone").fill(TEMP_TEACHER_PHONE);
        await saPage.locator("#create-teacher-password").fill(TEMP_TEACHER_PASS);
        await saPage
          .getByRole("button", { name: "Tạo không gian giáo viên" })
          .click();
        await expect(
          saPage.locator('[role="alert"]:not(#__next-route-announcer__)')
        ).toBeVisible();
      }

      // 1B. Create isolated test tenant cleanly
      await saPage.locator("#create-name").fill("Lớp Toán SA QA");
      await saPage.locator("#create-brand").fill("Thương Hiệu SA QA");
      await saPage.locator("#create-slug").fill(TEMP_TENANT_SLUG);
      await saPage.locator("#create-domain").fill("");
      await saPage.locator("#create-teacher-name").fill("Cô Giáo SA QA");
      await saPage.locator("#create-teacher-phone").fill(TEMP_TEACHER_PHONE);
      await saPage.locator("#create-teacher-password").fill(TEMP_TEACHER_PASS);
      await saPage
        .getByRole("button", { name: "Tạo không gian giáo viên" })
        .click();

      await expect(saPage.getByRole("status")).toContainText(TEMP_TENANT_SLUG);

      const createdTenant = await withQaDb(runtime.databaseUrl, async (db) => {
        const tenant = await db.tenant.findUniqueOrThrow({
          where: { slug: TEMP_TENANT_SLUG },
          select: { id: true, slug: true },
        });
        await db.user.create({
          data: {
            tenantId: tenant.id,
            phone: TEMP_STUDENT_PHONE,
            passwordHash: await hashPassword(TEMP_STUDENT_PASS),
            fullName: "Học Sinh SA QA",
            schoolGrade: "12A",
            role: UserRole.STUDENT,
            mustChangePassword: false,
            isActive: true,
          },
        });
        return tenant;
      });

      const tenantArticle = saPage
        .locator("article")
        .filter({ hasText: TEMP_TENANT_SLUG })
        .first();

      // Without customDomain, card shows `${appUrl}/t/<slug>` and hides Subdomain
      await expect(tenantArticle).toContainText(
        `${runtime.appUrl}/t/${TEMP_TENANT_SLUG}`
      );
      await expect(tenantArticle).not.toContainText("Subdomain:");

      // 1C. Baseline Edit (brandName + customDomain) persists across reload & hides /t/<slug>
      await tenantArticle.getByRole("button", { name: "Chỉnh sửa" }).click();
      await saPage
        .locator(`#edit-brandName-${createdTenant.id}`)
        .fill("Thương Hiệu SA Đã Sửa");
      await saPage
        .locator(`#edit-customDomain-${createdTenant.id}`)
        .fill("sa-qa.example.edu.vn");
      await tenantArticle.getByRole("button", { name: "Lưu cấu hình" }).click();
      await expect(saPage.getByRole("status")).toContainText(/Đã cập nhật/i);

      await saPage.reload({ waitUntil: "networkidle" });
      await expect(saPage.locator("body")).toContainText("Thương Hiệu SA Đã Sửa");
      await expect(saPage.locator("body")).toContainText("sa-qa.example.edu.vn");
      const reloadedCustomArticle = saPage
        .locator("article")
        .filter({ hasText: TEMP_TENANT_SLUG })
        .first();
      await expect(reloadedCustomArticle).toContainText(
        "https://sa-qa.example.edu.vn"
      );
      await expect(reloadedCustomArticle).not.toContainText(
        `/t/${TEMP_TENANT_SLUG}`
      );
      await expect(reloadedCustomArticle).not.toContainText("Subdomain:");

      // 1D. (#37) Suspend confirmation: Cancel keeps active, Confirm suspends & blocks public/auth access -> Reactivate restores
      const updatedArticle = saPage
        .locator("article")
        .filter({ hasText: TEMP_TENANT_SLUG })
        .first();
      await updatedArticle.getByRole("button", { name: "Tạm ngưng" }).click();
      await saPage.getByRole("button", { name: /Hủy/i }).last().click();
      await expect(updatedArticle).toContainText("Đang hoạt động");

      // Confirm suspend
      await updatedArticle.getByRole("button", { name: "Tạm ngưng" }).click();
      await saPage
        .getByRole("button", { name: /Xác nhận|Tạm ngưng/i })
        .last()
        .click();
      await expect(updatedArticle).toContainText("Tạm ngưng");

      // Suspended tenant /t/<slug> & teacher login must fail/show unavailable
      await checkPage.goto(`/t/${TEMP_TENANT_SLUG}`, {
        waitUntil: "networkidle",
      });
      await expect(checkPage.locator("body")).toContainText(
        /tạm ngưng|không khả dụng|unavailable/i
      );

      // Reactivate tenant -> restores access
      await updatedArticle.getByRole("button", { name: "Kích hoạt lại" }).click();
      await expect(updatedArticle).toContainText("Đang hoạt động");

      await checkPage.goto(`/t/${TEMP_TENANT_SLUG}`, {
        waitUntil: "networkidle",
      });
      await expect(checkPage.locator("body")).toContainText(
        "Thương Hiệu SA Đã Sửa"
      );

      // 1E. (#37) Slug-change breaking-URLs warning confirmation before saving
      await updatedArticle.getByRole("button", { name: "Chỉnh sửa" }).click();
      await saPage
        .locator(`#edit-slug-${createdTenant.id}`)
        .fill(TEMP_TENANT_RENAMED_SLUG);
      await updatedArticle.getByRole("button", { name: "Lưu cấu hình" }).click();

      let slugWarnConfirmed = false;
      const confirmBtn = saPage
        .getByRole("button", { name: /Xác nhận|Tiếp tục|Lưu/i })
        .last();
      if (await confirmBtn.isVisible().catch(() => false)) {
        slugWarnConfirmed = true;
        await expect(saPage.locator("body")).toContainText(
          /đường dẫn|slug|link.*cũ/i
        );
        await confirmBtn.click();
      }
      expect(slugWarnConfirmed).toBe(true);
      await expect(saPage.locator("body")).toContainText(
        TEMP_TENANT_RENAMED_SLUG
      );
    } finally {
      await saCtx.close();
      await checkCtx.close();
    }
  });

  test("2. [P1 M-15, M-16b] Super-Admin search/status filter, tenant users drawer & per-user password reset (#39-superadmin)", async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    const runtime = getQaRuntime();
    const tenantA = runtime.seed.tenantA;
    const tenantB = runtime.seed.tenantB;

    const fixture = await withQaDb(runtime.databaseUrl, async (db) => {
      const tenant = await db.tenant.create({
        data: {
          slug: TEMP_TENANT_SLUG,
          name: "Lớp Toán Filter Search SA",
          isActive: false,
        },
      });
      await db.siteSetting.create({
        data: {
          tenantId: tenant.id,
          brandName: "Thương Hiệu Suspended Filter SA",
          teacherName: "Cô Tạm Ngưng",
          primaryColor: "#1d4ed8",
        },
      });
      const student = await db.user.create({
        data: {
          tenantId: tenant.id,
          phone: TEMP_STUDENT_PHONE,
          passwordHash: await hashPassword(TEMP_STUDENT_PASS),
          fullName: "Học Sinh Reset SA",
          schoolGrade: "12A",
          role: UserRole.STUDENT,
          mustChangePassword: false,
          isActive: true,
        },
      });
      return { tenant, student };
    });

    const saCtx = await browser.newContext();
    const saPage = await saCtx.newPage();
    const studentCtx = await browser.newContext();
    const studentPage = await studentCtx.newPage();

    try {
      await loginSuperAdminViaUi(
        saPage,
        runtime.seed.superAdmin.phone,
        runtime.seed.superAdmin.password
      );

      // 2A. Search & status filter narrow tenant list accurately
      const searchBox = saPage.getByPlaceholder(/Tìm.*không gian|Tìm.*slug/i);
      await searchBox.fill(TEMP_TENANT_SLUG);
      await expect(saPage.locator("body")).toContainText(
        "Thương Hiệu Suspended Filter SA"
      );
      await expect(saPage.locator("body")).not.toContainText(tenantB.name);

      await searchBox.fill("");
      const statusFilter = saPage.getByLabel(/Lọc.*trạng thái|Trạng thái/i);
      await statusFilter.selectOption("SUSPENDED");
      await expect(saPage.locator("body")).toContainText(
        "Thương Hiệu Suspended Filter SA"
      );
      await expect(saPage.locator("body")).not.toContainText(tenantA.name);
      await statusFilter.selectOption("ALL");

      // Reactivate tenant so student can test login after password reset
      const tempArticle = saPage
        .locator("article")
        .filter({
          has: saPage.locator("code", {
            hasText: new RegExp(`^${TEMP_TENANT_SLUG}$`),
          }),
        })
        .first();
      await tempArticle.getByRole("button", { name: "Kích hoạt lại" }).click();
      await expect(tempArticle).toContainText("Đang hoạt động");

      // 2B. Inspect tenant users list for TEMP_TENANT_SLUG (must NOT leak Tenant B users) & reset student password
      await tempArticle
        .getByRole("button", { name: /Người dùng|Thành viên|Quản lý tài khoản/i })
        .click();

      await expect(saPage.locator("body")).toContainText("Học Sinh Reset SA");
      await expect(saPage.locator("body")).not.toContainText(
        tenantB.students.hsB.fullName
      );

      const userRow = saPage
        .locator("tr, li, div")
        .filter({ hasText: "Học Sinh Reset SA" })
        .filter({
          has: saPage.getByRole("button", { name: /Đặt lại|Reset/i }),
        })
        .last();
      await userRow.getByRole("button", { name: /Đặt lại|Reset/i }).click();
      await saPage
        .getByRole("button", { name: /Xác nhận/i })
        .last()
        .click();
      const usersModal = saPage
        .getByRole("dialog")
        .filter({ has: saPage.locator("#tenant-users-modal-title") });
      await expect(usersModal.getByRole("status")).toContainText(
        /123456|Đã đặt lại/i
      );

      // Verify adding an extra teacher via modal form & locking teacher shows "Đã khóa" badge
      await usersModal.getByRole("button", { name: "Thêm giáo viên" }).click();
      await usersModal
        .locator("#modal-add-teacher-name")
        .fill("Cô Phụ Trách Mới");
      await usersModal
        .locator("#modal-add-teacher-phone")
        .fill("0988777666");
      await usersModal
        .getByRole("button", { name: "Tạo tài khoản giáo viên" })
        .click();
      await expect(usersModal.getByRole("status")).toContainText(
        "Cô Phụ Trách Mới"
      );
      await expect(usersModal).toContainText("0988777666");

      const addedTeacherRow = usersModal
        .locator("li")
        .filter({ hasText: "Cô Phụ Trách Mới" })
        .first();
      await addedTeacherRow.getByRole("button", { name: "Khóa", exact: true }).click();
      await addedTeacherRow.getByRole("button", { name: "Xác nhận", exact: true }).click();
      await expect(addedTeacherRow).toContainText("Đã khóa");
      await usersModal
        .getByRole("button", { name: "Đóng danh sách thành viên" })
        .click();
      await expect(tempArticle).toContainText("Cô Phụ Trách Mới");
      await expect(tempArticle).toContainText("Đã khóa");

      // Verify student logs in with reset password 123456 -> redirected to /change-password
      await loginTenantUserViaUi(studentPage, {
        tenantSlug: TEMP_TENANT_SLUG,
        phone: TEMP_STUDENT_PHONE,
        password: "123456",
        expectedUrl: /\/change-password/,
      });
      await expect(studentPage).toHaveURL(/\/change-password/);
    } finally {
      await saCtx.close();
      await studentCtx.close();
    }
  });
});
