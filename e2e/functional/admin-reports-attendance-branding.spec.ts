import { expect, test } from "@playwright/test";
import {
  AttendanceStatus,
  BillingMode,
  EnrollmentStatus,
  ExamMode,
  Prisma,
  SolutionRevealRule,
  TrialLeadStatus,
  TrueFalseScoringMode,
} from "@prisma/client";
import {
  getTodayVnDateString,
  parseVnDateStringToDbDate,
} from "@/modules/attendance/dates";
import {
  buildSyntheticPngBuffer,
  clearQaRateLimits,
  deleteObjectInR2Mock,
  getQaRuntime,
  listR2MockObjects,
  loginTenantUserViaUi,
  putObjectInR2Mock,
  readDownloadBuffer,
  seedBulkTrialLeads,
  visitTenantEntry,
  withQaDb,
} from "../helpers/qa-client";

const REPORTS_COURSE_1_SLUG = "qa-m4-reports-course-1";
const REPORTS_COURSE_2_SLUG = "qa-m4-reports-course-2";
const REPORTS_EXAM_1_TITLE = "Đề QA Reports Course 1 #38";
const BULK_LEADS_PHONE_PREFIX = "09440";
const SPEC_HONOR_1 = "Vinh Danh Test Xóa M4 #1";
const SPEC_HONOR_2 = "Vinh Danh Test Giữ Lại M4 #2";
const LEAD_NEW_PHONE = "0944999001";
const LEAD_CONTACTED_PHONE = "0944999002";

function toJsonInput(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

test.describe("Admin Reports, Attendance & Branding Upgrades (Items #37-honor, #38, #39)", () => {
  test.skip(
    ({ isMobile }) => isMobile,
    "Admin reports/attendance/branding functional suite runs on desktop-chrome"
  );

  const createdR2Keys: string[] = [];

  async function cleanupSpecData(): Promise<void> {
    const runtime = getQaRuntime();
    const defaultLogoKey =
      runtime.seed.seededAssets[0]?.key ??
      `tenants/${runtime.seed.tenantA.id}/branding/2026/01/qa-logo-a.png`;
    const brandingPrefix = `tenants/${runtime.seed.tenantA.id}/branding/`;

    await clearQaRateLimits(runtime.databaseUrl);
    await withQaDb(runtime.databaseUrl, async (db) => {
      const existingSetting = await db.siteSetting.findUnique({
        where: { tenantId: runtime.seed.tenantA.id },
        select: { logoKey: true },
      });
      if (
        existingSetting?.logoKey &&
        existingSetting.logoKey !== defaultLogoKey
      ) {
        createdR2Keys.push(existingSetting.logoKey);
      }

      await db.exam.deleteMany({
        where: {
          tenantId: runtime.seed.tenantA.id,
          title: REPORTS_EXAM_1_TITLE,
        },
      });
      await db.course.deleteMany({
        where: {
          tenantId: runtime.seed.tenantA.id,
          slug: { in: [REPORTS_COURSE_1_SLUG, REPORTS_COURSE_2_SLUG] },
        },
      });
      await db.trialLead.deleteMany({
        where: {
          tenantId: runtime.seed.tenantA.id,
          OR: [
            { phone: { startsWith: BULK_LEADS_PHONE_PREFIX } },
            { phone: { in: [LEAD_NEW_PHONE, LEAD_CONTACTED_PHONE] } },
          ],
        },
      });
      await db.honorEntry.deleteMany({
        where: {
          tenantId: runtime.seed.tenantA.id,
          studentName: { in: [SPEC_HONOR_1, SPEC_HONOR_2] },
        },
      });
      await db.classSession.deleteMany({
        where: {
          classGroupId: runtime.seed.tenantA.classGroups.ca1.id,
          note: "QA_M4_ATTENDANCE_DELETE",
        },
      });
      // Restore Tenant A default branding values
      await db.siteSetting.updateMany({
        where: { tenantId: runtime.seed.tenantA.id },
        data: {
          brandName: "Lớp Toán Cô Mai",
          logoKey: defaultLogoKey,
          teacherName: "Cô Lê Thị Ngọc Mai",
          enrollmentBanner: "Khai giảng lớp Toán 12 — Ôn thi THPT Quốc Gia 2027",
          facebookUrl: null,
          kpiItemsJson: toJsonInput([]),
          activityGalleryJson: toJsonInput([]),
          freeResourcesJson: toJsonInput([]),
          honorShowAvatar: false,
        },
      });
      await db.session.deleteMany({
        where: { userId: runtime.seed.tenantA.teacher.userId },
      });
    });

    const r2Snapshot = await listR2MockObjects(runtime.r2BaseUrl);
    const keysToDelete = new Set<string>(createdR2Keys);
    for (const key of r2Snapshot.keys) {
      if (key.startsWith(brandingPrefix) && key !== defaultLogoKey) {
        keysToDelete.add(key);
      }
    }
    for (const key of keysToDelete) {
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

  test("1. [P1 H-10] Reports course-scoped class dropdowns, fetch() export 500 inline alert, filtered CSV & teacherNote save (#38)", async ({
    browser,
  }) => {
    test.setTimeout(90_000);
    const runtime = getQaRuntime();
    const tenantA = runtime.seed.tenantA;

    const fixture = await withQaDb(runtime.databaseUrl, async (db) => {
      const c1 = await db.course.create({
        data: {
          tenantId: tenantA.id,
          title: "Khóa Reports 1 #38",
          slug: REPORTS_COURSE_1_SLUG,
          gradeLevel: "Lớp 12",
          isPublished: true,
          sortOrder: 86,
        },
      });
      const cg1 = await db.classGroup.create({
        data: {
          tenantId: tenantA.id,
          courseId: c1.id,
          name: "Lớp Thuộc Khóa 1",
          joinCode: "RPTC1",
          billingMode: BillingMode.FREE,
          isActive: true,
        },
      });
      const c2 = await db.course.create({
        data: {
          tenantId: tenantA.id,
          title: "Khóa Reports 2 #38",
          slug: REPORTS_COURSE_2_SLUG,
          gradeLevel: "Lớp 11",
          isPublished: true,
          sortOrder: 87,
        },
      });
      const cg2 = await db.classGroup.create({
        data: {
          tenantId: tenantA.id,
          courseId: c2.id,
          name: "Lớp Ngoài Khóa 2",
          joinCode: "RPTC2",
          billingMode: BillingMode.FREE,
          isActive: true,
        },
      });
      const exam1 = await db.exam.create({
        data: {
          tenantId: tenantA.id,
          courseId: c1.id,
          title: REPORTS_EXAM_1_TITLE,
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

      await db.trialLead.create({
        data: {
          tenantId: tenantA.id,
          fullName: "Thí Sinh Lead Mới #38",
          phone: LEAD_NEW_PHONE,
          schoolGrade: "Lớp 12",
          consentAccepted: true,
          status: TrialLeadStatus.NEW,
        },
      });
      await db.trialLead.create({
        data: {
          tenantId: tenantA.id,
          fullName: "Thí Sinh Lead Đã Liên Hệ #38",
          phone: LEAD_CONTACTED_PHONE,
          schoolGrade: "Lớp 12",
          consentAccepted: true,
          status: TrialLeadStatus.CONTACTED,
        },
      });

      return { c1, cg1, c2, cg2, exam1 };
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

      await page.goto("/admin/reports", { waitUntil: "networkidle" });

      // 1A. Analytics tab: class dropdown scopes to selected exam's course
      await page
        .getByLabel("Chọn đề thi để phân tích")
        .selectOption(fixture.exam1.id);
      const analyticsClassOptions = await page
        .getByLabel("Lọc phân tích theo lớp học")
        .locator("option")
        .allInnerTexts();
      expect(analyticsClassOptions.some((t) => t.includes("Lớp Thuộc Khóa 1"))).toBe(
        true
      );
      expect(analyticsClassOptions.some((t) => t.includes("Lớp Ngoài Khóa 2"))).toBe(
        false
      );

      // 1B. Excel Export tab: class dropdown scopes to selected exam + 500 shows inline alert (no raw JSON navigation)
      await page.getByRole("button", { name: "Xuất Excel Bảng điểm" }).click();
      await page.locator("#excel-export-target").selectOption(fixture.exam1.id);
      const excelClassOptions = await page
        .locator("#excel-export-class")
        .locator("option")
        .allInnerTexts();
      expect(excelClassOptions.some((t) => t.includes("Lớp Thuộc Khóa 1"))).toBe(
        true
      );
      expect(excelClassOptions.some((t) => t.includes("Lớp Ngoài Khóa 2"))).toBe(
        false
      );

      await page.route("**/api/admin/reports/export-excel**", async (route) => {
        await route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({ error: "Không thể xuất Excel lúc này" }),
        });
      });

      await page
        .getByRole("button", { name: /Tải file Excel/i })
        .or(page.getByRole("link", { name: /Tải file Excel/i }))
        .first()
        .click();

      expect(page.url()).toContain("/admin/reports");
      await expect(page.locator("body")).toContainText(
        /Không thể xuất Excel|xuất.*thất bại/i
      );
      await page.unroute("**/api/admin/reports/export-excel**");

      // 1C. Trial Leads tab: CSV export respects status=NEW filter, handles 500 inline, and teacherNote saves reliably
      await page.getByRole("button", { name: /Học sinh thi thử/i }).click();
      await page
        .getByLabel("Lọc trạng thái học sinh thi thử")
        .selectOption("NEW");

      // Verify CSV 500 shows inline alert without navigating away
      let failCsvOnce = true;
      let capturedCsvQuery = "";
      await page.route("**/api/admin/trial-leads**", async (route) => {
        const url = route.request().url();
        if (url.includes("format=csv")) {
          capturedCsvQuery = url;
          if (failCsvOnce) {
            failCsvOnce = false;
            await route.fulfill({
              status: 500,
              contentType: "application/json",
              body: JSON.stringify({ error: "Lỗi xuất CSV 500" }),
            });
            return;
          }
        }
        await route.continue();
      });

      const csvControl = page
        .getByRole("button", { name: /Xuất CSV/i })
        .or(page.getByRole("link", { name: /Xuất CSV/i }))
        .first();
      await csvControl.click();
      expect(page.url()).toContain("/admin/reports");
      await expect(page.locator("body")).toContainText(/Lỗi xuất CSV|thất bại/i);

      // Now normal CSV export with status=NEW
      const [csvDownload] = await Promise.all([
        page.waitForEvent("download"),
        csvControl.click(),
      ]);
      expect(capturedCsvQuery).toContain("status=NEW");
      const csvText = (await readDownloadBuffer(csvDownload)).toString("utf8");
      expect(csvText).toContain(LEAD_NEW_PHONE);
      expect(csvText).not.toContain(LEAD_CONTACTED_PHONE);

      await page.unroute("**/api/admin/trial-leads**");

      // Edit teacherNote -> explicit save / feedback -> persists across reload
      const noteInput = page.getByLabel(
        "Ghi chú tư vấn cho Thí Sinh Lead Mới #38"
      );
      await noteInput.fill("Đã gọi phụ huynh, hẹn học thử T7");
      const saveNoteBtn = noteInput
        .locator("..")
        .getByRole("button", { name: /Lưu/i })
        .first();
      if (await saveNoteBtn.isVisible().catch(() => false)) {
        await saveNoteBtn.click();
      } else {
        await noteInput.press("Enter");
        await noteInput.blur();
      }
      await expect(page.locator("body")).toContainText(/Đã lưu/i);

      await page.reload({ waitUntil: "networkidle" });
      await page.getByRole("button", { name: /Học sinh thi thử/i }).click();
      await expect(
        page.getByLabel("Ghi chú tư vấn cho Thí Sinh Lead Mới #38")
      ).toHaveValue("Đã gọi phụ huynh, hẹn học thử T7");
    } finally {
      await teacherCtx.close();
    }
  });

  test("2. [P1 H-9b, H-11, M-15] Attendance session DELETE, Branding 4-tab save/https validation/R2 cleanup/beforeunload & honor delete confirmation (#37-honor, #39)", async ({
    browser,
  }) => {
    test.setTimeout(90_000);
    const runtime = getQaRuntime();
    const tenantA = runtime.seed.tenantA;

    const oldBannerKey = `tenants/${tenantA.id}/branding/2026/01/qa-old-logo-m4.png`;
    createdR2Keys.push(oldBannerKey);
    await putObjectInR2Mock({
      r2BaseUrl: runtime.r2BaseUrl,
      r2Bucket: runtime.r2Bucket,
      key: oldBannerKey,
      body: buildSyntheticPngBuffer(48, 48),
      contentType: "image/png",
    });

    const fixture = await withQaDb(runtime.databaseUrl, async (db) => {
      const attSession = await db.classSession.upsert({
        where: {
          classGroupId_sessionDate: {
            classGroupId: tenantA.classGroups.ca1.id,
            sessionDate: parseVnDateStringToDbDate(getTodayVnDateString()),
          },
        },
        create: {
          tenantId: tenantA.id,
          classGroupId: tenantA.classGroups.ca1.id,
          sessionDate: parseVnDateStringToDbDate(getTodayVnDateString()),
          note: "QA_M4_ATTENDANCE_DELETE",
        },
        update: {
          note: "QA_M4_ATTENDANCE_DELETE",
        },
      });
      await db.attendanceRecord.upsert({
        where: {
          sessionId_studentId: {
            sessionId: attSession.id,
            studentId: tenantA.students.hs1.userId,
          },
        },
        create: {
          tenantId: tenantA.id,
          sessionId: attSession.id,
          studentId: tenantA.students.hs1.userId,
          status: AttendanceStatus.PRESENT,
        },
        update: {},
      });

      await db.siteSetting.update({
        where: { tenantId: tenantA.id },
        data: { logoKey: oldBannerKey },
      });

      await db.honorEntry.createMany({
        data: [
          {
            tenantId: tenantA.id,
            studentName: SPEC_HONOR_1,
            classLabel: "12A1",
            achievement: "Thủ khoa Khối A",
            scoreLabel: "29.5/30",
            isPublished: true,
            sortOrder: 1,
          },
          {
            tenantId: tenantA.id,
            studentName: SPEC_HONOR_2,
            classLabel: "12A2",
            achievement: "Á khoa Toán",
            scoreLabel: "9.8/10",
            isPublished: true,
            sortOrder: 2,
          },
        ],
      });

      return { attSession };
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

      // 2A. (#39) Attendance session DELETE
      await page.goto("/admin/attendance", { waitUntil: "networkidle" });
      await page
        .locator("#attendance-class-select")
        .selectOption(tenantA.classGroups.ca1.id);
      await expect(page.locator("#session-note-input")).toHaveValue(
        "QA_M4_ATTENDANCE_DELETE"
      );

      await page
        .getByRole("button", { name: /Xóa buổi điểm danh|Xóa buổi/i })
        .click();
      await page
        .getByRole("button", { name: /Xác nhận|Xóa/i })
        .last()
        .click();

      await page.reload({ waitUntil: "networkidle" });
      await page
        .locator("#attendance-class-select")
        .selectOption(tenantA.classGroups.ca1.id);
      const deletedSession = await withQaDb(runtime.databaseUrl, async (db) => {
        return db.classSession.findUnique({
          where: { id: fixture.attSession.id },
        });
      });
      expect(deletedSession).toBeNull();

      // 2B. (#37-honor & #39) Branding validation, R2 cleanup, beforeunload & 4-tab save -> /t/loptoancomai
      await page.goto("/admin/branding", { waitUntil: "networkidle" });

      // Invalid URL (http:// or javascript:) must be rejected
      const fbInput = page.getByPlaceholder(/facebook\.com/i);
      await fbInput.fill("javascript:alert(1)");
      await page.getByRole("button", { name: "Lưu thay đổi" }).click();
      await expect(page.locator("body")).toContainText(/https:\/\/|không hợp lệ/i);

      // Dirty form fires beforeunload
      await fbInput.fill("https://www.facebook.com/loptoancomai.updated");
      let beforeUnloadTriggered = false;
      const unloadHandler = async (
        dialog: import("@playwright/test").Dialog
      ) => {
        if (dialog.type() === "beforeunload") {
          beforeUnloadTriggered = true;
        }
        await dialog.dismiss();
      };
      page.on("dialog", unloadHandler);
      await page.goto("/admin").catch(() => undefined);
      page.off("dialog", unloadHandler);
      expect(beforeUnloadTriggered).toBe(true);

      // Tab 1: valid brandName + upload new logo (replaces oldBannerKey)
      await page
        .getByPlaceholder("VD: Lớp Toán Cô Mai")
        .fill("Lớp Toán Cô Mai — M4 Verified");
      const logoFileInput = page
        .locator("label")
        .filter({ hasText: "Tải logo (PNG/WebP)" })
        .locator("input[type='file']");
      await logoFileInput.setInputFiles({
        name: "new-logo-m4.png",
        mimeType: "image/png",
        buffer: buildSyntheticPngBuffer(64, 64),
      });
      await expect(page.locator("body")).toContainText(/Đã tải ảnh lên/i);

      // Tab 2: KPI
      await page.getByRole("button", { name: /Lớp tuyển sinh & KPI/i }).click();
      await page.getByRole("button", { name: "Thêm KPI" }).click();
      await page.getByPlaceholder("VD: 12+").last().fill("99%");
      await page
        .getByPlaceholder("VD: Năm kinh nghiệm luyện thi")
        .last()
        .fill("Học sinh đạt 8+ THPT M4");

      // Tab 3: Honors delete confirmation (#37) + honorShowAvatar toggle
      await page.getByRole("button", { name: /Bảng vàng Vinh danh/i }).click();
      const honorAvatarToggle = page.getByLabel(
        /Hiển thị ảnh đại diện trên Bảng vàng/i
      );
      await expect(honorAvatarToggle).toBeVisible();
      await honorAvatarToggle.check();
      await expect(honorAvatarToggle).toBeChecked();

      const honorCard = page
        .locator("div")
        .filter({ hasText: SPEC_HONOR_1 })
        .filter({ has: page.getByRole("button", { name: "Xóa mục vinh danh" }) })
        .last();
      await honorCard
        .getByRole("button", { name: "Xóa mục vinh danh" })
        .click();
      // Cancel keeps honor
      await page.getByRole("button", { name: /Hủy/i }).last().click();
      await expect(page.locator("body")).toContainText(SPEC_HONOR_1);

      // Confirm deletes honor
      await honorCard
        .getByRole("button", { name: "Xóa mục vinh danh" })
        .click();
      await page
        .getByRole("button", { name: /Xác nhận|Xóa/i })
        .last()
        .click();
      await expect(page.locator("body")).not.toContainText(SPEC_HONOR_1);

      // Tab 4: Media & Free Resources + gallery inline caption edit
      await page.getByRole("button", { name: /Ảnh & Tài liệu/i }).click();
      await page
        .getByPlaceholder("Chú thích ngắn cho ảnh sắp tải lên...")
        .fill("Ảnh M4 ban đầu");
      const galleryFileInput = page
        .locator("label")
        .filter({ hasText: "Thêm ảnh hoạt động" })
        .locator("input[type='file']");
      await galleryFileInput.setInputFiles({
        name: "gallery-m4.png",
        mimeType: "image/png",
        buffer: buildSyntheticPngBuffer(64, 64),
      });
      await expect(page.locator("body")).toContainText(/Đã tải ảnh lên/i);
      const captionInput = page
        .locator(
          'input[aria-label^="Chú thích ảnh hoạt động "]:not([aria-label="Chú thích ảnh hoạt động lớp học"])'
        )
        .first();
      await expect(captionInput).toHaveValue("Ảnh M4 ban đầu");
      await captionInput.fill("Ảnh M4 đã sửa chú thích");

      await page.getByRole("button", { name: "Thêm tài liệu" }).click();
      await page
        .getByPlaceholder(/Bộ 20 đề vào 10/i)
        .last()
        .fill("Bộ Đề M4 Miễn Phí");
      await page
        .getByPlaceholder(/drive\.google\.com/i)
        .last()
        .fill("https://drive.google.com/file/d/m4test");

      // Save all 4 tabs
      await page.getByRole("button", { name: "Lưu thay đổi" }).click();
      await expect(page.locator("body")).toContainText(
        /Đã lưu cấu hình thương hiệu/i
      );

      // Verify oldBannerKey was cleaned up from R2 mock
      const r2AfterSave = await listR2MockObjects(runtime.r2BaseUrl);
      expect(r2AfterSave.keys).not.toContain(oldBannerKey);

      // Verify changes reflect live on /t/loptoancomai
      await visitTenantEntry(page, tenantA.slug, "/");
      await expect(page.locator("body")).toContainText(
        "Lớp Toán Cô Mai — M4 Verified"
      );
      await expect(page.locator("body")).toContainText("99%");
      await expect(page.locator("body")).toContainText("Bộ Đề M4 Miễn Phí");
      await expect(page.locator("body")).toContainText(
        "Ảnh M4 đã sửa chú thích"
      );
    } finally {
      await teacherCtx.close();
    }
  });

  test("3. [P1 M-16b] Trial Leads table pagination >= 26 rows & search resets to page 1 (#39-leads)", async ({
    browser,
  }) => {
    test.setTimeout(90_000);
    const runtime = getQaRuntime();
    const tenantA = runtime.seed.tenantA;

    await withQaDb(runtime.databaseUrl, async (db) => {
      await seedBulkTrialLeads(db, {
        tenantId: tenantA.id,
        count: 28,
        phonePrefix: BULK_LEADS_PHONE_PREFIX,
        namePrefix: "Thi Thử Phân Trang",
        status: TrialLeadStatus.NEW,
      });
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

      await page.goto("/admin/reports", { waitUntil: "networkidle" });
      await page.getByRole("button", { name: /Học sinh thi thử/i }).click();

      const leadsSection = page
        .locator("section")
        .filter({
          has: page.getByLabel(
            "Tìm học sinh thi thử theo tên, SĐT hoặc khối lớp"
          ),
        })
        .first();
      const page1Items = await leadsSection
        .locator('select[aria-label^="Trạng thái tư vấn của "]')
        .count();
      expect(page1Items).toBeGreaterThan(0);
      expect(page1Items).toBeLessThan(28);

      await leadsSection
        .getByRole("button", { name: /Trang sau|Sau|Tiếp|^2$/i })
        .first()
        .click();

      // Search from page 2 -> resets to page 1 and displays lead 01
      await page
        .getByLabel("Tìm học sinh thi thử theo tên, SĐT hoặc khối lớp")
        .fill("Thi Thử Phân Trang 01");
      await expect(leadsSection).toContainText("Thi Thử Phân Trang 01");
    } finally {
      await teacherCtx.close();
    }
  });
});
