import { expect, test, type Download, type Page } from "@playwright/test";
import {
  AttemptStatus,
  BillingMode,
  EnrollmentStatus,
  ExamMode,
  Prisma,
  SolutionRevealRule,
  TrueFalseScoringMode,
  UserRole,
} from "@prisma/client";
import { hashPassword } from "@/modules/auth/password";
import {
  getTodayVnDateString,
  parseVnDateStringToDbDate,
} from "@/modules/attendance/dates";
import {
  authenticateOrphanGoogleStudentContext,
  buildSyntheticPngBuffer,
  clearQaRateLimits,
  createSessionCookieForUser,
  createStudentWithPassword,
  getQaRuntime,
  loginSuperAdminViaUi,
  loginTenantUserViaUi,
  putObjectInR2Mock,
  readDownloadBuffer,
  visitTenantEntry,
  withQaDb,
} from "../helpers/qa-client";

const UI_STUDENT_PHONE = "0918888801";
const UI_STUDENT_PASS = "UiAudit@2026";
const UI_FORCED_PW_PHONE = "0918888803";
const UI_ORPHAN_GOOGLE_PREFIX = "qa-ui-orphan-google-";
const UI_EXAM_TITLE = "Đề Kiểm Tra UI Responsive 4 Phần";
const UI_RESULT_EXAM_TITLE = "Đề Kết Quả Zalo Fallback UI QA";
const UI_VIEW_ONLY_DOC_TITLE = "Tài liệu Chỉ Xem Online UI QA";
const UI_ZALO_COURSE_SLUG = "qa-ui-zalo-lesson-sync-course";
const UI_MATRIX_COURSE_SLUG = "qa-ui-matrix-15-course";
const UI_MATRIX_STUDENT_PHONE = "0918888802";

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

const VIEWPORTS_TO_AUDIT = [
  { name: "360x800", width: 360, height: 800 },
  { name: "375x667", width: 375, height: 667 },
  { name: "768x1024", width: 768, height: 1024 },
  { name: "1440x900", width: 1440, height: 900 },
] as const;

interface OverflowMeasurement {
  scrollWidth: number;
  innerWidth: number;
  offendingTags: string[];
}

interface TapTargetViolation {
  tag: string;
  text: string;
  ariaLabel: string | null;
  height: number;
  width: number;
}

interface PngIhdrInfo {
  byteLength: number;
  width: number;
  height: number;
}

function toJsonInput(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

function parsePngIhdr(buffer: Buffer): PngIhdrInfo {
  expect(buffer.byteLength, "PNG buffer is unexpectedly short").toBeGreaterThan(
    24
  );
  expect(
    buffer.subarray(0, 8).equals(PNG_SIGNATURE),
    "Downloaded file does not have valid PNG signature"
  ).toBe(true);
  const ihdrChunkType = buffer.subarray(12, 16).toString("ascii");
  expect(ihdrChunkType).toBe("IHDR");

  return {
    byteLength: buffer.byteLength,
    width: buffer.readUInt32BE(16),
    height: buffer.readUInt32BE(20),
  };
}

async function readPngDownloadAndVerifyPixels(
  page: Page,
  download: Download,
  options: { checkRightStripNonBlank: boolean }
): Promise<PngIhdrInfo> {
  const buffer = await readDownloadBuffer(download);
  const ihdr = parsePngIhdr(buffer);
  expect(ihdr.byteLength).toBeGreaterThan(15_000);
  expect(ihdr.width).toBeGreaterThanOrEqual(900);
  expect(ihdr.height).toBeGreaterThan(200);

  const base64Png = buffer.toString("base64");
  const pixelInspection = await page.evaluate(
    async ({
      b64,
      checkRightStrip,
    }: {
      b64: string;
      checkRightStrip: boolean;
    }) => {
      const img = new Image();
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error("Failed to decode exported PNG"));
        img.src = `data:image/png;base64,${b64}`;
      });

      const canvas = document.createElement("canvas");
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        throw new Error("2D canvas context unavailable");
      }
      ctx.drawImage(img, 0, 0);

      let rightStripNonWhiteCount = 0;
      if (checkRightStrip) {
        const stripWidth = Math.min(120, Math.max(40, Math.floor(canvas.width * 0.08)));
        const startX = Math.max(0, canvas.width - stripWidth);
        const imageData = ctx.getImageData(
          startX,
          0,
          canvas.width - startX,
          canvas.height
        ).data;
        for (let i = 0; i < imageData.length; i += 4) {
          const r = imageData[i] ?? 255;
          const g = imageData[i + 1] ?? 255;
          const b = imageData[i + 2] ?? 255;
          const a = imageData[i + 3] ?? 0;
          if (a > 0 && (r < 240 || g < 240 || b < 240)) {
            rightStripNonWhiteCount += 1;
          }
        }
      }

      return {
        naturalWidth: img.naturalWidth,
        naturalHeight: img.naturalHeight,
        rightStripNonWhiteCount,
      };
    },
    { b64: base64Png, checkRightStrip: options.checkRightStripNonBlank }
  );

  expect(pixelInspection.naturalWidth).toBe(ihdr.width);
  expect(pixelInspection.naturalHeight).toBe(ihdr.height);
  if (options.checkRightStripNonBlank) {
    expect(
      pixelInspection.rightStripNonWhiteCount,
      "Rightmost strip of exported PNG appears blank/truncated"
    ).toBeGreaterThan(200);
  }

  return ihdr;
}

async function measureHorizontalOverflow(
  page: Page
): Promise<OverflowMeasurement> {
  return page.evaluate(() => {
    const docEl = document.documentElement;
    const innerWidth = window.innerWidth;
    const scrollWidth = docEl.scrollWidth;
    const offendingTags: string[] = [];

    if (scrollWidth > innerWidth) {
      const all = Array.from(document.querySelectorAll("*"));
      for (const el of all) {
        if (!(el instanceof HTMLElement)) continue;
        const style = window.getComputedStyle(el);
        if (style.display === "none" || style.visibility === "hidden") continue;
        const rect = el.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) continue;
        if (rect.right > innerWidth + 1 || rect.left < -1) {
          let insideOverflowContainer = false;
          let parent = el.parentElement;
          while (parent) {
            const pStyle = window.getComputedStyle(parent);
            if (
              pStyle.overflowX === "auto" ||
              pStyle.overflowX === "scroll" ||
              pStyle.overflowX === "hidden"
            ) {
              insideOverflowContainer = true;
              break;
            }
            parent = parent.parentElement;
          }
          if (!insideOverflowContainer) {
            const idPart = el.id ? `#${el.id}` : "";
            const textPart = (el.innerText || "").trim().slice(0, 28);
            offendingTags.push(
              `${el.tagName.toLowerCase()}${idPart}[right=${Math.round(rect.right)}/${innerWidth}]("${textPart}")`
            );
          }
        }
        if (offendingTags.length >= 8) break;
      }
    }

    return { scrollWidth, innerWidth, offendingTags };
  });
}

async function assertNoPageOverflow(
  page: Page,
  label: string
): Promise<void> {
  const result = await measureHorizontalOverflow(page);
  expect(
    result.scrollWidth,
    `Horizontal overflow on ${label}: scrollWidth=${result.scrollWidth} > innerWidth=${result.innerWidth}. Offenders: ${result.offendingTags.join(", ")}`
  ).toBeLessThanOrEqual(result.innerWidth);
}

async function collectMobileTapTargetViolations(
  page: Page
): Promise<TapTargetViolation[]> {
  return page.evaluate(() => {
    const violations: TapTargetViolation[] = [];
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

      // Skip inline links embedded inside prose paragraphs unless styled as action controls
      if (el.tagName.toLowerCase() === "a") {
        const insideProse = Boolean(el.closest("p, li, td"));
        const isInlineDisplay = style.display === "inline";
        const hasActionPadding =
          parseFloat(style.paddingTop) >= 4 ||
          parseFloat(style.paddingBottom) >= 4 ||
          style.borderTopWidth !== "0px" ||
          (style.backgroundColor !== "rgba(0, 0, 0, 0)" &&
            style.backgroundColor !== "transparent");

        if (insideProse && isInlineDisplay && !hasActionPadding) {
          continue;
        }
      }

      if (rect.height < 43.5) {
        violations.push({
          tag: el.tagName.toLowerCase(),
          text: (el.innerText || el.textContent || "").trim().slice(0, 50),
          ariaLabel: el.getAttribute("aria-label"),
          height: Math.round(rect.height * 10) / 10,
          width: Math.round(rect.width * 10) / 10,
        });
      }
    }

    return violations;
  });
}

async function assertMobileTapTargets(
  page: Page,
  label: string
): Promise<void> {
  const violations = await collectMobileTapTargetViolations(page);
  expect(
    violations,
    `Mobile tap targets < 44px on ${label}: ${JSON.stringify(violations)}`
  ).toEqual([]);
}

async function assertMobileExamStickyBarDoesNotOverlapControls(
  page: Page
): Promise<void> {
  await page.evaluate(() => {
    window.scrollTo(0, document.documentElement.scrollHeight);
  });
  await page.waitForTimeout(150);

  const overlapCheck = await page.evaluate(() => {
    const stickyBar = document.querySelector<HTMLElement>(
      "div.fixed.inset-x-0.bottom-0"
    );
    if (!stickyBar) {
      return { foundStickyBar: false, overlaps: [] as string[], bottomGap: 0 };
    }

    const stickyStyle = window.getComputedStyle(stickyBar);
    if (stickyStyle.display === "none") {
      return { foundStickyBar: false, overlaps: [] as string[], bottomGap: 0 };
    }

    const stickyRect = stickyBar.getBoundingClientRect();
    const targets: Array<{ name: string; el: HTMLElement | null }> = [
      {
        name: "Part III last input",
        el: document.querySelector<HTMLElement>("#part3-q-2"),
      },
      {
        name: "Part III sign toggle ±",
        el: document.querySelector<HTMLElement>(
          'button[aria-label="Đổi dấu âm dương câu 2 Phần III"]'
        ),
      },
      {
        name: "Part IV camera button",
        el:
          Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find(
            (btn) => btn.innerText.includes("Chụp ảnh bài làm")
          ) ?? null,
      },
      {
        name: "Part IV gallery button",
        el:
          Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find(
            (btn) => btn.innerText.includes("Chọn ảnh từ máy")
          ) ?? null,
      },
    ];

    const overlaps: string[] = [];
    for (const item of targets) {
      if (!item.el) {
        overlaps.push(`Missing element: ${item.name}`);
        continue;
      }
      const rect = item.el.getBoundingClientRect();
      if (rect.bottom > stickyRect.top + 1) {
        overlaps.push(
          `${item.name} bottom (${Math.round(rect.bottom)}) overlaps sticky bar top (${Math.round(stickyRect.top)})`
        );
      }
    }

    const docScrollBottom =
      document.documentElement.scrollHeight - window.scrollY;
    return {
      foundStickyBar: true,
      overlaps,
      stickyTop: Math.round(stickyRect.top),
      docScrollBottom: Math.round(docScrollBottom),
    };
  });

  expect(overlapCheck.foundStickyBar).toBe(true);
  expect(
    overlapCheck.overlaps,
    `Sticky bottom bar overlaps exam controls: ${overlapCheck.overlaps.join("; ")}`
  ).toEqual([]);
}

interface UiFixtureIds {
  uiExamId: string;
  uiResultExamId: string;
  viewOnlyDocId: string;
  zaloCourseGroupId: string;
  zaloLesson2Id: string;
  matrixCourseId: string;
  matrixClassGroupId: string;
}

test.describe("Task 4A: Responsive Viewports, Mobile Tap Targets, Zalo WebView & Visual PNG Integrity", () => {
  let fixtures: UiFixtureIds;

  async function cleanupUiFixtures(): Promise<void> {
    const runtime = getQaRuntime();
    await clearQaRateLimits(runtime.databaseUrl);
    await withQaDb(runtime.databaseUrl, async (db) => {
      await db.exam.deleteMany({
        where: {
          tenantId: runtime.seed.tenantA.id,
          title: { in: [UI_EXAM_TITLE, UI_RESULT_EXAM_TITLE] },
        },
      });
      await db.lessonDocument.deleteMany({
        where: {
          lessonId: runtime.seed.tenantA.course.lessonId,
          title: UI_VIEW_ONLY_DOC_TITLE,
        },
      });
      await db.course.deleteMany({
        where: {
          tenantId: runtime.seed.tenantA.id,
          slug: { in: [UI_MATRIX_COURSE_SLUG, UI_ZALO_COURSE_SLUG] },
        },
      });
      await db.exam.deleteMany({
        where: {
          tenantId: runtime.seed.tenantA.id,
          title: { startsWith: "Đề Matrix 15Cột UI QA" },
        },
      });
      await db.user.deleteMany({
        where: {
          tenantId: runtime.seed.tenantA.id,
          OR: [
            {
              phone: {
                in: [
                  UI_STUDENT_PHONE,
                  UI_MATRIX_STUDENT_PHONE,
                  UI_FORCED_PW_PHONE,
                ],
              },
            },
            { googleId: { startsWith: UI_ORPHAN_GOOGLE_PREFIX } },
          ],
        },
      });
      await db.classSession.deleteMany({
        where: {
          classGroupId: runtime.seed.tenantA.classGroups.ca1.id,
          note: "QA_UI_AUDIT_SESSION",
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

  async function setupUiFixtures(): Promise<UiFixtureIds> {
    const runtime = getQaRuntime();
    const tenantA = runtime.seed.tenantA;
    const passHash = await hashPassword(UI_STUDENT_PASS);
    const now = Date.now();
    const zaloImageDocKey = `tenants/${tenantA.id}/lessons/2026/01/qa-zalo-image-doc.png`;

    await putObjectInR2Mock({
      r2BaseUrl: runtime.r2BaseUrl,
      r2Bucket: runtime.r2Bucket,
      key: zaloImageDocKey,
      body: buildSyntheticPngBuffer(120, 120),
      contentType: "image/png",
    });

    return withQaDb(runtime.databaseUrl, async (db) => {
      const uiStudent = await db.user.create({
        data: {
          tenantId: tenantA.id,
          phone: UI_STUDENT_PHONE,
          passwordHash: passHash,
          fullName: "Nguyễn Thị Kiểm Thử UI",
          schoolGrade: "12A1",
          role: UserRole.STUDENT,
          mustChangePassword: false,
          isActive: true,
        },
      });

      await db.enrollment.create({
        data: {
          userId: uiStudent.id,
          classGroupId: tenantA.classGroups.ca1.id,
          status: EnrollmentStatus.ACTIVE,
        },
      });

      const uiExam = await db.exam.create({
        data: {
          tenantId: tenantA.id,
          courseId: tenantA.course.id,
          lessonId: tenantA.course.lessonId,
          title: UI_EXAM_TITLE,
          mode: ExamMode.TIMED_EXAM,
          isPublicTrial: false,
          isFreePreview: true,
          examPdfKey: tenantA.exams.gdpt2018.examPdfKey,
          solutionPdfKey: tenantA.exams.gdpt2018.solutionPdfKey,
          solutionRevealRule: SolutionRevealRule.IMMEDIATELY,
          openAt: new Date(now - 3_600_000),
          closeAt: new Date(now + 7 * 86_400_000),
          durationMinutes: 60,
          hardCutoffAtClose: true,
          essayUploadGraceMinutes: 5,
          maxAttempts: 10,
          maxTabSwitches: 5,
          autoSubmitOnMaxTab: false,
          trueFalseScoringMode: TrueFalseScoringMode.PROGRESSIVE_2018,
          questionsSchemaJson: toJsonInput({
            part1: [
              { questionNumber: 1, maxScore: 1 },
              { questionNumber: 2, maxScore: 1 },
            ],
            part2: [{ questionNumber: 1, maxScore: 2 }],
            part3: [
              { questionNumber: 1, maxScore: 1 },
              { questionNumber: 2, maxScore: 1 },
            ],
            part4: [
              {
                questionNumber: 1,
                maxScore: 4,
                title: "Giải phương trình lượng giác",
              },
            ],
          }),
          answerKeyJson: toJsonInput({
            part1: { "1": "A", "2": "B" },
            part2: { "1": [true, false, true, false] },
            part3: { "1": ["5"], "2": ["-2"] },
          }),
          totalMaxScore: 10,
          isPublished: true,
        },
        select: { id: true },
      });

      // Seed 1 graded attempt for UI student so BrandedScoreCardModal is available on /student
      await db.examAttempt.create({
        data: {
          examId: uiExam.id,
          userId: uiStudent.id,
          classGroupId: tenantA.classGroups.ca1.id,
          status: AttemptStatus.GRADED,
          startedAt: new Date(now - 7_200_000),
          submittedAt: new Date(now - 6_600_000),
          autoScore: 5.5,
          essayScore: 3.5,
          totalScore: 9.0,
          teacherComment: "Trình bày sạch đẹp, lập luận rõ ràng.",
          autoComment: "Trắc nghiệm chính xác 90%.",
          answersJson: toJsonInput({
            part1: { "1": "A", "2": "B" },
            part2: { "1": [true, false, true, false] },
            part3: { "1": "5", "2": "0" },
          }),
        },
      });

      // Dedicated exhausted-attempt exam for Zalo ExamResultSummary solutionPdfUrl fallback (#16)
      const uiResultExam = await db.exam.create({
        data: {
          tenantId: tenantA.id,
          courseId: tenantA.course.id,
          lessonId: tenantA.course.lessonId,
          title: UI_RESULT_EXAM_TITLE,
          mode: ExamMode.PRACTICE,
          isPublicTrial: false,
          isFreePreview: true,
          examPdfKey: tenantA.exams.gdpt2018.examPdfKey,
          solutionPdfKey: tenantA.exams.gdpt2018.solutionPdfKey,
          solutionRevealRule: SolutionRevealRule.IMMEDIATELY,
          durationMinutes: 30,
          maxAttempts: 1,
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
        select: { id: true },
      });
      await db.examAttempt.create({
        data: {
          examId: uiResultExam.id,
          userId: uiStudent.id,
          classGroupId: tenantA.classGroups.ca1.id,
          status: AttemptStatus.GRADED,
          startedAt: new Date(now - 5_400_000),
          submittedAt: new Date(now - 4_800_000),
          autoScore: 10,
          totalScore: 10,
          teacherComment: "Hoàn thành tốt!",
          answersJson: toJsonInput({
            part1: { "1": "A" },
            part2: {},
            part3: {},
          }),
        },
      });

      // Dedicated 2-lesson course with image document for Zalo ?lessonId= & image zoom check (#19)
      const zaloCourse = await db.course.create({
        data: {
          tenantId: tenantA.id,
          title: "Khóa Zalo Lesson Sync & Zoom QA",
          slug: UI_ZALO_COURSE_SLUG,
          gradeLevel: "Lớp 12",
          isPublished: true,
          sortOrder: 97,
        },
      });
      const zaloTerm = await db.term.create({
        data: {
          courseId: zaloCourse.id,
          title: "Học kỳ Zalo Sync",
          isPublished: true,
          sortOrder: 1,
        },
      });
      const zaloChapter = await db.chapter.create({
        data: {
          termId: zaloTerm.id,
          title: "Chương Zalo Sync",
          isPublished: true,
          sortOrder: 1,
        },
      });
      await db.lesson.create({
        data: {
          chapterId: zaloChapter.id,
          title: "Bài 1: Mở đầu Zalo Sync",
          isFreePreview: true,
          isPublished: true,
          sortOrder: 1,
        },
      });
      const zaloLesson2 = await db.lesson.create({
        data: {
          chapterId: zaloChapter.id,
          title: "Bài 2: Tài liệu Ảnh & URL Sync QA",
          contentNote: "Kiểm tra đồng bộ URL ?lessonId= và phóng to ảnh",
          isFreePreview: true,
          isPublished: true,
          sortOrder: 2,
        },
      });
      await db.lessonDocument.create({
        data: {
          lessonId: zaloLesson2.id,
          title: "Sơ đồ tư duy Bài 2 (PNG)",
          r2Key: zaloImageDocKey,
          allowDownload: true,
          sortOrder: 1,
        },
      });
      const zaloCourseGroup = await db.classGroup.create({
        data: {
          tenantId: tenantA.id,
          courseId: zaloCourse.id,
          name: "Ca Zalo Sync QA",
          joinCode: "ZALOSYNC",
          billingMode: BillingMode.FREE,
          autoApproveJoin: true,
          isActive: true,
        },
      });
      await db.enrollment.create({
        data: {
          userId: uiStudent.id,
          classGroupId: zaloCourseGroup.id,
          status: EnrollmentStatus.ACTIVE,
        },
      });

      // Seed a view-only LessonDocument (allowDownload: false) to verify Zalo WebView safe CTA
      const viewOnlyDoc = await db.lessonDocument.create({
        data: {
          lessonId: tenantA.course.lessonId,
          title: UI_VIEW_ONLY_DOC_TITLE,
          r2Key: tenantA.course.documentKey,
          allowDownload: false,
          sortOrder: 99,
        },
        select: { id: true },
      });

      // Seed an attendance session on Ca 1 so /admin/attendance renders roll-call controls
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
          note: "QA_UI_AUDIT_SESSION",
        },
        update: {
          note: "QA_UI_AUDIT_SESSION",
        },
        select: { id: true },
      });

      await db.attendanceRecord.upsert({
        where: {
          sessionId_studentId: {
            sessionId: attSession.id,
            studentId: uiStudent.id,
          },
        },
        create: {
          tenantId: tenantA.id,
          sessionId: attSession.id,
          studentId: uiStudent.id,
          status: "PRESENT",
        },
        update: {},
      });

      // Create 15-exam course for wide ExamProgressMatrixPanel PNG export verification
      const matrixCourse = await db.course.create({
        data: {
          tenantId: tenantA.id,
          title: "Khóa Matrix 15 Đề UI QA",
          slug: UI_MATRIX_COURSE_SLUG,
          gradeLevel: "Lớp 12",
          isPublished: true,
          sortOrder: 98,
        },
      });
      const matrixTerm = await db.term.create({
        data: {
          courseId: matrixCourse.id,
          title: "Học kỳ Matrix 15 Đề",
          isPublished: true,
          sortOrder: 1,
        },
      });
      const matrixChapter = await db.chapter.create({
        data: {
          termId: matrixTerm.id,
          title: "Chương Matrix 15 Đề",
          isPublished: true,
          sortOrder: 1,
        },
      });
      const matrixLesson = await db.lesson.create({
        data: {
          chapterId: matrixChapter.id,
          title: "Bài Matrix 15 Đề",
          isPublished: true,
          sortOrder: 1,
        },
      });
      const matrixGroup = await db.classGroup.create({
        data: {
          tenantId: tenantA.id,
          courseId: matrixCourse.id,
          name: "Ca Matrix 15 Đề UI",
          joinCode: "UIMX15",
          billingMode: BillingMode.FREE,
          tuitionAmount: 0,
          autoApproveJoin: true,
          isActive: true,
        },
      });
      const matrixStudent = await db.user.create({
        data: {
          tenantId: tenantA.id,
          phone: UI_MATRIX_STUDENT_PHONE,
          passwordHash: passHash,
          fullName: "Trần Bảo Minh Matrix",
          schoolGrade: "12A9",
          role: UserRole.STUDENT,
          isActive: true,
        },
      });
      await db.enrollment.create({
        data: {
          userId: matrixStudent.id,
          classGroupId: matrixGroup.id,
          status: EnrollmentStatus.ACTIVE,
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

      const createdExamIds: string[] = [];
      for (let i = 1; i <= 15; i += 1) {
        const padded = String(i).padStart(2, "0");
        const ex = await db.exam.create({
          data: {
            tenantId: tenantA.id,
            courseId: matrixCourse.id,
            lessonId: matrixLesson.id,
            title: `Đề Matrix 15Cột UI QA #${padded}`,
            mode: ExamMode.PRACTICE,
            examPdfKey: tenantA.exams.gdpt2018.examPdfKey,
            solutionRevealRule: SolutionRevealRule.IMMEDIATELY,
            durationMinutes: 30,
            maxAttempts: 5,
            trueFalseScoringMode: TrueFalseScoringMode.PROGRESSIVE_2018,
            questionsSchemaJson: schemaJson,
            answerKeyJson: keyJson,
            totalMaxScore: 10,
            isPublished: true,
          },
          select: { id: true },
        });
        createdExamIds.push(ex.id);
      }

      // Give matrix student graded attempts on Exam #1 and Exam #15
      await db.examAttempt.create({
        data: {
          examId: createdExamIds[0]!,
          userId: matrixStudent.id,
          classGroupId: matrixGroup.id,
          status: AttemptStatus.GRADED,
          startedAt: new Date(now - 3_600_000),
          submittedAt: new Date(now - 3_000_000),
          autoScore: 9.5,
          totalScore: 9.5,
          answersJson: toJsonInput({ part1: { "1": "A" }, part2: {}, part3: {} }),
        },
      });
      await db.examAttempt.create({
        data: {
          examId: createdExamIds[14]!,
          userId: matrixStudent.id,
          classGroupId: matrixGroup.id,
          status: AttemptStatus.GRADED,
          startedAt: new Date(now - 1_800_000),
          submittedAt: new Date(now - 1_200_000),
          autoScore: 8.5,
          totalScore: 8.5,
          answersJson: toJsonInput({ part1: { "1": "A" }, part2: {}, part3: {} }),
        },
      });

      return {
        uiExamId: uiExam.id,
        uiResultExamId: uiResultExam.id,
        viewOnlyDocId: viewOnlyDoc.id,
        zaloCourseGroupId: zaloCourseGroup.id,
        zaloLesson2Id: zaloLesson2.id,
        matrixCourseId: matrixCourse.id,
        matrixClassGroupId: matrixGroup.id,
      };
    });
  }

  test.beforeAll(async () => {
    await cleanupUiFixtures();
    fixtures = await setupUiFixtures();
  });

  test.beforeEach(async () => {
    await clearQaRateLimits(getQaRuntime().databaseUrl);
  });

  test.afterAll(async () => {
    await cleanupUiFixtures();
  });

  test("1. Responsive overflow, mobile 44px touch targets, exam sticky bottom clearance & Zalo WebView PDF guidance", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(120_000);
    const runtime = getQaRuntime();
    const tenantA = runtime.seed.tenantA;
    const projectName = testInfo.project.name;

    if (projectName === "zalo-webview") {
      const zaloContext = await browser.newContext();
      const zaloPage = await zaloContext.newPage();

      try {
        const ua = await zaloPage.evaluate(() => navigator.userAgent);
        expect(ua).toContain("Zalo/24.11.01");

        await loginTenantUserViaUi(zaloPage, {
          tenantSlug: tenantA.slug,
          phone: UI_STUDENT_PHONE,
          password: UI_STUDENT_PASS,
          expectedUrl: /\/student/,
        });

        // 1A. Lesson PDF (both allowDownload=true and allowDownload=false) in Zalo WebView
        await zaloPage.goto(`/student/classes/${tenantA.classGroups.ca1.id}`, {
          waitUntil: "networkidle",
        });
        await assertNoPageOverflow(zaloPage, "zalo-webview lesson page");
        await assertMobileTapTargets(zaloPage, "zalo-webview lesson page");

        // Open allowDownload=true PDF
        const docRowDownloadable = zaloPage
          .locator("div")
          .filter({ hasText: "Tài liệu lý thuyết Bài 1 (PDF)" })
          .filter({ has: zaloPage.getByRole("button", { name: "Xem tài liệu" }) })
          .last();
        await docRowDownloadable
          .getByRole("button", { name: "Xem tài liệu" })
          .click();
        await expect(
          zaloPage.getByText(/Nếu mở từ Zalo không xem được PDF trực tiếp/i)
        ).toBeVisible();
        await expect(
          zaloPage.getByRole("link", { name: /Mở bằng Safari \/ Chrome/i })
        ).toBeVisible();
        await expect(
          zaloPage.getByRole("link", { name: /Mở hoặc tải tài liệu/i })
        ).toBeVisible();

        // Open allowDownload=false view-only PDF -> guidance banner & safe external CTA must still appear WITHOUT raw R2 PDF download URL
        const docRowViewOnly = zaloPage
          .locator("div")
          .filter({ hasText: UI_VIEW_ONLY_DOC_TITLE })
          .filter({ has: zaloPage.getByRole("button", { name: "Xem tài liệu" }) })
          .last();
        await docRowViewOnly
          .getByRole("button", { name: "Xem tài liệu" })
          .click();
        await expect(
          zaloPage.getByText(/Tài liệu chỉ xem trực tuyến\. Nếu trình duyệt Zalo/i)
        ).toBeVisible();
        await expect(
          zaloPage.getByRole("link", { name: /Mở hoặc tải tài liệu/i })
        ).toHaveCount(0);
        const safeLessonExternalLink = zaloPage.getByRole("link", {
          name: /Mở bằng Safari \/ Chrome/i,
        });
        await expect(safeLessonExternalLink).toBeVisible();
        const safeLessonHref = await safeLessonExternalLink.getAttribute("href");
        expect(safeLessonHref).toBeTruthy();
        const safeLessonUrl = new URL(safeLessonHref!, zaloPage.url());
        expect(safeLessonUrl.pathname).toBe(`/t/${tenantA.slug}`);
        expect(safeLessonUrl.searchParams.get("next")).toContain(
          "/student/classes/"
        );
        expect(safeLessonHref).not.toContain("X-Amz-");
        await expect(
          zaloPage.getByRole("button", { name: /Sao chép link trang/i })
        ).toBeVisible();
        await assertMobileTapTargets(zaloPage, "zalo-webview view-only doc");

        // 1B. Exam room PDF in Zalo WebView (external handoff allowed before TIMED_EXAM starts, suppressed once active)
        await zaloPage.goto(
          `/student/exams/${fixtures.uiExamId}?classGroupId=${tenantA.classGroups.ca1.id}`,
          { waitUntil: "networkidle" }
        );
        const preStartExternalLink = zaloPage.getByRole("link", {
          name: /Mở bằng Safari \/ Chrome/i,
        });
        await expect(preStartExternalLink).toBeVisible();
        const preStartHref = await preStartExternalLink.getAttribute("href");
        expect(preStartHref).toBeTruthy();
        const preStartUrl = new URL(preStartHref!, zaloPage.url());
        expect(preStartUrl.pathname).toBe(`/t/${tenantA.slug}`);
        expect(preStartUrl.searchParams.get("next")).toContain(
          `/student/exams/${fixtures.uiExamId}`
        );
        expect(preStartHref).not.toContain("X-Amz-");

        const startBtn = zaloPage.getByRole("button", {
          name: /Bắt đầu làm bài|Làm lại/,
        });
        if (await startBtn.isVisible()) {
          await startBtn.click();
          await expect(
            zaloPage.getByText("Phần I · Trắc nghiệm nhiều lựa chọn")
          ).toBeVisible();
        }
        await assertNoPageOverflow(zaloPage, "zalo-webview exam room");
        await expect(
          zaloPage.getByText(/Đang trong ca thi tính giờ/i)
        ).toBeVisible();
        await expect(
          zaloPage.getByRole("link", { name: /Mở bằng Safari \/ Chrome/i })
        ).toHaveCount(0);
        await assertMobileTapTargets(zaloPage, "zalo-webview exam room");

        // 1C. (#3) Zalo WebView Trial Exam PDF fallback
        await zaloPage.goto(`/trial-exams/${tenantA.exams.trial.id}`, {
          waitUntil: "networkidle",
        });
        await assertNoPageOverflow(zaloPage, "zalo-webview trial exam");
        await expect(
          zaloPage.getByRole("link", { name: /Mở bằng Safari \/ Chrome/i })
        ).toBeVisible();
        await expect(
          zaloPage.getByRole("button", { name: /Sao chép link/i })
        ).toBeVisible();
        await assertMobileTapTargets(zaloPage, "zalo-webview trial exam");

        // 1D. (#16) Zalo WebView Exam Result solutionPdfUrl fallback
        await zaloPage.goto(
          `/student/exams/${fixtures.uiResultExamId}?classGroupId=${tenantA.classGroups.ca1.id}`,
          { waitUntil: "networkidle" }
        );
        await assertNoPageOverflow(zaloPage, "zalo-webview exam result");
        await expect(
          zaloPage.getByText(/Mở bằng Safari \/ Chrome/i).first()
        ).toBeVisible();
        const resultExternalLink = zaloPage.getByRole("link", {
          name: /Mở bằng Safari \/ Chrome/i,
        });
        await expect(resultExternalLink).toBeVisible();
        const resultExternalHref =
          await resultExternalLink.getAttribute("href");
        expect(resultExternalHref).toBeTruthy();
        const resultExternalUrl = new URL(
          resultExternalHref!,
          zaloPage.url()
        );
        expect(resultExternalUrl.pathname).toBe(`/t/${tenantA.slug}`);
        expect(resultExternalUrl.searchParams.get("next")).toContain(
          `/student/exams/${fixtures.uiResultExamId}`
        );
        expect(resultExternalHref).not.toContain("X-Amz-");

        // 1E. (#19) Zalo WebView ?lessonId= URL sync across reload & image zoom controls
        await zaloPage.goto(
          `/student/classes/${fixtures.zaloCourseGroupId}`,
          { waitUntil: "networkidle" }
        );
        await zaloPage
          .getByRole("button", { name: /Mở danh sách bài học/i })
          .click();
        await zaloPage
          .getByRole("button", { name: /Bài 2: Tài liệu Ảnh & URL Sync QA/i })
          .click();
        await expect(zaloPage).toHaveURL(
          new RegExp(`lessonId=${fixtures.zaloLesson2Id}`)
        );

        await zaloPage.reload({ waitUntil: "networkidle" });
        await expect(zaloPage.locator("body")).toContainText(
          "Bài 2: Tài liệu Ảnh & URL Sync QA"
        );
        await zaloPage.getByRole("button", { name: "Xem tài liệu" }).click();
        await expect(
          zaloPage.getByRole("button", { name: /Phóng to|\+/i }).first()
        ).toBeVisible();
        await assertNoPageOverflow(zaloPage, "zalo-webview image doc zoom");
      } finally {
        await zaloContext.close();
      }
      return;
    }

    // Desktop-chrome tests all 4 viewports (360x800, 375x667, 768x1024, 1440x900)
    // Mobile-iphone tests real touch mobile viewports (360x800, 375x667) + 44px tap targets + sticky bar overlap
    const viewports =
      projectName === "mobile-iphone"
        ? VIEWPORTS_TO_AUDIT.slice(0, 2)
        : VIEWPORTS_TO_AUDIT;

    const publicContext = await browser.newContext();
    const publicPage = await publicContext.newPage();
    const completeProfileContext = await browser.newContext();
    const completeProfilePage = await completeProfileContext.newPage();
    const changePasswordContext = await browser.newContext();
    const changePasswordPage = await changePasswordContext.newPage();
    const studentContext = await browser.newContext();
    const studentPage = await studentContext.newPage();
    const teacherContext = await browser.newContext();
    const teacherPage = await teacherContext.newPage();

    try {
      await visitTenantEntry(publicPage, tenantA.slug, "/");

      await authenticateOrphanGoogleStudentContext(
        completeProfileContext,
        runtime,
        {
          tenantId: tenantA.id,
          tenantSlug: tenantA.slug,
          fullName: "Học Sinh Google UI Onboarding",
          googleId: `${UI_ORPHAN_GOOGLE_PREFIX}${Date.now()}`,
        }
      );

      const forcedPwStudent = await withQaDb(runtime.databaseUrl, async (db) => {
        return createStudentWithPassword(db, {
          tenantId: tenantA.id,
          phone: UI_FORCED_PW_PHONE,
          password: UI_STUDENT_PASS,
          fullName: "Học Sinh Đổi Mật Khẩu UI",
          mustChangePassword: true,
        });
      });
      await createSessionCookieForUser(changePasswordContext, runtime, {
        userId: forcedPwStudent.userId,
        tenantId: tenantA.id,
        tenantSlug: tenantA.slug,
        role: UserRole.STUDENT,
      });

      await loginTenantUserViaUi(studentPage, {
        tenantSlug: tenantA.slug,
        phone: UI_STUDENT_PHONE,
        password: UI_STUDENT_PASS,
        expectedUrl: /\/student/,
      });

      // Ensure fresh IN_PROGRESS attempt on uiExamId for active room check, auditing pre-start first if visible
      await studentPage.goto(
        `/student/exams/${fixtures.uiExamId}?classGroupId=${tenantA.classGroups.ca1.id}`,
        { waitUntil: "networkidle" }
      );
      const startExamBtn = studentPage.getByRole("button", {
        name: /Bắt đầu làm bài|Làm lại/,
      });
      if (await startExamBtn.isVisible()) {
        await startExamBtn.click();
        await expect(
          studentPage.getByText("Phần I · Trắc nghiệm nhiều lựa chọn")
        ).toBeVisible();
      }

      await loginTenantUserViaUi(teacherPage, {
        tenantSlug: tenantA.slug,
        phone: tenantA.teacher.phone,
        password: tenantA.teacher.password,
        expectedUrl: /\/admin/,
      });

      const studentPaths = [
        "/student",
        `/student/classes/${tenantA.classGroups.ca1.id}`,
        `/student/exams/${fixtures.uiExamId}?classGroupId=${tenantA.classGroups.ca1.id}`,
        "/student/tuition",
      ] as const;

      const adminPaths = ["/admin", "/admin/attendance", "/admin/reports"] as const;
      const trialPath = `/trial-exams/${tenantA.exams.trial.id}`;
      const publicPaths = [
        "/",
        "/lich-hoc",
        "/login",
        "/register",
        trialPath,
      ] as const;

      for (const vp of viewports) {
        await publicPage.setViewportSize({ width: vp.width, height: vp.height });
        for (const path of publicPaths) {
          await publicPage.goto(path, { waitUntil: "networkidle" });
          await assertNoPageOverflow(publicPage, `${projectName} ${vp.name} ${path}`);
          if (vp.width < 640 && (path === "/" || path === "/lich-hoc")) {
            // (#8) Sticky nav "Đăng ký" CTA must remain visible & clickable without clipping at <640px
            const registerCta = publicPage
              .getByRole("link", { name: "Đăng ký" })
              .first();
            await expect(registerCta).toBeVisible();
            const box = await registerCta.boundingBox();
            expect(box).not.toBeNull();
            expect(box!.width).toBeGreaterThan(0);
            expect(box!.height).toBeGreaterThan(0);
            expect(box!.x + box!.width).toBeLessThanOrEqual(vp.width + 1);
          }
          if (vp.width === 375) {
            await assertMobileTapTargets(
              publicPage,
              `${projectName} ${vp.name} ${path}`
            );
            if (path === trialPath) {
              const sheetTab = publicPage.getByRole("button", {
                name: "Phiếu trả lời",
              });
              await expect(sheetTab).toBeVisible();
              await sheetTab.click();
              await expect(
                publicPage.getByText("Phần I · Trắc nghiệm 4 lựa chọn")
              ).toBeVisible();
              await assertNoPageOverflow(
                publicPage,
                `${projectName} ${vp.name} ${trialPath} (Phiếu trả lời)`
              );
              await assertMobileTapTargets(
                publicPage,
                `${projectName} ${vp.name} ${trialPath} (Phiếu trả lời)`
              );
            }
          }
        }

        await completeProfilePage.setViewportSize({
          width: vp.width,
          height: vp.height,
        });
        await completeProfilePage.goto("/complete-profile", {
          waitUntil: "networkidle",
        });
        await expect(
          completeProfilePage.locator("#profile-phone")
        ).toBeVisible();
        await assertNoPageOverflow(
          completeProfilePage,
          `${projectName} ${vp.name} /complete-profile`
        );
        if (vp.width === 375) {
          await assertMobileTapTargets(
            completeProfilePage,
            `${projectName} ${vp.name} /complete-profile`
          );
        }

        await changePasswordPage.setViewportSize({
          width: vp.width,
          height: vp.height,
        });
        await changePasswordPage.goto("/change-password", {
          waitUntil: "networkidle",
        });
        await expect(
          changePasswordPage.locator("#current-password")
        ).toBeVisible();
        await assertNoPageOverflow(
          changePasswordPage,
          `${projectName} ${vp.name} /change-password`
        );
        if (vp.width === 375) {
          await assertMobileTapTargets(
            changePasswordPage,
            `${projectName} ${vp.name} /change-password`
          );
        }

        await studentPage.setViewportSize({
          width: vp.width,
          height: vp.height,
        });
        for (const path of studentPaths) {
          await studentPage.goto(path, { waitUntil: "networkidle" });
          await assertNoPageOverflow(
            studentPage,
            `${projectName} ${vp.name} ${path}`
          );
          if (vp.width === 375) {
            await assertMobileTapTargets(
              studentPage,
              `${projectName} ${vp.name} ${path}`
            );
          }
          if (vp.width === 375 && path.startsWith("/student/exams/")) {
            await assertMobileExamStickyBarDoesNotOverlapControls(studentPage);
          }
        }

        await teacherPage.setViewportSize({
          width: vp.width,
          height: vp.height,
        });
        for (const path of adminPaths) {
          await teacherPage.goto(path, { waitUntil: "networkidle" });
          await assertNoPageOverflow(
            teacherPage,
            `${projectName} ${vp.name} ${path}`
          );
          if (vp.width === 375) {
            await assertMobileTapTargets(
              teacherPage,
              `${projectName} ${vp.name} ${path}`
            );
          }
        }
      }
    } finally {
      await publicContext.close();
      await completeProfileContext.close();
      await changePasswordContext.close();
      await studentContext.close();
      await teacherContext.close();
    }
  });

  test("2. Visual Export PNG Integrity: BrandedScoreCardModal & 15+ column ExamProgressMatrixPanel", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(90_000);
    const runtime = getQaRuntime();
    const tenantA = runtime.seed.tenantA;
    const projectName = testInfo.project.name;

    // 2A. BrandedScoreCardModal PNG Integrity (desktop + mobile + zalo)
    const studentCtx = await browser.newContext();
    const studentPage = await studentCtx.newPage();
    try {
      await loginTenantUserViaUi(studentPage, {
        tenantSlug: tenantA.slug,
        phone: UI_STUDENT_PHONE,
        password: UI_STUDENT_PASS,
        expectedUrl: /\/student/,
      });

      await studentPage
        .getByRole("button", { name: "Phiếu điểm" })
        .first()
        .click();
      await expect(
        studentPage.getByRole("dialog", { name: "Xuất phiếu điểm gửi Zalo" })
      ).toBeVisible();

      const [scoreDownload] = await Promise.all([
        studentPage.waitForEvent("download"),
        studentPage
          .getByRole("button", { name: "Tải ảnh PNG gửi Zalo" })
          .click(),
      ]);

      const scoreIhdr = await readPngDownloadAndVerifyPixels(
        studentPage,
        scoreDownload,
        { checkRightStripNonBlank: true }
      );
      expect(
        scoreIhdr.width,
        `${projectName} BrandedScoreCard PNG width must be >= 900`
      ).toBeGreaterThanOrEqual(900);
      expect(scoreIhdr.byteLength).toBeGreaterThan(15_000);
    } finally {
      await studentCtx.close();
    }

    // 2B. 15+ column ExamProgressMatrixPanel PNG Integrity (full unclipped width)
    const teacherCtx = await browser.newContext();
    const teacherPage = await teacherCtx.newPage();
    try {
      await loginTenantUserViaUi(teacherPage, {
        tenantSlug: tenantA.slug,
        phone: tenantA.teacher.phone,
        password: tenantA.teacher.password,
        expectedUrl: /\/admin/,
      });

      await teacherPage.goto("/admin/reports", { waitUntil: "networkidle" });
      await teacherPage
        .getByRole("button", { name: "Bảng tổng hợp làm bài" })
        .click();
      await teacherPage
        .locator("#matrix-course-select")
        .selectOption(fixtures.matrixCourseId);

      await expect(teacherPage.locator("body")).toContainText(
        "Trần Bảo Minh Matrix"
      );
      await expect(teacherPage.locator("body")).toContainText("15 đề");
      await expect(teacherPage.locator("th", { hasText: "Làm gần nhất" })).toBeVisible();

      // Measure full DOM table scrollWidth before export so we can verify no right-edge truncation
      const matrixDomWidth = await teacherPage.evaluate(() => {
        const table = document.querySelector("table");
        return table ? Math.ceil(table.scrollWidth) : 0;
      });
      expect(matrixDomWidth).toBeGreaterThan(900);

      const [matrixDownload] = await Promise.all([
        teacherPage.waitForEvent("download"),
        teacherPage
          .getByRole("button", { name: "Tải ảnh PNG gửi Zalo" })
          .click(),
      ]);

      const matrixIhdr = await readPngDownloadAndVerifyPixels(
        teacherPage,
        matrixDownload,
        { checkRightStripNonBlank: true }
      );
      expect(matrixIhdr.byteLength).toBeGreaterThan(15_000);
      expect(matrixIhdr.width).toBeGreaterThanOrEqual(
        Math.max(900, matrixDomWidth)
      );
    } finally {
      await teacherCtx.close();
    }
  });

  test("3. UI Regression Guard: Desktop tuition legend single-row, no duplicate ✓, and Super-Admin mobile >=44px touch targets", async ({
    browser,
  }, testInfo) => {
    test.setTimeout(90_000);
    if (testInfo.project.name === "zalo-webview") {
      return;
    }

    const runtime = getQaRuntime();
    const tenantA = runtime.seed.tenantA;

    if (testInfo.project.name === "desktop-chrome") {
      const teacherCtx = await browser.newContext({
        viewport: { width: 1440, height: 900 },
      });
      const teacherPage = await teacherCtx.newPage();
      try {
        await loginTenantUserViaUi(teacherPage, {
          tenantSlug: tenantA.slug,
          phone: tenantA.teacher.phone,
          password: tenantA.teacher.password,
          expectedUrl: /\/admin/,
        });

        await teacherPage.goto("/admin/tuition", { waitUntil: "networkidle" });
        await assertNoPageOverflow(teacherPage, "1440x900 /admin/tuition");

        const legendRow = teacherPage
          .getByText("Chú thích màu thẻ:", { exact: true })
          .locator("..");
        await expect(legendRow).toBeVisible();

        const legendTops = await legendRow.evaluate((container) => {
          const items = Array.from(container.children).filter(
            (el): el is HTMLElement => el instanceof HTMLElement
          );
          return items.map((el) => Math.round(el.getBoundingClientRect().top));
        });
        expect(legendTops.length).toBeGreaterThanOrEqual(4);
        const minTop = Math.min(...legendTops);
        const maxTop = Math.max(...legendTops);
        expect(
          maxTop - minTop,
          `Tuition legend wrapped onto multiple rows: tops=${JSON.stringify(legendTops)}`
        ).toBeLessThanOrEqual(4);

        const approveButtons = teacherPage.getByRole("button", {
          name: "Duyệt",
          exact: true,
        });
        const approveCount = await approveButtons.count();
        for (let i = 0; i < approveCount; i += 1) {
          const text = await approveButtons.nth(i).innerText();
          expect(text).not.toContain("✓");
        }

        await teacherPage
          .getByRole("tab", { name: /Tài khoản ngân hàng/i })
          .click();
        const bankCard1 = teacherPage
          .locator("article")
          .filter({ hasText: "Ưu tiên #1" });
        const bankCard2 = teacherPage
          .locator("article")
          .filter({ hasText: "Ưu tiên #2" });
        await expect(bankCard1).toBeVisible();
        await expect(bankCard2).toBeVisible();

        const acct1 = bankCard1.locator("p", {
          hasText: tenantA.bankAccounts[0].accountNumber,
        });
        const acct2 = bankCard2.locator("p", {
          hasText: tenantA.bankAccounts[1].accountNumber,
        });
        await expect(acct1).toBeVisible();
        await expect(acct2).toBeVisible();

        const [cardBox1, cardBox2, acctBox1, acctBox2] = await Promise.all([
          bankCard1.boundingBox(),
          bankCard2.boundingBox(),
          acct1.boundingBox(),
          acct2.boundingBox(),
        ]);
        expect(cardBox1).not.toBeNull();
        expect(cardBox2).not.toBeNull();
        expect(acctBox1).not.toBeNull();
        expect(acctBox2).not.toBeNull();
        expect(
          Math.abs(cardBox1!.y - cardBox2!.y),
          `Desktop bank cards misaligned vertically: y1=${cardBox1!.y}, y2=${cardBox2!.y}`
        ).toBeLessThanOrEqual(4);
        expect(
          Math.abs(acctBox1!.y - acctBox2!.y),
          `Desktop bank account number <p> misaligned vertically (VCB vs VietinBank): top1=${acctBox1!.y}, top2=${acctBox2!.y}`
        ).toBeLessThanOrEqual(4);
      } finally {
        await teacherCtx.close();
      }
    }

    if (testInfo.project.name === "mobile-iphone") {
      const mobileTeacherCtx = await browser.newContext({
        viewport: { width: 375, height: 812 },
      });
      const mobileTeacherPage = await mobileTeacherCtx.newPage();
      try {
        await loginTenantUserViaUi(mobileTeacherPage, {
          tenantSlug: tenantA.slug,
          phone: tenantA.teacher.phone,
          password: tenantA.teacher.password,
          expectedUrl: /\/admin/,
        });

        const mobileAdminTabPaths = [
          `/admin/courses/${tenantA.course.id}`,
          "/admin/attendance",
          "/admin/tuition",
          "/admin/branding",
          "/admin/reports",
        ] as const;

        for (const adminPath of mobileAdminTabPaths) {
          await mobileTeacherPage.goto(adminPath, { waitUntil: "networkidle" });
          await assertNoPageOverflow(
            mobileTeacherPage,
            `mobile-iphone 375x812 ${adminPath}`
          );
          await assertMobileTapTargets(
            mobileTeacherPage,
            `mobile-iphone 375x812 ${adminPath}`
          );

          const tabAudit = await mobileTeacherPage.evaluate(() => {
            const containers = Array.from(
              document.querySelectorAll<HTMLElement>(".wdh-tabs")
            );
            return containers.map((container) => {
              const containerRect = container.getBoundingClientRect();
              const children = Array.from(container.children).filter(
                (el): el is HTMLElement => el instanceof HTMLElement
              );
              const clippedTabs = children
                .map((tab) => {
                  const rect = tab.getBoundingClientRect();
                  return {
                    label: (tab.innerText || "").trim(),
                    left: Math.round(rect.left * 10) / 10,
                    right: Math.round(rect.right * 10) / 10,
                    height: Math.round(rect.height * 10) / 10,
                  };
                })
                .filter(
                  (t) =>
                    t.left < -1 || t.right > window.innerWidth + 1 || t.height < 43.5
                );
              return {
                scrollWidth: Math.ceil(container.scrollWidth),
                clientWidth: Math.ceil(container.clientWidth),
                containerRight: Math.round(containerRect.right * 10) / 10,
                tabCount: children.length,
                clippedTabs,
              };
            });
          });

          expect(
            tabAudit.length,
            `Expected at least one .wdh-tabs container on ${adminPath}`
          ).toBeGreaterThanOrEqual(1);
          for (const bar of tabAudit) {
            expect(
              bar.scrollWidth,
              `Horizontal tab scrolling detected on ${adminPath}: ${JSON.stringify(bar)}`
            ).toBeLessThanOrEqual(bar.clientWidth + 1);
            expect(
              bar.clippedTabs,
              `Clipped or undersized tabs on ${adminPath}: ${JSON.stringify(bar)}`
            ).toEqual([]);
          }
        }

        // Verify mobile AdminSidebarNav switcher opens 7 visible in-viewport links with zero clipping
        const navToggle = mobileTeacherPage.locator(
          'button[aria-controls="admin-mobile-nav-panel"]'
        );
        await expect(navToggle).toBeVisible();
        await navToggle.click();

        const navPanel = mobileTeacherPage.locator("#admin-mobile-nav-panel");
        await expect(navPanel).toBeVisible();
        const navLinksAudit = await navPanel.evaluate((panel) => {
          const links = Array.from(panel.querySelectorAll<HTMLAnchorElement>("a[href]"));
          return links.map((link) => {
            const rect = link.getBoundingClientRect();
            return {
              label: (link.innerText || "").trim(),
              left: Math.round(rect.left * 10) / 10,
              right: Math.round(rect.right * 10) / 10,
              height: Math.round(rect.height * 10) / 10,
            };
          });
        });

        expect(navLinksAudit.length).toBe(7);
        for (const item of navLinksAudit) {
          expect(item.left).toBeGreaterThanOrEqual(-1);
          expect(item.right).toBeLessThanOrEqual(376);
          expect(item.height).toBeGreaterThanOrEqual(43.5);
        }
      } finally {
        await mobileTeacherCtx.close();
      }
    }

    const superCtx = await browser.newContext();
    const superPage = await superCtx.newPage();
    try {
      await loginSuperAdminViaUi(
        superPage,
        runtime.seed.superAdmin.phone,
        runtime.seed.superAdmin.password
      );

      for (const vp of [
        { name: "390x844", width: 390, height: 844 },
        { name: "360x780", width: 360, height: 780 },
      ]) {
        await superPage.setViewportSize({ width: vp.width, height: vp.height });
        await assertNoPageOverflow(
          superPage,
          `${testInfo.project.name} ${vp.name} /super-admin`
        );
        await assertMobileTapTargets(
          superPage,
          `${testInfo.project.name} ${vp.name} /super-admin`
        );

        const inputViolations = await superPage.evaluate(() => {
          const inputs = Array.from(
            document.querySelectorAll<HTMLInputElement>(
              "input:not([type='hidden']):not([type='checkbox']):not([type='radio'])"
            )
          );
          return inputs
            .map((el) => {
              const style = window.getComputedStyle(el);
              if (style.display === "none" || style.visibility === "hidden") {
                return null;
              }
              const rect = el.getBoundingClientRect();
              if (rect.width === 0 || rect.height === 0) return null;
              if (rect.height < 43.5) {
                return {
                  id: el.id || el.getAttribute("aria-label") || el.placeholder,
                  height: Math.round(rect.height * 10) / 10,
                };
              }
              return null;
            })
            .filter((item): item is { id: string; height: number } => item !== null);
        });

        expect(
          inputViolations,
          `Super-Admin mobile input height < 44px at ${vp.name}: ${JSON.stringify(inputViolations)}`
        ).toEqual([]);
      }
    } finally {
      await superCtx.close();
    }
  });
});
