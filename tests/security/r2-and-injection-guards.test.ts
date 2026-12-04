import { afterAll, beforeAll, describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import {
  BankRoutingMode,
  BillingMode,
  EnrollmentStatus,
  ExamMode,
  InvoiceStatus,
  TrueFalseScoringMode,
  UserRole,
} from "@prisma/client";
import { db } from "@/lib/db";
import { getTenantSessionCookieName } from "@/modules/auth/cookies";
import { hashPassword } from "@/modules/auth/password";
import { createSession } from "@/modules/auth/session";
import { updateTeacherBrandingConfig } from "@/modules/branding/service";
import {
  addLessonDocument,
  addLessonVideo,
  createChapter,
  createLesson,
  createTerm,
} from "@/modules/courses/curriculum";
import { createClassGroup, createCourse, updateClassGroup } from "@/modules/courses/service";
import { startOrResumeExamAttempt, submitExamAttempt } from "@/modules/exams/attempts";
import { gradeTeacherEssaySubmission, updateStudentAttemptEssayPhotos } from "@/modules/exams/essay-grading";
import { createExam } from "@/modules/exams/service";
import {
  StorageValidationError,
  createPresignedDownloadUrlForTenant,
  validateAndBuildUploadSpec,
} from "@/modules/storage/r2";
import { submitPublicTrialExam, unlockTrialSubmissionWithLead } from "@/modules/trials/service";
import { createBillingCycleAndInvoices, submitTuitionReceipt } from "@/modules/tuition/service";

import { PATCH as adminBrandingPatch } from "@/app/api/admin/branding/route";
import { POST as adminHonorsPost } from "@/app/api/admin/branding/honors/route";
import { PATCH as adminSubmissionGradePatch } from "@/app/api/admin/exams/[examId]/submissions/[attemptId]/grade/route";
import { GET as adminReportsExportExcelGet } from "@/app/api/admin/reports/export-excel/route";
import { GET as adminReportsMatrixExportGet } from "@/app/api/admin/reports/matrix/export-excel/route";
import { GET as adminTrialLeadsGet } from "@/app/api/admin/trial-leads/route";
import { POST as storagePresignPost } from "@/app/api/storage/presign/route";
import { POST as studentTuitionReceiptPost } from "@/app/api/student/tuition/invoices/[invoiceId]/receipt/route";

const FORMULA_DANGEROUS_START = /^[=+\-@\t\r]/;

function makeCtx<T extends Record<string, string>>(params: T) {
  return { params: Promise.resolve(params) };
}

function makeReq(
  host: string,
  path: string,
  init?: { method?: string; cookie?: string; jsonBody?: unknown }
): Request {
  const headers = new Headers();
  headers.set("host", host);
  if (init?.cookie) headers.set("cookie", init.cookie);
  let body: string | undefined;
  if (init?.jsonBody !== undefined) {
    headers.set("content-type", "application/json");
    body = JSON.stringify(init.jsonBody);
  }
  return new Request(`https://${host}${path}`, {
    method: init?.method ?? "GET",
    headers,
    body,
  });
}

function parseCsvRows(rawCsv: string): string[][] {
  const csv = rawCsv.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = "";
  let inQuotes = false;

  for (let i = 0; i < csv.length; i += 1) {
    const ch = csv[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (csv[i + 1] === '"') {
          currentField += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        currentField += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      currentRow.push(currentField);
      currentField = "";
    } else if (ch === "\r") {
      if (csv[i + 1] === "\n") i += 1;
      currentRow.push(currentField);
      rows.push(currentRow);
      currentRow = [];
      currentField = "";
    } else if (ch === "\n") {
      currentRow.push(currentField);
      rows.push(currentRow);
      currentRow = [];
      currentField = "";
    } else {
      currentField += ch;
    }
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField);
    rows.push(currentRow);
  }
  return rows;
}

describe("Security: R2 Traversal/Purpose Guards, Stored XSS/URL Guards & CSV/Excel Formula Injection", () => {
  const originalEnv = { ...process.env };
  const createdTenantIds: string[] = [];
  const createdUserIds: string[] = [];

  let tenantA: { id: string; slug: string };
  let tenantB: { id: string; slug: string };
  let hostA: string;
  let teacherACookie: string;
  let student1Cookie: string;
  let student1Id: string;
  let courseAId: string;
  let lessonAId: string;
  let examAId: string;
  let trialExamAId: string;
  let attemptAId: string;
  let inv1Id: string;
  let inv2Id: string;

  beforeAll(async () => {
    process.env.BASE_DOMAIN = "webdayhoc.vn";
    process.env.APP_URL = "https://webdayhoc.vn";
    process.env.SESSION_SECRET =
      "r2-injection-sec-secret-0123456789abcdef0123456789abcdef";
    process.env.R2_ACCOUNT_ID = "qa-sec-r2";
    process.env.R2_ACCESS_KEY_ID = "qa-sec-access";
    process.env.R2_SECRET_ACCESS_KEY = "qa-sec-secret";
    process.env.R2_BUCKET_NAME = "qa-sec-bucket";
    process.env.R2_ENDPOINT_URL = "http://127.0.0.1:4599";

    const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const tA = await db.tenant.create({
      data: { slug: `sec-r2-a-${suffix}`, name: "Sec R2 A", isActive: true },
    });
    const tB = await db.tenant.create({
      data: { slug: `sec-r2-b-${suffix}`, name: "Sec R2 B", isActive: true },
    });
    tenantA = { id: tA.id, slug: tA.slug };
    tenantB = { id: tB.id, slug: tB.slug };
    hostA = `${tA.slug}.localhost`;
    createdTenantIds.push(tA.id, tB.id);

    const pwdHash = await hashPassword("SecPass@2026");
    const [teacherA, stu1, stu2] = await Promise.all([
      db.user.create({
        data: {
          tenantId: tA.id,
          phone: "0981111001",
          fullName: "Cô Giáo A",
          role: UserRole.TEACHER,
          passwordHash: pwdHash,
          mustChangePassword: false,
          isActive: true,
        },
      }),
      db.user.create({
        data: {
          tenantId: tA.id,
          phone: "0911111001",
          fullName: "HS Một A",
          role: UserRole.STUDENT,
          passwordHash: pwdHash,
          mustChangePassword: false,
          isActive: true,
        },
      }),
      db.user.create({
        data: {
          tenantId: tA.id,
          phone: "0911111002",
          fullName: "HS Hai A",
          role: UserRole.STUDENT,
          passwordHash: pwdHash,
          mustChangePassword: false,
          isActive: true,
        },
      }),
    ]);
    student1Id = stu1.id;
    createdUserIds.push(teacherA.id, stu1.id, stu2.id);

    const [tSess, s1Sess] = await Promise.all([
      createSession(db, {
        userId: teacherA.id,
        tenantId: tA.id,
        role: UserRole.TEACHER,
      }),
      createSession(db, {
        userId: stu1.id,
        tenantId: tA.id,
        role: UserRole.STUDENT,
      }),
    ]);
    teacherACookie = `${getTenantSessionCookieName(tA.slug)}=${tSess.rawToken}`;
    student1Cookie = `${getTenantSessionCookieName(tA.slug)}=${s1Sess.rawToken}`;

    const createdCourse = await createCourse(db, {
      tenantId: tA.id,
      title: "Khóa Sec A",
      isPublished: true,
      autoApproveJoin: true,
    });
    courseAId = createdCourse.course.id;
    await updateClassGroup(db, {
      tenantId: tA.id,
      classGroupId: createdCourse.defaultClassGroup.id,
      billingMode: BillingMode.MONTHLY,
      tuitionAmount: 400_000,
      bankRoutingMode: BankRoutingMode.ROTATE_BY_CAP,
    });
    const cg2 = await createClassGroup(db, {
      tenantId: tA.id,
      courseId: courseAId,
      name: "Ca 2 Học phí",
      autoApproveJoin: true,
    });
    await updateClassGroup(db, {
      tenantId: tA.id,
      classGroupId: cg2.id,
      billingMode: BillingMode.MONTHLY,
      tuitionAmount: 400_000,
      bankRoutingMode: BankRoutingMode.ROTATE_BY_CAP,
    });

    await Promise.all([
      db.enrollment.create({
        data: {
          userId: stu1.id,
          classGroupId: createdCourse.defaultClassGroup.id,
          status: EnrollmentStatus.ACTIVE,
        },
      }),
      db.enrollment.create({
        data: {
          userId: stu1.id,
          classGroupId: cg2.id,
          status: EnrollmentStatus.ACTIVE,
        },
      }),
    ]);

    const cycle1 = await createBillingCycleAndInvoices(db, {
      tenantId: tA.id,
      classGroupId: createdCourse.defaultClassGroup.id,
      title: "HP Tháng 11",
      amount: 400_000,
      dueDate: new Date(Date.now() + 7 * 86_400_000),
      periodMonth: "2026-11",
    });
    const cycle2 = await createBillingCycleAndInvoices(db, {
      tenantId: tA.id,
      classGroupId: cg2.id,
      title: "HP Tháng 12",
      amount: 400_000,
      dueDate: new Date(Date.now() + 7 * 86_400_000),
      periodMonth: "2026-12",
    });
    inv1Id = cycle1.invoices[0]!.id;
    inv2Id = cycle2.invoices[0]!.id;

    const term = await createTerm(db, {
      tenantId: tA.id,
      courseId: courseAId,
      title: "HK1",
      isPublished: true,
    });
    const chapter = await createChapter(db, {
      tenantId: tA.id,
      termId: term.id,
      title: "Chương 1",
      isPublished: true,
      isFreePreview: true,
    });
    const lesson = await createLesson(db, {
      tenantId: tA.id,
      chapterId: chapter.id,
      title: "Bài 1",
      isPublished: true,
      isFreePreview: true,
    });
    lessonAId = lesson.id;

    const exam = await createExam(db, {
      tenantId: tA.id,
      courseId: courseAId,
      lessonId: lessonAId,
      title: "Đề Tự Luận Sec",
      mode: ExamMode.PRACTICE,
      isFreePreview: true,
      isPublished: true,
      examPdfKey: `tenants/${tA.id}/exams/2026/01/base-exam.pdf`,
      durationMinutes: 45,
      maxAttempts: 3,
      trueFalseScoringMode: TrueFalseScoringMode.PROGRESSIVE_2018,
      questionsSchema: {
        part1: [{ questionNumber: 1, maxScore: 5 }],
        part2: [],
        part3: [],
        part4: [{ questionNumber: 1, maxScore: 5, title: "Tự luận" }],
      },
      answerKey: { part1: { "1": "A" }, part2: {}, part3: {} },
    });
    examAId = exam.id;

    const started = await startOrResumeExamAttempt(db, {
      tenantId: tA.id,
      userId: stu1.id,
      examId: examAId,
      classGroupId: createdCourse.defaultClassGroup.id,
    });
    const submitted = await submitExamAttempt(db, {
      tenantId: tA.id,
      userId: stu1.id,
      attemptId: started.id,
      answers: { part1: { "1": "A" } },
    });
    attemptAId = submitted.attempt.id;

    const trialExam = await createExam(db, {
      tenantId: tA.id,
      title: "Đề Thi Thử Sec",
      mode: ExamMode.PRACTICE,
      isPublicTrial: true,
      isPublished: true,
      examPdfKey: `tenants/${tA.id}/exams/2026/01/trial-sec.pdf`,
      questionsSchema: {
        part1: [{ questionNumber: 1, maxScore: 10 }],
        part2: [],
        part3: [],
        part4: [],
      },
      answerKey: { part1: { "1": "A" }, part2: {}, part3: {} },
    });
    trialExamAId = trialExam.id;
  });

  afterAll(async () => {
    process.env = { ...originalEnv };
    if (createdUserIds.length > 0) {
      await db.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    if (createdTenantIds.length > 0) {
      await db.tenant.deleteMany({ where: { id: { in: createdTenantIds } } });
    }
  });

  it("1. R2 Path Traversal, Cross-Tenant Prefix, Purpose Mismatch, MIME/Size Caps & Receipt Reuse Guard", async () => {
    const traversalKeys = [
      `tenants/${tenantA.id}/exams/../../secret.pdf`,
      `tenants/${tenantA.id}/exams/2026\\01\\file.pdf`,
      `tenants/${tenantA.id}/exams/2026/01/file.pdf\0.png`,
      `tenants/${tenantA.id}/exams/2026/01/%2e%2e/receipts/hack.pdf`,
      `tenants/${tenantA.id}/exams/%2E%2E/secret.pdf`,
      `../tenants/${tenantA.id}/exams/2026/01/file.pdf`,
    ];

    for (const badKey of traversalKeys) {
      await expect(
        createPresignedDownloadUrlForTenant(tenantA.id, badKey)
      ).rejects.toBeInstanceOf(StorageValidationError);

      await expect(
        createExam(db, {
          tenantId: tenantA.id,
          title: "Bad Key Exam",
          examPdfKey: badKey,
          questionsSchema: {
            part1: [{ questionNumber: 1, maxScore: 10 }],
            part2: [],
            part3: [],
            part4: [],
          },
          answerKey: { part1: { "1": "A" }, part2: {}, part3: {} },
        })
      ).rejects.toThrow();

      await expect(
        addLessonDocument(db, {
          tenantId: tenantA.id,
          lessonId: lessonAId,
          title: "Bad Doc",
          r2Key: badKey,
        })
      ).rejects.toThrow();

      await expect(
        submitTuitionReceipt(db, {
          tenantId: tenantA.id,
          userId: student1Id,
          invoiceId: inv1Id,
          receiptImageKey: badKey.replace("/exams/", "/receipts/"),
        })
      ).rejects.toThrow();

      await expect(
        updateTeacherBrandingConfig(db, {
          tenantId: tenantA.id,
          logoKey: badKey.replace("/exams/", "/branding/"),
        })
      ).rejects.toThrow();
    }

    // Cross-tenant R2 keys and prefix-collision tenantA2
    const crossTenantKeys = [
      `tenants/${tenantB.id}/exams/2026/01/foreign.pdf`,
      `tenants/${tenantA.id}2/exams/2026/01/collision.pdf`,
    ];
    for (const foreignKey of crossTenantKeys) {
      await expect(
        createPresignedDownloadUrlForTenant(tenantA.id, foreignKey)
      ).rejects.toMatchObject({ status: 403 });

      await expect(
        createExam(db, {
          tenantId: tenantA.id,
          title: "Foreign Exam Key",
          examPdfKey: foreignKey,
          questionsSchema: {
            part1: [{ questionNumber: 1, maxScore: 10 }],
            part2: [],
            part3: [],
            part4: [],
          },
          answerKey: { part1: { "1": "A" }, part2: {}, part3: {} },
        })
      ).rejects.toMatchObject({ status: 403 });
    }

    // Purpose prefix mismatch: receipts/ key used as Exam PDF or Lesson Doc, exams/ used as Receipt or Essay
    await expect(
      createExam(db, {
        tenantId: tenantA.id,
        title: "Wrong Purpose Exam",
        examPdfKey: `tenants/${tenantA.id}/receipts/2026/01/bill.webp`,
        questionsSchema: {
          part1: [{ questionNumber: 1, maxScore: 10 }],
          part2: [],
          part3: [],
          part4: [],
        },
        answerKey: { part1: { "1": "A" }, part2: {}, part3: {} },
      })
    ).rejects.toMatchObject({ status: 400 });

    await expect(
      addLessonDocument(db, {
        tenantId: tenantA.id,
        lessonId: lessonAId,
        title: "Wrong Purpose Doc",
        r2Key: `tenants/${tenantA.id}/receipts/2026/01/bill.webp`,
      })
    ).rejects.toMatchObject({ status: 400 });

    await expect(
      submitTuitionReceipt(db, {
        tenantId: tenantA.id,
        userId: student1Id,
        invoiceId: inv1Id,
        receiptImageKey: `tenants/${tenantA.id}/exams/2026/01/exam.pdf`,
      })
    ).rejects.toMatchObject({ status: 400 });

    // Create an open attempt to verify essay photos reject non-essays prefix
    const openAttempt = await startOrResumeExamAttempt(db, {
      tenantId: tenantA.id,
      userId: student1Id,
      examId: examAId,
    });
    await expect(
      updateStudentAttemptEssayPhotos(db, {
        tenantId: tenantA.id,
        userId: student1Id,
        attemptId: openAttempt.id,
        photoKeys: [`tenants/${tenantA.id}/receipts/2026/01/bill.webp`],
      })
    ).rejects.toMatchObject({ status: 400 });

    // Invalid MIME types & oversized contentLength via POST /api/storage/presign
    for (const badMime of [
      "text/html",
      "image/svg+xml",
      "application/javascript",
      "application/x-msdownload",
    ]) {
      const res = await storagePresignPost(
        makeReq(hostA, "/api/storage/presign", {
          method: "POST",
          cookie: teacherACookie,
          jsonBody: {
            purpose: "EXAM_PDF",
            contentType: badMime,
            contentLength: 1024,
          },
        })
      );
      expect(res.status, `MIME ${badMime} should fail`).toBe(400);
    }

    const oversizedCases: Array<{
      purpose: "EXAM_PDF" | "BRAND_ASSET" | "ESSAY_PHOTO" | "TUITION_RECEIPT";
      cookie: string;
      contentType: string;
      contentLength: number;
    }> = [
      {
        purpose: "EXAM_PDF",
        cookie: teacherACookie,
        contentType: "application/pdf",
        contentLength: 25 * 1024 * 1024 + 1,
      },
      {
        purpose: "BRAND_ASSET",
        cookie: teacherACookie,
        contentType: "image/png",
        contentLength: 5 * 1024 * 1024 + 1,
      },
      {
        purpose: "ESSAY_PHOTO",
        cookie: student1Cookie,
        contentType: "image/webp",
        contentLength: 2 * 1024 * 1024 + 1,
      },
      {
        purpose: "TUITION_RECEIPT",
        cookie: student1Cookie,
        contentType: "image/webp",
        contentLength: 2 * 1024 * 1024 + 1,
      },
    ];
    for (const c of oversizedCases) {
      const res = await storagePresignPost(
        makeReq(hostA, "/api/storage/presign", {
          method: "POST",
          cookie: c.cookie,
          jsonBody: {
            purpose: c.purpose,
            contentType: c.contentType,
            contentLength: c.contentLength,
          },
        })
      );
      expect(res.status, `Oversized ${c.purpose} should fail`).toBe(400);
    }

    expect(() =>
      validateAndBuildUploadSpec({
        user: {
          id: student1Id,
          tenantId: tenantA.id,
          role: UserRole.STUDENT,
          fullName: "HS1",
          phone: "0911111001",
          mustChangePassword: false,
        },
        tenantId: tenantA.id,
        purpose: "TUITION_RECEIPT",
        contentType: "image/svg+xml",
        contentLength: 1024,
      })
    ).toThrow(StorageValidationError);

    // Reusing one receiptR2Key across 2 different TuitionInvoices is blocked (409)
    const sharedReceiptKey = `tenants/${tenantA.id}/receipts/2026/12/shared-bill.webp`;
    const firstReceiptRes = await studentTuitionReceiptPost(
      makeReq(hostA, `/api/student/tuition/invoices/${inv1Id}/receipt`, {
        method: "POST",
        cookie: student1Cookie,
        jsonBody: { receiptImageKey: sharedReceiptKey },
      }),
      makeCtx({ invoiceId: inv1Id })
    );
    expect(firstReceiptRes.status).toBe(200);

    const reuseReceiptRes = await studentTuitionReceiptPost(
      makeReq(hostA, `/api/student/tuition/invoices/${inv2Id}/receipt`, {
        method: "POST",
        cookie: student1Cookie,
        jsonBody: { receiptImageKey: sharedReceiptKey },
      }),
      makeCtx({ invoiceId: inv2Id })
    );
    expect(reuseReceiptRes.status).toBe(409);

    const inv2After = await db.tuitionInvoice.findUniqueOrThrow({
      where: { id: inv2Id },
    });
    expect(inv2After.status).toBe(InvoiceStatus.UNPAID);
    expect(inv2After.receiptImageKey).toBeNull();
  });

  it("2. Stored XSS & Dangerous URL Protocol Guard: Google Maps iframe, zaloGroupUrl, freeResources, YouTube, teacherComment, HonorEntry", async () => {
    // Fake / XSS Google Maps iframes rejected; valid Google Maps embed stripped of onload/extra attributes
    const badMapInputs = [
      '<iframe src="https://evil.com/phish"></iframe>',
      '<iframe src="javascript:alert(1)"></iframe>',
      '<iframe src="data:text/html,<script>alert(1)</script>"></iframe>',
      '<iframe src="https://www.google.com/evil"></iframe>',
      "javascript:alert(1)",
    ];
    for (const badMap of badMapInputs) {
      const res = await adminBrandingPatch(
        makeReq(hostA, "/api/admin/branding", {
          method: "PATCH",
          cookie: teacherACookie,
          jsonBody: { googleMapEmbedUrl: badMap },
        })
      );
      expect(res.status, `Bad map ${badMap} should be rejected`).toBe(400);
    }

    const dirtyGoogleMapIframe =
      '<iframe src="https://www.google.com/maps/embed?pb=!1m18" onload="alert(1)" width="600"><script>alert(1)</script></iframe>';
    const goodMapRes = await adminBrandingPatch(
      makeReq(hostA, "/api/admin/branding", {
        method: "PATCH",
        cookie: teacherACookie,
        jsonBody: { googleMapEmbedUrl: dirtyGoogleMapIframe },
      })
    );
    expect(goodMapRes.status).toBe(200);
    const savedSetting = await db.siteSetting.findUniqueOrThrow({
      where: { tenantId: tenantA.id },
    });
    expect(savedSetting.googleMapEmbedUrl).toBe(
      "https://www.google.com/maps/embed?pb=!1m18"
    );

    // Unsafe protocols in facebookUrl & freeResources
    for (const badUrl of [
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "http://insecure.example.com/file.pdf",
    ]) {
      const fbRes = await adminBrandingPatch(
        makeReq(hostA, "/api/admin/branding", {
          method: "PATCH",
          cookie: teacherACookie,
          jsonBody: { facebookUrl: badUrl },
        })
      );
      expect(fbRes.status).toBe(400);

      const freeRes = await adminBrandingPatch(
        makeReq(hostA, "/api/admin/branding", {
          method: "PATCH",
          cookie: teacherACookie,
          jsonBody: {
            freeResources: [
              {
                id: "r1",
                gradeLevel: "Lớp 12",
                title: "Đề ôn",
                url: badUrl,
              },
            ],
          },
        })
      );
      expect(freeRes.status).toBe(400);
    }

    // XSS tags in freeResources text fields stripped
    const xssFreeRes = await adminBrandingPatch(
      makeReq(hostA, "/api/admin/branding", {
        method: "PATCH",
        cookie: teacherACookie,
        jsonBody: {
          freeResources: [
            {
              id: "r-xss",
              gradeLevel: "<script>alert(1)</script>Lớp 12",
              title: "<img src=x onerror=alert(1)>Đề tổng ôn",
              url: "https://drive.google.com/file/d/abc/view",
              description: "<svg onload=alert(1)>Miễn phí",
            },
          ],
        },
      })
    );
    expect(xssFreeRes.status).toBe(200);
    const updatedSetting = await db.siteSetting.findUniqueOrThrow({
      where: { tenantId: tenantA.id },
    });
    const serializedResources = JSON.stringify(updatedSetting.freeResourcesJson);
    expect(serializedResources).not.toContain("<script");
    expect(serializedResources).not.toContain("<img");
    expect(serializedResources).not.toContain("<svg");

    // zaloGroupUrl protocol & host guard
    for (const badZalo of [
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "https://evil.com/zalo",
      "http://zalo.me/g/abc",
    ]) {
      await expect(
        createClassGroup(db, {
          tenantId: tenantA.id,
          courseId: courseAId,
          name: "Lớp XSS",
          zaloGroupUrl: badZalo,
        })
      ).rejects.toThrow();
    }

    // YouTube protocol/host guard
    for (const badYt of [
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "https://evil.com/watch?v=dQw4w9WgXcQ",
    ]) {
      await expect(
        addLessonVideo(db, {
          tenantId: tenantA.id,
          lessonId: lessonAId,
          title: "Video Bad",
          youtubeUrl: badYt,
        })
      ).rejects.toThrow();

      await expect(
        createExam(db, {
          tenantId: tenantA.id,
          title: "Bad YT Exam",
          examPdfKey: `tenants/${tenantA.id}/exams/2026/01/e.pdf`,
          solutionYoutubeUrl: badYt,
          questionsSchema: {
            part1: [{ questionNumber: 1, maxScore: 10 }],
            part2: [],
            part3: [],
            part4: [],
          },
          answerKey: { part1: { "1": "A" }, part2: {}, part3: {} },
        })
      ).rejects.toThrow();
    }

    // HonorEntry XSS tags stripped
    const honorRes = await adminHonorsPost(
      makeReq(hostA, "/api/admin/branding/honors", {
        method: "POST",
        cookie: teacherACookie,
        jsonBody: {
          studentName: "<script>alert(1)</script>Trần Minh",
          classLabel: "<img src=x onerror=alert(1)>12A1",
          achievement: "Thủ khoa <svg onload=alert(1)>Toán",
          scoreLabel: "<b>10/10</b>",
        },
      })
    );
    expect(honorRes.status).toBe(201);
    const honorBody = (await honorRes.json()) as {
      honor: {
        studentName: string;
        classLabel: string | null;
        achievement: string;
        scoreLabel: string;
      };
    };
    expect(honorBody.honor.studentName).not.toContain("<script");
    expect(honorBody.honor.classLabel).not.toContain("<img");
    expect(honorBody.honor.achievement).not.toContain("<svg");
    expect(honorBody.honor.scoreLabel).toBe("10/10");

    // Pure XSS tag HonorEntry with nothing left -> 400
    const pureTagHonorRes = await adminHonorsPost(
      makeReq(hostA, "/api/admin/branding/honors", {
        method: "POST",
        cookie: teacherACookie,
        jsonBody: {
          studentName: "<img src=x onerror=alert(1)>",
          achievement: "Thủ khoa",
          scoreLabel: "10",
        },
      })
    );
    expect(pureTagHonorRes.status).toBe(400);

    // teacherComment strips nested & unclosed HTML XSS tags while preserving math inequalities ("x < 5", "a < b")
    const gradeRes = await adminSubmissionGradePatch(
      makeReq(
        hostA,
        `/api/admin/exams/${examAId}/submissions/${attemptAId}/grade`,
        {
          method: "PATCH",
          cookie: teacherACookie,
          jsonBody: {
            essayScores: { "1": 4.5 },
            teacherComment:
              '<<script>script>alert(1)<</script>/script>Em lưu ý x < 5 và a < b nhé.<iframe src="javascript:alert(1)"></iframe><img src=x onerror=alert(1)',
          },
        }
      ),
      makeCtx({ examId: examAId, attemptId: attemptAId })
    );
    expect(gradeRes.status).toBe(200);
    const gradeBody = (await gradeRes.json()) as { teacherComment: string | null };
    expect(gradeBody.teacherComment).not.toContain("<script");
    expect(gradeBody.teacherComment).not.toContain("</script");
    expect(gradeBody.teacherComment).not.toContain("<img");
    expect(gradeBody.teacherComment).not.toContain("<iframe");
    expect(gradeBody.teacherComment).not.toContain("onerror=");
    expect(gradeBody.teacherComment).toContain("x < 5 và a < b");

    // Standalone unclosed HTML tag prefix strips cleanly to null
    const unclosedTagRes = await adminSubmissionGradePatch(
      makeReq(
        hostA,
        `/api/admin/exams/${examAId}/submissions/${attemptAId}/grade`,
        {
          method: "PATCH",
          cookie: teacherACookie,
          jsonBody: {
            essayScores: { "1": 4.5 },
            teacherComment: "<img src=x onerror=alert(1)",
          },
        }
      ),
      makeCtx({ examId: examAId, attemptId: attemptAId })
    );
    expect(unclosedTagRes.status).toBe(200);
    const unclosedTagBody = (await unclosedTagRes.json()) as {
      teacherComment: string | null;
    };
    expect(unclosedTagBody.teacherComment).toBeNull();

    // Control-character obfuscation ("<\u0000script>") must not bypass tag stripping or reassemble <script>
    const ctrlBypassRes = await adminSubmissionGradePatch(
      makeReq(
        hostA,
        `/api/admin/exams/${examAId}/submissions/${attemptAId}/grade`,
        {
          method: "PATCH",
          cookie: teacherACookie,
          jsonBody: {
            essayScores: { "1": 4.5 },
            teacherComment: "<\u0000script>alert(1)</\u0000script>",
          },
        }
      ),
      makeCtx({ examId: examAId, attemptId: attemptAId })
    );
    expect(ctrlBypassRes.status).toBe(200);
    const ctrlBypassBody = (await ctrlBypassRes.json()) as {
      teacherComment: string | null;
    };
    expect(ctrlBypassBody.teacherComment ?? "").not.toContain("<script");
    expect(ctrlBypassBody.teacherComment ?? "").not.toContain("</script");

    // Pure math inequalities remain intact without loss
    const mathCommentRes = await adminSubmissionGradePatch(
      makeReq(
        hostA,
        `/api/admin/exams/${examAId}/submissions/${attemptAId}/grade`,
        {
          method: "PATCH",
          cookie: teacherACookie,
          jsonBody: {
            essayScores: { "1": 4.5 },
            teacherComment: "x < 5 và a < b",
          },
        }
      ),
      makeCtx({ examId: examAId, attemptId: attemptAId })
    );
    expect(mathCommentRes.status).toBe(200);
    const mathCommentBody = (await mathCommentRes.json()) as {
      teacherComment: string | null;
    };
    expect(mathCommentBody.teacherComment).toBe("x < 5 và a < b");
  });

  it("3. Formula Injection Guard (CSV Trial Leads & Excel Gradebook / Matrix): neutralizes =, +, -, @, \\t, \\r payloads", async () => {
    const payloads = [
      "=CMD|'/C calc'!A0",
      "+1+1",
      "-2+3",
      "@SUM(1,1)",
      "\t=1",
      "\r=1",
    ];

    // Create Course + Exam + Students + TrialLeads carrying formula injection payloads
    const fCourse = await createCourse(db, {
      tenantId: tenantA.id,
      title: "Khóa Formula Guard",
      isPublished: true,
      autoApproveJoin: true,
    });
    const fExam = await createExam(db, {
      tenantId: tenantA.id,
      courseId: fCourse.course.id,
      title: "Đề Formula Guard",
      mode: ExamMode.PRACTICE,
      isPublished: true,
      isFreePreview: true,
      examPdfKey: `tenants/${tenantA.id}/exams/2026/01/f-exam.pdf`,
      questionsSchema: {
        part1: [{ questionNumber: 1, maxScore: 10 }],
        part2: [],
        part3: [],
        part4: [],
      },
      answerKey: { part1: { "1": "A" }, part2: {}, part3: {} },
    });

    for (let i = 0; i < payloads.length; i += 1) {
      const payload = payloads[i]!;
      const stu = await db.user.create({
        data: {
          tenantId: tenantA.id,
          phone: `097770000${i}`,
          fullName: payload,
          schoolGrade: payload,
          role: UserRole.STUDENT,
          isActive: true,
        },
      });
      createdUserIds.push(stu.id);

      await db.enrollment.create({
        data: {
          userId: stu.id,
          classGroupId: fCourse.defaultClassGroup.id,
          status: EnrollmentStatus.ACTIVE,
        },
      });

      const started = await startOrResumeExamAttempt(db, {
        tenantId: tenantA.id,
        userId: stu.id,
        examId: fExam.id,
        classGroupId: fCourse.defaultClassGroup.id,
      });
      const submitted = await submitExamAttempt(db, {
        tenantId: tenantA.id,
        userId: stu.id,
        attemptId: started.id,
        answers: { part1: { "1": "A" } },
      });
      await gradeTeacherEssaySubmission(db, {
        tenantId: tenantA.id,
        examId: fExam.id,
        attemptId: submitted.attempt.id,
        essayScores: {},
        teacherComment: payload,
      });

      const sub = await submitPublicTrialExam(db, {
        tenantId: tenantA.id,
        examId: trialExamAId,
        answers: { part1: { "1": "A" } },
      });
      const unlocked = await unlockTrialSubmissionWithLead(db, {
        tenantId: tenantA.id,
        submissionId: sub.result.submissionId,
        accessToken: sub.accessToken,
        fullName: payload.trim() || "=1",
        phone: `096660000${i}`,
        schoolGrade: payload.trim() || "=1",
        consentAccepted: true,
      });
      // Inject raw payload (including leading \t or \r) directly into TrialLead note/fullName
      await db.trialLead.update({
        where: { id: unlocked.lead.id },
        data: {
          fullName: payload,
          schoolGrade: payload,
          teacherNote: payload,
        },
      });
    }

    // A. Verify Trial Leads CSV Export
    const csvRes = await adminTrialLeadsGet(
      makeReq(hostA, "/api/admin/trial-leads?format=csv", {
        cookie: teacherACookie,
      })
    );
    expect(csvRes.status).toBe(200);
    const csvText = await csvRes.text();
    const csvRows = parseCsvRows(csvText);
    expect(csvRows.length).toBeGreaterThanOrEqual(payloads.length + 1);

    for (const row of csvRows.slice(1)) {
      for (const field of row) {
        expect(
          FORMULA_DANGEROUS_START.test(field),
          `Unsafe raw CSV cell detected: ${JSON.stringify(field)}`
        ).toBe(false);
      }
    }
    for (const payload of payloads) {
      const flattened = csvRows.flat();
      expect(flattened).toContain(`'${payload}`);
    }

    // B. Verify Excel Gradebook Export (Reports)
    const excelRes = await adminReportsExportExcelGet(
      makeReq(
        hostA,
        `/api/admin/reports/export-excel?scope=EXAM&targetId=${fExam.id}&includeAttendance=true`,
        { cookie: teacherACookie }
      )
    );
    expect(excelRes.status).toBe(200);
    const excelBuf = Buffer.from(await excelRes.arrayBuffer());
    const gradebook = new ExcelJS.Workbook();
    await gradebook.xlsx.load(
      excelBuf as unknown as Parameters<ExcelJS.Xlsx["load"]>[0]
    );
    expect(gradebook.worksheets.length).toBe(2);

    const gradebookStrings: string[] = [];
    for (const sheet of gradebook.worksheets) {
      sheet.eachRow((row) => {
        row.eachCell((cell) => {
          expect(cell.formula).toBeUndefined();
          if (typeof cell.value === "string") {
            gradebookStrings.push(cell.value);
            expect(
              FORMULA_DANGEROUS_START.test(cell.value),
              `Unsafe Excel cell in ${sheet.name}: ${JSON.stringify(cell.value)}`
            ).toBe(false);
          }
        });
      });
    }
    for (const payload of payloads) {
      // XML 1.0 normalizes bare CR (\r) inside .xlsx string cells to LF (\n) on round-trip
      expect(gradebookStrings).toContain(`'${payload.replace(/\r/g, "\n")}`);
    }

    // C. Verify Excel Matrix Export
    const matrixExcelRes = await adminReportsMatrixExportGet(
      makeReq(
        hostA,
        `/api/admin/reports/matrix/export-excel?courseId=${fCourse.course.id}`,
        { cookie: teacherACookie }
      )
    );
    expect(matrixExcelRes.status).toBe(200);
    const matrixBuf = Buffer.from(await matrixExcelRes.arrayBuffer());
    const matrixWb = new ExcelJS.Workbook();
    await matrixWb.xlsx.load(
      matrixBuf as unknown as Parameters<ExcelJS.Xlsx["load"]>[0]
    );
    expect(matrixWb.worksheets.length).toBe(2);

    const matrixStrings: string[] = [];
    for (const sheet of matrixWb.worksheets) {
      sheet.eachRow((row) => {
        row.eachCell((cell) => {
          expect(cell.formula).toBeUndefined();
          if (typeof cell.value === "string") {
            matrixStrings.push(cell.value);
            expect(
              FORMULA_DANGEROUS_START.test(cell.value),
              `Unsafe Matrix Excel cell in ${sheet.name}: ${JSON.stringify(cell.value)}`
            ).toBe(false);
          }
        });
      });
    }
    for (const payload of payloads) {
      // XML 1.0 normalizes bare CR (\r) inside .xlsx string cells to LF (\n) on round-trip
      expect(matrixStrings).toContain(`'${payload.replace(/\r/g, "\n")}`);
    }
  });
});
