import { expect, test } from "@playwright/test";
import { AttemptStatus } from "@prisma/client";
import {
  buildSyntheticPngBuffer,
  clearQaRateLimits,
  formatDatetimeLocal,
  getQaRuntime,
  listR2Objects,
  loginTenantUserViaUi,
  withQaDb,
} from "../helpers/qa-client";
import { buildMinimalValidPdf } from "../helpers/qa-seed";

const SPEC_TERM_TITLE = "Học kỳ QA Spec 2";
const SPEC_CHAPTER_TITLE = "Chương QA Spec 2";
const SPEC_LESSON_TITLE = "Bài QA 1: Tích phân & Tự luận";
const SPEC_DOC_TITLE = "Tài liệu PDF QA Spec 2";
const SPEC_VIDEO_TITLE = "Video QA Spec 2";
const SPEC_EXAM_TITLE = "Đề QA GDPT 2018 4 Phần";
const SPEC_YOUTUBE_URL = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
const SPEC_SOLUTION_YOUTUBE_URL = "https://youtu.be/dQw4w9WgXcQ";

test.describe("Spec 2: Curriculum Authoring, GDPT 2018 4-Part Exam, 2-Phase Timer & Essay Grading", () => {
  async function cleanupSpec2Data(): Promise<void> {
    const runtime = getQaRuntime();
    await clearQaRateLimits(runtime.databaseUrl);
    await withQaDb(runtime.databaseUrl, async (db) => {
      await db.exam.deleteMany({
        where: {
          tenantId: runtime.seed.tenantA.id,
          title: SPEC_EXAM_TITLE,
        },
      });
      await db.term.deleteMany({
        where: {
          courseId: runtime.seed.tenantA.course.id,
          title: SPEC_TERM_TITLE,
        },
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
  }

  test.beforeAll(async () => {
    await cleanupSpec2Data();
  });

  test.afterAll(async () => {
    await cleanupSpec2Data();
  });

  test("Full lifecycle: curriculum R2 PDF/YouTube -> 4-part Regex+Part4 exam -> student Phase 2 WebP submit -> keyboard grading -> Ca 2 close reveal", async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    const runtime = getQaRuntime();

    const teacherContext = await browser.newContext();
    const teacherPage = await teacherContext.newPage();
    const studentContext = await browser.newContext();
    const studentPage = await studentContext.newPage();

    try {
      // Capture initial dashboard waiting-essay badge count before grading workflow.
      await loginTenantUserViaUi(teacherPage, {
        tenantSlug: runtime.seed.tenantA.slug,
        phone: runtime.seed.tenantA.teacher.phone,
        password: runtime.seed.tenantA.teacher.password,
        expectedUrl: /\/admin/,
      });

      const waitingEssayCard = teacherPage.getByRole("link", {
        name: /Bài tự luận chờ chấm/i,
      });
      await expect(waitingEssayCard).toBeVisible();
      const initialWaitingText = await waitingEssayCard.innerText();
      const initialCountMatch = initialWaitingText.match(/\d+/);
      const initialWaitingCount = initialCountMatch
        ? Number(initialCountMatch[0])
        : 0;

      // 1. Teacher builds Term -> Chapter -> Lesson + R2 PDF + YouTube Unlisted
      await teacherPage.goto(`/admin/courses/${runtime.seed.tenantA.course.id}`);
      await teacherPage.waitForLoadState("networkidle");

      await teacherPage.getByRole("tab", { name: /Cây Học liệu/i }).click();
      await teacherPage.getByRole("button", { name: "Thêm học kỳ" }).click();
      await teacherPage.locator("#new-term-title").fill(SPEC_TERM_TITLE);
      await teacherPage.getByRole("button", { name: "Lưu học kỳ" }).click();

      await expect(teacherPage.locator("body")).toContainText(SPEC_TERM_TITLE);

      const createdTerm = await withQaDb(runtime.databaseUrl, async (db) => {
        return db.term.findFirstOrThrow({
          where: {
            courseId: runtime.seed.tenantA.course.id,
            title: SPEC_TERM_TITLE,
          },
          select: { id: true },
        });
      });

      const termSection = teacherPage
        .locator("section")
        .filter({ hasText: SPEC_TERM_TITLE })
        .first();
      await termSection.getByRole("button", { name: "Thêm chương" }).click();
      await teacherPage
        .locator(`#new-chapter-${createdTerm.id}`)
        .fill(SPEC_CHAPTER_TITLE);
      await termSection.getByRole("button", { name: "Lưu chương" }).click();
      await expect(teacherPage.locator("body")).toContainText(
        SPEC_CHAPTER_TITLE
      );

      const createdChapter = await withQaDb(runtime.databaseUrl, async (db) => {
        return db.chapter.findFirstOrThrow({
          where: {
            termId: createdTerm.id,
            title: SPEC_CHAPTER_TITLE,
          },
          select: { id: true },
        });
      });

      const chapterContainer = termSection
        .locator("div")
        .filter({ hasText: SPEC_CHAPTER_TITLE })
        .filter({
          has: teacherPage.getByRole("button", { name: "Thêm bài học" }),
        })
        .last();
      await chapterContainer
        .getByRole("button", { name: "Thêm bài học" })
        .click();
      await teacherPage
        .locator(`#new-lesson-${createdChapter.id}`)
        .fill(SPEC_LESSON_TITLE);
      await teacherPage.getByRole("button", { name: "Lưu bài học" }).click();
      await expect(teacherPage.locator("body")).toContainText(SPEC_LESSON_TITLE);

      const createdLesson = await withQaDb(runtime.databaseUrl, async (db) => {
        return db.lesson.findFirstOrThrow({
          where: {
            chapterId: createdChapter.id,
            title: SPEC_LESSON_TITLE,
          },
          select: { id: true },
        });
      });

      const r2BeforeUpload = await listR2Objects(runtime.r2BaseUrl);
      const lessonContainer = teacherPage
        .locator("div")
        .filter({ hasText: SPEC_LESSON_TITLE })
        .filter({
          has: teacherPage.getByRole("button", { name: "Tải tài liệu lên" }),
        })
        .last();

      await lessonContainer
        .getByRole("button", { name: "Tải tài liệu lên" })
        .click();
      await teacherPage
        .locator(`#doc-title-${createdLesson.id}`)
        .fill(SPEC_DOC_TITLE);
      await teacherPage.locator(`#doc-file-${createdLesson.id}`).setInputFiles({
        name: "tai-lieu-spec2.pdf",
        mimeType: "application/pdf",
        buffer: buildMinimalValidPdf("QA Lesson Doc Spec 2"),
      });
      await teacherPage.getByRole("button", { name: "Tải lên và lưu" }).click();
      await expect(teacherPage.locator("body")).toContainText(SPEC_DOC_TITLE);

      const r2AfterLessonUpload = await listR2Objects(runtime.r2BaseUrl);
      const uploadedLessonPdf = r2AfterLessonUpload.objects.find(
        (obj) =>
          !r2BeforeUpload.keys.includes(obj.key) &&
          obj.key.startsWith(`tenants/${runtime.seed.tenantA.id}/`) &&
          obj.contentType === "application/pdf"
      );
      expect(uploadedLessonPdf).toBeTruthy();

      await lessonContainer
        .getByRole("button", { name: "Thêm video YouTube" })
        .click();
      await teacherPage
        .locator(`#vid-title-${createdLesson.id}`)
        .fill(SPEC_VIDEO_TITLE);
      await teacherPage
        .locator(`#vid-url-${createdLesson.id}`)
        .fill(SPEC_YOUTUBE_URL);
      await teacherPage.getByRole("button", { name: "Lưu video" }).click();
      await expect(teacherPage.locator("body")).toContainText(SPEC_VIDEO_TITLE);

      // 2. Teacher creates 4-part GDPT 2018 Exam via Regex Parser + Part IV + R2 PDFs + ClassOverrides
      await lessonContainer
        .getByRole("link", { name: /\+ Tạo đề cho bài này/i })
        .click();
      await teacherPage.waitForURL(/\/admin\/exams\/new/);
      await teacherPage.waitForLoadState("networkidle");

      await teacherPage.locator("#exam-pdf-file").setInputFiles({
        name: "de-spec2.pdf",
        mimeType: "application/pdf",
        buffer: buildMinimalValidPdf("QA Exam PDF Spec 2"),
      });
      await expect(teacherPage.locator("body")).toContainText(
        "Thay đổi tệp đề gốc (PDF / Ảnh)"
      );

      await teacherPage.locator("#solution-pdf-file").setInputFiles({
        name: "loi-giai-spec2.pdf",
        mimeType: "application/pdf",
        buffer: buildMinimalValidPdf("QA Solution PDF Spec 2"),
      });
      await expect(teacherPage.locator("body")).toContainText(
        "Thay đổi file lời giải PDF/ảnh"
      );

      await teacherPage
        .locator("#solution-youtube-url")
        .fill(SPEC_SOLUTION_YOUTUBE_URL);

      await teacherPage
        .getByRole("button", { name: "Dán nhanh đáp án" })
        .click();
      await teacherPage.locator("#regex-part1-text").fill("1A 2B 3C 4D");
      await teacherPage
        .locator("#regex-part2-text")
        .fill("1. Đ S Đ S\n2. S Đ S Đ");
      await teacherPage
        .locator("#regex-part3-text")
        .fill("1: -1,25; -1.25\n2: 2026");
      await teacherPage
        .getByRole("button", { name: "Áp dụng vào lưới đáp án" })
        .click();

      await teacherPage
        .getByRole("button", { name: "Thêm câu Tự luận" })
        .click();
      await teacherPage
        .locator("#p4-title-0")
        .fill("Chứng minh bất đẳng thức QA");
      await teacherPage.locator("#p4-score-0").fill("6");

      const now = Date.now();
      await teacherPage.locator("#exam-title").fill(SPEC_EXAM_TITLE);
      const publishedBox = teacherPage.locator("#exam-published");
      if (!(await publishedBox.isChecked())) {
        await publishedBox.check();
      }
      await teacherPage.locator("#exam-mode").selectOption("TIMED_EXAM");
      await teacherPage.locator("#exam-duration").fill("60");
      await teacherPage.locator("#exam-grace-minutes").fill("5");
      await teacherPage
        .locator("#exam-reveal-rule")
        .selectOption("AFTER_ALL_GROUPS_CLOSE");
      await teacherPage
        .locator("#exam-open-at")
        .fill(formatDatetimeLocal(new Date(now - 3 * 3_600_000)));
      await teacherPage
        .locator("#exam-close-at")
        .fill(formatDatetimeLocal(new Date(now + 48 * 3_600_000)));

      await Promise.all([
        teacherPage.waitForURL(/\/admin\/exams\/(?!new)[^/?]+/),
        teacherPage.getByRole("button", { name: "Tạo đề thi" }).click(),
      ]);
      await teacherPage.waitForLoadState("networkidle");

      const createdExamUrlMatch = teacherPage
        .url()
        .match(/\/admin\/exams\/([^/?]+)/);
      expect(createdExamUrlMatch).toBeTruthy();
      const examId = createdExamUrlMatch![1];

      // Configure per-class overrides: Ca 1 open & closes soon; Ca 2 closes 2 days later.
      const ca1Id = runtime.seed.tenantA.classGroups.ca1.id;
      const ca2Id = runtime.seed.tenantA.classGroups.ca2.id;
      await teacherPage
        .locator(`#override-open-${ca1Id}`)
        .fill(formatDatetimeLocal(new Date(now - 2 * 3_600_000)));
      await teacherPage
        .locator(`#override-close-${ca1Id}`)
        .fill(formatDatetimeLocal(new Date(now + 2 * 3_600_000)));
      await teacherPage
        .locator(`#override-open-${ca2Id}`)
        .fill(formatDatetimeLocal(new Date(now - 1 * 3_600_000)));
      await teacherPage
        .locator(`#override-close-${ca2Id}`)
        .fill(formatDatetimeLocal(new Date(now + 48 * 3_600_000)));

      await teacherPage
        .getByRole("button", { name: "Lưu lịch theo ca" })
        .click();
      await expect(teacherPage.locator("body")).toContainText(
        "Đã lưu cấu hình lịch thi theo từng ca học."
      );

      // 3. Student (hs1 in Ca 1) opens exam, fills Part I-III, transitions to Phase 2, uploads WebP, submits
      await loginTenantUserViaUi(studentPage, {
        tenantSlug: runtime.seed.tenantA.slug,
        phone: runtime.seed.tenantA.students.hs1.phone,
        password: runtime.seed.tenantA.students.hs1.password,
        expectedUrl: /\/student/,
      });

      await studentPage.goto(`/student/exams/${examId}?classGroupId=${ca1Id}`);
      await studentPage.waitForLoadState("networkidle");
      await expect(studentPage.locator("body")).toContainText(SPEC_EXAM_TITLE);

      await studentPage
        .getByRole("button", { name: "Bắt đầu làm bài" })
        .click();
      await expect(
        studentPage.getByText("Phần I · Trắc nghiệm nhiều lựa chọn")
      ).toBeVisible();

      // Part I: 4/4 correct = 1.0đ
      await studentPage
        .getByRole("button", { name: "Câu 1 Phần I chọn A" })
        .click();
      await studentPage
        .getByRole("button", { name: "Câu 2 Phần I chọn B" })
        .click();
      await studentPage
        .getByRole("button", { name: "Câu 3 Phần I chọn C" })
        .click();
      await studentPage
        .getByRole("button", { name: "Câu 4 Phần I chọn D" })
        .click();

      // Part II: Q1 4/4 (Đ S Đ S -> 1.0đ), Q2 2/4 progressive (S Đ -> 0.25đ)
      await studentPage
        .getByRole("button", { name: "Câu 1 ý a Đúng" })
        .click();
      await studentPage
        .getByRole("button", { name: "Câu 1 ý b Sai" })
        .click();
      await studentPage
        .getByRole("button", { name: "Câu 1 ý c Đúng" })
        .click();
      await studentPage
        .getByRole("button", { name: "Câu 1 ý d Sai" })
        .click();
      await studentPage
        .getByRole("button", { name: "Câu 2 ý a Sai" })
        .click();
      await studentPage
        .getByRole("button", { name: "Câu 2 ý b Đúng" })
        .click();

      // Part III: Q1 comma + sign toggle button `±` -> "-1,25" (0.5đ), Q2 "2026" (0.5đ)
      await studentPage.locator("#part3-q-1").fill("1,25");
      await studentPage
        .getByRole("button", { name: "Đổi dấu âm dương câu 1 Phần III" })
        .click();
      await expect(studentPage.locator("#part3-q-1")).toHaveValue("-1,25");
      await studentPage.locator("#part3-q-2").fill("2026");

      // Trigger Phase 2 transition via POST /api/student/attempts/[attemptId]/lock-mcq
      const activeAttemptRow = await withQaDb(
        runtime.databaseUrl,
        async (db) => {
          return db.examAttempt.findFirstOrThrow({
            where: {
              examId,
              userId: runtime.seed.tenantA.students.hs1.userId,
              status: AttemptStatus.IN_PROGRESS,
            },
            select: { id: true },
          });
        }
      );

      const lockStatus = await studentPage.evaluate(
        async ({ slug, id }: { slug: string; id: string }) => {
          const rawDraft = window.localStorage.getItem(`wdh_draft_${slug}_${id}`);
          const parsedDraft = rawDraft
            ? (JSON.parse(rawDraft) as { answers?: unknown })
            : null;
          if (!parsedDraft?.answers) {
            throw new Error(`Missing localStorage draft for wdh_draft_${slug}_${id}`);
          }
          const response = await fetch(`/api/student/attempts/${id}/lock-mcq`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ answers: parsedDraft.answers }),
          });
          return response.status;
        },
        { slug: runtime.seed.tenantA.slug, id: activeAttemptRow.id }
      );
      expect(lockStatus).toBe(200);

      await studentPage.reload({ waitUntil: "networkidle" });
      await expect(studentPage.locator("body")).toContainText(
        "Đã khóa phần Trắc nghiệm"
      );
      await expect(studentPage.locator("body")).toContainText(
        "Thời gian bù giờ chụp & nộp Tự luận"
      );
      await expect(
        studentPage.getByRole("tab", { name: /^Phần IV/ })
      ).toHaveAttribute("aria-selected", "true");
      await studentPage.getByRole("tab", { name: /^Tất cả$/ }).click();
      await expect(
        studentPage.getByRole("button", { name: "Câu 1 Phần I chọn A" })
      ).toBeDisabled();

      // Upload essay PNG photo -> compressed client-side to WebP -> pushed to R2 Mock
      const r2BeforeEssay = await listR2Objects(runtime.r2BaseUrl);
      const pngBuffer = buildSyntheticPngBuffer(96, 96);

      await studentPage
        .locator('input[type="file"][multiple]')
        .setInputFiles({
          name: "bai-tu-luan-1.png",
          mimeType: "image/png",
          buffer: pngBuffer,
        });

      await expect(studentPage.locator("body")).toContainText("1/10 ảnh");
      const r2AfterEssay = await listR2Objects(runtime.r2BaseUrl);
      const uploadedWebpEssay = r2AfterEssay.objects.find(
        (obj) =>
          !r2BeforeEssay.keys.includes(obj.key) &&
          obj.key.startsWith(`tenants/${runtime.seed.tenantA.id}/essays/`) &&
          obj.contentType === "image/webp"
      );
      expect(uploadedWebpEssay).toBeTruthy();

      // Confirm final submit in Phase 2
      await studentPage
        .getByRole("button", { name: "Hoàn tất nộp bài" })
        .first()
        .click();
      await expect(
        studentPage.locator("#submit-confirm-title")
      ).toBeVisible();
      await studentPage
        .getByRole("button", { name: "Xác nhận nộp bài" })
        .click();

      // Immediate post-submit assertion: MCQ autoScore + autoComment visible, key & solutions LOCKED
      await expect(studentPage.locator("body")).toContainText(
        "Đang chờ cô chấm Tự luận"
      );
      await expect(studentPage.locator("body")).toContainText("3.25");
      await expect(studentPage.locator("body")).toContainText(
        "Nhận xét tự động"
      );
      await expect(studentPage.locator("body")).toContainText("Đang khóa");
      await expect(
        studentPage.getByRole("link", { name: "Mở PDF lời giải" })
      ).toHaveCount(0);
      await expect(
        studentPage.locator('iframe[title="Video chữa đề"]')
      ).toHaveCount(0);

      // 4. Teacher sees incremented waitingEssayCount on `/admin` and grades with keyboard shortcuts
      await teacherPage.goto("/admin");
      await teacherPage.waitForLoadState("networkidle");
      const updatedWaitingText = await teacherPage
        .getByRole("link", { name: /Bài tự luận chờ chấm/i })
        .innerText();
      const updatedCountMatch = updatedWaitingText.match(/\d+/);
      const updatedWaitingCount = updatedCountMatch
        ? Number(updatedCountMatch[0])
        : 0;
      expect(updatedWaitingCount).toBeGreaterThanOrEqual(
        initialWaitingCount + 1
      );

      await teacherPage.goto(`/admin/exams/${examId}/grading`);
      await teacherPage.waitForLoadState("networkidle");

      const mobileCanvasTab = teacherPage.getByRole("tab", {
        name: /Ảnh bài làm/i,
      });
      if (await mobileCanvasTab.isVisible()) {
        await mobileCanvasTab.click();
      }

      const essayImg = teacherPage.locator(
        `img[alt*="Bài làm tự luận trang 1"]`
      );
      await expect(essayImg).toBeVisible();
      await expect(essayImg).toHaveJSProperty("complete", true);

      // Ensure focus is outside inputs before testing global keyboard shortcuts (`R`, `+`, `-`).
      await teacherPage.evaluate(() => {
        const active = document.activeElement as HTMLElement | null;
        active?.blur?.();
      });

      await teacherPage.keyboard.press("r");
      await expect(
        teacherPage.getByRole("button", {
          name: "Xoay phải 90 độ (hiện tại 90 độ)",
        })
      ).toBeVisible();
      const transformAfterRotate = await essayImg.evaluate(
        (img) => (img as HTMLImageElement).style.transform
      );
      expect(transformAfterRotate).toContain("rotate(90deg)");

      await teacherPage.keyboard.press("+");
      await expect(teacherPage.locator("body")).toContainText("125%");
      await teacherPage.keyboard.press("-");
      await expect(teacherPage.locator("body")).toContainText("100%");

      // Populate autoComment into teacherComment, customize it, enter Part IV score 5.5, and save.
      const mobileGradeTab = teacherPage.getByRole("tab", {
        name: /Nhập điểm/i,
      });
      if (await mobileGradeTab.isVisible()) {
        await mobileGradeTab.click();
      }

      await teacherPage
        .getByRole("button", { name: "Chèn vào lời phê để sửa" })
        .click();
      const existingComment = await teacherPage
        .locator("#teacher-comment-input")
        .inputValue();
      expect(existingComment.trim().length).toBeGreaterThan(0);
      await teacherPage
        .locator("#teacher-comment-input")
        .fill(`${existingComment}\nCô đã chấm Phần IV: lập luận chặt chẽ.`);
      await teacherPage.locator("#part4-score-1").fill("5.5");

      await teacherPage
        .getByRole("button", { name: "Lưu điểm", exact: true })
        .click();
      await expect(teacherPage.locator("body")).toContainText("Đã lưu điểm cho");
      await expect(teacherPage.locator("body")).toContainText("Đã chấm xong");

      // 5. Teacher closes Ca 2 past essayUploadGraceMinutes (5m) -> Student reloads and sees FULL reveal
      await teacherPage.goto(`/admin/exams/${examId}`);
      await teacherPage.waitForLoadState("networkidle");

      const closeBaseline = Date.now();
      await teacherPage
        .locator(`#override-open-${ca1Id}`)
        .fill(formatDatetimeLocal(new Date(closeBaseline - 3 * 3_600_000)));
      await teacherPage
        .locator(`#override-close-${ca1Id}`)
        .fill(formatDatetimeLocal(new Date(closeBaseline - 10 * 60_000)));
      await teacherPage
        .locator(`#override-open-${ca2Id}`)
        .fill(formatDatetimeLocal(new Date(closeBaseline - 3 * 3_600_000)));
      await teacherPage
        .locator(`#override-close-${ca2Id}`)
        .fill(formatDatetimeLocal(new Date(closeBaseline - 10 * 60_000)));
      await teacherPage
        .getByRole("button", { name: "Lưu lịch theo ca" })
        .click();
      await expect(teacherPage.locator("body")).toContainText(
        "Đã lưu cấu hình lịch thi theo từng ca học."
      );

      await teacherPage
        .locator("#exam-open-at")
        .fill(formatDatetimeLocal(new Date(closeBaseline - 3 * 3_600_000)));
      await teacherPage
        .locator("#exam-close-at")
        .fill(formatDatetimeLocal(new Date(closeBaseline - 10 * 60_000)));
      await teacherPage.getByRole("button", { name: "Lưu thay đổi" }).click();
      await expect(teacherPage.locator("body")).toContainText(
        "Đã lưu thay đổi đề thi thành công."
      );

      await studentPage.reload({ waitUntil: "networkidle" });
      await expect(studentPage.locator("body")).toContainText("Đã chấm điểm");
      await expect(studentPage.locator("body")).toContainText("8.75");
      await expect(studentPage.locator("body")).toContainText("5.5/6đ");
      await expect(studentPage.locator("body")).toContainText("5.5 / 6 đ");
      await expect(studentPage.locator("body")).toContainText(
        "Cô đã chấm Phần IV: lập luận chặt chẽ."
      );

      const studentEssayImg = studentPage.locator(
        'img[alt="Bài tự luận trang 1"]'
      );
      await studentEssayImg.scrollIntoViewIfNeeded();
      await expect(studentEssayImg).toBeVisible();
      await expect(studentEssayImg).toHaveJSProperty("complete", true);
      const naturalWidth = await studentEssayImg.evaluate(
        (img) => (img as HTMLImageElement).naturalWidth
      );
      expect(naturalWidth).toBeGreaterThan(0);

      await expect(studentPage.locator("body")).toContainText("Đã mở");
      await expect(
        studentPage.getByRole("link", { name: "Mở PDF lời giải" })
      ).toBeVisible();
      await expect(
        studentPage.locator('iframe[title="Video chữa đề"]')
      ).toBeVisible();
      await expect(studentPage.locator("body")).toContainText("Đáp án: A");
    } finally {
      await teacherContext.close();
      await studentContext.close();
    }
  });
});
