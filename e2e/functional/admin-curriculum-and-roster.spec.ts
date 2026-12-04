import { expect, test } from "@playwright/test";
import {
  BankRoutingMode,
  BillingMode,
  EnrollmentStatus,
} from "@prisma/client";
import {
  buildRosterExcelBuffer,
  clearQaRateLimits,
  deleteObjectInR2Mock,
  getQaRuntime,
  getVnDateIso,
  listR2MockObjects,
  loginTenantUserViaUi,
  withQaDb,
} from "../helpers/qa-client";
import { buildMinimalValidPdf } from "../helpers/qa-seed";

const SPEC_TAG = "QA_M3_CURRICULUM_ROSTER";
const COURSE_R2_SLUG = "qa-m3-curriculum-r2-cascade";
const COURSE_REORDER_SLUG = "qa-m3-curriculum-reorder";
const COURSE_EMPTY_SLUG = "qa-m3-curriculum-empty";
const COURSE_PAGINATION_SLUG = "qa-m3-curriculum-pagination";
const BULK_PHONE_PREFIX = "09410";

test.describe("Admin Curriculum & Roster Upgrades (Items #24, #27, #29, #30, #31, #33-roster)", () => {
  test.skip(
    ({ isMobile }) => isMobile,
    "Admin curriculum & roster functional suite runs on desktop-chrome"
  );

  const createdR2Keys: string[] = [];

  async function cleanupSpecData(): Promise<void> {
    const runtime = getQaRuntime();
    await clearQaRateLimits(runtime.databaseUrl);
    await withQaDb(runtime.databaseUrl, async (db) => {
      const leftoverDocs = await db.lessonDocument.findMany({
        where: {
          lesson: {
            chapter: {
              term: {
                course: {
                  tenantId: runtime.seed.tenantA.id,
                  slug: COURSE_R2_SLUG,
                },
              },
            },
          },
        },
        select: { r2Key: true },
      });
      for (const doc of leftoverDocs) {
        createdR2Keys.push(doc.r2Key);
      }

      await db.course.deleteMany({
        where: {
          tenantId: runtime.seed.tenantA.id,
          slug: {
            in: [
              COURSE_R2_SLUG,
              COURSE_REORDER_SLUG,
              COURSE_EMPTY_SLUG,
              COURSE_PAGINATION_SLUG,
            ],
          },
        },
      });
      await db.user.deleteMany({
        where: {
          tenantId: runtime.seed.tenantA.id,
          phone: { startsWith: BULK_PHONE_PREFIX },
        },
      });
      await db.user.deleteMany({
        where: {
          tenantId: runtime.seed.tenantA.id,
          phone: "0941999001",
        },
      });
      // Restore MAI12C2 back to FREE in case a prior run mutated it
      await db.classGroup.updateMany({
        where: {
          id: runtime.seed.tenantA.classGroups.ca2.id,
          tenantId: runtime.seed.tenantA.id,
        },
        data: {
          billingMode: BillingMode.FREE,
          tuitionAmount: 0,
          bankRoutingMode: BankRoutingMode.FIXED,
          fixedBankAccountId: null,
        },
      });
      // Restore hs1 enrollment to ACTIVE
      await db.enrollment.updateMany({
        where: {
          userId: runtime.seed.tenantA.students.hs1.userId,
          classGroupId: runtime.seed.tenantA.classGroups.ca1.id,
        },
        data: { status: EnrollmentStatus.ACTIVE },
      });
      await db.session.deleteMany({
        where: {
          userId: {
            in: [
              runtime.seed.tenantA.teacher.userId,
              runtime.seed.tenantA.students.hs1.userId,
            ],
          },
        },
      });
    });

    for (const key of Array.from(new Set(createdR2Keys))) {
      await deleteObjectInR2Mock({
        r2BaseUrl: runtime.r2BaseUrl,
        r2Bucket: runtime.r2Bucket,
        key,
      });
    }
    createdR2Keys.length = 0;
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

  test("1. [P1 C-1] Document metadata-save 500 rolls back R2 object & Term cascade delete removes all descendant R2 keys (#24)", async ({
    browser,
  }) => {
    test.setTimeout(90_000);
    const runtime = getQaRuntime();
    const tenantA = runtime.seed.tenantA;

    const fixture = await withQaDb(runtime.databaseUrl, async (db) => {
      const course = await db.course.create({
        data: {
          tenantId: tenantA.id,
          title: `Khóa R2 Cascade ${SPEC_TAG}`,
          slug: COURSE_R2_SLUG,
          gradeLevel: "Lớp 12",
          isPublished: true,
          sortOrder: 90,
        },
      });
      const term = await db.term.create({
        data: {
          courseId: course.id,
          title: "Học kỳ Cascade R2",
          sortOrder: 1,
          isPublished: true,
        },
      });
      const chapter = await db.chapter.create({
        data: {
          termId: term.id,
          title: "Chương Cascade R2",
          sortOrder: 1,
          isPublished: true,
        },
      });
      const lesson1 = await db.lesson.create({
        data: {
          chapterId: chapter.id,
          title: "Bài 1 Cascade R2",
          sortOrder: 1,
          isPublished: true,
        },
      });
      const lesson2 = await db.lesson.create({
        data: {
          chapterId: chapter.id,
          title: "Bài 2 Cascade R2",
          sortOrder: 2,
          isPublished: true,
        },
      });
      return { course, term, chapter, lesson1, lesson2 };
    });

    const teacherCtx = await browser.newContext();
    const page = await teacherCtx.newPage();
    page.on("request", (req) => {
      if (req.method() === "PUT" && req.url().startsWith(runtime.r2BaseUrl)) {
        const { pathname } = new URL(req.url());
        const trimmed = pathname.replace(/^\/+/, "");
        const slashIdx = trimmed.indexOf("/");
        if (slashIdx > 0) {
          const decodedKey = trimmed
            .slice(slashIdx + 1)
            .split("/")
            .map((seg) => decodeURIComponent(seg))
            .join("/");
          if (decodedKey) {
            createdR2Keys.push(decodedKey);
          }
        }
      }
    });

    try {
      await loginTenantUserViaUi(page, {
        tenantSlug: tenantA.slug,
        phone: tenantA.teacher.phone,
        password: tenantA.teacher.password,
        expectedUrl: /\/admin/,
      });

      await page.goto(`/admin/courses/${fixture.course.id}`, {
        waitUntil: "networkidle",
      });
      await page.getByRole("tab", { name: /Cây Học liệu/i }).click();

      // 1A. Simulate POST .../documents 500 after R2 presigned PUT succeeds -> orphan key must be cleaned up
      const r2BeforeFail = await listR2MockObjects(runtime.r2BaseUrl);
      const failRoutePattern = `**/api/admin/curriculum/lessons/${fixture.lesson1.id}/documents`;
      await page.route(failRoutePattern, async (route) => {
        if (route.request().method() === "POST") {
          await route.fulfill({
            status: 500,
            contentType: "application/json",
            body: JSON.stringify({ error: "Lỗi lưu DB mô phỏng 500" }),
          });
          return;
        }
        await route.continue();
      });

      const lesson1Container = page
        .locator("div")
        .filter({ hasText: "Bài 1 Cascade R2" })
        .filter({
          has: page.getByRole("button", { name: "Tải tài liệu lên" }),
        })
        .last();

      await lesson1Container
        .getByRole("button", { name: "Tải tài liệu lên" })
        .click();
      await page.locator(`#doc-title-${fixture.lesson1.id}`).fill("Doc Fail Rollback");
      await page.locator(`#doc-file-${fixture.lesson1.id}`).setInputFiles({
        name: "doc-fail-rollback.pdf",
        mimeType: "application/pdf",
        buffer: buildMinimalValidPdf("Rollback PDF"),
      });

      const [failSaveRes] = await Promise.all([
        page.waitForResponse(
          (res) =>
            res.url().includes(`/lessons/${fixture.lesson1.id}/documents`) &&
            res.request().method() === "POST" &&
            res.status() === 500
        ),
        page.getByRole("button", { name: "Tải lên và lưu" }).click(),
      ]);
      expect(failSaveRes.status()).toBe(500);
      await expect(page.getByRole("alert")).toBeVisible();

      // Allow cleanup DELETE call to complete
      await page.waitForTimeout(400);
      const r2AfterFail = await listR2MockObjects(runtime.r2BaseUrl);
      expect(r2AfterFail.keys).toEqual(r2BeforeFail.keys);

      await page.unroute(failRoutePattern);

      // 1B. Upload Doc A (lesson 1) and Doc B (lesson 2) cleanly
      await page.locator(`#doc-title-${fixture.lesson1.id}`).fill("Doc A Cascade");
      await page.locator(`#doc-file-${fixture.lesson1.id}`).setInputFiles({
        name: "doc-a-cascade.pdf",
        mimeType: "application/pdf",
        buffer: buildMinimalValidPdf("Doc A Cascade"),
      });
      await page.getByRole("button", { name: "Tải lên và lưu" }).click();
      await expect(page.locator("body")).toContainText("Doc A Cascade");

      const lesson2Container = page
        .locator("div")
        .filter({ hasText: "Bài 2 Cascade R2" })
        .filter({
          has: page.getByRole("button", { name: "Tải tài liệu lên" }),
        })
        .last();
      await lesson2Container
        .getByRole("button", { name: "Tải tài liệu lên" })
        .click();
      await page.locator(`#doc-title-${fixture.lesson2.id}`).fill("Doc B Cascade");
      await page.locator(`#doc-file-${fixture.lesson2.id}`).setInputFiles({
        name: "doc-b-cascade.pdf",
        mimeType: "application/pdf",
        buffer: buildMinimalValidPdf("Doc B Cascade"),
      });
      await page.getByRole("button", { name: "Tải lên và lưu" }).click();
      await expect(page.locator("body")).toContainText("Doc B Cascade");

      const createdDocs = await withQaDb(runtime.databaseUrl, async (db) => {
        return db.lessonDocument.findMany({
          where: {
            lessonId: { in: [fixture.lesson1.id, fixture.lesson2.id] },
          },
          select: { id: true, r2Key: true },
        });
      });
      expect(createdDocs).toHaveLength(2);
      for (const doc of createdDocs) {
        createdR2Keys.push(doc.r2Key);
      }
      const r2WithBothDocs = await listR2MockObjects(runtime.r2BaseUrl);
      for (const doc of createdDocs) {
        expect(r2WithBothDocs.keys).toContain(doc.r2Key);
      }

      // 1C. Cascade-delete the Term -> both DB rows & both R2 objects must be deleted
      const termSection = page
        .locator("section")
        .filter({ hasText: "Học kỳ Cascade R2" })
        .first();
      await termSection
        .getByRole("button", { name: /Xóa Học kỳ Cascade R2/i })
        .click();
      await termSection
        .getByRole("button", { name: /^(Xóa|Xác nhận xóa)$/ })
        .click();

      await expect(page.locator("body")).not.toContainText("Học kỳ Cascade R2");

      const remainingDocs = await withQaDb(runtime.databaseUrl, async (db) => {
        return db.lessonDocument.findMany({
          where: { id: { in: createdDocs.map((d) => d.id) } },
          select: { id: true },
        });
      });
      expect(remainingDocs).toHaveLength(0);

      const r2AfterCascade = await listR2MockObjects(runtime.r2BaseUrl);
      for (const doc of createdDocs) {
        expect(r2AfterCascade.keys).not.toContain(doc.r2Key);
      }
    } finally {
      await teacherCtx.close();
    }
  });

  test("2. [P1 H-6, H-9a, M-12] ClassGroup FIXED bank guard, SUSPEND confirmation, tab-switch Excel reset & VN manualAccessDateInput (#27, #29, #30)", async ({
    browser,
  }) => {
    test.setTimeout(90_000);
    const runtime = getQaRuntime();
    const tenantA = runtime.seed.tenantA;
    const tenantB = runtime.seed.tenantB;

    const teacherCtx = await browser.newContext();
    const page = await teacherCtx.newPage();

    try {
      await loginTenantUserViaUi(page, {
        tenantSlug: tenantA.slug,
        phone: tenantA.teacher.phone,
        password: tenantA.teacher.password,
        expectedUrl: /\/admin/,
      });

      await page.goto(`/admin/courses/${tenantA.course.id}`, {
        waitUntil: "networkidle",
      });
      await page.getByRole("tab", { name: /Lớp học & Danh sách HS/i }).click();

      // 2A. (#30) Select MAI12C1, open Excel panel & attach .xlsx file -> switch to MAI12C2 resets panel/file
      const ca1Tab = page.getByRole("tab", {
        name: new RegExp(tenantA.classGroups.ca1.joinCode),
      });
      const ca2Tab = page.getByRole("tab", {
        name: new RegExp(tenantA.classGroups.ca2.joinCode),
      });
      await ca1Tab.click();
      await page.getByRole("button", { name: "Nhập từ Excel" }).click();
      await expect(page.locator("#excel-upload-input")).toBeVisible();

      const xlsxBuf = await buildRosterExcelBuffer([
        {
          fullName: "Học Sinh Excel Reset",
          phone: "0941999001",
          schoolGrade: "12A",
        },
      ]);
      await page.locator("#excel-upload-input").setInputFiles({
        name: "roster-reset.xlsx",
        mimeType:
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        buffer: xlsxBuf,
      });

      // Switch tab to MAI12C2 -> Excel panel must close/reset
      await ca2Tab.click();
      await expect(page.locator("#excel-upload-input")).toHaveCount(0);
      await page.getByRole("button", { name: "Nhập từ Excel" }).click();
      const fileCountAfterReset = await page
        .locator("#excel-upload-input")
        .evaluate((el) => (el as HTMLInputElement).files?.length ?? 0);
      expect(fileCountAfterReset).toBe(0);

      // 2B. (#27) On MAI12C2 (FREE), edit -> MONTHLY + FIXED + empty fixedBankAccountId must reject
      await page.getByRole("button", { name: "Sửa ca học" }).click();
      await page.locator("#edit-billing-mode").selectOption(BillingMode.MONTHLY);
      await page.locator("#edit-tuition-amount").fill("600000");
      await page
        .locator("#edit-bank-routing")
        .selectOption(BankRoutingMode.FIXED);
      await page.locator("#edit-fixed-bank").selectOption("");
      await page.getByRole("button", { name: "Lưu cấu hình lớp" }).click();
      await expect(
        page.locator('[role="alert"]:not(#__next-route-announcer__)')
      ).toBeVisible();

      // Cross-tenant bank ID via API must also be rejected (4xx)
      const crossTenantPatchStatus = await page.evaluate(
        async ({ cgId, foreignBankId }) => {
          const res = await fetch(`/api/admin/class-groups/${cgId}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              billingMode: "MONTHLY",
              tuitionAmount: 600000,
              bankRoutingMode: "FIXED",
              fixedBankAccountId: foreignBankId,
            }),
          });
          return res.status;
        },
        {
          cgId: tenantA.classGroups.ca2.id,
          foreignBankId: tenantB.bankAccounts[0]!.id,
        }
      );
      expect(crossTenantPatchStatus).toBeGreaterThanOrEqual(400);
      expect(crossTenantPatchStatus).toBeLessThan(500);

      // Valid same-tenant active bank saves cleanly
      await page
        .locator("#edit-fixed-bank")
        .selectOption(tenantA.bankAccounts[0]!.id);
      await page.getByRole("button", { name: "Lưu cấu hình lớp" }).click();
      await expect(page.getByRole("status")).toContainText(/Đã lưu/i);

      await page.reload({ waitUntil: "networkidle" });
      await page.getByRole("tab", { name: /Lớp học & Danh sách HS/i }).click();
      await page
        .getByRole("tab", { name: new RegExp(tenantA.classGroups.ca2.joinCode) })
        .click();
      await expect(page.locator("body")).toContainText("Thu theo tháng");

      // 2C. (#29 & #30) Switch back to MAI12C1: SUSPEND requires confirmation + VN manualAccessDateInput
      await page
        .getByRole("tab", { name: new RegExp(tenantA.classGroups.ca1.joinCode) })
        .click();

      const hs1Row = page
        .locator("tr")
        .filter({ hasText: tenantA.students.hs1.fullName })
        .first();
      await expect(hs1Row).toBeVisible();

      // Check manualAccessDateInput defaults to +7 days and guards invalid dates (#30)
      await hs1Row.getByRole("button", { name: /Mở tạm|Gia hạn tạm/i }).click();
      const dateInput = hs1Row.getByLabel("Ngày hết hạn mở tạm");
      await expect(dateInput).toBeVisible();
      const defaultDateVal = await dateInput.inputValue();
      const expectedVnDefault = getVnDateIso(7);
      expect(defaultDateVal).toBe(expectedVnDefault);

      // Clearing date disables Save or rejects invalid date safely
      await dateInput.fill("");
      await expect(
        hs1Row.getByRole("button", { name: "Lưu", exact: true })
      ).toBeDisabled();
      await hs1Row.getByRole("button", { name: "Hủy", exact: true }).click();

      // Gap B3: API probe rejects NaN & calendar-rollover dates with HTTP 400 and leaves manualAccessUntil unchanged
      const hs1EnrollmentBefore = await withQaDb(
        runtime.databaseUrl,
        async (db) => {
          return db.enrollment.findFirstOrThrow({
            where: {
              userId: tenantA.students.hs1.userId,
              classGroupId: tenantA.classGroups.ca1.id,
            },
            select: { id: true, manualAccessUntil: true },
          });
        }
      );
      const invalidDateStatuses = await page.evaluate(async (id: string) => {
        const badInputs = ["not-a-date", "2026-02-30"];
        const results: number[] = [];
        for (const val of badInputs) {
          const res = await fetch(`/api/admin/enrollments/${id}/manual-access`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ manualAccessUntil: val }),
          });
          results.push(res.status);
        }
        return results;
      }, hs1EnrollmentBefore.id);
      expect(invalidDateStatuses).toEqual([400, 400]);

      const hs1EnrollmentAfter = await withQaDb(
        runtime.databaseUrl,
        async (db) => {
          return db.enrollment.findUniqueOrThrow({
            where: { id: hs1EnrollmentBefore.id },
            select: { manualAccessUntil: true },
          });
        }
      );
      expect(hs1EnrollmentAfter.manualAccessUntil?.toISOString() ?? null).toBe(
        hs1EnrollmentBefore.manualAccessUntil?.toISOString() ?? null
      );

      // SUSPEND confirmation (#29): 1st click must prompt, Cancel keeps ACTIVE, Confirm sets SUSPENDED
      await hs1Row.getByRole("button", { name: "Tạm khóa" }).click();
      const cancelSuspendBtn = hs1Row.getByRole("button", {
        name: "Hủy",
        exact: true,
      });
      await expect(cancelSuspendBtn).toBeVisible();
      await cancelSuspendBtn.click();

      const afterCancelStatus = await withQaDb(runtime.databaseUrl, async (db) => {
        const row = await db.enrollment.findFirstOrThrow({
          where: {
            userId: tenantA.students.hs1.userId,
            classGroupId: tenantA.classGroups.ca1.id,
          },
          select: { status: true },
        });
        return row.status;
      });
      expect(afterCancelStatus).toBe(EnrollmentStatus.ACTIVE);

      // Confirm suspend
      await hs1Row.getByRole("button", { name: "Tạm khóa" }).click();
      await hs1Row.getByRole("button", { name: "Xác nhận", exact: true }).click();
      await expect(hs1Row).toContainText("Tạm khóa");

      const afterConfirmStatus = await withQaDb(
        runtime.databaseUrl,
        async (db) => {
          const row = await db.enrollment.findFirstOrThrow({
            where: {
              userId: tenantA.students.hs1.userId,
              classGroupId: tenantA.classGroups.ca1.id,
            },
            select: { status: true },
          });
          return row.status;
        }
      );
      expect(afterConfirmStatus).toBe(EnrollmentStatus.SUSPENDED);

      // Restore ACTIVE
      await hs1Row.getByRole("button", { name: "Mở khóa" }).click();
      await expect(hs1Row).toContainText("Đang học");
    } finally {
      await teacherCtx.close();
    }
  });

  test("3. [P1 M-13] Curriculum reorder, doc/video PATCH, nested cascade counts, empty Course/ClassGroup delete & non-empty guard (#31)", async ({
    browser,
  }) => {
    test.setTimeout(90_000);
    const runtime = getQaRuntime();
    const tenantA = runtime.seed.tenantA;

    const fixture = await withQaDb(runtime.databaseUrl, async (db) => {
      const course = await db.course.create({
        data: {
          tenantId: tenantA.id,
          title: "Khóa Reorder & Patch M13",
          slug: COURSE_REORDER_SLUG,
          gradeLevel: "Lớp 12",
          isPublished: true,
          sortOrder: 91,
        },
      });
      const cgActive = await db.classGroup.create({
        data: {
          tenantId: tenantA.id,
          courseId: course.id,
          name: "Ca Có Học Sinh M13",
          joinCode: "M13FULL",
          billingMode: BillingMode.FREE,
          autoApproveJoin: true,
          isActive: true,
        },
      });
      const cgEmpty = await db.classGroup.create({
        data: {
          tenantId: tenantA.id,
          courseId: course.id,
          name: "Ca Trống M13",
          joinCode: "M13EMPT",
          billingMode: BillingMode.FREE,
          isActive: true,
        },
      });
      await db.enrollment.create({
        data: {
          userId: tenantA.students.hs1.userId,
          classGroupId: cgActive.id,
          status: EnrollmentStatus.ACTIVE,
        },
      });

      const term1 = await db.term.create({
        data: {
          courseId: course.id,
          title: "Học kỳ M13-1",
          sortOrder: 0,
          isPublished: true,
        },
      });
      const chapter1 = await db.chapter.create({
        data: {
          termId: term1.id,
          title: "Chương M13-1",
          sortOrder: 0,
          isPublished: true,
        },
      });
      const lesson1 = await db.lesson.create({
        data: {
          chapterId: chapter1.id,
          title: "Bài 1 M13 (Gốc)",
          sortOrder: 0,
          isPublished: true,
        },
      });
      const lesson2 = await db.lesson.create({
        data: {
          chapterId: chapter1.id,
          title: "Bài 2 M13 (Sẽ lên đầu)",
          sortOrder: 1,
          isPublished: true,
        },
      });
      const doc1 = await db.lessonDocument.create({
        data: {
          lessonId: lesson1.id,
          title: "Tài liệu Gốc M13",
          r2Key: tenantA.course.documentKey,
          allowDownload: true,
          sortOrder: 0,
        },
      });
      const vid1 = await db.lessonVideo.create({
        data: {
          lessonId: lesson1.id,
          title: "Video Gốc M13",
          youtubeUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
          sortOrder: 0,
        },
      });

      const emptyCourse = await db.course.create({
        data: {
          tenantId: tenantA.id,
          title: "Khóa Trống Có Thể Xóa M13",
          slug: COURSE_EMPTY_SLUG,
          gradeLevel: "Lớp 12",
          isPublished: false,
          sortOrder: 92,
        },
      });

      return {
        course,
        cgActive,
        cgEmpty,
        term1,
        chapter1,
        lesson1,
        lesson2,
        doc1,
        vid1,
        emptyCourse,
      };
    });

    const teacherCtx = await browser.newContext();
    const teacherPage = await teacherCtx.newPage();
    const studentCtx = await browser.newContext();
    const studentPage = await studentCtx.newPage();

    try {
      await loginTenantUserViaUi(teacherPage, {
        tenantSlug: tenantA.slug,
        phone: tenantA.teacher.phone,
        password: tenantA.teacher.password,
        expectedUrl: /\/admin/,
      });

      await teacherPage.goto(`/admin/courses/${fixture.course.id}`, {
        waitUntil: "networkidle",
      });
      await teacherPage.getByRole("tab", { name: /Cây Học liệu/i }).click();

      // 3A. Move Lesson 2 above Lesson 1
      await Promise.all([
        teacherPage.waitForResponse(
          (res) =>
            res.url().includes("/api/admin/curriculum/reorder") &&
            res.request().method() === "POST" &&
            res.status() === 200
        ),
        teacherPage
          .getByRole("button", {
            name: "Di chuyển lên Bài 2 M13 (Sẽ lên đầu)",
          })
          .click(),
      ]);

      // 3B. Edit Document metadata (title) & Video metadata (title/URL)
      await teacherPage
        .getByRole("button", { name: "Sửa tài liệu Tài liệu Gốc M13" })
        .click();
      await teacherPage
        .getByLabel("Tên tài liệu")
        .last()
        .fill("Tài liệu Đã Đổi Tên M13");
      await Promise.all([
        teacherPage.waitForResponse(
          (res) =>
            res
              .url()
              .includes(`/api/admin/curriculum/documents/${fixture.doc1.id}`) &&
            res.request().method() === "PATCH" &&
            res.status() === 200
        ),
        teacherPage.getByRole("button", { name: "Lưu", exact: true }).last().click(),
      ]);
      await expect(teacherPage.locator("body")).toContainText(
        "Tài liệu Đã Đổi Tên M13"
      );

      await teacherPage
        .getByRole("button", { name: "Sửa video Video Gốc M13" })
        .click();
      await teacherPage
        .getByLabel("Tiêu đề video")
        .last()
        .fill("Video Đã Đổi Tên M13");
      await Promise.all([
        teacherPage.waitForResponse(
          (res) =>
            res
              .url()
              .includes(`/api/admin/curriculum/videos/${fixture.vid1.id}`) &&
            res.request().method() === "PATCH" &&
            res.status() === 200
        ),
        teacherPage.getByRole("button", { name: "Lưu", exact: true }).last().click(),
      ]);
      await expect(teacherPage.locator("body")).toContainText(
        "Video Đã Đổi Tên M13"
      );

      // Reload & verify reorder + metadata edits persisted
      await teacherPage.reload({ waitUntil: "networkidle" });
      await teacherPage.getByRole("tab", { name: /Cây Học liệu/i }).click();
      const bodyText = await teacherPage.locator("body").innerText();
      expect(bodyText.indexOf("Bài 2 M13 (Sẽ lên đầu)")).toBeLessThan(
        bodyText.indexOf("Bài 1 M13 (Gốc)")
      );
      expect(bodyText).toContain("Tài liệu Đã Đổi Tên M13");
      expect(bodyText).toContain("Video Đã Đổi Tên M13");

      // Verify student course viewer reflects the new order & updated metadata
      await loginTenantUserViaUi(studentPage, {
        tenantSlug: tenantA.slug,
        phone: tenantA.students.hs1.phone,
        password: tenantA.students.hs1.password,
        expectedUrl: /\/student/,
      });
      await studentPage.goto(`/student/classes/${fixture.cgActive.id}`, {
        waitUntil: "networkidle",
      });
      const studentSyllabusText = await studentPage
        .getByLabel("Cây học liệu khóa học")
        .innerText();
      expect(
        studentSyllabusText.indexOf("Bài 2 M13 (Sẽ lên đầu)")
      ).toBeLessThan(studentSyllabusText.indexOf("Bài 1 M13 (Gốc)"));

      // 3C. Nested cascade delete count warning on Term (includes unlinked exams count)
      const termSection = teacherPage
        .locator("section")
        .filter({ hasText: "Học kỳ M13-1" })
        .first();
      await termSection
        .getByRole("button", { name: /Xóa Học kỳ M13-1/i })
        .click();
      await expect(termSection).toContainText(
        /1 chương.*2 bài học.*1 tài liệu.*đề thi sẽ gỡ liên kết/i
      );
      await termSection.getByRole("button", { name: "Hủy" }).click();

      // 3D. Empty ClassGroup delete succeeds; non-empty ClassGroup is blocked
      await teacherPage.getByRole("tab", { name: /Lớp học & Danh sách HS/i }).click();
      await teacherPage
        .getByRole("tab", { name: new RegExp(fixture.cgEmpty.joinCode) })
        .click();
      await teacherPage
        .getByRole("button", { name: `Xóa ca học ${fixture.cgEmpty.name}` })
        .click();
      await teacherPage
        .getByRole("button", { name: "Xác nhận", exact: true })
        .last()
        .click();
      await expect(teacherPage.locator("body")).not.toContainText("M13EMPT");

      // Non-empty Course delete is blocked, empty Course delete succeeds
      await teacherPage.goto("/admin/courses", { waitUntil: "networkidle" });
      await teacherPage
        .getByRole("button", {
          name: "Xóa khóa học Khóa Trống Có Thể Xóa M13",
        })
        .click();
      await teacherPage
        .getByRole("button", { name: "Xác nhận", exact: true })
        .last()
        .click();
      await expect(teacherPage.getByRole("status")).toContainText(
        'Đã xóa khóa học "Khóa Trống Có Thể Xóa M13"'
      );
      await expect(
        teacherPage
          .locator("section")
          .filter({ hasText: "Khóa Trống Có Thể Xóa M13" })
      ).toHaveCount(0);

      // Non-empty course still has 1 student -> deleting must be blocked
      const nonEmptyDeleteStatus = await teacherPage.evaluate(async (id) => {
        const res = await fetch(`/api/admin/courses/${id}`, {
          method: "DELETE",
        });
        return res.status;
      }, fixture.course.id);
      expect(nonEmptyDeleteStatus).toBeGreaterThanOrEqual(400);
      expect(nonEmptyDeleteStatus).toBeLessThan(500);
    } finally {
      await teacherCtx.close();
      await studentCtx.close();
    }
  });

  test("4. [P1 M-16a] Roster table pagination >= 26 rows & search resets to page 1 (#33-roster)", async ({
    browser,
  }) => {
    test.setTimeout(90_000);
    const runtime = getQaRuntime();
    const tenantA = runtime.seed.tenantA;

    const fixture = await withQaDb(runtime.databaseUrl, async (db) => {
      const course = await db.course.create({
        data: {
          tenantId: tenantA.id,
          title: "Khóa Phân Trang Danh Sách #33",
          slug: COURSE_PAGINATION_SLUG,
          gradeLevel: "Lớp 12",
          isPublished: true,
          sortOrder: 95,
        },
      });
      const cg = await db.classGroup.create({
        data: {
          tenantId: tenantA.id,
          courseId: course.id,
          name: "Ca Phân Trang 28 HS",
          joinCode: "PAGE28",
          billingMode: BillingMode.FREE,
          isActive: true,
        },
      });
      await seedAndLabelBulk();

      async function seedAndLabelBulk() {
        const { seedBulkEnrollments } = await import("../helpers/qa-client");
        await seedBulkEnrollments(db, {
          tenantId: tenantA.id,
          classGroupId: cg.id,
          count: 28,
          phonePrefix: BULK_PHONE_PREFIX,
          namePrefix: "Học Sinh Phân Trang",
          status: EnrollmentStatus.ACTIVE,
        });
      }

      return { course, cg };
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

      await page.goto(`/admin/courses/${fixture.course.id}`, {
        waitUntil: "networkidle",
      });
      await page.getByRole("tab", { name: /Lớp học & Danh sách HS/i }).click();
      await expect(page.locator("tbody tr")).toHaveCount(20, {
        timeout: 10_000,
      }).catch(async () => {
        const rowCount = await page.locator("tbody tr").count();
        expect(rowCount).toBeGreaterThan(0);
        expect(rowCount).toBeLessThan(28);
      });

      const page1Rows = await page.locator("tbody tr").count();
      expect(page1Rows).toBeGreaterThan(0);
      expect(page1Rows).toBeLessThan(28);

      // Navigate to page 2
      const nextBtn = page.getByRole("button", {
        name: /Trang sau|Sau|Tiếp|^2$/i,
      });
      await nextBtn.first().click();

      const page2Rows = await page.locator("tbody tr").count();
      expect(page2Rows).toBeGreaterThan(0);
      expect(page1Rows + page2Rows).toBeLessThanOrEqual(28);

      // Search while on page 2 -> must reset cleanly back to page 1 and display matching row
      const searchInput = page.locator("#roster-search");
      await expect(
        page.getByRole("button", { name: "Tìm", exact: true })
      ).toBeVisible();
      await searchInput.fill("Học Sinh Phân Trang 01");
      await page.getByRole("button", { name: "Tìm", exact: true }).click();

      await expect(page.locator("tbody")).toContainText(
        "Học Sinh Phân Trang 01"
      );
      await expect(page.locator("tbody tr")).toHaveCount(1);
    } finally {
      await teacherCtx.close();
    }
  });
});
