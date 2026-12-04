import { expect, test } from "@playwright/test";
import { UserRole } from "@prisma/client";
import {
  authenticateOrphanGoogleStudentContext,
  buildSyntheticPngBuffer,
  clearQaRateLimits,
  createClosedScheduleClassFixture,
  createSessionCookieForUser,
  createStudentWithPassword,
  createTrialExamFixture,
  deleteObjectInR2Mock,
  getQaRuntime,
  listR2MockObjects,
  putObjectInR2Mock,
  withQaDb,
} from "../helpers/qa-client";
import { buildMinimalValidPdf } from "../helpers/qa-seed";

const CLOSED_JOIN_CODE = "CLOSED99";
const CLOSED_CLASS_NAME = "Ca Kín - Thứ 7, CN (08h00)";
const ONBOARDING_TEST_PHONE = "0917555444";
const TRIAL_UNLOCK_LEAD_PHONE = "0918777666";
const TRIAL_PDF_TITLE = "Đề Thi Thử M1 Timer & Persistence QA";
const TRIAL_IMG_TITLE = "Đề Thi Thử M1 Ảnh Zoom QA";

test.describe("Spec: Public Schedule Privacy, Onboarding Guards & Trial Exam UX", () => {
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
          title: { in: [TRIAL_PDF_TITLE, TRIAL_IMG_TITLE] },
        },
        select: { id: true, examPdfKey: true, solutionPdfKey: true },
      });
      for (const ex of exams) {
        keysToDelete.push(ex.examPdfKey);
        if (ex.solutionPdfKey) keysToDelete.push(ex.solutionPdfKey);
      }

      await db.exam.deleteMany({
        where: {
          tenantId: tenantA.id,
          title: { in: [TRIAL_PDF_TITLE, TRIAL_IMG_TITLE] },
        },
      });
      await db.classGroup.deleteMany({
        where: {
          tenantId: tenantA.id,
          joinCode: CLOSED_JOIN_CODE,
        },
      });
      await db.trialLead.deleteMany({
        where: {
          tenantId: tenantA.id,
          phone: TRIAL_UNLOCK_LEAD_PHONE,
        },
      });
      await db.user.deleteMany({
        where: {
          tenantId: tenantA.id,
          OR: [
            { phone: ONBOARDING_TEST_PHONE },
            { googleId: { startsWith: "qa-orphan-google-" } },
          ],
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
    await clearQaRateLimits(getQaRuntime().databaseUrl);
  });

  test.afterAll(async () => {
    await cleanupSpecArtifacts();
  });

  test("1. Non-enrolling class hides joinCode in / & /lich-hoc DOM, hrefs and __next_f while open class propagates ?joinCode=", async ({
    browser,
  }) => {
    const runtime = getQaRuntime();
    const tenantA = runtime.seed.tenantA;
    const openJoinCode = tenantA.classGroups.ca1.joinCode;

    await withQaDb(runtime.databaseUrl, async (db) => {
      await createClosedScheduleClassFixture(db, {
        tenantId: tenantA.id,
        courseId: tenantA.course.id,
        joinCode: CLOSED_JOIN_CODE,
        name: CLOSED_CLASS_NAME,
        scheduleText: "Thứ 7, CN • 08:00 – 09:30",
      });
    });

    const ctx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    const page = await ctx.newPage();

    try {
      await page.goto(`/t/${tenantA.slug}?next=/`, {
        waitUntil: "networkidle",
      });

      const landingHtml = await page.content();
      expect(landingHtml).toContain("__next_f");
      expect(landingHtml).not.toContain(CLOSED_JOIN_CODE);
      await expect(page.locator("body")).toContainText(CLOSED_CLASS_NAME);
      await expect(page.locator("body")).toContainText("Đã đủ sĩ số");

      const landingHrefs = await page
        .locator("a[href]")
        .evaluateAll((els) =>
          els.map((el) => el.getAttribute("href") ?? "")
        );
      expect(
        landingHrefs.some((href) => href.includes(CLOSED_JOIN_CODE))
      ).toBe(false);
      expect(
        landingHrefs.some(
          (href) => href === `/register?joinCode=${openJoinCode}`
        )
      ).toBe(true);

      // Navigate to /lich-hoc and assert the same secrecy + open CTA propagation
      await page.goto("/lich-hoc", { waitUntil: "networkidle" });
      const scheduleHtml = await page.content();
      expect(scheduleHtml).toContain("__next_f");
      expect(scheduleHtml).not.toContain(CLOSED_JOIN_CODE);
      await expect(page.locator("body")).toContainText(CLOSED_CLASS_NAME);
      await expect(page.locator("body")).toContainText("Đã đủ sĩ số");

      const openCta = page
        .locator(`a[href="/register?joinCode=${openJoinCode}"]`)
        .first();
      await expect(openCta).toBeVisible();
      await Promise.all([
        page.waitForURL(new RegExp(`/register\\?joinCode=${openJoinCode}`)),
        openCta.click(),
      ]);
      await expect(page.locator("body")).toContainText(
        `Mã lớp đã chọn: ${openJoinCode}`
      );

      // Mobile (375x667) renders per-class "Vào lớp" CTA with ?joinCode= and zero horizontal overflow
      await page.setViewportSize({ width: 375, height: 667 });
      await page.goto("/lich-hoc", { waitUntil: "networkidle" });
      const mobileOpenCta = page
        .locator(`a[href="/register?joinCode=${openJoinCode}"]:visible`)
        .filter({ hasText: "Vào lớp" })
        .first();
      await expect(mobileOpenCta).toBeVisible();
      const mobileOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 1
      );
      expect(mobileOverflow).toBe(false);

      // Teacher view on /lich-hoc displays "Quản lý lớp học" -> /admin instead of "Vào lớp"
      const teacherCtx = await browser.newContext({
        viewport: { width: 375, height: 667 },
      });
      const teacherPage = await teacherCtx.newPage();
      try {
        await createSessionCookieForUser(teacherCtx, runtime, {
          userId: tenantA.teacher.userId,
          tenantId: tenantA.id,
          tenantSlug: tenantA.slug,
          role: UserRole.TEACHER,
        });
        await teacherPage.goto("/lich-hoc", { waitUntil: "networkidle" });
        await expect(
          teacherPage.getByRole("link", { name: "Vào lớp" })
        ).toHaveCount(0);
        await expect(
          teacherPage.getByRole("link", { name: /Quản lý lớp học/i }).first()
        ).toHaveAttribute("href", "/admin");
      } finally {
        await teacherCtx.close();
      }
    } finally {
      await ctx.close();
      await withQaDb(runtime.databaseUrl, async (db) => {
        await db.classGroup.deleteMany({
          where: { tenantId: tenantA.id, joinCode: CLOSED_JOIN_CODE },
        });
      });
    }
  });

  test("2. /lich-hoc enforces onboarding guards for incomplete Google (phone: null) & mustChangePassword users", async ({
    browser,
  }) => {
    const runtime = getQaRuntime();
    const tenantA = runtime.seed.tenantA;
    const openJoinCode = tenantA.classGroups.ca1.joinCode;

    // 2A. Incomplete Google user (`phone: null`)
    const orphanCtx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    const orphanPage = await orphanCtx.newPage();

    try {
      await authenticateOrphanGoogleStudentContext(orphanCtx, runtime, {
        fullName: "Google Chưa Có SĐT",
      });

      await orphanPage.goto("/lich-hoc", { waitUntil: "networkidle" });
      const completeProfileHeaderLink = orphanPage
        .locator("header")
        .getByRole("link", { name: /Hoàn tất hồ sơ/i });
      await expect(completeProfileHeaderLink).toBeVisible();
      await expect(completeProfileHeaderLink).toHaveAttribute(
        "href",
        "/complete-profile"
      );

      const expectedNextHref = `/complete-profile?next=${encodeURIComponent(
        `/student?joinCode=${openJoinCode}`
      )}`;
      const scheduleJoinLink = orphanPage
        .locator(`a[href="${expectedNextHref}"]`)
        .first();
      await expect(scheduleJoinLink).toBeVisible();
    } finally {
      await orphanCtx.close();
    }

    // 2B. Forced password change user (`mustChangePassword: true`)
    const forcedStudent = await withQaDb(runtime.databaseUrl, async (db) => {
      return createStudentWithPassword(db, {
        tenantId: tenantA.id,
        phone: ONBOARDING_TEST_PHONE,
        password: "123456",
        fullName: "Học Sinh Cần Đổi MK",
        mustChangePassword: true,
      });
    });

    const forcedCtx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    const forcedPage = await forcedCtx.newPage();

    try {
      await createSessionCookieForUser(forcedCtx, runtime, {
        userId: forcedStudent.userId,
        tenantId: tenantA.id,
        tenantSlug: tenantA.slug,
        role: UserRole.STUDENT,
      });

      await forcedPage.goto("/lich-hoc", { waitUntil: "networkidle" });
      const changePwHeaderLink = forcedPage
        .locator("header")
        .getByRole("link", { name: /Đổi mật khẩu/i });
      await expect(changePwHeaderLink).toBeVisible();
      await expect(changePwHeaderLink).toHaveAttribute(
        "href",
        "/change-password"
      );

      const expectedChangeHref = `/change-password?next=${encodeURIComponent(
        `/student?joinCode=${openJoinCode}`
      )}`;
      await expect(
        forcedPage.locator(`a[href="${expectedChangeHref}"]`).first()
      ).toBeVisible();
    } finally {
      await forcedCtx.close();
    }
  });

  test("3. Trial exam timer (Hết giờ gợi ý without auto-submit), ± decimal, reload persistence & 500 recovery, notices, retry & PNG zoom", async ({
    browser,
  }) => {
    const runtime = getQaRuntime();
    const tenantA = runtime.seed.tenantA;
    const suffix = Date.now().toString(36);

    const pdfKey = `tenants/${tenantA.id}/exams/2026/01/trial-m1-pdf-${suffix}.pdf`;
    const pngKey = `tenants/${tenantA.id}/exams/2026/01/trial-m1-img-${suffix}.png`;
    createdR2Keys.push(pdfKey, pngKey);

    await Promise.all([
      putObjectInR2Mock({
        r2BaseUrl: runtime.r2BaseUrl,
        r2Bucket: runtime.r2Bucket,
        key: pdfKey,
        body: buildMinimalValidPdf("Trial M1 PDF"),
        contentType: "application/pdf",
      }),
      putObjectInR2Mock({
        r2BaseUrl: runtime.r2BaseUrl,
        r2Bucket: runtime.r2Bucket,
        key: pngKey,
        body: buildSyntheticPngBuffer(120, 120),
        contentType: "image/png",
      }),
    ]);

    const r2Snapshot = await listR2MockObjects(runtime.r2BaseUrl);
    expect(r2Snapshot.keys).toContain(pdfKey);
    expect(r2Snapshot.keys).toContain(pngKey);

    const { pdfTrialId, imgTrialId } = await withQaDb(
      runtime.databaseUrl,
      async (db) => {
        const pdfTrial = await createTrialExamFixture(db, {
          tenantId: tenantA.id,
          title: TRIAL_PDF_TITLE,
          durationMinutes: 1,
          includePart4: true,
          examPdfKey: pdfKey,
          solutionPdfKey: null,
          solutionYoutubeUrl: null,
          part3AnswerVariants: ["-12.5", "-12,5"],
        });

        const imgTrial = await createTrialExamFixture(db, {
          tenantId: tenantA.id,
          title: TRIAL_IMG_TITLE,
          durationMinutes: 15,
          includePart4: false,
          examPdfKey: pngKey,
          solutionPdfKey: null,
          solutionYoutubeUrl: null,
        });

        return { pdfTrialId: pdfTrial.id, imgTrialId: imgTrial.id };
      }
    );

    // Part A: Timer, ± decimal, Part IV & no-material notices, reload persistence, 500 recovery, retry
    const ctx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    const page = await ctx.newPage();

    try {
      await page.goto(`/t/${tenantA.slug}?next=/trial-exams/${pdfTrialId}`, {
        waitUntil: "networkidle",
      });

      await expect(page.locator("header")).toContainText(/Còn lại 0[01]:\d{2}/);

      const sheetTab = page.getByRole("button", { name: "Phiếu trả lời" });
      if (await sheetTab.isVisible()) {
        await sheetTab.click();
      }

      // Part IV notice before submitting
      await expect(page.locator("body")).toContainText(
        "Đề gốc có 1 câu Tự luận (Phần IV"
      );
      await expect(page.locator("body")).toContainText(
        "chấm tự động Phần I–III"
      );

      // Part I answers: Q1 -> B, Q2 -> C
      const p1Q1Row = page
        .getByText("Câu 1", { exact: true })
        .first()
        .locator("..");
      await p1Q1Row.getByRole("button", { name: "B", exact: true }).click();
      const p1Q2Row = page
        .getByText("Câu 2", { exact: true })
        .first()
        .locator("..");
      await p1Q2Row.getByRole("button", { name: "C", exact: true }).click();

      // Part II Q1 -> [true, false, true, false]
      const part2Card = page
        .locator("div")
        .filter({ has: page.getByText("Phần II · Đúng / Sai") })
        .last();
      await part2Card.getByRole("button", { name: "Đ", exact: true }).nth(0).click();
      await part2Card.getByRole("button", { name: "S", exact: true }).nth(1).click();
      await part2Card.getByRole("button", { name: "Đ", exact: true }).nth(2).click();
      await part2Card.getByRole("button", { name: "S", exact: true }).nth(3).click();

      // Part III decimal + ± sign toggle (-12.5 <-> 12.5)
      const part3Input = page.locator("#trial-part3-1");
      const signBtn = page.getByRole("button", {
        name: "Đổi dấu âm dương câu 1 Phần III",
      });
      await part3Input.fill("12.5");
      await signBtn.click();
      await expect(part3Input).toHaveValue("-12.5");
      await signBtn.click();
      await expect(part3Input).toHaveValue("12.5");
      await signBtn.click();
      await expect(part3Input).toHaveValue("-12.5");

      // Backdate sessionStorage startedAtMs to trigger 00:00 "Hết giờ gợi ý" without auto-submit
      await page.evaluate((examId: string) => {
        const key = `wdh_trial_state_${examId}`;
        const raw = window.sessionStorage.getItem(key);
        const parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
        parsed.startedAtMs = Date.now() - 65_000;
        window.sessionStorage.setItem(key, JSON.stringify(parsed));
      }, pdfTrialId);

      await page.reload({ waitUntil: "networkidle" });
      await expect(page.locator("header")).toContainText("Hết giờ gợi ý");
      await expect(
        page.getByRole("button", { name: "Nộp bài & Xem điểm ngay" })
      ).toBeVisible();
      await expect(part3Input).toHaveValue("-12.5");

      // Answered-count progress pill updates before submission
      await expect(page.locator("body")).toContainText("Đã chọn 4 / 4 câu");

      // Submit trial exam via confirmation modal ("Quay lại làm tiếp" cancels, "Xác nhận nộp bài" submits)
      await page.getByRole("button", { name: "Nộp bài & Xem điểm ngay" }).click();
      const submitDialog = page.getByRole("dialog");
      await expect(submitDialog).toBeVisible();
      await expect(submitDialog).toContainText("4 / 4");
      await submitDialog
        .getByRole("button", { name: "Quay lại làm tiếp" })
        .click();
      await expect(submitDialog).toHaveCount(0);

      await page.getByRole("button", { name: "Nộp bài & Xem điểm ngay" }).click();
      await expect(page.getByRole("dialog")).toBeVisible();
      await Promise.all([
        page.waitForResponse(
          (res) =>
            res.url().includes(`/api/public/trial-exams/${pdfTrialId}/submit`) &&
            res.status() === 201
        ),
        page
          .getByRole("dialog")
          .getByRole("button", { name: "Xác nhận nộp bài" })
          .click(),
      ]);

      await expect(page.locator("body")).toContainText("/ 8 điểm trắc nghiệm");
      await expect(page.locator("body")).toContainText("Bạn chọn: B");
      await expect(page.locator("body")).toContainText("Bạn chọn: -12.5");
      await expect(page.locator("body")).toContainText(
        "Đề gốc gồm thêm 1 câu Tự luận (Phần IV"
      );
      await expect(page.locator("body")).toContainText(
        "Mở khóa Đáp án chi tiết từng câu"
      );
      await expect(page.locator("body")).toContainText(
        "(Đề này chưa đính kèm file PDF hoặc video chữa bài.)"
      );

      // Simulate 500 on GET /api/public/trial-submissions/[id] during reload, then recover
      await page.route("**/api/public/trial-submissions/*", async (route) => {
        if (route.request().method() === "GET") {
          await route.fulfill({
            status: 500,
            contentType: "application/json",
            body: JSON.stringify({ error: "Lỗi máy chủ tạm thời QA" }),
          });
          return;
        }
        await route.continue();
      });

      await page.reload({ waitUntil: "networkidle" });
      await expect(page.locator("body")).toContainText(
        "Lỗi máy chủ tạm thời QA"
      );
      const retryFetchBtn = page.getByRole("button", {
        name: "Thử tải lại kết quả",
      });
      await expect(retryFetchBtn).toBeVisible();

      await page.unroute("**/api/public/trial-submissions/*");
      await Promise.all([
        page.waitForResponse(
          (res) =>
            res.url().includes("/api/public/trial-submissions/") &&
            res.request().method() === "GET" &&
            res.status() === 200
        ),
        retryFetchBtn.click(),
      ]);
      await expect(page.locator("body")).toContainText(
        "Mở khóa Đáp án chi tiết từng câu"
      );

      // Clean reload automatically restores locked result via GET /api/public/trial-submissions/[id]
      await Promise.all([
        page.waitForResponse(
          (res) =>
            res.url().includes("/api/public/trial-submissions/") &&
            res.request().method() === "GET" &&
            res.status() === 200
        ),
        page.reload({ waitUntil: "networkidle" }),
      ]);
      await expect(page.locator("body")).toContainText(
        "Mở khóa Đáp án chi tiết từng câu"
      );

      // Unlock solution and verify unlocked no-material notice persists across reload
      await page.locator("#trial-lead-fullname").fill("Phụ Huynh Thi Thử");
      await page.locator("#trial-lead-phone").fill(TRIAL_UNLOCK_LEAD_PHONE);
      await Promise.all([
        page.waitForResponse(
          (res) =>
            res.url().includes("/api/public/trial-submissions/") &&
            res.url().endsWith("/unlock") &&
            res.status() === 200
        ),
        page
          .getByRole("button", { name: "Mở khóa đáp án & lời giải ngay" })
          .click(),
      ]);

      await expect(page.locator("body")).toContainText(
        "Đã mở khóa Đáp án chi tiết & Lời giải"
      );
      await expect(page.locator("body")).toContainText(
        "Đề thi thử này chỉ cung cấp bảng đáp án chi tiết ở trên (chưa có file PDF hoặc video chữa bài)."
      );

      await page.reload({ waitUntil: "networkidle" });
      await expect(page.locator("body")).toContainText(
        "Đã mở khóa Đáp án chi tiết & Lời giải"
      );
      await expect(page.locator("body")).toContainText("Bạn chọn: B");

      // Click "Làm lại đề này" -> confirmation modal ("Hủy" keeps result, "Xác nhận làm lại" resets cleanly)
      await page.getByRole("button", { name: "Làm lại đề này" }).click();
      const retakeDialog = page.getByRole("dialog");
      await expect(retakeDialog).toBeVisible();
      await retakeDialog.getByRole("button", { name: "Hủy" }).click();
      await expect(retakeDialog).toHaveCount(0);
      await expect(page.locator("body")).toContainText(
        "Đã mở khóa Đáp án chi tiết & Lời giải"
      );

      await page.getByRole("button", { name: "Làm lại đề này" }).click();
      await expect(page.getByRole("dialog")).toBeVisible();
      await page
        .getByRole("dialog")
        .getByRole("button", { name: "Xác nhận làm lại" })
        .click();
      await expect(
        page.getByRole("button", { name: "Nộp bài & Xem điểm ngay" })
      ).toBeVisible();
      await expect(page.locator("#trial-part3-1")).toHaveValue("");

      const resetStateRaw = await page.evaluate((examId: string) => {
        return window.sessionStorage.getItem(`wdh_trial_state_${examId}`);
      }, pdfTrialId);
      expect(resetStateRaw).toBeTruthy();
      const resetState = JSON.parse(resetStateRaw!) as {
        submissionId?: string;
        accessToken?: string;
      };
      expect(resetState.submissionId).toBeUndefined();
      expect(resetState.accessToken).toBeUndefined();
    } finally {
      await ctx.close();
    }

    // Part B: PNG image trial exam zoom controls
    const imgCtx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    const imgPage = await imgCtx.newPage();

    try {
      await imgPage.goto(`/t/${tenantA.slug}?next=/trial-exams/${imgTrialId}`, {
        waitUntil: "networkidle",
      });

      await expect(imgPage.locator("body")).toContainText("Đề thi thử (Ảnh)");
      await expect(
        imgPage.locator(`img[alt="Đề thi ${TRIAL_IMG_TITLE}"]`)
      ).toBeVisible();
      await expect(imgPage.locator("body")).toContainText("100%");
      await expect(
        imgPage.getByRole("button", { name: "Đặt lại tỷ lệ 100%" })
      ).toHaveCount(0);

      await imgPage.getByRole("button", { name: "Phóng to ảnh đề thi" }).click();
      await expect(imgPage.locator("body")).toContainText("120%");
      const resetZoomBtn = imgPage.getByRole("button", {
        name: "Đặt lại tỷ lệ 100%",
      });
      await expect(resetZoomBtn).toBeVisible();

      const zoomOutBtn = imgPage.getByRole("button", {
        name: "Thu nhỏ ảnh đề thi",
      });
      await zoomOutBtn.click();
      await zoomOutBtn.click();
      await expect(imgPage.locator("body")).toContainText("80%");

      await resetZoomBtn.click();
      await expect(imgPage.locator("body")).toContainText("100%");
    } finally {
      await imgCtx.close();
    }

    // Part C: Visiting /trial-exams/[examId] without tenant cookie renders tenant guidance instead of 404
    const noTenantCtx = await browser.newContext({
      viewport: { width: 1280, height: 800 },
    });
    const noTenantPage = await noTenantCtx.newPage();
    try {
      const response = await noTenantPage.goto(`/trial-exams/${pdfTrialId}`, {
        waitUntil: "networkidle",
      });
      expect(response?.status()).toBe(200);
      await expect(noTenantPage.locator("body")).toContainText(
        "Chưa chọn không gian lớp học"
      );
      await expect(
        noTenantPage.getByRole("link", { name: "Về trang chủ" })
      ).toBeVisible();
    } finally {
      await noTenantCtx.close();
    }
  });
});
