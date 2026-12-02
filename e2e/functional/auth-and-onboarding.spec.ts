import { expect, test } from "@playwright/test";
import { EnrollmentStatus } from "@prisma/client";
import { SUPER_SESSION_COOKIE_NAME } from "@/modules/auth/cookies";
import {
  authenticateGoogleStudentContext,
  buildRosterExcelBuffer,
  clearQaRateLimits,
  getQaRuntime,
  loginSuperAdminViaUi,
  loginTenantUserViaUi,
  visitTenantEntry,
  withQaDb,
} from "../helpers/qa-client";

const TEMP_TENANT_SLUG = "loptoantest";
const TEMP_TEACHER_PHONE = "0988777666";
const REGISTER_STUDENT_RAW_PHONE = "84 912 345 678";
const REGISTER_STUDENT_NORMALIZED_PHONE = "0912345678";
const EXCEL_STUDENT_RAW_PHONE = "987654321";
const EXCEL_STUDENT_NORMALIZED_PHONE = "0987654321";
const EXCEL_PARENT_RAW_PHONE = "84 988 111 222";
const EXCEL_PARENT_NORMALIZED_PHONE = "0988111222";

test.describe("Spec 1: Auth, Multi-Tenant Admin & Student Onboarding Lifecycles", () => {
  async function cleanupSpecState(): Promise<void> {
    const runtime = getQaRuntime();
    await clearQaRateLimits(runtime.databaseUrl);
    await withQaDb(runtime.databaseUrl, async (db) => {
      await db.tenant.deleteMany({
        where: { slug: TEMP_TENANT_SLUG },
      });
      await db.user.deleteMany({
        where: {
          tenantId: runtime.seed.tenantA.id,
          phone: {
            in: [
              REGISTER_STUDENT_NORMALIZED_PHONE,
              EXCEL_STUDENT_NORMALIZED_PHONE,
            ],
          },
        },
      });
      await db.user.update({
        where: { id: runtime.seed.tenantA.students.googleStudent.userId },
        data: {
          passwordHash: null,
          mustChangePassword: false,
        },
      });
      await db.session.deleteMany({
        where: {
          userId: {
            in: [
              runtime.seed.tenantA.students.hs1.userId,
              runtime.seed.tenantA.students.googleStudent.userId,
              runtime.seed.tenantA.teacher.userId,
              runtime.seed.superAdmin.userId,
            ],
          },
        },
      });
    });
  }

  test.beforeAll(async () => {
    await cleanupSpecState();
  });

  test.beforeEach(async () => {
    await clearQaRateLimits(getQaRuntime().databaseUrl);
  });

  test.afterAll(async () => {
    await cleanupSpecState();
  });

  test("1. Super Admin lifecycle: login, create loptoantest, toggle isActive blocking login, reset teacher password", async ({
    browser,
  }) => {
    const runtime = getQaRuntime();
    const adminContext = await browser.newContext();
    const adminPage = await adminContext.newPage();

    try {
      await loginSuperAdminViaUi(
        adminPage,
        runtime.seed.superAdmin.phone,
        runtime.seed.superAdmin.password
      );
      await expect(adminPage).toHaveURL(/\/super-admin/);

      const adminCookies = await adminContext.cookies();
      const superSessionCookie = adminCookies.find(
        (cookie) => cookie.name === SUPER_SESSION_COOKIE_NAME
      );
      expect(superSessionCookie).toBeTruthy();
      expect(superSessionCookie?.httpOnly).toBe(true);

      await adminPage.locator("#create-name").fill("Lớp Toán Test QA");
      await adminPage
        .locator("#create-brand")
        .fill("Luyện Thi Toán Test — Cô Test");
      await adminPage.locator("#create-slug").fill(TEMP_TENANT_SLUG);
      await adminPage.locator("#create-teacher-name").fill("Cô Test QA");
      await adminPage
        .locator("#create-teacher-phone")
        .fill(TEMP_TEACHER_PHONE);
      await adminPage
        .locator("#create-teacher-password")
        .fill("TempTeacher@2026");

      await adminPage
        .getByRole("button", { name: "Tạo không gian giáo viên" })
        .click();

      const tenantCard = adminPage
        .locator("article")
        .filter({ hasText: TEMP_TENANT_SLUG })
        .first();
      await expect(tenantCard).toBeVisible();
      await expect(tenantCard).toContainText("Đang hoạt động");

      // Deactivate tenant and confirm both `/t/[slug]` and API login are blocked.
      await tenantCard.getByRole("button", { name: "Tạm ngưng" }).click();
      await expect(tenantCard).toContainText("Tạm ngưng");
      await expect(
        tenantCard.getByRole("button", { name: "Kích hoạt lại" })
      ).toBeVisible();

      const guestContext = await browser.newContext();
      const guestPage = await guestContext.newPage();
      try {
        await guestPage.goto(`/t/${TEMP_TENANT_SLUG}?next=/login`);
        await expect(guestPage).toHaveURL(/\/login\?error=tenant_unavailable/);
        await expect(
          guestPage.getByRole("alert").filter({
            hasText:
              "Không gian lớp học không tồn tại hoặc đang tạm ngưng hoạt động",
          })
        ).toBeVisible();

        const apiLoginBlocked = await guestContext.request.post(
          `${runtime.appUrl}/api/auth/login`,
          {
            headers: {
              Cookie: `wdh_tenant=${TEMP_TENANT_SLUG}`,
            },
            data: {
              phone: TEMP_TEACHER_PHONE,
              password: "TempTeacher@2026",
            },
          }
        );
        expect(apiLoginBlocked.status()).toBe(403);
        const blockedPayload = (await apiLoginBlocked.json()) as {
          code?: string;
        };
        expect(blockedPayload.code).toBe("TENANT_DISABLED");
      } finally {
        await guestContext.close();
      }

      // Reactivate tenant and reset teacher password to 123456.
      await tenantCard.getByRole("button", { name: "Kích hoạt lại" }).click();
      await expect(tenantCard).toContainText("Đang hoạt động");

      await tenantCard
        .getByRole("button", { name: "Reset MK (123456)" })
        .click();
      await tenantCard.getByRole("button", { name: "Xác nhận" }).click();
      await expect(tenantCard).toContainText("Cần đổi MK");

      // Teacher on temporary tenant can log in with 123456 and lands on `/change-password`.
      const tempTeacherContext = await browser.newContext();
      const tempTeacherPage = await tempTeacherContext.newPage();
      try {
        await loginTenantUserViaUi(tempTeacherPage, {
          tenantSlug: TEMP_TENANT_SLUG,
          phone: TEMP_TEACHER_PHONE,
          password: "123456",
          expectedUrl: /\/change-password/,
        });
        await expect(
          tempTeacherPage.locator("#current-password")
        ).toBeVisible();
      } finally {
        await tempTeacherContext.close();
      }
    } finally {
      await adminContext.close();
    }
  });

  test("2. Student registration normalizes parent phone & manual join approval works end-to-end", async ({
    browser,
  }) => {
    const runtime = getQaRuntime();
    const studentContext = await browser.newContext();
    const studentPage = await studentContext.newPage();
    const teacherContext = await browser.newContext();
    const teacherPage = await teacherContext.newPage();

    try {
      await visitTenantEntry(studentPage, runtime.seed.tenantA.slug, "/register");
      await expect(studentPage).toHaveURL(/\/register/);

      await studentPage
        .locator("#register-fullname")
        .fill("Học Sinh Đăng Ký Mới");
      await studentPage
        .locator("#register-phone")
        .fill(REGISTER_STUDENT_RAW_PHONE);
      await studentPage.locator("#register-grade").fill("12A5 - THPT Test");
      await studentPage
        .locator("#register-password")
        .fill("StudentPass@123");

      await Promise.all([
        studentPage.waitForURL(/\/student/),
        studentPage
          .getByRole("button", { name: "Đăng ký tài khoản" })
          .click(),
      ]);

      // Confirm DB normalized 84-prefixed phone into 10-digit 0xxxxxxxxx.
      const createdUser = await withQaDb(runtime.databaseUrl, async (db) => {
        return db.user.findUnique({
          where: {
            tenantId_phone: {
              tenantId: runtime.seed.tenantA.id,
              phone: REGISTER_STUDENT_NORMALIZED_PHONE,
            },
          },
          select: { id: true, phone: true },
        });
      });
      expect(createdUser?.phone).toBe(REGISTER_STUDENT_NORMALIZED_PHONE);

      // Join Ca 2 (autoApproveJoin = false) -> PENDING.
      await studentPage
        .locator("#joinCodeInput")
        .fill(runtime.seed.tenantA.classGroups.ca2.joinCode);
      await studentPage.getByRole("button", { name: "Tham gia lớp" }).click();
      await expect(studentPage.getByRole("status")).toContainText(
        "Đã gửi yêu cầu tham gia lớp"
      );
      await expect(studentPage.getByRole("status")).toContainText(
        "Vui lòng chờ giáo viên duyệt"
      );

      // Teacher approves on `/admin/courses/[courseId]`.
      await loginTenantUserViaUi(teacherPage, {
        tenantSlug: runtime.seed.tenantA.slug,
        phone: runtime.seed.tenantA.teacher.phone,
        password: runtime.seed.tenantA.teacher.password,
        expectedUrl: /\/admin/,
      });
      await teacherPage.goto(`/admin/courses/${runtime.seed.tenantA.course.id}`);
      await teacherPage.waitForLoadState("networkidle");

      await teacherPage
        .getByRole("tab", {
          name: new RegExp(runtime.seed.tenantA.classGroups.ca2.joinCode, "i"),
        })
        .click();

      const pendingRow = teacherPage
        .locator("tr")
        .filter({ hasText: "Học Sinh Đăng Ký Mới" });
      await expect(pendingRow).toContainText("Chờ duyệt");
      await pendingRow
        .getByRole("button", { name: "Duyệt", exact: true })
        .click();
      await expect(pendingRow).toContainText("Đang học");

      // Student reloads `/student` and now sees ACTIVE class card with "Vào học".
      await studentPage.reload({ waitUntil: "networkidle" });
      await expect(studentPage.locator("body")).toContainText(
        runtime.seed.tenantA.classGroups.ca2.name
      );
      await expect(
        studentPage.getByRole("link", { name: /Vào học/i }).first()
      ).toBeVisible();
    } finally {
      await studentContext.close();
      await teacherContext.close();
    }
  });

  test("3. Excel roster import handles missing leading 0, stores parentPhone & forces password change", async ({
    browser,
  }) => {
    const runtime = getQaRuntime();
    const teacherContext = await browser.newContext();
    const teacherPage = await teacherContext.newPage();
    const studentContext = await browser.newContext();
    const studentPage = await studentContext.newPage();

    try {
      const excelBuffer = await buildRosterExcelBuffer([
        {
          fullName: "Trần Học Sinh Excel",
          phone: EXCEL_STUDENT_RAW_PHONE,
          schoolGrade: "12A9 - THPT Chu Văn An",
          initialPassword: "",
          parentPhone: EXCEL_PARENT_RAW_PHONE,
        },
      ]);

      await loginTenantUserViaUi(teacherPage, {
        tenantSlug: runtime.seed.tenantA.slug,
        phone: runtime.seed.tenantA.teacher.phone,
        password: runtime.seed.tenantA.teacher.password,
        expectedUrl: /\/admin/,
      });

      await teacherPage.goto(`/admin/courses/${runtime.seed.tenantA.course.id}`);
      await teacherPage.waitForLoadState("networkidle");

      await teacherPage
        .getByRole("tab", {
          name: new RegExp(runtime.seed.tenantA.classGroups.ca2.joinCode, "i"),
        })
        .click();

      await teacherPage.getByRole("button", { name: "Nhập từ Excel" }).click();
      await teacherPage.locator("#excel-upload-input").setInputFiles({
        name: "danh-sach-ca2.xlsx",
        mimeType:
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        buffer: excelBuffer,
      });

      await teacherPage
        .locator("form")
        .filter({ has: teacherPage.locator("#excel-upload-input") })
        .getByRole("button", { name: "Nhập từ Excel" })
        .click();

      await expect(teacherPage.locator("body")).toContainText(
        "Tạo tài khoản mới: 1"
      );
      await expect(
        teacherPage.locator("tr").filter({ hasText: "Trần Học Sinh Excel" })
      ).toContainText(EXCEL_STUDENT_NORMALIZED_PHONE);

      const importedUser = await withQaDb(runtime.databaseUrl, async (db) => {
        return db.user.findUnique({
          where: {
            tenantId_phone: {
              tenantId: runtime.seed.tenantA.id,
              phone: EXCEL_STUDENT_NORMALIZED_PHONE,
            },
          },
          select: {
            phone: true,
            parentPhone: true,
            mustChangePassword: true,
            enrollments: {
              where: {
                classGroupId: runtime.seed.tenantA.classGroups.ca2.id,
              },
              select: { status: true },
            },
          },
        });
      });

      expect(importedUser?.phone).toBe(EXCEL_STUDENT_NORMALIZED_PHONE);
      expect(importedUser?.parentPhone).toBe(EXCEL_PARENT_NORMALIZED_PHONE);
      expect(importedUser?.mustChangePassword).toBe(true);
      expect(importedUser?.enrollments[0]?.status).toBe(EnrollmentStatus.ACTIVE);

      // Imported student logs in with default 123456 -> forced to /change-password.
      await loginTenantUserViaUi(studentPage, {
        tenantSlug: runtime.seed.tenantA.slug,
        phone: EXCEL_STUDENT_NORMALIZED_PHONE,
        password: "123456",
        expectedUrl: /\/change-password/,
      });

      // Attempting to bypass to `/student` still redirects back until password changed.
      await studentPage.goto("/student");
      await expect(studentPage).toHaveURL(/\/change-password/);

      await studentPage.locator("#current-password").fill("123456");
      await studentPage.locator("#new-password").fill("NewStudent@2026");
      await studentPage.locator("#confirm-password").fill("NewStudent@2026");
      await Promise.all([
        studentPage.waitForURL(/\/student/),
        studentPage
          .getByRole("button", { name: "Cập nhật mật khẩu" })
          .click(),
      ]);

      await expect(studentPage.locator("body")).toContainText(
        runtime.seed.tenantA.classGroups.ca2.name
      );
    } finally {
      await teacherContext.close();
      await studentContext.close();
    }
  });

  test("4. Passwordless Google OAuth student can set a new password without #current-password", async ({
    browser,
  }) => {
    const runtime = getQaRuntime();
    const googleContext = await browser.newContext();
    const page = await googleContext.newPage();

    try {
      await authenticateGoogleStudentContext(googleContext, runtime);

      await page.goto("/change-password");
      await page.waitForLoadState("networkidle");
      await expect(page).toHaveURL(/\/change-password/);

      await expect(page.locator("#current-password")).toHaveCount(0);
      await expect(page.locator("#new-password")).toBeVisible();
      await expect(page.locator("#confirm-password")).toBeVisible();

      await page.locator("#new-password").fill("GoogleCreated@2026");
      await page.locator("#confirm-password").fill("GoogleCreated@2026");
      await Promise.all([
        page.waitForURL(/\/student/),
        page.getByRole("button", { name: "Cập nhật mật khẩu" }).click(),
      ]);

      const updatedUser = await withQaDb(runtime.databaseUrl, async (db) => {
        return db.user.findUnique({
          where: { id: runtime.seed.tenantA.students.googleStudent.userId },
          select: { passwordHash: true, mustChangePassword: true },
        });
      });
      expect(updatedUser?.passwordHash).toBeTruthy();
      expect(updatedUser?.mustChangePassword).toBe(false);
    } finally {
      await googleContext.close();
    }
  });

  test("5. 2-device session cap revokes oldest student session across 3 contexts while keeping newer 2 active", async ({
    browser,
  }) => {
    const runtime = getQaRuntime();
    await withQaDb(runtime.databaseUrl, async (db) => {
      await db.session.deleteMany({
        where: { userId: runtime.seed.tenantA.students.hs1.userId },
      });
    });

    const ctx1 = await browser.newContext();
    const ctx2 = await browser.newContext();
    const ctx3 = await browser.newContext();

    try {
      const page1 = await ctx1.newPage();
      await loginTenantUserViaUi(page1, {
        tenantSlug: runtime.seed.tenantA.slug,
        phone: runtime.seed.tenantA.students.hs1.phone,
        password: runtime.seed.tenantA.students.hs1.password,
        expectedUrl: /\/student/,
      });

      // Small separation guarantees ctx1 has strictly oldest `lastActiveAt`.
      await page1.waitForTimeout(40);

      const page2 = await ctx2.newPage();
      await loginTenantUserViaUi(page2, {
        tenantSlug: runtime.seed.tenantA.slug,
        phone: runtime.seed.tenantA.students.hs1.phone,
        password: runtime.seed.tenantA.students.hs1.password,
        expectedUrl: /\/student/,
      });

      await page2.waitForTimeout(40);

      const page3 = await ctx3.newPage();
      await loginTenantUserViaUi(page3, {
        tenantSlug: runtime.seed.tenantA.slug,
        phone: runtime.seed.tenantA.students.hs1.phone,
        password: runtime.seed.tenantA.students.hs1.password,
        expectedUrl: /\/student/,
      });

      // Oldest context (ctx1) must be revoked and redirected to `/login`.
      await page1.reload({ waitUntil: "networkidle" });
      await expect(page1).toHaveURL(/\/login/);

      // Context 2 and Context 3 remain authenticated inside `/student`.
      await page2.reload({ waitUntil: "networkidle" });
      await expect(page2).toHaveURL(/\/student/);

      await page3.reload({ waitUntil: "networkidle" });
      await expect(page3).toHaveURL(/\/student/);
    } finally {
      await ctx1.close();
      await ctx2.close();
      await ctx3.close();
    }
  });
});
