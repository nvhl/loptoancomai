import { expect, test } from "@playwright/test";
import { EnrollmentStatus, UserRole } from "@prisma/client";
import {
  SUPER_SESSION_COOKIE_NAME,
  getTenantSessionCookieName,
} from "@/modules/auth/cookies";
import {
  authenticateGoogleStudentContext,
  authenticateOrphanGoogleStudentContext,
  buildRosterExcelBuffer,
  clearQaRateLimits,
  createSessionCookieForUser,
  createStudentWithPassword,
  getQaRuntime,
  loginSuperAdminViaUi,
  loginTenantUserViaUi,
  setTenantCookie,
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
const LINK_TARGET_PHONE = "0919111222";
const OPTIONAL_GRADE_PHONE = "0919888777";
const MUST_CHANGE_PW_PHONE = "0919333444";
const JOIN_CODE_REG_PHONE = "0919666555";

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
          OR: [
            {
              phone: {
                in: [
                  REGISTER_STUDENT_NORMALIZED_PHONE,
                  EXCEL_STUDENT_NORMALIZED_PHONE,
                  LINK_TARGET_PHONE,
                  OPTIONAL_GRADE_PHONE,
                  MUST_CHANGE_PW_PHONE,
                  JOIN_CODE_REG_PHONE,
                ],
              },
            },
            {
              googleId: {
                startsWith: "qa-orphan-google-",
              },
            },
          ],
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

      // Deactivate tenant (with confirmation dialog) and confirm both `/t/[slug]` and API login are blocked.
      await tenantCard.getByRole("button", { name: "Tạm ngưng" }).click();
      await adminPage
        .getByRole("dialog")
        .getByRole("button", { name: "Xác nhận tạm ngưng" })
        .click();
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
        .locator("tr:visible, article:visible")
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

  test("6. Google OAuth existing-phone linking (409 -> password link -> enrollment intact) and cancel deletes orphan user", async ({
    browser,
  }) => {
    const runtime = getQaRuntime();
    const tenantA = runtime.seed.tenantA;

    const existingStudent = await withQaDb(runtime.databaseUrl, async (db) => {
      return createStudentWithPassword(db, {
        tenantId: tenantA.id,
        phone: LINK_TARGET_PHONE,
        password: "LinkPass@2026",
        fullName: "Học Sinh Đã Nhập Sẵn",
        schoolGrade: "Lớp 12A4",
        classGroupId: tenantA.classGroups.ca1.id,
        enrollmentStatus: EnrollmentStatus.ACTIVE,
        mustChangePassword: false,
      });
    });

    const linkContext = await browser.newContext();
    const linkPage = await linkContext.newPage();

    try {
      const orphan = await authenticateOrphanGoogleStudentContext(
        linkContext,
        runtime,
        { fullName: "Google Chờ Liên Kết" }
      );

      await linkPage.goto("/complete-profile", { waitUntil: "networkidle" });
      await expect(linkPage).toHaveURL(/\/complete-profile/);

      await linkPage.locator("#profile-fullname").fill("Google Chờ Liên Kết");
      await linkPage.locator("#profile-phone").fill(existingStudent.phone);

      const [conflictRes] = await Promise.all([
        linkPage.waitForResponse(
          (res) =>
            res.url().includes("/api/auth/complete-profile") &&
            res.request().method() === "POST"
        ),
        linkPage.getByRole("button", { name: "Hoàn tất và vào học" }).click(),
      ]);
      expect(conflictRes.status()).toBe(409);

      await expect(linkPage.locator("body")).toContainText(
        "Số điện thoại này đã có tài khoản trong lớp học"
      );
      await expect(linkPage.locator("body")).toContainText("123456");
      await expect(
        linkPage.getByRole("button", { name: /Hủy & đăng nhập bằng SĐT/i })
      ).toHaveCount(1);

      // Wrong password triggers error alert; visibility toggle works on #link-password
      const linkPasswordInput = linkPage.locator("#link-password");
      await linkPasswordInput.fill("WrongPass@999");
      const showBtn = linkPage.getByRole("button", { name: "Hiện mật khẩu" });
      await showBtn.click();
      await expect(linkPasswordInput).toHaveAttribute("type", "text");
      await expect(linkPasswordInput).toHaveValue("WrongPass@999");
      await linkPage.getByRole("button", { name: "Ẩn mật khẩu" }).click();
      await expect(linkPasswordInput).toHaveAttribute("type", "password");

      await linkPage
        .getByRole("button", { name: "Xác nhận & liên kết tài khoản" })
        .click();
      await expect(linkPage.getByRole("alert")).toBeVisible();

      // Correct password links Google ID onto existing student and redirects to /student
      await linkPasswordInput.fill("LinkPass@2026");
      await Promise.all([
        linkPage.waitForURL(/\/student/),
        linkPage
          .getByRole("button", { name: "Xác nhận & liên kết tài khoản" })
          .click(),
      ]);
      await linkPage.waitForLoadState("networkidle");

      await expect(linkPage.locator("body")).toContainText(
        tenantA.classGroups.ca1.name
      );

      const dbState = await withQaDb(runtime.databaseUrl, async (db) => {
        const orphanAfter = await db.user.findUnique({
          where: { id: orphan.userId },
          select: { id: true },
        });
        const targetAfter = await db.user.findUnique({
          where: { id: existingStudent.userId },
          select: {
            googleId: true,
            enrollments: {
              where: { classGroupId: tenantA.classGroups.ca1.id },
              select: { status: true },
            },
          },
        });
        return { orphanAfter, targetAfter };
      });
      expect(dbState.orphanAfter).toBeNull();
      expect(dbState.targetAfter?.googleId).toBe(orphan.googleId);
      expect(dbState.targetAfter?.enrollments[0]?.status).toBe(
        EnrollmentStatus.ACTIVE
      );
    } finally {
      await linkContext.close();
    }

    // Cancel onboarding deletes orphan user and clears tenant session cookie
    const cancelContext = await browser.newContext();
    const cancelPage = await cancelContext.newPage();

    try {
      const secondOrphan = await authenticateOrphanGoogleStudentContext(
        cancelContext,
        runtime,
        { fullName: "Google Hủy Liên Kết" }
      );

      await cancelPage.goto("/complete-profile", { waitUntil: "networkidle" });
      await Promise.all([
        cancelPage.waitForURL(/\/login/),
        cancelPage
          .getByRole("button", { name: "Hủy & đăng nhập bằng SĐT" })
          .first()
          .click(),
      ]);

      const orphanExists = await withQaDb(runtime.databaseUrl, async (db) => {
        return db.user.findUnique({
          where: { id: secondOrphan.userId },
          select: { id: true },
        });
      });
      expect(orphanExists).toBeNull();

      const cookies = await cancelContext.cookies();
      const sessionCookie = cookies.find(
        (c) => c.name === getTenantSessionCookieName(tenantA.slug)
      );
      expect(sessionCookie?.value ?? "").toBe("");
    } finally {
      await cancelContext.close();
    }
  });

  test("7. CompleteProfileForm treats schoolGrade as optional and completes onboarding cleanly", async ({
    browser,
  }) => {
    const runtime = getQaRuntime();
    const ctx = await browser.newContext();
    const page = await ctx.newPage();

    try {
      const orphan = await authenticateOrphanGoogleStudentContext(ctx, runtime, {
        fullName: "Google Không Nhập Lớp",
      });

      await page.goto("/complete-profile", { waitUntil: "networkidle" });
      await expect(page).toHaveURL(/\/complete-profile/);

      const gradeInput = page.locator("#profile-grade");
      await expect(
        page.getByLabel(/Lớp \/ Trường.*không bắt buộc/i)
      ).toBeVisible();
      await expect(gradeInput).not.toHaveAttribute("required", "");

      await page.locator("#profile-fullname").fill("Google Không Nhập Lớp");
      await page.locator("#profile-phone").fill(OPTIONAL_GRADE_PHONE);
      await gradeInput.fill("");

      const [saveRes] = await Promise.all([
        page.waitForResponse(
          (res) =>
            res.url().includes("/api/auth/complete-profile") &&
            res.request().method() === "POST"
        ),
        page.getByRole("button", { name: "Hoàn tất và vào học" }).click(),
      ]);
      expect(saveRes.status()).toBe(200);
      await page.waitForURL(/\/student/);

      const savedUser = await withQaDb(runtime.databaseUrl, async (db) => {
        return db.user.findUnique({
          where: { id: orphan.userId },
          select: { phone: true, schoolGrade: true },
        });
      });
      expect(savedUser?.phone).toBe(OPTIONAL_GRADE_PHONE);
      expect(savedUser?.schoolGrade).toBeNull();
    } finally {
      await ctx.close();
    }
  });

  test("8. Auth ?next= deep-link preservation, unsafe/role-blocked ?next= rejection, forgot-password text & /change-password Back link", async ({
    browser,
  }) => {
    const runtime = getQaRuntime();
    const tenantA = runtime.seed.tenantA;
    const examDeepLink = `/student/exams/${tenantA.exams.gdpt2018.id}?classGroupId=${tenantA.classGroups.ca1.id}`;

    const deepLinkCtx = await browser.newContext();
    const deepLinkPage = await deepLinkCtx.newPage();

    try {
      await setTenantCookie(deepLinkCtx, runtime, tenantA.slug);
      await deepLinkPage.goto(examDeepLink, { waitUntil: "networkidle" });

      await expect(deepLinkPage).toHaveURL(/\/login\?next=/);
      expect(decodeURIComponent(deepLinkPage.url())).toContain(examDeepLink);

      // Forgot-password teacher-reset guidance text on tenant login
      await expect(deepLinkPage.locator("body")).toContainText(
        "Quên mật khẩu? Liên hệ giáo viên để được cấp lại mật khẩu mặc định."
      );

      await deepLinkPage.locator("#login-phone").fill(tenantA.students.hs1.phone);
      await deepLinkPage
        .locator("#login-password")
        .fill(tenantA.students.hs1.password);
      await Promise.all([
        deepLinkPage.waitForURL(
          new RegExp(`/student/exams/${tenantA.exams.gdpt2018.id}`)
        ),
        deepLinkPage
          .getByRole("button", { name: "Đăng nhập", exact: true })
          .click(),
      ]);
      expect(deepLinkPage.url()).toContain(
        `classGroupId=${tenantA.classGroups.ca1.id}`
      );

      // Voluntary /change-password?next=/student/tuition shows Back link
      await deepLinkPage.goto("/change-password?next=%2Fstudent%2Ftuition", {
        waitUntil: "networkidle",
      });
      const backLink = deepLinkPage.getByRole("link", { name: "Quay lại" });
      await expect(backLink).toBeVisible();
      await expect(backLink).toHaveAttribute("href", "/student/tuition");
      await Promise.all([
        deepLinkPage.waitForURL(/\/student\/tuition/),
        backLink.click(),
      ]);
    } finally {
      await deepLinkCtx.close();
    }

    // Forced mustChangePassword: true user does NOT see Back link on /change-password
    const forcedUser = await withQaDb(runtime.databaseUrl, async (db) => {
      return createStudentWithPassword(db, {
        tenantId: tenantA.id,
        phone: MUST_CHANGE_PW_PHONE,
        password: "123456",
        fullName: "Học Sinh Bắt Buộc Đổi MK",
        mustChangePassword: true,
      });
    });
    const forcedCtx = await browser.newContext();
    const forcedPage = await forcedCtx.newPage();
    try {
      await createSessionCookieForUser(forcedCtx, runtime, {
        userId: forcedUser.userId,
        tenantId: tenantA.id,
        tenantSlug: tenantA.slug,
        role: UserRole.STUDENT,
      });
      await forcedPage.goto("/change-password?next=%2Fstudent%2Ftuition", {
        waitUntil: "networkidle",
      });
      await expect(
        forcedPage.getByRole("link", { name: "Quay lại" })
      ).toHaveCount(0);
    } finally {
      await forcedCtx.close();
    }

    // Unsafe external //evil.com and student-disallowed /admin ?next= fall back to /student
    for (const unsafeNext of ["//evil.com", "/admin"]) {
      const ctx = await browser.newContext();
      const page = await ctx.newPage();
      try {
        await setTenantCookie(ctx, runtime, tenantA.slug);
        await page.goto(`/login?next=${encodeURIComponent(unsafeNext)}`, {
          waitUntil: "networkidle",
        });
        await page.locator("#login-phone").fill(tenantA.students.hs1.phone);
        await page.locator("#login-password").fill(tenantA.students.hs1.password);
        await Promise.all([
          page.waitForURL(/\/student$/),
          page.getByRole("button", { name: "Đăng nhập", exact: true }).click(),
        ]);
      } finally {
        await ctx.close();
      }
    }
  });

  test("9. ?joinCode= propagates from /register -> /student?joinCode= -> pre-filled JoinClassForm", async ({
    browser,
  }) => {
    const runtime = getQaRuntime();
    const tenantA = runtime.seed.tenantA;
    const targetCode = tenantA.classGroups.ca2.joinCode;

    const ctx = await browser.newContext();
    const page = await ctx.newPage();

    try {
      await setTenantCookie(ctx, runtime, tenantA.slug);
      await page.goto(`/register?joinCode=${targetCode}`, {
        waitUntil: "networkidle",
      });

      await expect(page.locator("body")).toContainText(
        `Mã lớp đã chọn: ${targetCode}`
      );
      await expect(page.locator("body")).toContainText(
        "Sẽ tự động điền sẵn sau khi tạo tài khoản."
      );

      await page.locator("#register-fullname").fill("Học Sinh Qua Link Lớp");
      await page.locator("#register-phone").fill(JOIN_CODE_REG_PHONE);
      await page.locator("#register-password").fill("JoinCode@2026");

      await Promise.all([
        page.waitForURL(new RegExp(`/student\\?joinCode=${targetCode}`)),
        page.getByRole("button", { name: "Đăng ký tài khoản" }).click(),
      ]);
      await page.waitForLoadState("networkidle");

      const joinInput = page.locator("#joinCodeInput");
      await expect(joinInput).toHaveValue(targetCode);
      await expect(page.locator("body")).toContainText(
        `Mã lớp ${targetCode} đã được điền sẵn`
      );

      await page.getByRole("button", { name: "Tham gia lớp" }).click();
      await expect(page.getByRole("status")).toContainText(
        "Đã gửi yêu cầu tham gia lớp"
      );
      expect(page.url()).not.toContain("joinCode=");
    } finally {
      await ctx.close();
    }
  });

  test("10. Super-Admin link clutter removed from / & /login while /login?mode=super-admin works, and PasswordInput toggles across auth forms", async ({
    browser,
  }) => {
    const runtime = getQaRuntime();
    const tenantA = runtime.seed.tenantA;

    const guestCtx = await browser.newContext();
    const guestPage = await guestCtx.newPage();

    try {
      // Unauthenticated root `/` and `/login` (no tenant) must NOT advertise Super Admin login
      await guestPage.goto("/", { waitUntil: "networkidle" });
      await expect(
        guestPage.getByText("Đăng nhập Super Admin")
      ).toHaveCount(0);
      await expect(
        guestPage.locator('a[href*="super-admin"]')
      ).toHaveCount(0);

      await guestPage.goto("/login", { waitUntil: "networkidle" });
      await expect(
        guestPage.getByText("Đăng nhập Super Admin")
      ).toHaveCount(0);
      await expect(
        guestPage.locator('a[href*="super-admin"]')
      ).toHaveCount(0);

      // Direct `/login?mode=super-admin` still works
      await loginSuperAdminViaUi(
        guestPage,
        runtime.seed.superAdmin.phone,
        runtime.seed.superAdmin.password
      );
      await expect(guestPage).toHaveURL(/\/super-admin/);
    } finally {
      await guestCtx.close();
    }

    // PasswordInput visibility toggles on /login, /register, and /change-password
    const authCtx = await browser.newContext();
    const authPage = await authCtx.newPage();

    try {
      await setTenantCookie(authCtx, runtime, tenantA.slug);

      // /login
      await authPage.goto("/login", { waitUntil: "networkidle" });
      const loginPw = authPage.locator("#login-password");
      await loginPw.fill("TypedLogin@123");
      const loginToggle = authPage.getByRole("button", {
        name: "Hiện mật khẩu",
      });
      await expect(loginToggle).toHaveAttribute("aria-pressed", "false");
      await loginToggle.click();
      await expect(loginPw).toHaveAttribute("type", "text");
      await expect(loginPw).toHaveValue("TypedLogin@123");
      const loginHideToggle = authPage.getByRole("button", {
        name: "Ẩn mật khẩu",
      });
      await expect(loginHideToggle).toHaveAttribute("aria-pressed", "true");
      await loginHideToggle.click();
      await expect(loginPw).toHaveAttribute("type", "password");

      // /register
      await authPage.goto("/register", { waitUntil: "networkidle" });
      const registerPw = authPage.locator("#register-password");
      await registerPw.fill("TypedReg@123");
      await authPage.getByRole("button", { name: "Hiện mật khẩu" }).click();
      await expect(registerPw).toHaveAttribute("type", "text");
      await expect(registerPw).toHaveValue("TypedReg@123");
      await authPage.getByRole("button", { name: "Ẩn mật khẩu" }).click();
      await expect(registerPw).toHaveAttribute("type", "password");

      // /change-password (3 password fields)
      await createSessionCookieForUser(authCtx, runtime, {
        userId: tenantA.students.hs1.userId,
        tenantId: tenantA.id,
        tenantSlug: tenantA.slug,
        role: UserRole.STUDENT,
      });
      await authPage.goto("/change-password", { waitUntil: "networkidle" });

      const changeIds = [
        "#current-password",
        "#new-password",
        "#confirm-password",
      ];
      for (const selector of changeIds) {
        const input = authPage.locator(selector);
        const wrapper = input.locator("..");
        await input.fill(`Pw${selector}@1`);
        const showButton = wrapper.getByRole("button", {
          name: "Hiện mật khẩu",
        });
        await expect(showButton).toHaveAttribute("aria-pressed", "false");
        await showButton.click();
        await expect(input).toHaveAttribute("type", "text");
        await expect(input).toHaveValue(`Pw${selector}@1`);
        const hideButton = wrapper.getByRole("button", {
          name: "Ẩn mật khẩu",
        });
        await expect(hideButton).toHaveAttribute("aria-pressed", "true");
        await hideButton.click();
        await expect(input).toHaveAttribute("type", "password");
      }
    } finally {
      await authCtx.close();
    }
  });
});
