import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  AttemptStatus,
  BankRoutingMode,
  BillingMode,
  EnrollmentStatus,
  ExamMode,
  InvoiceStatus,
  SolutionRevealRule,
  TrueFalseScoringMode,
  UserRole,
} from "@prisma/client";
import { db } from "@/lib/db";
import {
  SUPER_SESSION_COOKIE_NAME,
  getTenantSessionCookieName,
} from "@/modules/auth/cookies";
import { hashPassword } from "@/modules/auth/password";
import { createSession } from "@/modules/auth/session";
import { openOrGetClassSession } from "@/modules/attendance/service";
import { createHonorEntry } from "@/modules/branding/service";
import {
  addLessonDocument,
  createChapter,
  createLesson,
  createTerm,
} from "@/modules/courses/curriculum";
import { createClassGroup, createCourse, updateClassGroup } from "@/modules/courses/service";
import {
  startOrResumeExamAttempt,
  submitExamAttempt,
} from "@/modules/exams/attempts";
import { createExam } from "@/modules/exams/service";
import { submitPublicTrialExam, unlockTrialSubmissionWithLead } from "@/modules/trials/service";
import { createBankAccount } from "@/modules/tuition/bank-routing";
import { createBillingCycleAndInvoices } from "@/modules/tuition/service";

import {
  GET as adminCoursesGet,
  POST as adminCoursesPost,
} from "@/app/api/admin/courses/route";
import {
  GET as adminCourseDetailGet,
  PATCH as adminCourseDetailPatch,
} from "@/app/api/admin/courses/[courseId]/route";
import {
  GET as adminDocumentGet,
  DELETE as adminDocumentDelete,
} from "@/app/api/admin/curriculum/documents/[documentId]/route";
import {
  GET as adminExamsGet,
  POST as adminExamsPost,
} from "@/app/api/admin/exams/route";
import {
  GET as adminExamDetailGet,
  PATCH as adminExamDetailPatch,
  DELETE as adminExamDetailDelete,
} from "@/app/api/admin/exams/[examId]/route";
import { GET as adminExamAssetsGet } from "@/app/api/admin/exams/[examId]/assets/route";
import { PUT as adminExamOverridesPut } from "@/app/api/admin/exams/[examId]/overrides/route";
import { GET as adminExamSubmissionsGet } from "@/app/api/admin/exams/[examId]/submissions/route";
import {
  GET as adminSubmissionGradeGet,
  PATCH as adminSubmissionGradePatch,
} from "@/app/api/admin/exams/[examId]/submissions/[attemptId]/grade/route";
import {
  GET as adminTuitionInvoicesGet,
  POST as adminTuitionInvoicesPost,
} from "@/app/api/admin/tuition/invoices/route";
import { PATCH as adminTuitionInvoicePatch } from "@/app/api/admin/tuition/invoices/[invoiceId]/route";
import {
  GET as adminAttendanceSessionGet,
  PATCH as adminAttendanceSessionPatch,
} from "@/app/api/admin/attendance/sessions/[sessionId]/route";
import { GET as adminReportsMatrixGet } from "@/app/api/admin/reports/matrix/route";
import { GET as adminReportsMatrixExportGet } from "@/app/api/admin/reports/matrix/export-excel/route";
import { GET as adminReportsExamGet } from "@/app/api/admin/reports/exams/[examId]/route";
import { GET as adminReportsExportExcelGet } from "@/app/api/admin/reports/export-excel/route";
import {
  GET as adminBrandingGet,
  PATCH as adminBrandingPatch,
} from "@/app/api/admin/branding/route";
import {
  GET as adminHonorsGet,
  POST as adminHonorsPost,
} from "@/app/api/admin/branding/honors/route";
import {
  PATCH as adminHonorPatch,
  DELETE as adminHonorDelete,
} from "@/app/api/admin/branding/honors/[honorId]/route";
import { GET as adminTrialLeadsGet } from "@/app/api/admin/trial-leads/route";
import { PATCH as adminTrialLeadPatch } from "@/app/api/admin/trial-leads/[leadId]/route";
import { POST as storagePresignPost } from "@/app/api/storage/presign/route";
import { POST as studentJoinClassPost } from "@/app/api/student/join-class/route";
import { GET as studentDocUrlGet } from "@/app/api/student/documents/[documentId]/url/route";
import { GET as studentExamAccessGet } from "@/app/api/student/exams/[examId]/access/route";
import {
  GET as studentExamAttemptsGet,
  POST as studentExamAttemptsPost,
} from "@/app/api/student/exams/[examId]/attempts/route";
import { GET as studentAttemptDetailGet } from "@/app/api/student/attempts/[attemptId]/route";
import { PATCH as studentAttemptDraftPatch } from "@/app/api/student/attempts/[attemptId]/draft/route";
import { PUT as studentAttemptEssaysPut } from "@/app/api/student/attempts/[attemptId]/essays/route";
import { POST as studentAttemptLockMcqPost } from "@/app/api/student/attempts/[attemptId]/lock-mcq/route";
import { POST as studentAttemptSubmitPost } from "@/app/api/student/attempts/[attemptId]/submit/route";
import { POST as studentAttemptTabEventPost } from "@/app/api/student/attempts/[attemptId]/tab-event/route";
import { GET as studentTuitionInvoicesGet } from "@/app/api/student/tuition/invoices/route";
import { POST as studentTuitionQrPost } from "@/app/api/student/tuition/invoices/[invoiceId]/qr/route";
import {
  DELETE as studentTuitionReceiptDelete,
  GET as studentTuitionReceiptGet,
  POST as studentTuitionReceiptPost,
} from "@/app/api/student/tuition/invoices/[invoiceId]/receipt/route";
import { POST as studentBatchQrPost } from "@/app/api/student/tuition/batches/qr/route";
import { POST as studentBatchReceiptPost } from "@/app/api/student/tuition/batches/[batchId]/receipt/route";
import { PATCH as adminTuitionBatchPatch } from "@/app/api/admin/tuition/batches/[batchId]/route";
import { PATCH as adminClassEnrollmentsPatch } from "@/app/api/admin/class-groups/[classGroupId]/enrollments/route";
import {
  GET as superAdminTenantsGet,
  POST as superAdminTenantsPost,
} from "@/app/api/super-admin/tenants/route";
import { PATCH as superAdminTenantPatch } from "@/app/api/super-admin/tenants/[id]/route";
import { GET as caddyAskGet } from "@/app/api/internal/caddy-ask/route";

interface WorldFixture {
  tenantA: { id: string; slug: string; customDomain: string };
  tenantB: { id: string; slug: string; customDomain: string };
  tenantInactive: { id: string; slug: string; customDomain: string };
  teacherA: { id: string; token: string; cookie: string };
  teacherB: { id: string; token: string; cookie: string };
  hs1A: { id: string; token: string; cookie: string };
  hs2A: { id: string; token: string; cookie: string };
  hsB: { id: string; token: string; cookie: string };
  superAdmin: { id: string; token: string; cookie: string };
  courseAId: string;
  classGroupAId: string;
  classGroupAJoinCode: string;
  lessonAId: string;
  docAId: string;
  examAId: string;
  attemptHs1AInProgressId: string;
  attemptHs1ASubmittedId: string;
  invHs1AId: string;
  sessionAId: string;
  honorAId: string;
  leadAId: string;
  courseBId: string;
  examBId: string;
}

function makeCtx<T extends Record<string, string>>(params: T) {
  return { params: Promise.resolve(params) };
}

function makeReq(
  host: string,
  path: string,
  init?: {
    method?: string;
    cookie?: string;
    jsonBody?: unknown;
    headers?: Record<string, string>;
  }
): Request {
  const headers = new Headers(init?.headers);
  headers.set("host", host);
  if (init?.cookie) {
    headers.set("cookie", init.cookie);
  }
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

describe("Security: Multi-Tenant IDOR Matrix, Role Escalation, Cookie Isolation & Caddy-Ask", () => {
  const originalEnv = { ...process.env };
  const createdTenantIds: string[] = [];
  const createdUserIds: string[] = [];
  let world: WorldFixture;

  beforeAll(async () => {
    process.env.BASE_DOMAIN = "webdayhoc.vn";
    process.env.APP_URL = "https://webdayhoc.vn";
    process.env.SESSION_SECRET =
      "security-test-session-secret-0123456789abcdef0123456789abcdef";
    process.env.R2_ACCOUNT_ID = "qa-sec-r2";
    process.env.R2_ACCESS_KEY_ID = "qa-sec-access";
    process.env.R2_SECRET_ACCESS_KEY = "qa-sec-secret";
    process.env.R2_BUCKET_NAME = "qa-sec-bucket";
    process.env.R2_ENDPOINT_URL = "http://127.0.0.1:4599";

    const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const slugA = `loptoancomai-${suffix}`;
    const slugB = `loptoancokimnga-${suffix}`;
    const slugInactive = `paused-${suffix}`;
    const customA = `toancomai-${suffix}.vn`;
    const customB = `toankimnga-${suffix}.vn`;
    const customInactive = `paused-${suffix}.vn`;

    const [tenantA, tenantB, tenantInactive] = await Promise.all([
      db.tenant.create({
        data: {
          slug: slugA,
          name: "Lớp Toán Cô Mai (Sec)",
          customDomain: customA,
          isActive: true,
        },
      }),
      db.tenant.create({
        data: {
          slug: slugB,
          name: "Lớp Toán Cô Kim Nga (Sec)",
          customDomain: customB,
          isActive: true,
        },
      }),
      db.tenant.create({
        data: {
          slug: slugInactive,
          name: "Paused Tenant (Sec)",
          customDomain: customInactive,
          isActive: false,
        },
      }),
    ]);
    createdTenantIds.push(tenantA.id, tenantB.id, tenantInactive.id);

    const pwdHash = await hashPassword("Security@2026");

    const [teacherAUser, teacherBUser, hs1AUser, hs2AUser, hsBUser, saUser] =
      await Promise.all([
        db.user.create({
          data: {
            tenantId: tenantA.id,
            phone: "0983528311",
            fullName: "Cô Mai Sec",
            role: UserRole.TEACHER,
            passwordHash: pwdHash,
            mustChangePassword: false,
            isActive: true,
          },
        }),
        db.user.create({
          data: {
            tenantId: tenantB.id,
            phone: "0768247111",
            fullName: "Cô Kim Nga Sec",
            role: UserRole.TEACHER,
            passwordHash: pwdHash,
            mustChangePassword: false,
            isActive: true,
          },
        }),
        db.user.create({
          data: {
            tenantId: tenantA.id,
            phone: "0911111111",
            fullName: "HS1 Tenant A",
            role: UserRole.STUDENT,
            passwordHash: pwdHash,
            mustChangePassword: false,
            isActive: true,
          },
        }),
        db.user.create({
          data: {
            tenantId: tenantA.id,
            phone: "0911111112",
            fullName: "HS2 Tenant A",
            role: UserRole.STUDENT,
            passwordHash: pwdHash,
            mustChangePassword: false,
            isActive: true,
          },
        }),
        db.user.create({
          data: {
            tenantId: tenantB.id,
            phone: "0922222211",
            fullName: "HSB Tenant B",
            role: UserRole.STUDENT,
            passwordHash: pwdHash,
            mustChangePassword: false,
            isActive: true,
          },
        }),
        db.user.create({
          data: {
            tenantId: null,
            phone: `090${String(Math.floor(1000000 + Math.random() * 8999999))}`,
            fullName: "SA Sec",
            role: UserRole.SUPER_ADMIN,
            passwordHash: pwdHash,
            mustChangePassword: false,
            isActive: true,
          },
        }),
      ]);
    createdUserIds.push(
      teacherAUser.id,
      teacherBUser.id,
      hs1AUser.id,
      hs2AUser.id,
      hsBUser.id,
      saUser.id
    );

    const [
      tASess,
      tBSess,
      hs1ASess,
      hs2ASess,
      hsBSess,
      saSess,
    ] = await Promise.all([
      createSession(db, {
        userId: teacherAUser.id,
        tenantId: tenantA.id,
        role: UserRole.TEACHER,
      }),
      createSession(db, {
        userId: teacherBUser.id,
        tenantId: tenantB.id,
        role: UserRole.TEACHER,
      }),
      createSession(db, {
        userId: hs1AUser.id,
        tenantId: tenantA.id,
        role: UserRole.STUDENT,
      }),
      createSession(db, {
        userId: hs2AUser.id,
        tenantId: tenantA.id,
        role: UserRole.STUDENT,
      }),
      createSession(db, {
        userId: hsBUser.id,
        tenantId: tenantB.id,
        role: UserRole.STUDENT,
      }),
      createSession(db, {
        userId: saUser.id,
        tenantId: null,
        role: UserRole.SUPER_ADMIN,
      }),
    ]);

    const bankA = await createBankAccount(db, {
      tenantId: tenantA.id,
      bankBin: "970436",
      bankShortName: "VCB",
      accountNumber: "1029384756",
      accountHolder: "CO MAI",
      monthlyTargetCap: 20_000_000,
      priorityOrder: 1,
      isActive: true,
    });

    const createdCourseA = await createCourse(db, {
      tenantId: tenantA.id,
      title: "Toán 12 Bảo Mật A",
      isPublished: true,
      defaultClassName: "Ca 1 A",
      autoApproveJoin: true,
    });
    await updateClassGroup(db, {
      tenantId: tenantA.id,
      classGroupId: createdCourseA.defaultClassGroup.id,
      billingMode: BillingMode.MONTHLY,
      tuitionAmount: 500_000,
      bankRoutingMode: BankRoutingMode.FIXED,
      fixedBankAccountId: bankA.id,
    });

    const classGroupA2 = await createClassGroup(db, {
      tenantId: tenantA.id,
      courseId: createdCourseA.course.id,
      name: "Ca 2 A Free",
      autoApproveJoin: true,
    });

    await Promise.all([
      db.enrollment.create({
        data: {
          userId: hs1AUser.id,
          classGroupId: createdCourseA.defaultClassGroup.id,
          status: EnrollmentStatus.ACTIVE,
        },
      }),
      db.enrollment.create({
        data: {
          userId: hs2AUser.id,
          classGroupId: classGroupA2.id,
          status: EnrollmentStatus.ACTIVE,
        },
      }),
    ]);

    const cycleA = await createBillingCycleAndInvoices(db, {
      tenantId: tenantA.id,
      classGroupId: createdCourseA.defaultClassGroup.id,
      title: "Học phí tháng 12",
      amount: 500_000,
      dueDate: new Date(Date.now() + 7 * 86_400_000),
      graceDays: 5,
      periodMonth: "2026-12",
    });
    const invHs1AId = cycleA.invoices[0]!.id;

    // Set hs1A's invoice as APPROVED briefly to test exam attempts, or create a 2nd UNPAID invoice for QR/receipt IDOR
    await db.tuitionInvoice.update({
      where: { id: invHs1AId },
      data: { status: InvoiceStatus.UNPAID },
    });

    const termA = await createTerm(db, {
      tenantId: tenantA.id,
      courseId: createdCourseA.course.id,
      title: "HK1 A",
      isPublished: true,
    });
    const chapterA = await createChapter(db, {
      tenantId: tenantA.id,
      termId: termA.id,
      title: "Chương 1 A",
      isPublished: true,
      isFreePreview: true,
    });
    const lessonA = await createLesson(db, {
      tenantId: tenantA.id,
      chapterId: chapterA.id,
      title: "Bài 1 A",
      isPublished: true,
      isFreePreview: true,
    });
    const docA = await addLessonDocument(db, {
      tenantId: tenantA.id,
      lessonId: lessonA.id,
      title: "Tài liệu A",
      r2Key: `tenants/${tenantA.id}/lessons/2026/01/doc-a.pdf`,
      allowDownload: true,
    });

    const now = Date.now();
    const examA = await createExam(db, {
      tenantId: tenantA.id,
      courseId: createdCourseA.course.id,
      lessonId: lessonA.id,
      title: "Đề Bảo Mật A",
      mode: ExamMode.TIMED_EXAM,
      isFreePreview: true,
      isPublished: true,
      examPdfKey: `tenants/${tenantA.id}/exams/2026/01/exam-a.pdf`,
      solutionPdfKey: `tenants/${tenantA.id}/solutions/2026/01/sol-a.pdf`,
      solutionRevealRule: SolutionRevealRule.AFTER_ALL_GROUPS_CLOSE,
      openAt: new Date(now - 3_600_000),
      closeAt: new Date(now + 24 * 3_600_000),
      durationMinutes: 60,
      essayUploadGraceMinutes: 5,
      maxAttempts: 3,
      trueFalseScoringMode: TrueFalseScoringMode.PROGRESSIVE_2018,
      questionsSchema: {
        part1: [{ questionNumber: 1, maxScore: 2 }],
        part2: [{ questionNumber: 1, maxScore: 2 }],
        part3: [{ questionNumber: 1, maxScore: 2 }],
        part4: [{ questionNumber: 1, maxScore: 4, title: "Câu TL" }],
      },
      answerKey: {
        part1: { "1": "A" },
        part2: { "1": [true, false, true, false] },
        part3: { "1": ["42"] },
      },
    });

    // Attempt #1 submitted (WAITING_ESSAY) and Attempt #2 IN_PROGRESS for hs1A
    const started1 = await startOrResumeExamAttempt(db, {
      tenantId: tenantA.id,
      userId: hs1AUser.id,
      examId: examA.id,
      classGroupId: createdCourseA.defaultClassGroup.id,
    });
    const submitted1 = await submitExamAttempt(db, {
      tenantId: tenantA.id,
      userId: hs1AUser.id,
      attemptId: started1.id,
      answers: { part1: { "1": "A" } },
    });
    const started2 = await startOrResumeExamAttempt(db, {
      tenantId: tenantA.id,
      userId: hs1AUser.id,
      examId: examA.id,
      classGroupId: createdCourseA.defaultClassGroup.id,
    });

    const sessionA = await openOrGetClassSession(db, {
      tenantId: tenantA.id,
      teacherId: teacherAUser.id,
      classGroupId: createdCourseA.defaultClassGroup.id,
      sessionDate: "2026-12-01",
      note: "Ghi chú gốc A",
    });

    const honorA = await createHonorEntry(db, {
      tenantId: tenantA.id,
      studentName: "Nguyễn Minh A",
      achievement: "Thủ khoa",
      scoreLabel: "10/10",
    });

    const trialExamA = await createExam(db, {
      tenantId: tenantA.id,
      title: "Đề Thi Thử A",
      mode: ExamMode.PRACTICE,
      isPublicTrial: true,
      isPublished: true,
      examPdfKey: `tenants/${tenantA.id}/exams/2026/01/trial-a.pdf`,
      questionsSchema: {
        part1: [{ questionNumber: 1, maxScore: 10 }],
        part2: [],
        part3: [],
        part4: [],
      },
      answerKey: {
        part1: { "1": "B" },
        part2: {},
        part3: {},
      },
    });
    const trialSub = await submitPublicTrialExam(db, {
      tenantId: tenantA.id,
      examId: trialExamA.id,
      answers: { part1: { "1": "B" } },
    });
    const unlocked = await unlockTrialSubmissionWithLead(db, {
      tenantId: tenantA.id,
      submissionId: trialSub.result.submissionId,
      accessToken: trialSub.accessToken,
      fullName: "Khách Thử A",
      phone: "0933333301",
      consentAccepted: true,
    });

    // Tenant B minimal fixtures
    const createdCourseB = await createCourse(db, {
      tenantId: tenantB.id,
      title: "Toán 11 Bảo Mật B",
      isPublished: true,
      defaultClassName: "Lớp B",
      autoApproveJoin: true,
    });
    await db.enrollment.create({
      data: {
        userId: hsBUser.id,
        classGroupId: createdCourseB.defaultClassGroup.id,
        status: EnrollmentStatus.ACTIVE,
      },
    });
    const examB = await createExam(db, {
      tenantId: tenantB.id,
      courseId: createdCourseB.course.id,
      title: "Đề Bảo Mật B",
      mode: ExamMode.PRACTICE,
      isPublished: true,
      examPdfKey: `tenants/${tenantB.id}/exams/2026/01/exam-b.pdf`,
      questionsSchema: {
        part1: [{ questionNumber: 1, maxScore: 10 }],
        part2: [],
        part3: [],
        part4: [],
      },
      answerKey: { part1: { "1": "C" }, part2: {}, part3: {} },
    });

    world = {
      tenantA: { id: tenantA.id, slug: slugA, customDomain: customA },
      tenantB: { id: tenantB.id, slug: slugB, customDomain: customB },
      tenantInactive: {
        id: tenantInactive.id,
        slug: slugInactive,
        customDomain: customInactive,
      },
      teacherA: {
        id: teacherAUser.id,
        token: tASess.rawToken,
        cookie: `${getTenantSessionCookieName(slugA)}=${tASess.rawToken}`,
      },
      teacherB: {
        id: teacherBUser.id,
        token: tBSess.rawToken,
        cookie: `${getTenantSessionCookieName(slugB)}=${tBSess.rawToken}`,
      },
      hs1A: {
        id: hs1AUser.id,
        token: hs1ASess.rawToken,
        cookie: `${getTenantSessionCookieName(slugA)}=${hs1ASess.rawToken}`,
      },
      hs2A: {
        id: hs2AUser.id,
        token: hs2ASess.rawToken,
        cookie: `${getTenantSessionCookieName(slugA)}=${hs2ASess.rawToken}`,
      },
      hsB: {
        id: hsBUser.id,
        token: hsBSess.rawToken,
        cookie: `${getTenantSessionCookieName(slugB)}=${hsBSess.rawToken}`,
      },
      superAdmin: {
        id: saUser.id,
        token: saSess.rawToken,
        cookie: `${SUPER_SESSION_COOKIE_NAME}=${saSess.rawToken}`,
      },
      courseAId: createdCourseA.course.id,
      classGroupAId: createdCourseA.defaultClassGroup.id,
      classGroupAJoinCode: createdCourseA.defaultClassGroup.joinCode,
      lessonAId: lessonA.id,
      docAId: docA.id,
      examAId: examA.id,
      attemptHs1AInProgressId: started2.id,
      attemptHs1ASubmittedId: submitted1.attempt.id,
      invHs1AId,
      sessionAId: sessionA.id,
      honorAId: honorA.id,
      leadAId: unlocked.lead.id,
      courseBId: createdCourseB.course.id,
      examBId: examB.id,
    };
  });

  beforeEach(() => {
    process.env.BASE_DOMAIN = "webdayhoc.vn";
    delete process.env.CADDY_ASK_SECRET;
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

  it("1. Cross-tenant Teacher B IDOR matrix: rejects every Tenant A admin/storage API call and mutates 0 Tenant A DB rows", async () => {
    const hostB = `${world.tenantB.slug}.localhost`;
    const hostA = `${world.tenantA.slug}.localhost`;
    const cookieB = world.teacherB.cookie;

    const checks: Array<{ label: string; res: Response }> = [
      {
        label: "GET courseA",
        res: await adminCourseDetailGet(
          makeReq(hostB, `/api/admin/courses/${world.courseAId}`, { cookie: cookieB }),
          makeCtx({ courseId: world.courseAId })
        ),
      },
      {
        label: "PATCH courseA",
        res: await adminCourseDetailPatch(
          makeReq(hostB, `/api/admin/courses/${world.courseAId}`, {
            method: "PATCH",
            cookie: cookieB,
            jsonBody: { title: "HACKED COURSE" },
          }),
          makeCtx({ courseId: world.courseAId })
        ),
      },
      {
        label: "GET examA",
        res: await adminExamDetailGet(
          makeReq(hostB, `/api/admin/exams/${world.examAId}`, { cookie: cookieB }),
          makeCtx({ examId: world.examAId })
        ),
      },
      {
        label: "PATCH examA",
        res: await adminExamDetailPatch(
          makeReq(hostB, `/api/admin/exams/${world.examAId}`, {
            method: "PATCH",
            cookie: cookieB,
            jsonBody: { title: "HACKED EXAM" },
          }),
          makeCtx({ examId: world.examAId })
        ),
      },
      {
        label: "DELETE examA",
        res: await adminExamDetailDelete(
          makeReq(hostB, `/api/admin/exams/${world.examAId}`, {
            method: "DELETE",
            cookie: cookieB,
          }),
          makeCtx({ examId: world.examAId })
        ),
      },
      {
        label: "GET examA assets",
        res: await adminExamAssetsGet(
          makeReq(hostB, `/api/admin/exams/${world.examAId}/assets`, { cookie: cookieB }),
          makeCtx({ examId: world.examAId })
        ),
      },
      {
        label: "PUT examA overrides",
        res: await adminExamOverridesPut(
          makeReq(hostB, `/api/admin/exams/${world.examAId}/overrides`, {
            method: "PUT",
            cookie: cookieB,
            jsonBody: { overrides: [] },
          }),
          makeCtx({ examId: world.examAId })
        ),
      },
      {
        label: "GET examA submissions",
        res: await adminExamSubmissionsGet(
          makeReq(hostB, `/api/admin/exams/${world.examAId}/submissions`, {
            cookie: cookieB,
          }),
          makeCtx({ examId: world.examAId })
        ),
      },
      {
        label: "GET examA grading detail",
        res: await adminSubmissionGradeGet(
          makeReq(
            hostB,
            `/api/admin/exams/${world.examAId}/submissions/${world.attemptHs1ASubmittedId}/grade`,
            { cookie: cookieB }
          ),
          makeCtx({
            examId: world.examAId,
            attemptId: world.attemptHs1ASubmittedId,
          })
        ),
      },
      {
        label: "PATCH examA grading",
        res: await adminSubmissionGradePatch(
          makeReq(
            hostB,
            `/api/admin/exams/${world.examAId}/submissions/${world.attemptHs1ASubmittedId}/grade`,
            {
              method: "PATCH",
              cookie: cookieB,
              jsonBody: {
                essayScores: { "1": 4 },
                teacherComment: "HACKED GRADE",
              },
            }
          ),
          makeCtx({
            examId: world.examAId,
            attemptId: world.attemptHs1ASubmittedId,
          })
        ),
      },
      {
        label: "PATCH invoiceA",
        res: await adminTuitionInvoicePatch(
          makeReq(hostB, `/api/admin/tuition/invoices/${world.invHs1AId}`, {
            method: "PATCH",
            cookie: cookieB,
            jsonBody: { action: "APPROVE" },
          }),
          makeCtx({ invoiceId: world.invHs1AId })
        ),
      },
      {
        label: "POST bulk approve invoiceA",
        res: await adminTuitionInvoicesPost(
          makeReq(hostB, "/api/admin/tuition/invoices", {
            method: "POST",
            cookie: cookieB,
            jsonBody: { invoiceIds: [world.invHs1AId] },
          })
        ),
      },
      {
        label: "GET attendance sessionA",
        res: await adminAttendanceSessionGet(
          makeReq(hostB, `/api/admin/attendance/sessions/${world.sessionAId}`, {
            cookie: cookieB,
          }),
          makeCtx({ sessionId: world.sessionAId })
        ),
      },
      {
        label: "PATCH attendance sessionA",
        res: await adminAttendanceSessionPatch(
          makeReq(hostB, `/api/admin/attendance/sessions/${world.sessionAId}`, {
            method: "PATCH",
            cookie: cookieB,
            jsonBody: { note: "HACKED SESSION" },
          }),
          makeCtx({ sessionId: world.sessionAId })
        ),
      },
      {
        label: "GET reports matrix courseA",
        res: await adminReportsMatrixGet(
          makeReq(hostB, `/api/admin/reports/matrix?courseId=${world.courseAId}`, {
            cookie: cookieB,
          })
        ),
      },
      {
        label: "GET reports matrix export courseA",
        res: await adminReportsMatrixExportGet(
          makeReq(
            hostB,
            `/api/admin/reports/matrix/export-excel?courseId=${world.courseAId}`,
            { cookie: cookieB }
          )
        ),
      },
      {
        label: "GET reports examA",
        res: await adminReportsExamGet(
          makeReq(hostB, `/api/admin/reports/exams/${world.examAId}`, {
            cookie: cookieB,
          }),
          makeCtx({ examId: world.examAId })
        ),
      },
      {
        label: "GET reports export excel examA",
        res: await adminReportsExportExcelGet(
          makeReq(
            hostB,
            `/api/admin/reports/export-excel?scope=EXAM&targetId=${world.examAId}`,
            { cookie: cookieB }
          )
        ),
      },
      {
        label: "DELETE docA",
        res: await adminDocumentDelete(
          makeReq(hostB, `/api/admin/curriculum/documents/${world.docAId}`, {
            method: "DELETE",
            cookie: cookieB,
          }),
          makeCtx({ documentId: world.docAId })
        ),
      },
      {
        label: "PATCH honorA",
        res: await adminHonorPatch(
          makeReq(hostB, `/api/admin/branding/honors/${world.honorAId}`, {
            method: "PATCH",
            cookie: cookieB,
            jsonBody: { scoreLabel: "0/10" },
          }),
          makeCtx({ honorId: world.honorAId })
        ),
      },
      {
        label: "DELETE honorA",
        res: await adminHonorDelete(
          makeReq(hostB, `/api/admin/branding/honors/${world.honorAId}`, {
            method: "DELETE",
            cookie: cookieB,
          }),
          makeCtx({ honorId: world.honorAId })
        ),
      },
      {
        label: "PATCH trialLeadA",
        res: await adminTrialLeadPatch(
          makeReq(hostB, `/api/admin/trial-leads/${world.leadAId}`, {
            method: "PATCH",
            cookie: cookieB,
            jsonBody: { teacherNote: "HACKED NOTE" },
          }),
          makeCtx({ leadId: world.leadAId })
        ),
      },
      {
        label: "POST presign on Host A with Teacher B cookie",
        res: await storagePresignPost(
          makeReq(hostA, "/api/storage/presign", {
            method: "POST",
            cookie: cookieB,
            jsonBody: {
              purpose: "EXAM_PDF",
              contentType: "application/pdf",
              contentLength: 1024,
            },
          })
        ),
      },
    ];

    for (const check of checks) {
      expect(
        [401, 403, 404],
        `Expected 401/403/404 for ${check.label}, got ${check.res.status}`
      ).toContain(check.res.status);
    }

    // Teacher B calling presign on Host B ALWAYS scopes key to tenantB, never tenantA
    const presignB = await storagePresignPost(
      makeReq(hostB, "/api/storage/presign", {
        method: "POST",
        cookie: cookieB,
        jsonBody: {
          purpose: "EXAM_PDF",
          contentType: "application/pdf",
          contentLength: 1024,
        },
      })
    );
    expect(presignB.status).toBe(200);
    const presignBBody = (await presignB.json()) as { key: string };
    expect(presignBBody.key.startsWith(`tenants/${world.tenantB.id}/`)).toBe(true);
    expect(presignBBody.key.includes(world.tenantA.id)).toBe(false);

    // Verify Tenant A database state remained untouched
    const [courseA, examA, subA, invA, sessA, docA, honorA, leadA] =
      await Promise.all([
        db.course.findUniqueOrThrow({ where: { id: world.courseAId } }),
        db.exam.findUniqueOrThrow({ where: { id: world.examAId } }),
        db.examAttempt.findUniqueOrThrow({
          where: { id: world.attemptHs1ASubmittedId },
        }),
        db.tuitionInvoice.findUniqueOrThrow({ where: { id: world.invHs1AId } }),
        db.classSession.findUniqueOrThrow({ where: { id: world.sessionAId } }),
        db.lessonDocument.findUnique({ where: { id: world.docAId } }),
        db.honorEntry.findUnique({ where: { id: world.honorAId } }),
        db.trialLead.findUniqueOrThrow({ where: { id: world.leadAId } }),
      ]);

    expect(courseA.title).toBe("Toán 12 Bảo Mật A");
    expect(examA.title).toBe("Đề Bảo Mật A");
    expect(subA.status).toBe(AttemptStatus.WAITING_ESSAY);
    expect(subA.teacherComment).toBeNull();
    expect(invA.status).toBe(InvoiceStatus.UNPAID);
    expect(sessA.note).toBe("Ghi chú gốc A");
    expect(docA).not.toBeNull();
    expect(honorA?.scoreLabel).toBe("10/10");
    expect(leadA.teacherNote).toBeNull();
  });

  it("2. Horizontal Student IDOR & Cross-Tenant Student Isolation: blocks reading/mutating peer attempts, QR, receipts, and documents", async () => {
    const hostA = `${world.tenantA.slug}.localhost`;
    const hostB = `${world.tenantB.slug}.localhost`;
    const hs2Cookie = world.hs2A.cookie;
    const hsBCookie = world.hsB.cookie;

    // Peer student HS2 in Tenant A attacking HS1's ExamAttempt & TuitionInvoice
    const horizontalChecks: Array<{ label: string; res: Response }> = [
      {
        label: "HS2 GET HS1 attempt detail",
        res: await studentAttemptDetailGet(
          makeReq(hostA, `/api/student/attempts/${world.attemptHs1AInProgressId}`, {
            cookie: hs2Cookie,
          }),
          makeCtx({ attemptId: world.attemptHs1AInProgressId })
        ),
      },
      {
        label: "HS2 PATCH HS1 draft",
        res: await studentAttemptDraftPatch(
          makeReq(hostA, `/api/student/attempts/${world.attemptHs1AInProgressId}/draft`, {
            method: "PATCH",
            cookie: hs2Cookie,
            jsonBody: { answers: { part1: { "1": "D" } } },
          }),
          makeCtx({ attemptId: world.attemptHs1AInProgressId })
        ),
      },
      {
        label: "HS2 PUT HS1 essays",
        res: await studentAttemptEssaysPut(
          makeReq(hostA, `/api/student/attempts/${world.attemptHs1AInProgressId}/essays`, {
            method: "PUT",
            cookie: hs2Cookie,
            jsonBody: {
              photoKeys: [`tenants/${world.tenantA.id}/essays/2026/01/hack.webp`],
            },
          }),
          makeCtx({ attemptId: world.attemptHs1AInProgressId })
        ),
      },
      {
        label: "HS2 POST HS1 lock-mcq",
        res: await studentAttemptLockMcqPost(
          makeReq(hostA, `/api/student/attempts/${world.attemptHs1AInProgressId}/lock-mcq`, {
            method: "POST",
            cookie: hs2Cookie,
            jsonBody: {},
          }),
          makeCtx({ attemptId: world.attemptHs1AInProgressId })
        ),
      },
      {
        label: "HS2 POST HS1 submit",
        res: await studentAttemptSubmitPost(
          makeReq(hostA, `/api/student/attempts/${world.attemptHs1AInProgressId}/submit`, {
            method: "POST",
            cookie: hs2Cookie,
            jsonBody: { answers: { part1: { "1": "D" } } },
          }),
          makeCtx({ attemptId: world.attemptHs1AInProgressId })
        ),
      },
      {
        label: "HS2 POST HS1 tab-event",
        res: await studentAttemptTabEventPost(
          makeReq(hostA, `/api/student/attempts/${world.attemptHs1AInProgressId}/tab-event`, {
            method: "POST",
            cookie: hs2Cookie,
            jsonBody: { eventType: "VISIBILITY_HIDDEN" },
          }),
          makeCtx({ attemptId: world.attemptHs1AInProgressId })
        ),
      },
      {
        label: "HS2 POST HS1 invoice QR",
        res: await studentTuitionQrPost(
          makeReq(hostA, `/api/student/tuition/invoices/${world.invHs1AId}/qr`, {
            method: "POST",
            cookie: hs2Cookie,
          }),
          makeCtx({ invoiceId: world.invHs1AId })
        ),
      },
      {
        label: "HS2 POST HS1 invoice receipt",
        res: await studentTuitionReceiptPost(
          makeReq(hostA, `/api/student/tuition/invoices/${world.invHs1AId}/receipt`, {
            method: "POST",
            cookie: hs2Cookie,
            jsonBody: {
              receiptImageKey: `tenants/${world.tenantA.id}/receipts/2026/01/peer-hijack.webp`,
            },
          }),
          makeCtx({ invoiceId: world.invHs1AId })
        ),
      },
      {
        label: "HS2 GET HS1 invoice receipt",
        res: await studentTuitionReceiptGet(
          makeReq(hostA, `/api/student/tuition/invoices/${world.invHs1AId}/receipt`, {
            cookie: hs2Cookie,
          }),
          makeCtx({ invoiceId: world.invHs1AId })
        ),
      },
      {
        label: "HS2 DELETE HS1 invoice receipt",
        res: await studentTuitionReceiptDelete(
          makeReq(hostA, `/api/student/tuition/invoices/${world.invHs1AId}/receipt`, {
            method: "DELETE",
            cookie: hs2Cookie,
            jsonBody: {
              receiptImageKey: `tenants/${world.tenantA.id}/receipts/2026/01/peer-hijack.webp`,
            },
          }),
          makeCtx({ invoiceId: world.invHs1AId })
        ),
      },
      {
        label: "HSB GET HS1 attempt detail",
        res: await studentAttemptDetailGet(
          makeReq(hostB, `/api/student/attempts/${world.attemptHs1ASubmittedId}`, {
            cookie: hsBCookie,
          }),
          makeCtx({ attemptId: world.attemptHs1ASubmittedId })
        ),
      },
      {
        label: "HSB GET HS1 invoice receipt",
        res: await studentTuitionReceiptGet(
          makeReq(hostB, `/api/student/tuition/invoices/${world.invHs1AId}/receipt`, {
            cookie: hsBCookie,
          }),
          makeCtx({ invoiceId: world.invHs1AId })
        ),
      },
      // Cross-tenant Student B attacking Tenant A resources via Host B
      {
        label: "HSB GET Tenant A doc URL",
        res: await studentDocUrlGet(
          makeReq(hostB, `/api/student/documents/${world.docAId}/url`, {
            cookie: hsBCookie,
          }),
          makeCtx({ documentId: world.docAId })
        ),
      },
      {
        label: "HSB GET Tenant A exam access",
        res: await studentExamAccessGet(
          makeReq(hostB, `/api/student/exams/${world.examAId}/access`, {
            cookie: hsBCookie,
          }),
          makeCtx({ examId: world.examAId })
        ),
      },
      {
        label: "HSB POST Tenant A exam start",
        res: await studentExamAttemptsPost(
          makeReq(hostB, `/api/student/exams/${world.examAId}/attempts`, {
            method: "POST",
            cookie: hsBCookie,
            jsonBody: {},
          }),
          makeCtx({ examId: world.examAId })
        ),
      },
      {
        label: "HSB POST Tenant A joinCode",
        res: await studentJoinClassPost(
          makeReq(hostB, "/api/student/join-class", {
            method: "POST",
            cookie: hsBCookie,
            jsonBody: { joinCode: world.classGroupAJoinCode },
          })
        ),
      },
      {
        label: "HSB POST HS1 invoice QR",
        res: await studentTuitionQrPost(
          makeReq(hostB, `/api/student/tuition/invoices/${world.invHs1AId}/qr`, {
            method: "POST",
            cookie: hsBCookie,
          }),
          makeCtx({ invoiceId: world.invHs1AId })
        ),
      },
    ];

    for (const check of horizontalChecks) {
      expect(
        [403, 404],
        `Expected 403/404 for ${check.label}, got ${check.res.status}`
      ).toContain(check.res.status);
    }

    // Horizontal read isolation: HS2 listing exam attempts & tuition invoices never sees HS1 records
    const hs2AttemptsRes = await studentExamAttemptsGet(
      makeReq(hostA, `/api/student/exams/${world.examAId}/attempts`, {
        cookie: hs2Cookie,
      }),
      makeCtx({ examId: world.examAId })
    );
    expect(hs2AttemptsRes.status).toBe(200);
    const hs2AttemptsRaw = await hs2AttemptsRes.text();
    expect(hs2AttemptsRaw).not.toContain(world.attemptHs1AInProgressId);
    expect(hs2AttemptsRaw).not.toContain(world.attemptHs1ASubmittedId);
    const hs2AttemptsBody = JSON.parse(hs2AttemptsRaw) as {
      activeAttempt: { id: string } | null;
      attempts: Array<{ id: string }>;
    };
    expect(hs2AttemptsBody.activeAttempt).toBeNull();
    expect(hs2AttemptsBody.attempts.map((a) => a.id)).not.toContain(
      world.attemptHs1AInProgressId
    );
    expect(hs2AttemptsBody.attempts.map((a) => a.id)).not.toContain(
      world.attemptHs1ASubmittedId
    );

    const hs2InvoicesRes = await studentTuitionInvoicesGet(
      makeReq(hostA, "/api/student/tuition/invoices", {
        cookie: hs2Cookie,
      })
    );
    expect(hs2InvoicesRes.status).toBe(200);
    const hs2InvoicesRaw = await hs2InvoicesRes.text();
    expect(hs2InvoicesRaw).not.toContain(world.invHs1AId);
    const hs2InvoicesBody = JSON.parse(hs2InvoicesRaw) as {
      invoices: Array<{ id: string }>;
    };
    expect(hs2InvoicesBody.invoices.map((inv) => inv.id)).not.toContain(
      world.invHs1AId
    );

    // Verify HS1's in-progress attempt & invoice are completely unmutated
    const [attemptInProgress, invHs1] = await Promise.all([
      db.examAttempt.findUniqueOrThrow({
        where: { id: world.attemptHs1AInProgressId },
      }),
      db.tuitionInvoice.findUniqueOrThrow({ where: { id: world.invHs1AId } }),
    ]);
    expect(attemptInProgress.status).toBe(AttemptStatus.IN_PROGRESS);
    expect(attemptInProgress.tabSwitchCount).toBe(0);
    expect(attemptInProgress.essayPhotoKeysJson).toBeNull();
    expect(invHs1.status).toBe(InvoiceStatus.UNPAID);
    expect(invHs1.bankAccountId).toBeNull();
    expect(invHs1.receiptImageKey).toBeNull();
  });

  it("3. Vertical Privilege Escalation Matrix: Student -> /api/admin/** & /api/super-admin/**, Teacher -> /api/super-admin/** & /api/student/**", async () => {
    const hostA = `${world.tenantA.slug}.localhost`;
    const hsCookie = world.hs1A.cookie;
    const teacherCookie = world.teacherA.cookie;

    // Student calling /api/admin/** routes MUST get 403
    const studentToAdmin: Array<{ label: string; res: Response }> = [
      {
        label: "Student GET /api/admin/courses",
        res: await adminCoursesGet(
          makeReq(hostA, "/api/admin/courses", { cookie: hsCookie })
        ),
      },
      {
        label: "Student POST /api/admin/courses",
        res: await adminCoursesPost(
          makeReq(hostA, "/api/admin/courses", {
            method: "POST",
            cookie: hsCookie,
            jsonBody: { title: "Rogue Course" },
          })
        ),
      },
      {
        label: "Student GET /api/admin/exams",
        res: await adminExamsGet(
          makeReq(hostA, "/api/admin/exams", { cookie: hsCookie })
        ),
      },
      {
        label: "Student POST /api/admin/exams",
        res: await adminExamsPost(
          makeReq(hostA, "/api/admin/exams", {
            method: "POST",
            cookie: hsCookie,
            jsonBody: { title: "Rogue Exam" },
          })
        ),
      },
      {
        label: "Student GET /api/admin/exams/[id]/submissions",
        res: await adminExamSubmissionsGet(
          makeReq(hostA, `/api/admin/exams/${world.examAId}/submissions`, {
            cookie: hsCookie,
          }),
          makeCtx({ examId: world.examAId })
        ),
      },
      {
        label: "Student PATCH /api/admin/exams/[id]/submissions/[att]/grade",
        res: await adminSubmissionGradePatch(
          makeReq(
            hostA,
            `/api/admin/exams/${world.examAId}/submissions/${world.attemptHs1ASubmittedId}/grade`,
            {
              method: "PATCH",
              cookie: hsCookie,
              jsonBody: { essayScores: { "1": 4 } },
            }
          ),
          makeCtx({
            examId: world.examAId,
            attemptId: world.attemptHs1ASubmittedId,
          })
        ),
      },
      {
        label: "Student GET /api/admin/tuition/invoices",
        res: await adminTuitionInvoicesGet(
          makeReq(hostA, "/api/admin/tuition/invoices", { cookie: hsCookie })
        ),
      },
      {
        label: "Student PATCH /api/admin/tuition/invoices/[id]",
        res: await adminTuitionInvoicePatch(
          makeReq(hostA, `/api/admin/tuition/invoices/${world.invHs1AId}`, {
            method: "PATCH",
            cookie: hsCookie,
            jsonBody: { action: "APPROVE" },
          }),
          makeCtx({ invoiceId: world.invHs1AId })
        ),
      },
      {
        label: "Student GET /api/admin/attendance/sessions/[id]",
        res: await adminAttendanceSessionGet(
          makeReq(hostA, `/api/admin/attendance/sessions/${world.sessionAId}`, {
            cookie: hsCookie,
          }),
          makeCtx({ sessionId: world.sessionAId })
        ),
      },
      {
        label: "Student GET /api/admin/reports/matrix",
        res: await adminReportsMatrixGet(
          makeReq(hostA, `/api/admin/reports/matrix?courseId=${world.courseAId}`, {
            cookie: hsCookie,
          })
        ),
      },
      {
        label: "Student GET /api/admin/branding",
        res: await adminBrandingGet(
          makeReq(hostA, "/api/admin/branding", { cookie: hsCookie })
        ),
      },
      {
        label: "Student PATCH /api/admin/branding",
        res: await adminBrandingPatch(
          makeReq(hostA, "/api/admin/branding", {
            method: "PATCH",
            cookie: hsCookie,
            jsonBody: { brandName: "Hacked" },
          })
        ),
      },
      {
        label: "Student GET /api/admin/branding/honors",
        res: await adminHonorsGet(
          makeReq(hostA, "/api/admin/branding/honors", { cookie: hsCookie })
        ),
      },
      {
        label: "Student POST /api/admin/branding/honors",
        res: await adminHonorsPost(
          makeReq(hostA, "/api/admin/branding/honors", {
            method: "POST",
            cookie: hsCookie,
            jsonBody: {
              studentName: "Hack",
              achievement: "Hack",
              scoreLabel: "10",
            },
          })
        ),
      },
      {
        label: "Student GET /api/admin/trial-leads",
        res: await adminTrialLeadsGet(
          makeReq(hostA, "/api/admin/trial-leads", { cookie: hsCookie })
        ),
      },
      {
        label: "Student GET /api/admin/curriculum/documents/[id]",
        res: await adminDocumentGet(
          makeReq(hostA, `/api/admin/curriculum/documents/${world.docAId}`, {
            cookie: hsCookie,
          }),
          makeCtx({ documentId: world.docAId })
        ),
      },
      {
        label: "Student POST /api/storage/presign EXAM_PDF",
        res: await storagePresignPost(
          makeReq(hostA, "/api/storage/presign", {
            method: "POST",
            cookie: hsCookie,
            jsonBody: {
              purpose: "EXAM_PDF",
              contentType: "application/pdf",
              contentLength: 1024,
            },
          })
        ),
      },
    ];

    for (const check of studentToAdmin) {
      expect(
        check.res.status,
        `Expected 403 for ${check.label}, got ${check.res.status}`
      ).toBe(403);
    }

    // Student & Teacher calling /api/super-admin/** MUST be rejected (401/403), even if rawToken stuffed into wdh_super_session
    const superAdminAttacks: Array<{ label: string; res: Response }> = [
      {
        label: "Student GET /api/super-admin/tenants",
        res: await superAdminTenantsGet(
          makeReq("webdayhoc.vn", "/api/super-admin/tenants", {
            cookie: hsCookie,
          })
        ),
      },
      {
        label: "Teacher GET /api/super-admin/tenants",
        res: await superAdminTenantsGet(
          makeReq("webdayhoc.vn", "/api/super-admin/tenants", {
            cookie: teacherCookie,
          })
        ),
      },
      {
        label: "Teacher POST /api/super-admin/tenants (forged super cookie)",
        res: await superAdminTenantsPost(
          makeReq("webdayhoc.vn", "/api/super-admin/tenants", {
            method: "POST",
            cookie: `${SUPER_SESSION_COOKIE_NAME}=${world.teacherA.token}`,
            jsonBody: {
              slug: "rogue-tenant",
              name: "Rogue",
              teacherFullName: "Rogue",
              teacherPhone: "0988888888",
            },
          })
        ),
      },
      {
        label: "Student PATCH /api/super-admin/tenants/[id] (forged super cookie)",
        res: await superAdminTenantPatch(
          makeReq("webdayhoc.vn", `/api/super-admin/tenants/${world.tenantA.id}`, {
            method: "PATCH",
            cookie: `${SUPER_SESSION_COOKIE_NAME}=${world.hs1A.token}`,
            jsonBody: { isActive: false },
          }),
          makeCtx({ id: world.tenantA.id })
        ),
      },
    ];

    for (const check of superAdminAttacks) {
      expect(
        [401, 403],
        `Expected 401/403 for ${check.label}, got ${check.res.status}`
      ).toContain(check.res.status);
    }

    // Teacher calling student-only endpoints returns 403
    const teacherToStudent: Array<{ label: string; res: Response }> = [
      {
        label: "Teacher GET /api/student/tuition/invoices",
        res: await studentTuitionInvoicesGet(
          makeReq(hostA, "/api/student/tuition/invoices", { cookie: teacherCookie })
        ),
      },
      {
        label: "Teacher GET /api/student/exams/[id]/attempts",
        res: await studentExamAttemptsGet(
          makeReq(hostA, `/api/student/exams/${world.examAId}/attempts`, {
            cookie: teacherCookie,
          }),
          makeCtx({ examId: world.examAId })
        ),
      },
      {
        label: "Teacher POST /api/student/join-class",
        res: await studentJoinClassPost(
          makeReq(hostA, "/api/student/join-class", {
            method: "POST",
            cookie: teacherCookie,
            jsonBody: { joinCode: world.classGroupAJoinCode },
          })
        ),
      },
    ];

    for (const check of teacherToStudent) {
      expect(
        check.res.status,
        `Expected 403 for ${check.label}, got ${check.res.status}`
      ).toBe(403);
    }

    // Super Admin session cannot access tenant-scoped /api/admin/** routes
    const saToTenantAdmin = await adminCoursesGet(
      makeReq(hostA, "/api/admin/courses", {
        cookie: `${world.superAdmin.cookie}; ${getTenantSessionCookieName(world.tenantA.slug)}=${world.superAdmin.token}`,
      })
    );
    expect([401, 403]).toContain(saToTenantAdmin.status);
  });

  it("4. Cross-Tenant Session Cookie Bleed Guard: rejects Tenant A session cookie sent with Tenant B Host or wdh_tenant cookie", async () => {
    const hostB = `${world.tenantB.slug}.localhost`;
    const cookieNameB = getTenantSessionCookieName(world.tenantB.slug);

    const bleedCases: Array<{ label: string; res: Response }> = [
      {
        label: "TeacherA session cookie + Host: TenantB.localhost -> /api/admin/courses",
        res: await adminCoursesGet(
          makeReq(hostB, "/api/admin/courses", { cookie: world.teacherA.cookie })
        ),
      },
      {
        label: "TeacherA session cookie + wdh_tenant=TenantB on 127.0.0.1 -> /api/admin/courses",
        res: await adminCoursesGet(
          makeReq("127.0.0.1:3100", "/api/admin/courses", {
            cookie: `wdh_tenant=${world.tenantB.slug}; ${world.teacherA.cookie}`,
          })
        ),
      },
      {
        label: "TeacherA rawToken stuffed into TenantB cookie name -> /api/admin/courses",
        res: await adminCoursesGet(
          makeReq(hostB, "/api/admin/courses", {
            cookie: `${cookieNameB}=${world.teacherA.token}`,
          })
        ),
      },
      {
        label: "StudentA session cookie + Host: TenantB.localhost -> /api/student/tuition/invoices",
        res: await studentTuitionInvoicesGet(
          makeReq(hostB, "/api/student/tuition/invoices", {
            cookie: world.hs1A.cookie,
          })
        ),
      },
      {
        label: "StudentA session cookie + wdh_tenant=TenantB -> /api/storage/presign",
        res: await storagePresignPost(
          makeReq("127.0.0.1:3100", "/api/storage/presign", {
            method: "POST",
            cookie: `wdh_tenant=${world.tenantB.slug}; ${world.hs1A.cookie}`,
            jsonBody: {
              purpose: "ESSAY_PHOTO",
              contentType: "image/jpeg",
              contentLength: 1024,
            },
          })
        ),
      },
      {
        label: "TeacherA session cookie + Host: TenantB.localhost -> /api/storage/presign",
        res: await storagePresignPost(
          makeReq(hostB, "/api/storage/presign", {
            method: "POST",
            cookie: world.teacherA.cookie,
            jsonBody: {
              purpose: "EXAM_PDF",
              contentType: "application/pdf",
              contentLength: 1024,
            },
          })
        ),
      },
    ];

    for (const item of bleedCases) {
      expect(
        [401, 403],
        `Expected 401/403 for ${item.label}, got ${item.res.status}`
      ).toContain(item.res.status);
    }
  });

  it("5. /api/internal/caddy-ask SSRF & TLS On-Demand Allowlist Guard", async () => {
    // Allowed domains (200)
    const allowedDomains = [
      "webdayhoc.vn",
      "www.webdayhoc.vn",
      `${world.tenantA.slug}.webdayhoc.vn`,
      `${world.tenantB.slug}.webdayhoc.vn`,
      world.tenantA.customDomain,
      world.tenantB.customDomain,
    ];
    for (const domain of allowedDomains) {
      const res = await caddyAskGet(
        new Request(
          `http://web:3000/api/internal/caddy-ask?domain=${encodeURIComponent(domain)}`
        )
      );
      expect(res.status, `Expected 200 for ${domain}`).toBe(200);
    }

    // Forbidden domains: inactive tenant, unknown domain, multi-label subdomain (403)
    const forbiddenDomains = [
      `${world.tenantInactive.slug}.webdayhoc.vn`,
      world.tenantInactive.customDomain,
      "attacker.example.com",
      "sub.sub.webdayhoc.vn",
      "nonexistent.webdayhoc.vn",
    ];
    for (const domain of forbiddenDomains) {
      const res = await caddyAskGet(
        new Request(
          `http://web:3000/api/internal/caddy-ask?domain=${encodeURIComponent(domain)}`
        )
      );
      expect(res.status, `Expected 403 for ${domain}`).toBe(403);
    }

    // Malformed, IP literal, SSRF metadata IP, weird chars, oversized strings (400)
    const malformedDomains = [
      "",
      "127.0.0.1",
      "169.254.169.254",
      "10.0.0.1",
      "[::1]",
      "localhost",
      "bad_domain.vn",
      "evil.com/admin",
      "foo bar.vn",
      "<script>.vn",
      `${"a".repeat(250)}.vn`,
    ];
    for (const domain of malformedDomains) {
      const res = await caddyAskGet(
        new Request(
          `http://web:3000/api/internal/caddy-ask?domain=${encodeURIComponent(domain)}`
        )
      );
      expect(res.status, `Expected 400 for "${domain}"`).toBe(400);
    }

    // Secret header enforcement when CADDY_ASK_SECRET is set
    process.env.CADDY_ASK_SECRET = "qa-caddy-secret-token";
    const missingSecretRes = await caddyAskGet(
      new Request(
        `http://web:3000/api/internal/caddy-ask?domain=${world.tenantA.slug}.webdayhoc.vn`
      )
    );
    expect(missingSecretRes.status).toBe(403);

    const validSecretRes = await caddyAskGet(
      new Request(
        `http://web:3000/api/internal/caddy-ask?domain=${world.tenantA.slug}.webdayhoc.vn`,
        { headers: { "x-caddy-ask-secret": "qa-caddy-secret-token" } }
      )
    );
    expect(validSecretRes.status).toBe(200);
  });

  it("6. Bundled Tuition Payment Batches & Custom Tuition Multi-Tenant IDOR, Peer Isolation & R2 % Traversal Guard", async () => {
    const hostA = `${world.tenantA.slug}.localhost`;
    const hostB = `${world.tenantB.slug}.localhost`;

    // Create a second unpaid invoice for hs1A so hs1A has 2 invoices to bundle
    const secondInvHs1A = await db.tuitionInvoice.create({
      data: {
        tenantId: world.tenantA.id,
        userId: world.hs1A.id,
        classGroupId: world.classGroupAId,
        transferCode: `HP SEC2${Date.now().toString().slice(-4)}`,
        amount: 600_000,
        status: InvoiceStatus.UNPAID,
      },
    });
    await createBankAccount(db, {
      tenantId: world.tenantA.id,
      bankBin: "970422",
      bankShortName: "MBBank",
      accountNumber: "0123456789",
      accountHolder: "CO MAI SEC",
      priorityOrder: 1,
    });

    // Teacher cannot call student batch QR endpoint (403)
    const teacherBatchQr = await studentBatchQrPost(
      makeReq(hostA, "/api/student/tuition/batches/qr", {
        method: "POST",
        cookie: world.teacherA.cookie,
        jsonBody: { invoiceIds: [world.invHs1AId, secondInvHs1A.id] },
      })
    );
    expect(teacherBatchQr.status).toBe(403);

    // Peer hs2A in SAME tenant cannot bundle hs1A's invoices (403)
    const peerBatchQr = await studentBatchQrPost(
      makeReq(hostA, "/api/student/tuition/batches/qr", {
        method: "POST",
        cookie: world.hs2A.cookie,
        jsonBody: { invoiceIds: [world.invHs1AId, secondInvHs1A.id] },
      })
    );
    expect(peerBatchQr.status).toBe(403);

    // Tenant B student hsB cannot bundle Tenant A invoices (404)
    const crossTenantBatchQr = await studentBatchQrPost(
      makeReq(hostB, "/api/student/tuition/batches/qr", {
        method: "POST",
        cookie: world.hsB.cookie,
        jsonBody: { invoiceIds: [world.invHs1AId, secondInvHs1A.id] },
      })
    );
    expect(crossTenantBatchQr.status).toBe(404);

    // Owner hs1A creates batch QR (200)
    const ownerBatchQr = await studentBatchQrPost(
      makeReq(hostA, "/api/student/tuition/batches/qr", {
        method: "POST",
        cookie: world.hs1A.cookie,
        jsonBody: { invoiceIds: [world.invHs1AId, secondInvHs1A.id] },
      })
    );
    expect(ownerBatchQr.status).toBe(200);
    const { batch } = (await ownerBatchQr.json()) as { batch: { id: string } };

    // R2 % URL-encoding traversal & cross-tenant R2 key blocked on batch receipt submission
    const pctTraversalRes = await studentBatchReceiptPost(
      makeReq(hostA, `/api/student/tuition/batches/${batch.id}/receipt`, {
        method: "POST",
        cookie: world.hs1A.cookie,
        jsonBody: {
          receiptImageKey: `tenants/${world.tenantA.id}/receipts/%2e%2e/exams/secret.pdf`,
        },
      }),
      makeCtx({ batchId: batch.id })
    );
    expect(pctTraversalRes.status).toBe(400);

    const crossKeyRes = await studentBatchReceiptPost(
      makeReq(hostA, `/api/student/tuition/batches/${batch.id}/receipt`, {
        method: "POST",
        cookie: world.hs1A.cookie,
        jsonBody: {
          receiptImageKey: `tenants/${world.tenantB.id}/receipts/2026/12/bill.webp`,
        },
      }),
      makeCtx({ batchId: batch.id })
    );
    expect(crossKeyRes.status).toBe(403);

    // Peer hs2A cannot submit receipt for hs1A's batch (403)
    const peerReceiptRes = await studentBatchReceiptPost(
      makeReq(hostA, `/api/student/tuition/batches/${batch.id}/receipt`, {
        method: "POST",
        cookie: world.hs2A.cookie,
        jsonBody: {
          receiptImageKey: `tenants/${world.tenantA.id}/receipts/2026/12/peer.webp`,
        },
      }),
      makeCtx({ batchId: batch.id })
    );
    expect(peerReceiptRes.status).toBe(403);

    // Student cannot call admin batch approve/reject (403)
    const studentApproveBatch = await adminTuitionBatchPatch(
      makeReq(hostA, `/api/admin/tuition/batches/${batch.id}`, {
        method: "PATCH",
        cookie: world.hs1A.cookie,
        jsonBody: { action: "APPROVE" },
      }),
      makeCtx({ batchId: batch.id })
    );
    expect(studentApproveBatch.status).toBe(403);

    // Teacher B cannot approve/reject Tenant A's batch (404) or edit Tenant A custom tuition (404)
    const teacherBApproveBatch = await adminTuitionBatchPatch(
      makeReq(hostB, `/api/admin/tuition/batches/${batch.id}`, {
        method: "PATCH",
        cookie: world.teacherB.cookie,
        jsonBody: { action: "APPROVE" },
      }),
      makeCtx({ batchId: batch.id })
    );
    expect(teacherBApproveBatch.status).toBe(404);

    const enrollA = await db.enrollment.findFirstOrThrow({
      where: { userId: world.hs1A.id, classGroupId: world.classGroupAId },
      select: { id: true },
    });
    const teacherBCustomTuition = await adminClassEnrollmentsPatch(
      makeReq(hostB, `/api/admin/class-groups/${world.classGroupAId}/enrollments`, {
        method: "PATCH",
        cookie: world.teacherB.cookie,
        jsonBody: {
          enrollmentId: enrollA.id,
          customTuitionAmount: 0,
        },
      }),
      makeCtx({ classGroupId: world.classGroupAId })
    );
    expect(teacherBCustomTuition.status).toBe(404);
  });
});
