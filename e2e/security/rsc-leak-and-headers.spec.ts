import { expect, test, type Page, type Response as PwResponse } from "@playwright/test";
import {
  ExamMode,
  InvoiceStatus,
  Prisma,
  SolutionRevealRule,
  TrueFalseScoringMode,
  UserRole,
} from "@prisma/client";
import { SUPER_SESSION_COOKIE_NAME, getTenantSessionCookieName } from "@/modules/auth/cookies";
import {
  buildSyntheticPngBuffer,
  clearQaRateLimits,
  createClosedScheduleClassFixture,
  createSessionCookieForUser,
  getQaRuntime,
  listR2Objects,
  loginSuperAdminViaUi,
  loginTenantUserViaUi,
  setTenantCookie,
  visitTenantEntry,
  withQaDb,
} from "../helpers/qa-client";
import { buildMinimalValidPdf } from "../helpers/qa-seed";

const CANARY_ANS = "CANARY_ANS_99182";
const CANARY_SOL_KEY = "CANARY_SOL_KEY_88271";
const CANARY_YT = "CANARY_YT_99182";
const CANARY_CLOSED_JOIN_CODE = "CANARY_CLOSED_JOIN_77";
const CANARIES = [CANARY_ANS, CANARY_SOL_KEY, CANARY_YT] as const;

const CANARY_EXAM_TITLE = "Đề Canary RSC Leak QA";
const CANARY_TRIAL_TITLE = "Đề Thi Thử Canary RSC Leak QA";
const R2_CLEANUP_EXAM_TITLE = "Đề R2 Orphan Cleanup QA";
const R2_CLEANUP_DOC_TITLE = "Tài liệu R2 Cleanup QA";
const R2_CLEANUP_HONOR_NAME = "Học sinh R2 Honor QA";

interface CapturedTextResponse {
  url: string;
  status: number;
  contentType: string;
  body: string;
}

function toJsonInput(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

async function putObjectInR2Mock(input: {
  r2BaseUrl: string;
  r2Bucket: string;
  key: string;
  body: Buffer;
  contentType: string;
}): Promise<void> {
  const encodedKey = input.key
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
  const res = await fetch(
    `${input.r2BaseUrl}/${encodeURIComponent(input.r2Bucket)}/${encodedKey}`,
    {
      method: "PUT",
      headers: { "Content-Type": input.contentType },
      body: new Uint8Array(input.body),
    }
  );
  if (!res.ok) {
    throw new Error(`Failed to seed R2 mock object ${input.key}: ${res.status}`);
  }
}

async function deleteObjectInR2Mock(input: {
  r2BaseUrl: string;
  r2Bucket: string;
  key: string;
}): Promise<void> {
  const encodedKey = input.key
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
  await fetch(
    `${input.r2BaseUrl}/${encodeURIComponent(input.r2Bucket)}/${encodedKey}`,
    { method: "DELETE" }
  ).catch(() => undefined);
}

function attachNetworkTextScanner(
  page: Page,
  appUrl: string,
  captured: CapturedTextResponse[],
  pendingReads: Promise<void>[]
): void {
  page.on("response", (res: PwResponse) => {
    const url = res.url();
    if (!url.startsWith(appUrl)) return;
    const ct = (res.headers()["content-type"] ?? "").toLowerCase();
    const isTextLike =
      ct.includes("text/") ||
      ct.includes("application/json") ||
      ct.includes("application/javascript") ||
      ct.includes("application/x-ndjson") ||
      ct === "";
    if (!isTextLike) return;

    const task = res
      .text()
      .then((body) => {
        captured.push({
          url,
          status: res.status(),
          contentType: ct,
          body,
        });
      })
      .catch(() => undefined);
    pendingReads.push(task);
  });
}

function assertNoCanariesInText(
  label: string,
  text: string
): void {
  for (const canary of CANARIES) {
    expect(
      text.includes(canary),
      `Canary "${canary}" leaked in ${label}!`
    ).toBe(false);
  }
}

async function assertNoCanariesInCapturedResponses(
  label: string,
  captured: readonly CapturedTextResponse[],
  pendingReads: readonly Promise<void>[]
): Promise<void> {
  await Promise.allSettled(pendingReads);
  for (const item of captured) {
    assertNoCanariesInText(
      `${label} [HTTP ${item.status} ${item.url}]`,
      item.body
    );
  }
}

test.describe("Security E2E: RSC Flight Leak Scanner, Orphan R2 Cleanup & HTTP Headers/Cookies", () => {
  const createdR2KeysToPurge: string[] = [];

  async function cleanupSecurityE2EArtifacts(): Promise<void> {
    const runtime = getQaRuntime();
    await clearQaRateLimits(runtime.databaseUrl);

    const keysToDelete: string[] = [...createdR2KeysToPurge];

    await withQaDb(runtime.databaseUrl, async (db) => {
      const exams = await db.exam.findMany({
        where: {
          tenantId: runtime.seed.tenantA.id,
          title: {
            in: [
              CANARY_EXAM_TITLE,
              CANARY_TRIAL_TITLE,
              R2_CLEANUP_EXAM_TITLE,
            ],
          },
        },
        select: { id: true, examPdfKey: true, solutionPdfKey: true },
      });
      for (const ex of exams) {
        keysToDelete.push(ex.examPdfKey);
        if (ex.solutionPdfKey) keysToDelete.push(ex.solutionPdfKey);
      }

      const docs = await db.lessonDocument.findMany({
        where: {
          lessonId: runtime.seed.tenantA.course.lessonId,
          title: R2_CLEANUP_DOC_TITLE,
        },
        select: { r2Key: true },
      });
      for (const doc of docs) {
        keysToDelete.push(doc.r2Key);
      }

      const honors = await db.honorEntry.findMany({
        where: {
          tenantId: runtime.seed.tenantA.id,
          studentName: R2_CLEANUP_HONOR_NAME,
        },
        select: { avatarKey: true },
      });
      for (const h of honors) {
        if (h.avatarKey) keysToDelete.push(h.avatarKey);
      }

      await db.exam.deleteMany({
        where: {
          tenantId: runtime.seed.tenantA.id,
          title: {
            in: [
              CANARY_EXAM_TITLE,
              CANARY_TRIAL_TITLE,
              R2_CLEANUP_EXAM_TITLE,
            ],
          },
        },
      });
      await db.lessonDocument.deleteMany({
        where: {
          lessonId: runtime.seed.tenantA.course.lessonId,
          title: R2_CLEANUP_DOC_TITLE,
        },
      });
      await db.honorEntry.deleteMany({
        where: {
          tenantId: runtime.seed.tenantA.id,
          studentName: R2_CLEANUP_HONOR_NAME,
        },
      });
      await db.classGroup.deleteMany({
        where: {
          tenantId: runtime.seed.tenantA.id,
          joinCode: CANARY_CLOSED_JOIN_CODE,
        },
      });
      await db.session.deleteMany({
        where: {
          userId: {
            in: [
              runtime.seed.tenantA.teacher.userId,
              runtime.seed.tenantA.students.hs1.userId,
              runtime.seed.tenantB.teacher.userId,
              runtime.seed.tenantB.students.hsB.userId,
              runtime.seed.superAdmin.userId,
            ],
          },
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
    createdR2KeysToPurge.length = 0;
  }

  test.beforeAll(async () => {
    await cleanupSecurityE2EArtifacts();
  });

  test.beforeEach(async () => {
    await clearQaRateLimits(getQaRuntime().databaseUrl);
  });

  test.afterAll(async () => {
    await cleanupSecurityE2EArtifacts();
  });

  test("1. RSC Flight (__next_f) & Network Answer-Leak Scanner: 0 canary occurrences on locked official exam & trial exam", async ({
    browser,
  }) => {
    const runtime = getQaRuntime();
    const tenantA = runtime.seed.tenantA;
    const now = Date.now();
    const suffix = now.toString(36);

    const officialPdfKey = `tenants/${tenantA.id}/exams/2026/01/canary-official-${suffix}.pdf`;
    const officialSolKey = `tenants/${tenantA.id}/solutions/2026/01/${CANARY_SOL_KEY}-official-${suffix}.pdf`;
    const trialPdfKey = `tenants/${tenantA.id}/exams/2026/01/canary-trial-${suffix}.pdf`;
    const trialSolKey = `tenants/${tenantA.id}/solutions/2026/01/${CANARY_SOL_KEY}-trial-${suffix}.pdf`;
    createdR2KeysToPurge.push(
      officialPdfKey,
      officialSolKey,
      trialPdfKey,
      trialSolKey
    );

    await Promise.all([
      putObjectInR2Mock({
        r2BaseUrl: runtime.r2BaseUrl,
        r2Bucket: runtime.r2Bucket,
        key: officialPdfKey,
        body: buildMinimalValidPdf("Canary Official Exam"),
        contentType: "application/pdf",
      }),
      putObjectInR2Mock({
        r2BaseUrl: runtime.r2BaseUrl,
        r2Bucket: runtime.r2Bucket,
        key: officialSolKey,
        body: buildMinimalValidPdf("Canary Official Solution"),
        contentType: "application/pdf",
      }),
      putObjectInR2Mock({
        r2BaseUrl: runtime.r2BaseUrl,
        r2Bucket: runtime.r2Bucket,
        key: trialPdfKey,
        body: buildMinimalValidPdf("Canary Trial Exam"),
        contentType: "application/pdf",
      }),
      putObjectInR2Mock({
        r2BaseUrl: runtime.r2BaseUrl,
        r2Bucket: runtime.r2Bucket,
        key: trialSolKey,
        body: buildMinimalValidPdf("Canary Trial Solution"),
        contentType: "application/pdf",
      }),
    ]);

    const { canaryExamId, canaryTrialId } = await withQaDb(
      runtime.databaseUrl,
      async (db) => {
        const official = await db.exam.create({
          data: {
            tenantId: tenantA.id,
            courseId: tenantA.course.id,
            lessonId: tenantA.course.lessonId,
            title: CANARY_EXAM_TITLE,
            mode: ExamMode.TIMED_EXAM,
            isPublicTrial: false,
            isFreePreview: true,
            examPdfKey: officialPdfKey,
            solutionPdfKey: officialSolKey,
            solutionYoutubeUrl: `https://www.youtube.com/watch?v=${CANARY_YT}`,
            solutionRevealRule: SolutionRevealRule.AFTER_ALL_GROUPS_CLOSE,
            openAt: new Date(now - 3_600_000),
            closeAt: new Date(now + 7 * 86_400_000),
            durationMinutes: 60,
            hardCutoffAtClose: true,
            essayUploadGraceMinutes: 0,
            maxAttempts: 2,
            maxTabSwitches: 5,
            trueFalseScoringMode: TrueFalseScoringMode.PROGRESSIVE_2018,
            questionsSchemaJson: toJsonInput({
              part1: [{ questionNumber: 1, maxScore: 3 }],
              part2: [{ questionNumber: 1, maxScore: 3 }],
              part3: [{ questionNumber: 1, maxScore: 4 }],
              part4: [],
            }),
            answerKeyJson: toJsonInput({
              part1: { "1": "B" },
              part2: { "1": [true, false, true, false] },
              part3: { "1": [CANARY_ANS] },
            }),
            totalMaxScore: 10,
            isPublished: true,
          },
          select: { id: true },
        });

        await db.classExamOverride.createMany({
          data: [
            {
              examId: official.id,
              classGroupId: tenantA.classGroups.ca1.id,
              openAt: new Date(now - 3_600_000),
              closeAt: new Date(now + 3 * 86_400_000),
              isHidden: false,
            },
            {
              examId: official.id,
              classGroupId: tenantA.classGroups.ca2.id,
              openAt: new Date(now - 3_600_000),
              closeAt: new Date(now + 7 * 86_400_000),
              isHidden: false,
            },
          ],
        });

        const trial = await db.exam.create({
          data: {
            tenantId: tenantA.id,
            title: CANARY_TRIAL_TITLE,
            mode: ExamMode.PRACTICE,
            isPublicTrial: true,
            isFreePreview: true,
            examPdfKey: trialPdfKey,
            solutionPdfKey: trialSolKey,
            solutionYoutubeUrl: `https://www.youtube.com/watch?v=${CANARY_YT}`,
            solutionRevealRule: SolutionRevealRule.IMMEDIATELY,
            durationMinutes: 30,
            maxAttempts: 5,
            trueFalseScoringMode: TrueFalseScoringMode.PROGRESSIVE_2018,
            questionsSchemaJson: toJsonInput({
              part1: [{ questionNumber: 1, maxScore: 5 }],
              part2: [],
              part3: [{ questionNumber: 1, maxScore: 5 }],
              part4: [],
            }),
            answerKeyJson: toJsonInput({
              part1: { "1": "C" },
              part2: {},
              part3: { "1": [CANARY_ANS] },
            }),
            totalMaxScore: 10,
            isPublished: true,
          },
          select: { id: true },
        });

        return { canaryExamId: official.id, canaryTrialId: trial.id };
      }
    );

    // 1A. Official Student Exam Room (/student/exams/[examId]) before close window
    const studentCtx = await browser.newContext();
    const studentPage = await studentCtx.newPage();
    const studentCaptured: CapturedTextResponse[] = [];
    const studentPendingReads: Promise<void>[] = [];
    attachNetworkTextScanner(
      studentPage,
      runtime.appUrl,
      studentCaptured,
      studentPendingReads
    );

    try {
      await loginTenantUserViaUi(studentPage, {
        tenantSlug: tenantA.slug,
        phone: tenantA.students.hs1.phone,
        password: tenantA.students.hs1.password,
        expectedUrl: /\/student/,
      });

      const examUrl = `/student/exams/${canaryExamId}?classGroupId=${tenantA.classGroups.ca1.id}`;
      await studentPage.goto(examUrl, { waitUntil: "networkidle" });
      await expect(studentPage.locator("body")).toContainText(CANARY_EXAM_TITLE);

      const preStartHtml = await studentPage.content();
      expect(preStartHtml).toContain("__next_f");
      assertNoCanariesInText("Student Exam pre-start HTML/RSC", preStartHtml);
      await assertNoCanariesInCapturedResponses(
        "Student Exam pre-start network",
        studentCaptured,
        studentPendingReads
      );

      // Start exam, answer wrongly, and submit (still locked because Ca 2 closes in +7 days)
      await studentPage.getByRole("button", { name: "Bắt đầu làm bài" }).click();
      await expect(
        studentPage.getByText("Phần I · Trắc nghiệm nhiều lựa chọn")
      ).toBeVisible();

      await studentPage
        .getByRole("button", { name: "Câu 1 Phần I chọn A" })
        .click();
      await studentPage.locator("#part3-q-1").fill("999");

      await studentPage
        .getByRole("button", { name: "Nộp bài" })
        .click();
      await expect(
        studentPage.locator("#submit-confirm-title")
      ).toBeVisible();

      await Promise.all([
        studentPage.waitForResponse(
          (res) =>
            res.url().includes("/api/student/attempts/") &&
            res.url().endsWith("/submit") &&
            res.status() === 200
        ),
        studentPage.getByRole("button", { name: "Xác nhận nộp bài" }).click(),
      ]);

      await expect(studentPage.locator("body")).toContainText("Đang khóa");

      const postSubmitHtml = await studentPage.content();
      assertNoCanariesInText("Student Exam post-submit HTML/RSC", postSubmitHtml);
      await assertNoCanariesInCapturedResponses(
        "Student Exam post-submit network",
        studentCaptured,
        studentPendingReads
      );

      // Reload SSR page so initialSubmittedResult flows through RSC Flight payload
      await studentPage.reload({ waitUntil: "networkidle" });
      await expect(studentPage.locator("body")).toContainText("Đang khóa");

      const reloadedSsrHtml = await studentPage.content();
      expect(reloadedSsrHtml).toContain("__next_f");
      assertNoCanariesInText("Student Exam reloaded RSC", reloadedSsrHtml);
      await assertNoCanariesInCapturedResponses(
        "Student Exam reloaded network",
        studentCaptured,
        studentPendingReads
      );

      // Direct API access & attempts checks
      const [accessText, attemptsText] = await studentPage.evaluate(
        async ({ id, cgId }: { id: string; cgId: string }) => {
          const r1 = await fetch(
            `/api/student/exams/${id}/access?classGroupId=${encodeURIComponent(cgId)}`
          );
          const r2 = await fetch(
            `/api/student/exams/${id}/attempts?classGroupId=${encodeURIComponent(cgId)}`
          );
          return [await r1.text(), await r2.text()];
        },
        { id: canaryExamId, cgId: tenantA.classGroups.ca1.id }
      );
      assertNoCanariesInText("Student Exam /access JSON", accessText);
      assertNoCanariesInText("Student Exam /attempts JSON", attemptsText);
    } finally {
      await studentCtx.close();
    }

    // 1B. Public Trial Exam (/trial-exams/[examId]) before Lead unlock
    const guestCtx = await browser.newContext();
    const guestPage = await guestCtx.newPage();
    const guestCaptured: CapturedTextResponse[] = [];
    const guestPendingReads: Promise<void>[] = [];
    attachNetworkTextScanner(
      guestPage,
      runtime.appUrl,
      guestCaptured,
      guestPendingReads
    );

    try {
      await visitTenantEntry(guestPage, tenantA.slug, `/trial-exams/${canaryTrialId}`);
      await expect(guestPage.locator("body")).toContainText(CANARY_TRIAL_TITLE);

      const trialInitialHtml = await guestPage.content();
      expect(trialInitialHtml).toContain("__next_f");
      assertNoCanariesInText("Public Trial initial HTML/RSC", trialInitialHtml);
      await assertNoCanariesInCapturedResponses(
        "Public Trial initial network",
        guestCaptured,
        guestPendingReads
      );

      // On mobile viewports, switch to Phiếu trả lời tab if visible
      const sheetTab = guestPage.getByRole("button", { name: "Phiếu trả lời" });
      if (await sheetTab.isVisible()) {
        await sheetTab.click();
      }

      await guestPage.getByRole("button", { name: "A", exact: true }).first().click();
      await guestPage.getByPlaceholder("Nhập đáp số (VD: 12.5)").fill("0");

      await guestPage
        .getByRole("button", { name: "Nộp bài & Xem điểm ngay" })
        .click();
      await expect(guestPage.getByRole("dialog")).toBeVisible();
      await Promise.all([
        guestPage.waitForResponse(
          (res) =>
            res.url().includes(`/api/public/trial-exams/${canaryTrialId}/submit`) &&
            res.status() === 201
        ),
        guestPage
          .getByRole("dialog")
          .getByRole("button", { name: "Xác nhận nộp bài" })
          .click(),
      ]);

      await expect(guestPage.locator("body")).toContainText(
        "Mở khóa Đáp án chi tiết"
      );

      const trialLockedHtml = await guestPage.content();
      assertNoCanariesInText("Public Trial locked result HTML/RSC", trialLockedHtml);
      await assertNoCanariesInCapturedResponses(
        "Public Trial locked result network",
        guestCaptured,
        guestPendingReads
      );
    } finally {
      await guestCtx.close();
    }
  });

  test("2. Orphan R2 Cleanup E2E: replacing exam PDF, deleting lesson document & deleting honor entry physically deletes old R2 objects", async ({
    browser,
  }) => {
    const runtime = getQaRuntime();
    const tenantA = runtime.seed.tenantA;
    const suffix = Date.now().toString(36);

    const oldExamPdfKey = `tenants/${tenantA.id}/exams/2026/01/orphan-old-exam-${suffix}.pdf`;
    const oldDocPdfKey = `tenants/${tenantA.id}/lessons/2026/01/orphan-old-doc-${suffix}.pdf`;
    const oldHonorAvatarKey = `tenants/${tenantA.id}/branding/2026/01/orphan-old-honor-${suffix}.png`;
    createdR2KeysToPurge.push(oldExamPdfKey, oldDocPdfKey, oldHonorAvatarKey);

    await Promise.all([
      putObjectInR2Mock({
        r2BaseUrl: runtime.r2BaseUrl,
        r2Bucket: runtime.r2Bucket,
        key: oldExamPdfKey,
        body: buildMinimalValidPdf("Old Exam PDF"),
        contentType: "application/pdf",
      }),
      putObjectInR2Mock({
        r2BaseUrl: runtime.r2BaseUrl,
        r2Bucket: runtime.r2Bucket,
        key: oldDocPdfKey,
        body: buildMinimalValidPdf("Old Lesson Doc PDF"),
        contentType: "application/pdf",
      }),
      putObjectInR2Mock({
        r2BaseUrl: runtime.r2BaseUrl,
        r2Bucket: runtime.r2Bucket,
        key: oldHonorAvatarKey,
        body: buildSyntheticPngBuffer(48, 48),
        contentType: "image/png",
      }),
    ]);

    const { tempExamId, tempDocId, tempHonorId } = await withQaDb(
      runtime.databaseUrl,
      async (db) => {
        const exam = await db.exam.create({
          data: {
            tenantId: tenantA.id,
            courseId: tenantA.course.id,
            lessonId: tenantA.course.lessonId,
            title: R2_CLEANUP_EXAM_TITLE,
            mode: ExamMode.PRACTICE,
            isPublicTrial: false,
            isFreePreview: false,
            examPdfKey: oldExamPdfKey,
            durationMinutes: 45,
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
            isPublished: false,
          },
          select: { id: true },
        });

        const doc = await db.lessonDocument.create({
          data: {
            lessonId: tenantA.course.lessonId,
            title: R2_CLEANUP_DOC_TITLE,
            r2Key: oldDocPdfKey,
            allowDownload: true,
            sortOrder: 99,
          },
          select: { id: true },
        });

        const honor = await db.honorEntry.create({
          data: {
            tenantId: tenantA.id,
            studentName: R2_CLEANUP_HONOR_NAME,
            classLabel: "12A1",
            achievement: "R2 Cleanup Verify",
            scoreLabel: "10/10",
            avatarKey: oldHonorAvatarKey,
            isPublished: true,
          },
          select: { id: true },
        });

        return {
          tempExamId: exam.id,
          tempDocId: doc.id,
          tempHonorId: honor.id,
        };
      }
    );

    const beforeSnapshot = await listR2Objects(runtime.r2BaseUrl);
    expect(beforeSnapshot.keys).toContain(oldExamPdfKey);
    expect(beforeSnapshot.keys).toContain(oldDocPdfKey);
    expect(beforeSnapshot.keys).toContain(oldHonorAvatarKey);

    const teacherCtx = await browser.newContext();
    const teacherPage = await teacherCtx.newPage();

    try {
      await loginTenantUserViaUi(teacherPage, {
        tenantSlug: tenantA.slug,
        phone: tenantA.teacher.phone,
        password: tenantA.teacher.password,
        expectedUrl: /\/admin/,
      });

      // 2A. Replace Exam PDF via UI -> oldExamPdfKey deleted from R2, newExamPdfKey preserved
      await teacherPage.goto(`/admin/exams/${tempExamId}`, {
        waitUntil: "networkidle",
      });
      await expect(teacherPage.locator("body")).toContainText(
        R2_CLEANUP_EXAM_TITLE
      );

      const newExamPdfBuffer = buildMinimalValidPdf("New Replaced Exam PDF");
      const [presignRes] = await Promise.all([
        teacherPage.waitForResponse(
          (res) =>
            res.url().includes("/api/storage/presign") &&
            res.request().method() === "POST" &&
            res.status() === 200
        ),
        teacherPage.locator("#exam-pdf-file").setInputFiles({
          name: "new-replaced-exam.pdf",
          mimeType: "application/pdf",
          buffer: newExamPdfBuffer,
        }),
      ]);
      const presignBody = (await presignRes.json()) as { key: string };
      const newExamPdfKey = presignBody.key;
      createdR2KeysToPurge.push(newExamPdfKey);

      await expect(teacherPage.locator("body")).toContainText(
        "Đã tải lên R2 (new-replaced-exam.pdf)"
      );

      await Promise.all([
        teacherPage.waitForResponse(
          (res) =>
            res.url().includes(`/api/admin/exams/${tempExamId}`) &&
            res.request().method() === "PATCH" &&
            res.status() === 200
        ),
        teacherPage.getByRole("button", { name: "Lưu thay đổi" }).click(),
      ]);
      await expect(teacherPage.locator("body")).toContainText(
        "Đã lưu thay đổi đề thi thành công."
      );

      // 2B. Delete Lesson Document via UI -> oldDocPdfKey deleted from R2
      await teacherPage.goto(`/admin/courses/${tenantA.course.id}`, {
        waitUntil: "networkidle",
      });
      await teacherPage.getByRole("tab", { name: /Cây Học liệu/i }).click();

      const deleteDocTrigger = teacherPage.getByRole("button", {
        name: `Xóa tài liệu ${R2_CLEANUP_DOC_TITLE}`,
      });
      await expect(deleteDocTrigger).toBeVisible();
      await deleteDocTrigger.click();

      await Promise.all([
        teacherPage.waitForResponse(
          (res) =>
            res.url().includes(`/api/admin/curriculum/documents/${tempDocId}`) &&
            res.request().method() === "DELETE" &&
            res.status() === 200
        ),
        teacherPage.getByRole("button", { name: "Xóa", exact: true }).click(),
      ]);

      // 2C. Delete Honor Entry via UI -> oldHonorAvatarKey deleted from R2
      await teacherPage.goto("/admin/branding", { waitUntil: "networkidle" });
      await teacherPage
        .getByRole("button", { name: /Bảng vàng Vinh danh/i })
        .click();

      const honorCard = teacherPage
        .locator("div")
        .filter({ hasText: R2_CLEANUP_HONOR_NAME })
        .filter({ has: teacherPage.getByRole("button", { name: "Xóa mục vinh danh" }) })
        .last();
      await expect(honorCard).toBeVisible();

      await honorCard.getByRole("button", { name: "Xóa mục vinh danh" }).click();
      const honorDeleteDialog = teacherPage.getByRole("dialog", {
        name: "Xác nhận xóa mục vinh danh?",
      });
      await expect(honorDeleteDialog).toBeVisible();
      await Promise.all([
        teacherPage.waitForResponse(
          (res) =>
            res.url().includes(`/api/admin/branding/honors/${tempHonorId}`) &&
            res.request().method() === "DELETE" &&
            res.status() === 200
        ),
        honorDeleteDialog
          .getByRole("button", { name: "Xác nhận xóa", exact: true })
          .click(),
      ]);

      // 2D. Verify R2 Mock state via GET /__qa/objects
      const afterSnapshot = await listR2Objects(runtime.r2BaseUrl);
      expect(afterSnapshot.keys).not.toContain(oldExamPdfKey);
      expect(afterSnapshot.keys).not.toContain(oldDocPdfKey);
      expect(afterSnapshot.keys).not.toContain(oldHonorAvatarKey);
      expect(afterSnapshot.keys).toContain(newExamPdfKey);
    } finally {
      await teacherCtx.close();
    }
  });

  test("3. HTTP Security Headers & Session Cookie Flags on Standalone Build", async ({
    browser,
    request,
  }) => {
    const runtime = getQaRuntime();
    const tenantA = runtime.seed.tenantA;

    const assertSecurityHeaders = (
      headers: Record<string, string>,
      label: string
    ) => {
      expect(
        headers["x-content-type-options"],
        `${label} missing X-Content-Type-Options`
      ).toBe("nosniff");
      expect(
        headers["referrer-policy"],
        `${label} missing Referrer-Policy`
      ).toBe("strict-origin-when-cross-origin");
      expect(
        headers["x-frame-options"],
        `${label} missing X-Frame-Options`
      ).toBe("SAMEORIGIN");
      expect(
        headers["permissions-policy"],
        `${label} missing Permissions-Policy`
      ).toBe("camera=(), microphone=(), geolocation=()");
    };

    const apiHealthRes = await request.get("/api/health");
    expect(apiHealthRes.status()).toBe(200);
    assertSecurityHeaders(apiHealthRes.headers(), "GET /api/health");

    const ctx = await browser.newContext();
    const page = await ctx.newPage();

    try {
      const tenantRes = await page.goto(`/t/${tenantA.slug}?next=/login`, {
        waitUntil: "networkidle",
      });
      expect(tenantRes).not.toBeNull();
      assertSecurityHeaders(tenantRes!.headers(), "GET /login via /t/[slug]");

      const tenantCookies = await ctx.cookies();
      const wdhTenantCookie = tenantCookies.find((c) => c.name === "wdh_tenant");
      expect(wdhTenantCookie).toBeDefined();
      expect(wdhTenantCookie?.httpOnly).toBe(true);
      expect(wdhTenantCookie?.sameSite).toBe("Lax");
      expect(wdhTenantCookie?.path).toBe("/");

      // Student login cookie flags
      await page.locator("#login-phone").fill(tenantA.students.hs1.phone);
      await page.locator("#login-password").fill(tenantA.students.hs1.password);
      await Promise.all([
        page.waitForURL(/\/student/),
        page.getByRole("button", { name: "Đăng nhập", exact: true }).click(),
      ]);

      const studentHomeRes = await page.goto("/student", {
        waitUntil: "networkidle",
      });
      expect(studentHomeRes).not.toBeNull();
      assertSecurityHeaders(studentHomeRes!.headers(), "GET /student");

      const studentCookies = await ctx.cookies();
      const studentSessionCookie = studentCookies.find(
        (c) => c.name === getTenantSessionCookieName(tenantA.slug)
      );
      expect(studentSessionCookie).toBeDefined();
      expect(studentSessionCookie?.httpOnly).toBe(true);
      expect(studentSessionCookie?.sameSite).toBe("Lax");
      expect(studentSessionCookie?.path).toBe("/");
    } finally {
      await ctx.close();
    }

    // Super Admin login cookie flags
    const saCtx = await browser.newContext();
    const saPage = await saCtx.newPage();
    try {
      await loginSuperAdminViaUi(
        saPage,
        runtime.seed.superAdmin.phone,
        runtime.seed.superAdmin.password
      );
      const saCookies = await saCtx.cookies();
      const saCookie = saCookies.find(
        (c) => c.name === SUPER_SESSION_COOKIE_NAME
      );
      expect(saCookie).toBeDefined();
      expect(saCookie?.httpOnly).toBe(true);
      expect(saCookie?.sameSite).toBe("Lax");
      expect(saCookie?.path).toBe("/");
    } finally {
      await saCtx.close();
    }
  });

  test("4. Closed class (isEnrolling: false) canary joinCode never leaks in HTML, __next_f RSC payloads, or network responses on / & /lich-hoc", async ({
    browser,
  }) => {
    const runtime = getQaRuntime();
    const tenantA = runtime.seed.tenantA;

    await withQaDb(runtime.databaseUrl, async (db) => {
      await createClosedScheduleClassFixture(db, {
        tenantId: tenantA.id,
        courseId: tenantA.course.id,
        joinCode: CANARY_CLOSED_JOIN_CODE,
        name: "Lớp Canary Đã Đủ Sĩ Số",
        scheduleText: "Thứ 6, CN • 18:00 – 19:30",
      });
    });

    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    const captured: CapturedTextResponse[] = [];
    const pendingReads: Promise<void>[] = [];
    attachNetworkTextScanner(page, runtime.appUrl, captured, pendingReads);

    try {
      await page.goto(`/t/${tenantA.slug}?next=/`, {
        waitUntil: "networkidle",
      });
      await expect(page.locator("body")).toContainText("Đã đủ sĩ số");

      const landingHtml = await page.content();
      expect(landingHtml).toContain("__next_f");
      expect(
        landingHtml.includes(CANARY_CLOSED_JOIN_CODE),
        `Canary closed joinCode "${CANARY_CLOSED_JOIN_CODE}" leaked in / HTML/RSC!`
      ).toBe(false);

      await page.goto("/lich-hoc", { waitUntil: "networkidle" });
      await expect(page.locator("body")).toContainText("Đã đủ sĩ số");

      const scheduleHtml = await page.content();
      expect(scheduleHtml).toContain("__next_f");
      expect(
        scheduleHtml.includes(CANARY_CLOSED_JOIN_CODE),
        `Canary closed joinCode "${CANARY_CLOSED_JOIN_CODE}" leaked in /lich-hoc HTML/RSC!`
      ).toBe(false);

      await Promise.allSettled(pendingReads);
      for (const item of captured) {
        expect(
          item.body.includes(CANARY_CLOSED_JOIN_CODE),
          `Canary closed joinCode "${CANARY_CLOSED_JOIN_CODE}" leaked in network response [HTTP ${item.status} ${item.url}]!`
        ).toBe(false);
      }
    } finally {
      await ctx.close();
      await withQaDb(runtime.databaseUrl, async (db) => {
        await db.classGroup.deleteMany({
          where: {
            tenantId: tenantA.id,
            joinCode: CANARY_CLOSED_JOIN_CODE,
          },
        });
      });
    }
  });

  test("5. Cross-tenant Tenant A vs Tenant B (loptoancokimnga) & SUPER_ADMIN boundary isolation", async ({
    browser,
  }) => {
    const runtime = getQaRuntime();
    const tenantA = runtime.seed.tenantA;
    const tenantB = runtime.seed.tenantB;

    // 5A. Tenant A student with wdh_tenant=loptoancokimnga cannot access Tenant B routes/APIs/R2
    const studentCrossCtx = await browser.newContext();
    const studentCrossPage = await studentCrossCtx.newPage();
    try {
      await createSessionCookieForUser(studentCrossCtx, runtime, {
        userId: tenantA.students.hs1.userId,
        tenantId: tenantA.id,
        tenantSlug: tenantA.slug,
        role: UserRole.STUDENT,
      });
      // Switch only wdh_tenant to Tenant B while keeping Tenant A session cookie
      await setTenantCookie(studentCrossCtx, runtime, tenantB.slug);

      await studentCrossPage.goto("/student", { waitUntil: "networkidle" });
      await expect(studentCrossPage).toHaveURL(/\/login/);

      const examAccessRes = await studentCrossCtx.request.get(
        `${runtime.appUrl}/api/student/exams/${tenantB.exams.trig11.id}/access?classGroupId=${tenantB.classGroups.class11b1.id}`
      );
      expect([401, 403]).toContain(examAccessRes.status());

      const docUrlRes = await studentCrossCtx.request.get(
        `${runtime.appUrl}/api/student/documents/${tenantB.course.documentId}/url`
      );
      expect([401, 403]).toContain(docUrlRes.status());

      const invoiceQrRes = await studentCrossCtx.request.post(
        `${runtime.appUrl}/api/student/tuition/invoices/${tenantB.invoices.hsBUnpaidInvoiceId}/qr`
      );
      expect([401, 403]).toContain(invoiceQrRes.status());

      const presignRes = await studentCrossCtx.request.post(
        `${runtime.appUrl}/api/storage/presign`,
        {
          data: {
            purpose: "TUITION_RECEIPT",
            contentType: "image/png",
            contentLength: 1024,
          },
        }
      );
      expect([401, 403]).toContain(presignRes.status());
    } finally {
      await studentCrossCtx.close();
    }

    // 5B. Tenant A teacher cannot read/mutate Tenant B resources, forge Tenant B cookie, or access /super-admin
    const teacherCrossCtx = await browser.newContext();
    const teacherCrossPage = await teacherCrossCtx.newPage();
    try {
      const { rawToken: teacherAToken } = await createSessionCookieForUser(
        teacherCrossCtx,
        runtime,
        {
          userId: tenantA.teacher.userId,
          tenantId: tenantA.id,
          tenantSlug: tenantA.slug,
          role: UserRole.TEACHER,
        }
      );

      // Direct Tenant B ID probes under Tenant A session
      const getCourseBRes = await teacherCrossCtx.request.get(
        `${runtime.appUrl}/api/admin/courses/${tenantB.course.id}`
      );
      expect([403, 404]).toContain(getCourseBRes.status());

      const patchCourseBRes = await teacherCrossCtx.request.patch(
        `${runtime.appUrl}/api/admin/courses/${tenantB.course.id}`,
        { data: { title: "Cross-Tenant Hacked Title" } }
      );
      expect([403, 404]).toContain(patchCourseBRes.status());

      const examBAssetsRes = await teacherCrossCtx.request.get(
        `${runtime.appUrl}/api/admin/exams/${tenantB.exams.trig11.id}/assets`
      );
      expect([403, 404]).toContain(examBAssetsRes.status());

      const invoiceBPatchRes = await teacherCrossCtx.request.patch(
        `${runtime.appUrl}/api/admin/tuition/invoices/${tenantB.invoices.hsBUnpaidInvoiceId}`,
        { data: { action: "APPROVE" } }
      );
      expect([403, 404]).toContain(invoiceBPatchRes.status());

      // Presigned R2 upload key for Tenant A teacher stays strictly under tenants/<tenantA.id>/
      const presignARes = await teacherCrossCtx.request.post(
        `${runtime.appUrl}/api/storage/presign`,
        {
          data: {
            purpose: "LESSON_ASSET",
            contentType: "application/pdf",
            contentLength: 1024,
          },
        }
      );
      expect(presignARes.status()).toBe(200);
      const presignAPayload = (await presignARes.json()) as { key: string };
      expect(presignAPayload.key.startsWith(`tenants/${tenantA.id}/`)).toBe(
        true
      );
      expect(presignAPayload.key.startsWith(`tenants/${tenantB.id}/`)).toBe(
        false
      );

      // Tenant A teacher cannot access /super-admin UI or API
      await teacherCrossPage.goto("/super-admin", { waitUntil: "networkidle" });
      expect(teacherCrossPage.url()).not.toMatch(/\/super-admin/);

      const saTenantsRes = await teacherCrossCtx.request.get(
        `${runtime.appUrl}/api/super-admin/tenants`
      );
      expect([401, 403]).toContain(saTenantsRes.status());

      // Switch wdh_tenant to Tenant B AND even copy Tenant A token into wdh_session_loptoancokimnga -> rejected
      await setTenantCookie(teacherCrossCtx, runtime, tenantB.slug);
      await teacherCrossCtx.addCookies([
        {
          name: getTenantSessionCookieName(tenantB.slug),
          value: teacherAToken,
          url: runtime.appUrl,
          httpOnly: true,
          sameSite: "Lax",
        },
      ]);

      const forgedCourseRes = await teacherCrossCtx.request.get(
        `${runtime.appUrl}/api/admin/courses/${tenantB.course.id}`
      );
      expect([401, 403]).toContain(forgedCourseRes.status());

      const forgedPresignRes = await teacherCrossCtx.request.post(
        `${runtime.appUrl}/api/storage/presign`,
        {
          data: {
            purpose: "EXAM_PDF",
            contentType: "application/pdf",
            contentLength: 1024,
          },
        }
      );
      expect([401, 403]).toContain(forgedPresignRes.status());
    } finally {
      await teacherCrossCtx.close();
    }

    // 5C. SUPER_ADMIN (wdh_super_session only) cannot access /admin or /student UI or tenant APIs
    const saBoundaryCtx = await browser.newContext();
    const saBoundaryPage = await saBoundaryCtx.newPage();
    try {
      await createSessionCookieForUser(saBoundaryCtx, runtime, {
        userId: runtime.seed.superAdmin.userId,
        tenantId: null,
        role: UserRole.SUPER_ADMIN,
      });
      await setTenantCookie(saBoundaryCtx, runtime, tenantA.slug);

      await saBoundaryPage.goto("/admin", { waitUntil: "networkidle" });
      expect(saBoundaryPage.url()).not.toMatch(/\/admin$/);

      await saBoundaryPage.goto("/student", { waitUntil: "networkidle" });
      expect(saBoundaryPage.url()).not.toMatch(/\/student$/);

      const saAdminCoursesRes = await saBoundaryCtx.request.get(
        `${runtime.appUrl}/api/admin/courses/${tenantA.course.id}`
      );
      expect([401, 403]).toContain(saAdminCoursesRes.status());

      const saStudentTuitionRes = await saBoundaryCtx.request.get(
        `${runtime.appUrl}/api/student/tuition/invoices`
      );
      expect([401, 403]).toContain(saStudentTuitionRes.status());

      const saPresignRes = await saBoundaryCtx.request.post(
        `${runtime.appUrl}/api/storage/presign`,
        {
          data: {
            purpose: "BRAND_ASSET",
            contentType: "image/png",
            contentLength: 1024,
          },
        }
      );
      expect([401, 403]).toContain(saPresignRes.status());
    } finally {
      await saBoundaryCtx.close();
    }

    // Confirm Tenant B DB records remained untouched
    const tenantBState = await withQaDb(runtime.databaseUrl, async (db) => {
      const course = await db.course.findUnique({
        where: { id: tenantB.course.id },
        select: { title: true },
      });
      const invoice = await db.tuitionInvoice.findUnique({
        where: { id: tenantB.invoices.hsBUnpaidInvoiceId },
        select: { status: true },
      });
      return { course, invoice };
    });
    expect(tenantBState.course?.title).toBe(tenantB.course.title);
    expect(tenantBState.invoice?.status).toBe(InvoiceStatus.UNPAID);
  });
});
