import { expect, test } from "@playwright/test";
import {
  AttemptStatus,
  BankRoutingMode,
  BillingMode,
  EnrollmentStatus,
  ExamMode,
  Prisma,
  SolutionRevealRule,
  TrueFalseScoringMode,
  UserRole,
} from "@prisma/client";
import { formatVnDisplayDate } from "@/modules/attendance/dates";
import { hashPassword } from "@/modules/auth/password";
import { getVnPeriodMonth } from "@/modules/tuition/bank-routing";
import {
  buildSyntheticPngBuffer,
  clearQaRateLimits,
  getQaRuntime,
  getVnDateIso,
  listR2Objects,
  loginTenantUserViaUi,
  parseExcelBuffer,
  readDownloadBuffer,
  visitTenantEntry,
  withQaDb,
} from "../helpers/qa-client";

const TUITION_COURSE_SLUG = "qa-spec3-tuition-course";
const ATTENDANCE_COURSE_SLUG = "qa-spec3-att-course";
const MATRIX_COURSE_SLUG = "qa-spec3-matrix-course";

const TUITION_STUDENT_PHONE = "0915555501";
const ATT_STUDENT1_PHONE = "0915555511";
const ATT_STUDENT1_PARENT_PHONE = "0985555511";
const ATT_STUDENT2_PHONE = "0915555512";
const ATT_STUDENT2_PARENT_PHONE = "0985555512";
const MATRIX_STUDENT_PHONES = [
  "0915555521",
  "0915555522",
  "0915555523",
  "0915555524",
];
const TRIAL_GUEST_PHONE = "0916666601";

function toJsonInput(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

test.describe("Spec 3: Tuition Paywall/VietQR, Attendance/Zalo, Progress Matrix/Excel & Trial Leads", () => {
  async function cleanupSpec3Data(): Promise<void> {
    const runtime = getQaRuntime();
    await clearQaRateLimits(runtime.databaseUrl);
    await withQaDb(runtime.databaseUrl, async (db) => {
      await db.course.deleteMany({
        where: {
          tenantId: runtime.seed.tenantA.id,
          slug: {
            in: [
              TUITION_COURSE_SLUG,
              ATTENDANCE_COURSE_SLUG,
              MATRIX_COURSE_SLUG,
            ],
          },
        },
      });
      await db.exam.deleteMany({
        where: {
          tenantId: runtime.seed.tenantA.id,
          title: {
            in: [
              "Đề kiểm tra Paywall Spec 3",
              "Đề Matrix 1 Spec 3",
              "Đề Matrix 2 Spec 3",
            ],
          },
        },
      });
      await db.trialExamSubmission.deleteMany({
        where: {
          tenantId: runtime.seed.tenantA.id,
          lead: { phone: TRIAL_GUEST_PHONE },
        },
      });
      await db.trialLead.deleteMany({
        where: {
          tenantId: runtime.seed.tenantA.id,
          phone: TRIAL_GUEST_PHONE,
        },
      });
      await db.user.deleteMany({
        where: {
          tenantId: runtime.seed.tenantA.id,
          phone: {
            in: [
              TUITION_STUDENT_PHONE,
              ATT_STUDENT1_PHONE,
              ATT_STUDENT2_PHONE,
              ...MATRIX_STUDENT_PHONES,
            ],
          },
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
    await cleanupSpec3Data();
  });

  test.beforeEach(async () => {
    await clearQaRateLimits(getQaRuntime().databaseUrl);
  });

  test.afterAll(async () => {
    await cleanupSpec3Data();
  });

  test("1. Tuition MONTHLY ROTATE_BY_CAP paywall blocks paid lesson, allows free preview & exam history, supports ADJUST + WebP VietQR + 1-click approve", async ({
    browser,
  }) => {
    test.setTimeout(90_000);
    const runtime = getQaRuntime();
    const studentPass = "TuitionQa@2026";
    const passwordHash = await hashPassword(studentPass);

    const fixture = await withQaDb(runtime.databaseUrl, async (db) => {
      const course = await db.course.create({
        data: {
          tenantId: runtime.seed.tenantA.id,
          title: "Khóa Học Phí Spec 3",
          slug: TUITION_COURSE_SLUG,
          gradeLevel: "Lớp 12",
          isPublished: true,
          sortOrder: 91,
        },
      });
      const term = await db.term.create({
        data: {
          courseId: course.id,
          title: "Học kỳ Paywall Spec 3",
          isPublished: true,
          sortOrder: 1,
        },
      });
      const chapter = await db.chapter.create({
        data: {
          termId: term.id,
          title: "Chương Paywall Spec 3",
          isFreePreview: false,
          isPublished: true,
          sortOrder: 1,
        },
      });
      const freeLesson = await db.lesson.create({
        data: {
          chapterId: chapter.id,
          title: "Bài 1: Học thử miễn phí Spec 3",
          contentNote: "Nội dung học thử miễn phí Spec 3",
          isFreePreview: true,
          isPublished: true,
          sortOrder: 1,
        },
      });
      const paidLesson = await db.lesson.create({
        data: {
          chapterId: chapter.id,
          title: "Bài 2: Bài giảng cần học phí Spec 3",
          contentNote: "Nội dung bài có phí Spec 3 đã mở khóa",
          isFreePreview: false,
          isPublished: true,
          sortOrder: 2,
        },
      });
      const classGroup = await db.classGroup.create({
        data: {
          tenantId: runtime.seed.tenantA.id,
          courseId: course.id,
          name: "Ca Học Phí MONTHLY Spec 3",
          joinCode: "SPEC3HP",
          billingMode: BillingMode.MONTHLY,
          tuitionAmount: 600_000,
          bankRoutingMode: BankRoutingMode.ROTATE_BY_CAP,
          autoApproveJoin: true,
          isActive: true,
        },
      });
      const exam = await db.exam.create({
        data: {
          tenantId: runtime.seed.tenantA.id,
          courseId: course.id,
          lessonId: paidLesson.id,
          title: "Đề kiểm tra Paywall Spec 3",
          mode: ExamMode.PRACTICE,
          isPublicTrial: false,
          isFreePreview: false,
          examPdfKey: runtime.seed.tenantA.exams.gdpt2018.examPdfKey,
          solutionRevealRule: SolutionRevealRule.IMMEDIATELY,
          durationMinutes: 30,
          maxAttempts: 5,
          trueFalseScoringMode: TrueFalseScoringMode.PROGRESSIVE_2018,
          questionsSchemaJson: toJsonInput({
            part1: [
              { questionNumber: 1, maxScore: 5 },
              { questionNumber: 2, maxScore: 5 },
            ],
            part2: [],
            part3: [],
            part4: [],
          }),
          answerKeyJson: toJsonInput({
            part1: { "1": "A", "2": "B" },
            part2: {},
            part3: {},
          }),
          totalMaxScore: 10,
          isPublished: true,
        },
      });

      const student = await db.user.create({
        data: {
          tenantId: runtime.seed.tenantA.id,
          phone: TUITION_STUDENT_PHONE,
          passwordHash,
          fullName: "Nguyễn Thị Học Phí QA",
          schoolGrade: "12A2",
          role: UserRole.STUDENT,
          mustChangePassword: false,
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

      return {
        course,
        freeLesson,
        paidLesson,
        classGroup,
        exam,
        student,
      };
    });

    const studentContext = await browser.newContext();
    const studentPage = await studentContext.newPage();
    const teacherContext = await browser.newContext();
    const teacherPage = await teacherContext.newPage();

    try {
      // Student submits 1 exam BEFORE first BillingCycle is issued so history exists.
      await loginTenantUserViaUi(studentPage, {
        tenantSlug: runtime.seed.tenantA.slug,
        phone: TUITION_STUDENT_PHONE,
        password: studentPass,
        expectedUrl: /\/student/,
      });
      await studentPage.goto(
        `/student/exams/${fixture.exam.id}?classGroupId=${fixture.classGroup.id}`
      );
      await studentPage.waitForLoadState("networkidle");
      await studentPage
        .getByRole("button", { name: "Bắt đầu làm bài" })
        .click();
      await studentPage
        .getByRole("button", { name: "Câu 1 Phần I chọn A" })
        .click();
      await studentPage
        .getByRole("button", { name: "Câu 2 Phần I chọn B" })
        .click();
      await studentPage
        .getByRole("button", { name: "Nộp bài" })
        .first()
        .click();
      await studentPage
        .getByRole("button", { name: "Xác nhận nộp bài" })
        .click();
      await expect(studentPage.locator("body")).toContainText("Đã chấm điểm");
      await expect(studentPage.locator("body")).toContainText("10/10");

      // Teacher creates first BillingCycle for this MONTHLY (ROTATE_BY_CAP) class.
      await loginTenantUserViaUi(teacherPage, {
        tenantSlug: runtime.seed.tenantA.slug,
        phone: runtime.seed.tenantA.teacher.phone,
        password: runtime.seed.tenantA.teacher.password,
        expectedUrl: /\/admin/,
      });
      await teacherPage.goto("/admin/tuition");
      await teacherPage.waitForLoadState("networkidle");

      await teacherPage
        .getByRole("tab", { name: /Phát hành đợt thu tháng/i })
        .click();
      await teacherPage
        .locator("#cycle-class-group")
        .selectOption(fixture.classGroup.id);
      await teacherPage
        .locator("#cycle-period-month")
        .fill(getVnPeriodMonth(new Date()));
      await teacherPage
        .locator("#cycle-title")
        .fill("Học phí tháng Spec 3 ROTATE_BY_CAP");
      await teacherPage.locator("#cycle-amount").fill("600000");
      await teacherPage.locator("#cycle-due-date").fill(getVnDateIso(7));
      await teacherPage.locator("#cycle-grace-days").fill("5");
      await teacherPage
        .getByRole("button", {
          name: /Phát hành đợt thu & Tạo hóa đơn cả lớp/i,
        })
        .click();
      await expect(teacherPage.locator("body")).toContainText(
        "Học phí tháng Spec 3 ROTATE_BY_CAP"
      );

      // Student opens course and clicks paid lesson (isFreePreview = false) -> blocked by Paywall
      await studentPage.goto(
        `/student/classes/${fixture.classGroup.id}?lessonId=${fixture.paidLesson.id}`
      );
      await studentPage.waitForLoadState("networkidle");
      await expect(studentPage.locator("body")).toContainText(
        "Hoàn tất học phí kỳ đầu để mở khóa toàn bộ lớp học"
      );
      const openSyllabusBtn = studentPage.getByRole("button", {
        name: "Mở danh sách bài học",
      });
      if (await openSyllabusBtn.isVisible()) {
        await openSyllabusBtn.click();
      }
      await studentPage
        .getByRole("button", { name: new RegExp(fixture.paidLesson.title) })
        .click();
      await expect(studentPage.locator("body")).toContainText(
        "Bài học này đang chờ hoàn tất học phí"
      );
      await expect(studentPage.locator("body")).not.toContainText(
        "Nội dung bài có phí Spec 3 đã mở khóa"
      );

      // Student can still view isFreePreview = true lesson
      if (await openSyllabusBtn.isVisible()) {
        await openSyllabusBtn.click();
      }
      await studentPage
        .getByRole("button", { name: new RegExp(fixture.freeLesson.title) })
        .click();
      await expect(studentPage.locator("body")).toContainText(
        "Nội dung học thử miễn phí Spec 3"
      );

      // Student can still view previously submitted exam history even while Paywall blocks retaking
      await studentPage.goto(
        `/student/exams/${fixture.exam.id}?classGroupId=${fixture.classGroup.id}`
      );
      await studentPage.waitForLoadState("networkidle");
      await expect(studentPage.locator("body")).toContainText(
        "Lịch sử bài đã nộp (1)"
      );
      await expect(studentPage.locator("body")).toContainText("10/10");
      await expect(
        studentPage.getByRole("button", { name: "Bắt đầu làm bài" })
      ).toHaveCount(0);

      // Teacher filters ALL invoices, opens detail of Nguyễn Thị Học Phí QA, adjusts amount -100,000đ + note
      await teacherPage
        .getByRole("tab", { name: /Duyệt học phí/i })
        .click();
      await teacherPage.locator("#tuition-status-filter").selectOption("ALL");
      await teacherPage
        .locator("#tuition-class-filter")
        .selectOption(fixture.classGroup.id);

      const invoiceRow = teacherPage
        .locator("tbody tr:visible, article:visible")
        .filter({ hasText: "Nguyễn Thị Học Phí QA" })
        .first();
      await expect(invoiceRow).toBeVisible();
      await invoiceRow.getByRole("button", { name: "Chi tiết" }).click();

      await teacherPage
        .getByRole("button", { name: "Điều chỉnh số tiền" })
        .click();
      await teacherPage.locator("#adjust-amount-input").fill("500000");
      await teacherPage
        .locator("#adjust-note-input")
        .fill("Giảm 100.000đ học bổng QA Spec 3");
      await teacherPage
        .getByRole("button", { name: "Lưu điều chỉnh số tiền" })
        .click();
      await expect(teacherPage.locator("body")).toContainText(/500\.000/);

      await teacherPage
        .getByRole("button", { name: "Đóng cửa sổ", exact: true })
        .click();

      // Student opens /student/tuition, verifies new amount & adjustmentNote, uploads WebP receipt
      await studentPage.goto("/student/tuition");
      await studentPage.waitForLoadState("networkidle");
      await expect(studentPage.locator("body")).toContainText(/500\.000/);
      await expect(studentPage.locator("body")).toContainText(
        "Giảm 100.000đ học bổng QA Spec 3"
      );

      await studentPage
        .getByRole("button", { name: /Đóng học phí \(VietQR\)/i })
        .first()
        .click();
      await expect(
        studentPage.locator("#vietqr-modal-title")
      ).toBeVisible();
      await expect(studentPage.getByRole("dialog")).toContainText(/500\.000/);

      const qrImg = studentPage.locator('img[alt*="QR"]');
      await expect(qrImg).toBeVisible();

      const r2BeforeReceipt = await listR2Objects(runtime.r2BaseUrl);
      await studentPage
        .locator("#tuition-receipt-file-input")
        .setInputFiles({
          name: "bien-lai-spec3.png",
          mimeType: "image/png",
          buffer: buildSyntheticPngBuffer(80, 80),
        });

      await studentPage
        .getByRole("button", { name: "Gửi xác nhận đã đóng" })
        .click();
      await expect(studentPage.locator("#vietqr-modal-title")).toHaveCount(0);

      const r2AfterReceipt = await listR2Objects(runtime.r2BaseUrl);
      const uploadedReceiptWebp = r2AfterReceipt.objects.find(
        (obj) =>
          !r2BeforeReceipt.keys.includes(obj.key) &&
          obj.key.startsWith(`tenants/${runtime.seed.tenantA.id}/`) &&
          obj.contentType === "image/webp"
      );
      expect(uploadedReceiptWebp).toBeTruthy();

      // Teacher sees PENDING_REVIEW and 1-click approves (`Duyệt`)
      await teacherPage.reload({ waitUntil: "networkidle" });
      await teacherPage
        .locator("#tuition-class-filter")
        .selectOption(fixture.classGroup.id);
      const pendingInvoiceRow = teacherPage
        .locator("tbody tr:visible, article:visible")
        .filter({ hasText: "Nguyễn Thị Học Phí QA" })
        .first();
      await Promise.all([
        teacherPage.waitForResponse(
          (res) =>
            res.url().includes("/api/admin/tuition/invoices/") &&
            res.request().method() === "PATCH" &&
            res.ok()
        ),
        pendingInvoiceRow
          .getByRole("button", { name: "Duyệt", exact: true })
          .click(),
      ]);
      await expect(teacherPage.locator("body")).toContainText(
        "Đã xác nhận thanh toán học phí (mở khóa học liệu tự động)."
      );

      // Student reloads previously locked lesson AND exam -> UNLOCKED immediately!
      await studentPage.goto(
        `/student/classes/${fixture.classGroup.id}?lessonId=${fixture.paidLesson.id}`
      );
      await studentPage.waitForLoadState("networkidle");
      await expect(studentPage.locator("body")).toContainText(
        "Nội dung bài có phí Spec 3 đã mở khóa"
      );
      await expect(studentPage.locator("body")).not.toContainText(
        "Bài học này đang chờ hoàn tất học phí"
      );

      await studentPage.goto(
        `/student/exams/${fixture.exam.id}?classGroupId=${fixture.classGroup.id}`
      );
      await studentPage.waitForLoadState("networkidle");
      await expect(
        studentPage.getByRole("button", { name: /Làm lại|Bắt đầu làm bài/i })
      ).toBeVisible();
    } finally {
      await studentContext.close();
      await teacherContext.close();
    }
  });

  test("2. Attendance consecutive ABSENT >= 2 warning, LATE + makeup Lesson, Zalo links & student attendance history", async ({
    browser,
  }) => {
    test.setTimeout(90_000);
    const runtime = getQaRuntime();
    const studentPass = "AttQa@2026";
    const passwordHash = await hashPassword(studentPass);

    const fixture = await withQaDb(runtime.databaseUrl, async (db) => {
      const course = await db.course.create({
        data: {
          tenantId: runtime.seed.tenantA.id,
          title: "Khóa Điểm Danh Spec 3",
          slug: ATTENDANCE_COURSE_SLUG,
          gradeLevel: "Lớp 12",
          isPublished: true,
          sortOrder: 92,
        },
      });
      const term = await db.term.create({
        data: {
          courseId: course.id,
          title: "Học kỳ Điểm Danh Spec 3",
          isPublished: true,
          sortOrder: 1,
        },
      });
      const chapter = await db.chapter.create({
        data: {
          termId: term.id,
          title: "Chương Điểm Danh Spec 3",
          isPublished: true,
          sortOrder: 1,
        },
      });
      const makeupLesson = await db.lesson.create({
        data: {
          chapterId: chapter.id,
          title: "Bài giảng học bù Spec 3",
          contentNote: "Ôn lại kiến thức buổi vắng Spec 3",
          isPublished: true,
          sortOrder: 1,
        },
      });
      const classGroup = await db.classGroup.create({
        data: {
          tenantId: runtime.seed.tenantA.id,
          courseId: course.id,
          name: "Ca Điểm Danh Zalo Spec 3",
          joinCode: "SPEC3DD",
          billingMode: BillingMode.FREE,
          tuitionAmount: 0,
          zaloGroupUrl: "https://zalo.me/g/qaspec3group",
          autoApproveJoin: true,
          isActive: true,
        },
      });

      const student1 = await db.user.create({
        data: {
          tenantId: runtime.seed.tenantA.id,
          phone: ATT_STUDENT1_PHONE,
          parentPhone: ATT_STUDENT1_PARENT_PHONE,
          passwordHash,
          fullName: "Học Sinh Vắng Hai Buổi",
          schoolGrade: "12A1",
          role: UserRole.STUDENT,
          mustChangePassword: false,
          isActive: true,
        },
      });
      const student2 = await db.user.create({
        data: {
          tenantId: runtime.seed.tenantA.id,
          phone: ATT_STUDENT2_PHONE,
          parentPhone: ATT_STUDENT2_PARENT_PHONE,
          passwordHash,
          fullName: "Học Sinh Đi Muộn",
          schoolGrade: "12A1",
          role: UserRole.STUDENT,
          mustChangePassword: false,
          isActive: true,
        },
      });
      await db.enrollment.createMany({
        data: [
          {
            userId: student1.id,
            classGroupId: classGroup.id,
            status: EnrollmentStatus.ACTIVE,
          },
          {
            userId: student2.id,
            classGroupId: classGroup.id,
            status: EnrollmentStatus.ACTIVE,
          },
        ],
      });

      return { course, makeupLesson, classGroup, student1, student2 };
    });

    const teacherContext = await browser.newContext();
    const teacherPage = await teacherContext.newPage();
    const studentContext = await browser.newContext();
    const studentPage = await studentContext.newPage();

    try {
      await loginTenantUserViaUi(teacherPage, {
        tenantSlug: runtime.seed.tenantA.slug,
        phone: runtime.seed.tenantA.teacher.phone,
        password: runtime.seed.tenantA.teacher.password,
        expectedUrl: /\/admin/,
      });

      await teacherPage.goto("/admin/attendance");
      await teacherPage.waitForLoadState("networkidle");

      const classSelect = teacherPage.locator("#attendance-class-select");
      if ((await classSelect.inputValue()) !== fixture.classGroup.id) {
        await Promise.all([
          teacherPage.waitForResponse(
            (res) =>
              res.request().method() === "GET" &&
              res
                .url()
                .includes(
                  `/api/admin/class-groups/${fixture.classGroup.id}/sessions`
                ) &&
              res.ok()
          ),
          classSelect.selectOption(fixture.classGroup.id),
        ]);
      }

      const openSessionButton = teacherPage.getByRole("button", {
        name: "Mở điểm danh",
      });

      // Session 1: Yesterday -> mark Student 1 ABSENT so consecutive count reaches 1.
      const yesterdayVn = getVnDateIso(-1);
      await teacherPage.locator("#attendance-date-input").fill(yesterdayVn);
      await Promise.all([
        teacherPage.waitForResponse(
          (res) =>
            res.request().method() === "POST" &&
            res
              .url()
              .includes(
                `/api/admin/class-groups/${fixture.classGroup.id}/sessions`
              ) &&
            res.ok()
        ),
        openSessionButton.click(),
      ]);
      await expect(
        teacherPage.getByRole("heading", {
          name: new RegExp(
            `Buổi học ngày ${formatVnDisplayDate(yesterdayVn)}`
          ),
        })
      ).toBeVisible();
      await expect(teacherPage.locator("#makeup-lesson-select")).toBeVisible();

      const yestStudent1Card = teacherPage
        .locator("article")
        .filter({ hasText: "Học Sinh Vắng Hai Buổi" })
        .first();
      await Promise.all([
        teacherPage.waitForResponse(
          (res) =>
            res.url().includes("/api/admin/attendance/sessions/") &&
            res.request().method() === "PATCH" &&
            res.status() === 200
        ),
        yestStudent1Card
          .getByRole("button", { name: "Vắng KP", exact: true })
          .click(),
      ]);
      await expect(yestStudent1Card).toContainText("Vắng không phép");

      // Session 2: Today -> mark Student 1 ABSENT (triggers >= 2 warning), mark Student 2 LATE, attach makeup lesson.
      const todayVn = getVnDateIso(0);
      await teacherPage.locator("#attendance-date-input").fill(todayVn);
      await Promise.all([
        teacherPage.waitForResponse(
          (res) =>
            res.request().method() === "POST" &&
            res
              .url()
              .includes(
                `/api/admin/class-groups/${fixture.classGroup.id}/sessions`
              ) &&
            res.ok()
        ),
        openSessionButton.click(),
      ]);
      await expect(
        teacherPage.getByRole("heading", {
          name: new RegExp(`Buổi học ngày ${formatVnDisplayDate(todayVn)}`),
        })
      ).toBeVisible();
      await expect(teacherPage.locator("#makeup-lesson-select")).toBeVisible();

      await Promise.all([
        teacherPage.waitForResponse(
          (res) =>
            res.url().includes("/api/admin/attendance/sessions/") &&
            res.request().method() === "PATCH" &&
            res.status() === 200
        ),
        teacherPage
          .locator("#makeup-lesson-select")
          .selectOption(fixture.makeupLesson.id),
      ]);

      const todayStudent1Card = teacherPage
        .locator("article")
        .filter({ hasText: "Học Sinh Vắng Hai Buổi" })
        .first();
      await Promise.all([
        teacherPage.waitForResponse(
          (res) =>
            res.url().includes("/api/admin/attendance/sessions/") &&
            res.request().method() === "PATCH" &&
            res.status() === 200
        ),
        todayStudent1Card
          .getByRole("button", { name: "Vắng KP", exact: true })
          .click(),
      ]);
      await expect(todayStudent1Card).toContainText(
        "Vắng KP liên tiếp 2 buổi"
      );

      const todayStudent2Card = teacherPage
        .locator("article")
        .filter({ hasText: "Học Sinh Đi Muộn" })
        .first();
      await Promise.all([
        teacherPage.waitForResponse(
          (res) =>
            res.url().includes("/api/admin/attendance/sessions/") &&
            res.request().method() === "PATCH" &&
            res.status() === 200
        ),
        todayStudent2Card
          .getByRole("button", { name: "Đi muộn", exact: true })
          .click(),
      ]);
      await expect(todayStudent2Card).toContainText("Đi muộn");

      // Verify class Zalo group link & individual parent Zalo links (`https://zalo.me/<parentPhone>`).
      const groupZaloLink = teacherPage.getByRole("link", {
        name: "Mở nhóm Zalo lớp",
      });
      await expect(groupZaloLink).toHaveAttribute(
        "href",
        "https://zalo.me/g/qaspec3group"
      );

      await expect(
        teacherPage.locator(
          `a[href="https://zalo.me/${ATT_STUDENT1_PARENT_PHONE}"]`
        )
      ).toBeVisible();
      await expect(
        teacherPage.locator(
          `a[href="https://zalo.me/${ATT_STUDENT2_PARENT_PHONE}"]`
        )
      ).toBeVisible();

      // Verify makeup <select> includes termTitle › chapterTitle › title
      await expect(teacherPage.locator("#makeup-lesson-select")).toContainText(
        "Học kỳ Điểm Danh Spec 3 › Chương Điểm Danh Spec 3 › Bài giảng học bù Spec 3"
      );

      // Verify Attendance SSR initial load preserves zaloGroupUrl & studentParentPhone
      await withQaDb(runtime.databaseUrl, async (db) => {
        await db.course.update({
          where: { id: fixture.course.id },
          data: { sortOrder: -100 },
        });
      });
      try {
        await teacherPage.goto("/admin/attendance", {
          waitUntil: "networkidle",
        });
        await expect(
          teacherPage.locator("#attendance-class-select")
        ).toHaveValue(fixture.classGroup.id);
        await expect(
          teacherPage.getByRole("link", { name: "Mở nhóm Zalo lớp" })
        ).toHaveAttribute("href", "https://zalo.me/g/qaspec3group");
        await expect(
          teacherPage.locator(
            `a[href="https://zalo.me/${ATT_STUDENT1_PARENT_PHONE}"]`
          )
        ).toBeVisible();
      } finally {
        await withQaDb(runtime.databaseUrl, async (db) => {
          await db.course.update({
            where: { id: fixture.course.id },
            data: { sortOrder: 92 },
          });
        });
      }

      // Student 1 logs in and checks `/student` attendance history + makeup lesson link.
      await loginTenantUserViaUi(studentPage, {
        tenantSlug: runtime.seed.tenantA.slug,
        phone: ATT_STUDENT1_PHONE,
        password: studentPass,
        expectedUrl: /\/student/,
      });

      await expect(
        studentPage.locator("#makeup-lessons-heading")
      ).toBeVisible();
      await expect(studentPage.locator("body")).toContainText(
        fixture.makeupLesson.title
      );
      const makeupLink = studentPage
        .getByRole("link", { name: "Xem bài học bù" })
        .first();
      await expect(makeupLink).toHaveAttribute(
        "href",
        new RegExp(`/student/classes/${fixture.classGroup.id}`)
      );
      await expect(
        studentPage.locator("#student-attendance-heading")
      ).toBeVisible();
      await expect(studentPage.locator("body")).toContainText("Vắng không phép");
    } finally {
      await teacherContext.close();
      await studentContext.close();
    }
  });

  test("3. Student progress matrix displays all 4 heatmap tiers, attempt counts, name masking & exports 2-sheet Excel", async ({
    browser,
  }) => {
    test.setTimeout(90_000);
    const runtime = getQaRuntime();
    const dummyPassHash = await hashPassword("MatrixQa@2026");

    const fixture = await withQaDb(runtime.databaseUrl, async (db) => {
      const course = await db.course.create({
        data: {
          tenantId: runtime.seed.tenantA.id,
          title: "Khóa Tổng Hợp Matrix Spec 3",
          slug: MATRIX_COURSE_SLUG,
          gradeLevel: "Lớp 12",
          isPublished: true,
          sortOrder: 93,
        },
      });
      const term = await db.term.create({
        data: {
          courseId: course.id,
          title: "Học kỳ Matrix",
          isPublished: true,
          sortOrder: 1,
        },
      });
      const chapter = await db.chapter.create({
        data: {
          termId: term.id,
          title: "Chương Matrix",
          isPublished: true,
          sortOrder: 1,
        },
      });
      const lesson = await db.lesson.create({
        data: {
          chapterId: chapter.id,
          title: "Bài Matrix",
          isPublished: true,
          sortOrder: 1,
        },
      });
      const classGroup = await db.classGroup.create({
        data: {
          tenantId: runtime.seed.tenantA.id,
          courseId: course.id,
          name: "Ca Matrix Spec 3",
          joinCode: "SPEC3MX",
          billingMode: BillingMode.FREE,
          tuitionAmount: 0,
          autoApproveJoin: true,
          isActive: true,
        },
      });

      const schemaJson = toJsonInput({
        part1: [{ questionNumber: 1, maxScore: 10 }],
        part2: [],
        part3: [],
        part4: [],
      });
      const keyJson = toJsonInput({
        part1: { "1": "A" },
        part2: {},
        part3: {},
      });

      const exam1 = await db.exam.create({
        data: {
          tenantId: runtime.seed.tenantA.id,
          courseId: course.id,
          lessonId: lesson.id,
          title: "Đề Matrix 1 Spec 3",
          mode: ExamMode.PRACTICE,
          examPdfKey: runtime.seed.tenantA.exams.gdpt2018.examPdfKey,
          solutionRevealRule: SolutionRevealRule.IMMEDIATELY,
          durationMinutes: 30,
          maxAttempts: 5,
          trueFalseScoringMode: TrueFalseScoringMode.PROGRESSIVE_2018,
          questionsSchemaJson: schemaJson,
          answerKeyJson: keyJson,
          totalMaxScore: 10,
          isPublished: true,
        },
      });
      const exam2 = await db.exam.create({
        data: {
          tenantId: runtime.seed.tenantA.id,
          courseId: course.id,
          lessonId: lesson.id,
          title: "Đề Matrix 2 Spec 3",
          mode: ExamMode.PRACTICE,
          examPdfKey: runtime.seed.tenantA.exams.gdpt2018.examPdfKey,
          solutionRevealRule: SolutionRevealRule.IMMEDIATELY,
          durationMinutes: 30,
          maxAttempts: 5,
          trueFalseScoringMode: TrueFalseScoringMode.PROGRESSIVE_2018,
          questionsSchemaJson: schemaJson,
          answerKeyJson: keyJson,
          totalMaxScore: 10,
          isPublished: true,
        },
      });

      const studentDefs = [
        { phone: MATRIX_STUDENT_PHONES[0], fullName: "Đoàn Văn An" },
        { phone: MATRIX_STUDENT_PHONES[1], fullName: "Trần Minh Bình" },
        { phone: MATRIX_STUDENT_PHONES[2], fullName: "Lê Hải Cường" },
        { phone: MATRIX_STUDENT_PHONES[3], fullName: "Phạm Bảo Dung" },
      ];

      const students = [];
      for (const def of studentDefs) {
        const user = await db.user.create({
          data: {
            tenantId: runtime.seed.tenantA.id,
            phone: def.phone,
            passwordHash: dummyPassHash,
            fullName: def.fullName,
            role: UserRole.STUDENT,
            isActive: true,
          },
        });
        await db.enrollment.create({
          data: {
            userId: user.id,
            classGroupId: classGroup.id,
            status: EnrollmentStatus.ACTIVE,
          },
        });
        students.push(user);
      }

      const now = new Date();
      // Student 0 (Đoàn Văn An): 2 attempts on Exam 1 -> best 9.5 (Green) + completed 1, totalAttempts 2
      await db.examAttempt.create({
        data: {
          examId: exam1.id,
          userId: students[0].id,
          classGroupId: classGroup.id,
          status: AttemptStatus.GRADED,
          startedAt: new Date(now.getTime() - 2 * 3_600_000),
          submittedAt: new Date(now.getTime() - 110 * 60_000),
          autoScore: 6,
          totalScore: 6,
          answersJson: toJsonInput({ part1: { "1": "B" }, part2: {}, part3: {} }),
        },
      });
      await db.examAttempt.create({
        data: {
          examId: exam1.id,
          userId: students[0].id,
          classGroupId: classGroup.id,
          status: AttemptStatus.GRADED,
          startedAt: new Date(now.getTime() - 90 * 60_000),
          submittedAt: new Date(now.getTime() - 80 * 60_000),
          autoScore: 9.5,
          totalScore: 9.5,
          answersJson: toJsonInput({ part1: { "1": "A" }, part2: {}, part3: {} }),
        },
      });
      // Student 1 (Trần Minh Bình): 7.0 on Exam 1 (Yellow)
      await db.examAttempt.create({
        data: {
          examId: exam1.id,
          userId: students[1].id,
          classGroupId: classGroup.id,
          status: AttemptStatus.GRADED,
          startedAt: new Date(now.getTime() - 70 * 60_000),
          submittedAt: new Date(now.getTime() - 60 * 60_000),
          autoScore: 7,
          totalScore: 7,
          answersJson: toJsonInput({ part1: { "1": "A" }, part2: {}, part3: {} }),
        },
      });
      // Student 2 (Lê Hải Cường): 3.5 on Exam 2 (Orange)
      await db.examAttempt.create({
        data: {
          examId: exam2.id,
          userId: students[2].id,
          classGroupId: classGroup.id,
          status: AttemptStatus.GRADED,
          startedAt: new Date(now.getTime() - 50 * 60_000),
          submittedAt: new Date(now.getTime() - 40 * 60_000),
          autoScore: 3.5,
          totalScore: 3.5,
          answersJson: toJsonInput({ part1: { "1": "C" }, part2: {}, part3: {} }),
        },
      });
      // Student 3 (Phạm Bảo Dung): 0 attempts -> Pink CHƯA LÀM ĐỀ NÀO

      return { course };
    });

    const teacherContext = await browser.newContext();
    const teacherPage = await teacherContext.newPage();

    try {
      await loginTenantUserViaUi(teacherPage, {
        tenantSlug: runtime.seed.tenantA.slug,
        phone: runtime.seed.tenantA.teacher.phone,
        password: runtime.seed.tenantA.teacher.password,
        expectedUrl: /\/admin/,
      });

      await teacherPage.goto("/admin/reports");
      await teacherPage.waitForLoadState("networkidle");

      await teacherPage
        .getByRole("button", { name: "Bảng tổng hợp làm bài" })
        .click();
      await teacherPage
        .locator("#matrix-course-select")
        .selectOption(fixture.course.id);

      await expect(teacherPage.locator("body")).toContainText("Đoàn Văn An");
      await expect(teacherPage.locator("body")).toContainText("Số đề đã làm");
      await expect(teacherPage.locator("body")).toContainText("Tổng lượt làm");
      await expect(teacherPage.locator("body")).toContainText("CHƯA LÀM ĐỀ NÀO");

      // Heatmap colors across all 4 tiers in student matrix cells (excluding bottom yellow summary row)
      const studentRows = teacherPage.locator("table tbody tr:not(:last-child)");
      await expect(studentRows.locator("td.bg-\\[\\#DCFCE7\\]")).toHaveCount(
        1
      );
      await expect(studentRows.locator("td.bg-\\[\\#FEF9C3\\]")).toHaveCount(
        1
      );
      await expect(studentRows.locator("td.bg-\\[\\#FED7AA\\]")).toHaveCount(
        1
      );
      expect(
        await studentRows.locator("td.bg-\\[\\#FEE2E2\\]").count()
      ).toBeGreaterThanOrEqual(1);

      // Verify both completedExamCount (1) and totalAttemptCount (2) on Đoàn Văn An's row
      const anRow = teacherPage
        .locator("table tr")
        .filter({ hasText: "Đoàn Văn An" })
        .first();
      await expect(anRow).toContainText("9,5");
      await expect(anRow.locator("td").nth(4)).toHaveText("1");
      await expect(anRow.locator("td").nth(5)).toHaveText("2");

      // Switch to SCORE_AND_COUNT mode ("Điểm + Lượt (9,5 · ×2)")
      await teacherPage
        .getByRole("button", { name: "Điểm + Lượt (9,5 · ×2)" })
        .click();
      await expect(anRow).toContainText("9,5 · ×2");

      // Toggle name masking ("Che tên khi đăng công khai") ON then back OFF
      await teacherPage
        .getByRole("button", { name: "Che tên khi đăng công khai" })
        .click();
      await expect(teacherPage.locator("body")).toContainText("Đang che tên HS");
      await expect(teacherPage.locator("table")).not.toContainText(
        "Đoàn Văn An"
      );

      await teacherPage
        .getByRole("button", { name: "Đang che tên HS" })
        .click();
      await expect(teacherPage.locator("body")).toContainText(
        "Che tên khi đăng công khai"
      );
      await expect(teacherPage.locator("table")).toContainText("Đoàn Văn An");

      // Export `.xlsx` and verify 2 worksheets, cell scores, and exam legend sheet with ExcelJS
      const [download] = await Promise.all([
        teacherPage.waitForEvent("download"),
        teacherPage
          .getByRole("link", { name: "Xuất Excel (.xlsx)" })
          .click(),
      ]);
      const excelBuffer = await readDownloadBuffer(download);
      const workbook = await parseExcelBuffer(excelBuffer);

      expect(workbook.worksheets.map((sheet) => sheet.name)).toEqual([
        "Bảng tổng hợp",
        "Danh sách đề",
      ]);

      const sheet1Rows: string[] = [];
      workbook.worksheets[0].eachRow((row) => {
        sheet1Rows.push(JSON.stringify(row.values));
      });
      const anSheetRow = sheet1Rows.find((r) => r.includes("Đoàn Văn An"));
      const binhSheetRow = sheet1Rows.find((r) => r.includes("Trần Minh Bình"));
      const cuongSheetRow = sheet1Rows.find((r) => r.includes("Lê Hải Cường"));
      const dungSheetRow = sheet1Rows.find((r) => r.includes("Phạm Bảo Dung"));

      expect(anSheetRow).toBeTruthy();
      expect(anSheetRow).toContain("9,5");
      expect(binhSheetRow).toContain("7");
      expect(cuongSheetRow).toContain("3,5");
      expect(dungSheetRow).toContain("CHƯA LÀM ĐỀ NÀO");

      const sheet2Rows: string[] = [];
      workbook.worksheets[1].eachRow((row) => {
        sheet2Rows.push(JSON.stringify(row.values));
      });
      const sheet2Text = sheet2Rows.join("\n");
      expect(sheet2Text).toContain("Đề Matrix 1 Spec 3");
      expect(sheet2Text).toContain("Đề Matrix 2 Spec 3");
    } finally {
      await teacherContext.close();
    }
  });

  test("4. Public freemium trial exam scores immediately, unlocks key/PDF on lead submit, increments /admin lead count & exports CSV", async ({
    browser,
  }) => {
    test.setTimeout(90_000);
    const runtime = getQaRuntime();

    const teacherContext = await browser.newContext();
    const teacherPage = await teacherContext.newPage();
    const guestContext = await browser.newContext();
    const guestPage = await guestContext.newPage();

    try {
      // Read initial newLeadCount on Teacher dashboard
      await loginTenantUserViaUi(teacherPage, {
        tenantSlug: runtime.seed.tenantA.slug,
        phone: runtime.seed.tenantA.teacher.phone,
        password: runtime.seed.tenantA.teacher.password,
        expectedUrl: /\/admin/,
      });
      const leadCard = teacherPage.getByRole("link", {
        name: /Học sinh thi thử mới/i,
      });
      const initialLeadText = await leadCard.innerText();
      const initialLeadMatch = initialLeadText.match(/\d+/);
      const initialLeadCount = initialLeadMatch
        ? Number(initialLeadMatch[0])
        : 0;

      // Guest selects tenant and opens public trial exam
      await visitTenantEntry(
        guestPage,
        runtime.seed.tenantA.slug,
        `/trial-exams/${runtime.seed.tenantA.exams.trial.id}`
      );
      await guestPage.waitForLoadState("networkidle");
      await expect(guestPage.locator("body")).toContainText(
        runtime.seed.tenantA.exams.trial.title
      );

      const mobileSheetBtn = guestPage.getByRole("button", {
        name: "Phiếu trả lời",
        exact: true,
      });
      if (await mobileSheetBtn.isVisible()) {
        await mobileSheetBtn.click();
      }

      // Part I (1: B, 2: C, 3: A, 4: D)
      const part1Cards = guestPage.locator("div.rounded-xl").filter({
        has: guestPage.getByRole("button", { name: "A", exact: true }),
      });
      await part1Cards.nth(0).getByRole("button", { name: "B", exact: true }).click();
      await part1Cards.nth(1).getByRole("button", { name: "C", exact: true }).click();
      await part1Cards.nth(2).getByRole("button", { name: "A", exact: true }).click();
      await part1Cards.nth(3).getByRole("button", { name: "D", exact: true }).click();

      // Part II (Q1: Đ Đ S S, Q2: S S Đ Đ)
      const part2Cards = guestPage.locator("div.rounded-xl").filter({
        has: guestPage.getByRole("button", { name: "Đ", exact: true }),
      });
      const q1Buttons = part2Cards.nth(0);
      await q1Buttons.getByRole("button", { name: "Đ", exact: true }).nth(0).click();
      await q1Buttons.getByRole("button", { name: "Đ", exact: true }).nth(1).click();
      await q1Buttons.getByRole("button", { name: "S", exact: true }).nth(2).click();
      await q1Buttons.getByRole("button", { name: "S", exact: true }).nth(3).click();

      const q2Buttons = part2Cards.nth(1);
      await q2Buttons.getByRole("button", { name: "S", exact: true }).nth(0).click();
      await q2Buttons.getByRole("button", { name: "S", exact: true }).nth(1).click();
      await q2Buttons.getByRole("button", { name: "Đ", exact: true }).nth(2).click();
      await q2Buttons.getByRole("button", { name: "Đ", exact: true }).nth(3).click();

      // Part III
      const part3Inputs = guestPage.locator(
        'input[placeholder="Nhập đáp số (VD: 12.5)"]'
      );
      await part3Inputs.nth(0).fill("2026");
      await part3Inputs.nth(1).fill("4,5");

      await guestPage
        .getByRole("button", { name: "Nộp bài & Xem điểm ngay" })
        .click();
      await guestPage
        .getByRole("button", { name: "Xác nhận nộp bài" })
        .click();

      // Score displays immediately while answer key & PDF remain locked
      await expect(guestPage.locator("body")).toContainText(
        "Kết quả chấm tự động"
      );
      await expect(guestPage.locator("body")).toContainText(
        "Mở khóa Đáp án chi tiết & Video chữa bài"
      );
      await expect(
        guestPage.getByRole("link", {
          name: /Xem \/ Tải file Lời giải chi tiết \(PDF\)/i,
        })
      ).toHaveCount(0);

      // Submit guest lead form
      await guestPage
        .locator('input[placeholder="VD: Nguyễn Minh Anh"]')
        .fill("Phạm Khách Thi Thử QA");
      await guestPage
        .locator('input[placeholder="0912345678"]')
        .fill(TRIAL_GUEST_PHONE);
      await guestPage
        .locator('input[placeholder="VD: Lớp 9"]')
        .fill("Lớp 12A3");
      await guestPage.locator('input[type="checkbox"]').check();

      await guestPage
        .getByRole("button", { name: "Mở khóa đáp án & lời giải ngay" })
        .click();

      await expect(guestPage.locator("body")).toContainText(
        "Đã mở khóa Đáp án chi tiết & Lời giải"
      );
      await expect(guestPage.locator("body")).toContainText("Đáp án Phần I:");
      await expect(
        guestPage.getByRole("link", {
          name: /Xem \/ Tải file Lời giải chi tiết \(PDF\)/i,
        })
      ).toBeVisible();

      // Teacher sees incremented newLeadCount on `/admin` and exports Leads CSV
      await teacherPage.goto("/admin");
      await teacherPage.waitForLoadState("networkidle");
      const updatedLeadText = await teacherPage
        .getByRole("link", { name: /Học sinh thi thử mới/i })
        .innerText();
      const updatedLeadMatch = updatedLeadText.match(/\d+/);
      const updatedLeadCount = updatedLeadMatch
        ? Number(updatedLeadMatch[0])
        : 0;
      expect(updatedLeadCount).toBeGreaterThanOrEqual(initialLeadCount + 1);

      await teacherPage.goto("/admin/reports");
      await teacherPage.waitForLoadState("networkidle");
      await teacherPage
        .getByRole("button", { name: /Học sinh thi thử/i })
        .click();
      await expect(teacherPage.locator("body")).toContainText(
        "Phạm Khách Thi Thử QA"
      );

      const [csvDownload] = await Promise.all([
        teacherPage.waitForEvent("download"),
        teacherPage.getByRole("link", { name: "Xuất CSV" }).click(),
      ]);
      const csvText = (await readDownloadBuffer(csvDownload)).toString("utf8");
      expect(csvText).toContain("Phạm Khách Thi Thử QA");
      expect(csvText).toContain(TRIAL_GUEST_PHONE);

      // Verify trial retake confirmation modal
      await guestPage.getByRole("button", { name: "Làm lại đề này" }).click();
      await guestPage.getByRole("button", { name: "Xác nhận làm lại" }).click();
      await expect(
        guestPage.getByRole("button", { name: "Nộp bài & Xem điểm ngay" })
      ).toBeVisible();
    } finally {
      await teacherContext.close();
      await guestContext.close();
    }
  });
});
