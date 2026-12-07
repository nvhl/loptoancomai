import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  BankRoutingMode,
  BillingMode,
  EnrollmentStatus,
  ExamMode,
  InvoiceStatus,
  UserRole,
} from "@prisma/client";
import { db } from "@/lib/db";
import { getTenantSessionCookieName } from "@/modules/auth/cookies";
import { createSession } from "@/modules/auth/session";
import {
  addLessonDocument,
  createChapter,
  createLesson,
  createTerm,
} from "@/modules/courses/curriculum";
import { createCourse } from "@/modules/courses/service";

import {
  GET as adminBankAccountsGet,
  POST as adminBankAccountsPost,
} from "@/app/api/admin/bank-accounts/route";
import {
  DELETE as adminBankAccountDelete,
  PATCH as adminBankAccountPatch,
} from "@/app/api/admin/bank-accounts/[bankAccountId]/route";
import {
  GET as adminBillingCyclesGet,
  POST as adminBillingCyclesPost,
} from "@/app/api/admin/class-groups/[classGroupId]/billing-cycles/route";
import { PATCH as adminClassEnrollmentsPatch } from "@/app/api/admin/class-groups/[classGroupId]/enrollments/route";
import { PATCH as adminClassGroupPatch } from "@/app/api/admin/class-groups/[classGroupId]/route";
import { PATCH as adminManualAccessPatch } from "@/app/api/admin/enrollments/[enrollmentId]/manual-access/route";
import {
  GET as adminTuitionInvoicesGet,
  POST as adminTuitionInvoicesPost,
} from "@/app/api/admin/tuition/invoices/route";
import { PATCH as adminTuitionBatchPatch } from "@/app/api/admin/tuition/batches/[batchId]/route";
import { PATCH as adminTuitionInvoicePatch } from "@/app/api/admin/tuition/invoices/[invoiceId]/route";
import { GET as studentDocUrlGet } from "@/app/api/student/documents/[documentId]/url/route";
import { GET as studentExamAccessGet } from "@/app/api/student/exams/[examId]/access/route";
import { POST as studentExamAttemptsPost } from "@/app/api/student/exams/[examId]/attempts/route";
import { POST as studentBatchQrPost } from "@/app/api/student/tuition/batches/qr/route";
import { POST as studentBatchReceiptPost } from "@/app/api/student/tuition/batches/[batchId]/receipt/route";
import { GET as studentTuitionInvoicesGet } from "@/app/api/student/tuition/invoices/route";
import { POST as studentInvoiceQrPost } from "@/app/api/student/tuition/invoices/[invoiceId]/qr/route";
import {
  DELETE as studentInvoiceReceiptDelete,
  GET as studentInvoiceReceiptGet,
  POST as studentInvoiceReceiptPost,
} from "@/app/api/student/tuition/invoices/[invoiceId]/receipt/route";

describe("phase 5 tuition VietQR, approval & paywall HTTP API routes", () => {
  const createdTenantIds: string[] = [];
  const originalEnv = { ...process.env };

  function uniqueSlug(prefix: string) {
    return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  }

  function makeContext<T extends Record<string, string>>(params: T) {
    return { params: Promise.resolve(params) };
  }

  function makeTenantRequest(
    slug: string,
    path: string,
    init?: {
      method?: string;
      cookieHeader?: string;
      jsonBody?: unknown;
    }
  ): Request {
    const host = `${slug}.webchambai.vn`;
    const headers = new Headers({ host });
    if (init?.cookieHeader) {
      headers.set("cookie", init.cookieHeader);
    }
    let body: BodyInit | undefined;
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

  async function createTenant(prefix: string) {
    const slug = uniqueSlug(prefix);
    const tenant = await db.tenant.create({
      data: { slug, name: `Workspace ${slug}`, isActive: true },
    });
    createdTenantIds.push(tenant.id);
    return tenant;
  }

  async function createUserWithSession(input: {
    tenantId: string;
    tenantSlug: string;
    role: UserRole;
    fullName: string;
  }) {
    const rand = String(Math.floor(10_000_000 + Math.random() * 89_999_999));
    const user = await db.user.create({
      data: {
        tenantId: input.tenantId,
        role: input.role,
        phone: `09${rand}`,
        fullName: input.fullName,
        isActive: true,
        mustChangePassword: false,
      },
    });
    const session = await createSession(db, {
      tenantId: input.tenantId,
      userId: user.id,
      role: input.role,
      userAgent: "vitest",
    });
    const cookieHeader = `${getTenantSessionCookieName(input.tenantSlug)}=${session.rawToken}`;
    return { user, cookieHeader };
  }

  beforeEach(() => {
    process.env.BASE_DOMAIN = "webchambai.vn";
    process.env.APP_URL = "https://webchambai.vn";
    process.env.SESSION_SECRET =
      "test-session-secret-that-is-longer-than-32-characters";
    process.env.R2_ACCOUNT_ID = "test-account-id";
    process.env.R2_ACCESS_KEY_ID = "test-access-key-id";
    process.env.R2_SECRET_ACCESS_KEY = "test-secret-access-key";
    process.env.R2_BUCKET_NAME = "webchambai-private";
  });

  afterEach(async () => {
    process.env = { ...originalEnv };
    if (createdTenantIds.length > 0) {
      await db.tenant.deleteMany({
        where: { id: { in: createdTenantIds } },
      });
      createdTenantIds.length = 0;
    }
  });

  it("handles full teacher bank/cycle/approval flow, student VietQR/receipt flow, paywall HTTP 403, and role/tenant isolation (Review Focus #4 & #5)", async () => {
    const tenantA = await createTenant("p5-a");
    const tenantB = await createTenant("p5-b");

    const teacherA = await createUserWithSession({
      tenantId: tenantA.id,
      tenantSlug: tenantA.slug,
      role: UserRole.TEACHER,
      fullName: "Cô Mai A",
    });
    const teacherB = await createUserWithSession({
      tenantId: tenantB.id,
      tenantSlug: tenantB.slug,
      role: UserRole.TEACHER,
      fullName: "Cô Lan B",
    });
    const studentA1 = await createUserWithSession({
      tenantId: tenantA.id,
      tenantSlug: tenantA.slug,
      role: UserRole.STUDENT,
      fullName: "Nguyễn Minh A1",
    });
    const studentA2 = await createUserWithSession({
      tenantId: tenantA.id,
      tenantSlug: tenantA.slug,
      role: UserRole.STUDENT,
      fullName: "Trần Bảo A2",
    });

    // 1. Student cannot call admin bank-accounts API (403)
    const studentTryBank = await adminBankAccountsPost(
      makeTenantRequest(tenantA.slug, "/api/admin/bank-accounts", {
        method: "POST",
        cookieHeader: studentA1.cookieHeader,
        jsonBody: {
          bankBin: "970422",
          bankShortName: "MB",
          accountNumber: "1234567890",
          accountHolder: "CO MAI",
        },
      })
    );
    expect(studentTryBank.status).toBe(403);

    // 2. Teacher A creates BankAccount
    const createBankRes = await adminBankAccountsPost(
      makeTenantRequest(tenantA.slug, "/api/admin/bank-accounts", {
        method: "POST",
        cookieHeader: teacherA.cookieHeader,
        jsonBody: {
          bankBin: "970422",
          bankShortName: "MB",
          accountNumber: "1234567890",
          accountHolder: "NGUYEN THI MAI",
          monthlyTargetCap: 10_000_000,
          priorityOrder: 1,
        },
      })
    );
    expect(createBankRes.status).toBe(201);
    const { bankAccount } = (await createBankRes.json()) as {
      bankAccount: { id: string };
    };

    // Teacher B cannot patch or delete Teacher A's bank account (404)
    const crossBankPatch = await adminBankAccountPatch(
      makeTenantRequest(
        tenantB.slug,
        `/api/admin/bank-accounts/${bankAccount.id}`,
        {
          method: "PATCH",
          cookieHeader: teacherB.cookieHeader,
          jsonBody: { isActive: false },
        }
      ),
      makeContext({ bankAccountId: bankAccount.id })
    );
    expect(crossBankPatch.status).toBe(404);

    const crossBankDelete = await adminBankAccountDelete(
      makeTenantRequest(
        tenantB.slug,
        `/api/admin/bank-accounts/${bankAccount.id}`,
        {
          method: "DELETE",
          cookieHeader: teacherB.cookieHeader,
        }
      ),
      makeContext({ bankAccountId: bankAccount.id })
    );
    expect(crossBankDelete.status).toBe(404);

    // List bank accounts returns load stats
    const listBanksRes = await adminBankAccountsGet(
      makeTenantRequest(tenantA.slug, "/api/admin/bank-accounts", {
        cookieHeader: teacherA.cookieHeader,
      })
    );
    expect(listBanksRes.status).toBe(200);
    const listBanksData = (await listBanksRes.json()) as {
      bankAccounts: Array<{ id: string; totalTrackedLoad: number }>;
    };
    expect(listBanksData.bankAccounts).toHaveLength(1);

    // 3. Seed course, classGroup, paid doc, paid exam, and enroll students
    const { course, defaultClassGroup } = await createCourse(db, {
      tenantId: tenantA.id,
      title: "Toán 12 API Test",
      isPublished: true,
    });
    const term = await createTerm(db, {
      tenantId: tenantA.id,
      courseId: course.id,
      title: "HK1",
    });
    const chapter = await createChapter(db, {
      tenantId: tenantA.id,
      termId: term.id,
      title: "Chương 1",
    });
    const lesson = await createLesson(db, {
      tenantId: tenantA.id,
      chapterId: chapter.id,
      title: "Bài 1",
    });
    const paidDoc = await addLessonDocument(db, {
      tenantId: tenantA.id,
      lessonId: lesson.id,
      title: "Tài liệu trả phí",
      r2Key: `tenants/${tenantA.id}/lessons/2026/12/doc.pdf`,
    });
    const paidExam = await db.exam.create({
      data: {
        tenantId: tenantA.id,
        courseId: course.id,
        lessonId: lesson.id,
        title: "Đề kiểm tra trả phí",
        mode: ExamMode.PRACTICE,
        isPublished: true,
        examPdfKey: `tenants/${tenantA.id}/exams/2026/12/exam.pdf`,
        questionsSchemaJson: { part1: [{ number: 1, maxScore: 10 }], part2: [], part3: [], part4: [] },
        answerKeyJson: { part1: { "1": "A" }, part2: {}, part3: {} },
        totalMaxScore: 10,
      },
    });

    const enrollA1 = await db.enrollment.create({
      data: {
        userId: studentA1.user.id,
        classGroupId: defaultClassGroup.id,
        status: EnrollmentStatus.ACTIVE,
      },
    });
    await db.enrollment.create({
      data: {
        userId: studentA2.user.id,
        classGroupId: defaultClassGroup.id,
        status: EnrollmentStatus.ACTIVE,
      },
    });

    // Teacher configures class billingMode = MONTHLY via PATCH /api/admin/class-groups/[id]
    const patchClassRes = await adminClassGroupPatch(
      makeTenantRequest(
        tenantA.slug,
        `/api/admin/class-groups/${defaultClassGroup.id}`,
        {
          method: "PATCH",
          cookieHeader: teacherA.cookieHeader,
          jsonBody: {
            billingMode: BillingMode.MONTHLY,
            tuitionAmount: 600_000,
            bankRoutingMode: BankRoutingMode.ROTATE_BY_CAP,
          },
        }
      ),
      makeContext({ classGroupId: defaultClassGroup.id })
    );
    expect(patchClassRes.status).toBe(200);

    // 4. Teacher issues MONTHLY billing cycle
    const createCycleRes = await adminBillingCyclesPost(
      makeTenantRequest(
        tenantA.slug,
        `/api/admin/class-groups/${defaultClassGroup.id}/billing-cycles`,
        {
          method: "POST",
          cookieHeader: teacherA.cookieHeader,
          jsonBody: {
            title: "Học phí Tháng 12/2026",
            amount: 600_000,
            dueDate: "2026-12-20T00:00:00.000Z",
            graceDays: 5,
            periodMonth: "2026-12",
          },
        }
      ),
      makeContext({ classGroupId: defaultClassGroup.id })
    );
    expect(createCycleRes.status).toBe(201);

    const listCyclesRes = await adminBillingCyclesGet(
      makeTenantRequest(
        tenantA.slug,
        `/api/admin/class-groups/${defaultClassGroup.id}/billing-cycles`,
        { cookieHeader: teacherA.cookieHeader }
      ),
      makeContext({ classGroupId: defaultClassGroup.id })
    );
    expect(listCyclesRes.status).toBe(200);

    // 5. Review Focus #4: Unpaid student hitting document URL, exam access, and exam start gets 403 TUITION_PAYMENT_REQUIRED!
    const docBlocked = await studentDocUrlGet(
      makeTenantRequest(
        tenantA.slug,
        `/api/student/documents/${paidDoc.id}/url`,
        { cookieHeader: studentA1.cookieHeader }
      ),
      makeContext({ documentId: paidDoc.id })
    );
    expect(docBlocked.status).toBe(403);
    expect(((await docBlocked.json()) as { code: string }).code).toBe(
      "TUITION_PAYMENT_REQUIRED"
    );

    const examAccessBlocked = await studentExamAccessGet(
      makeTenantRequest(
        tenantA.slug,
        `/api/student/exams/${paidExam.id}/access`,
        { cookieHeader: studentA1.cookieHeader }
      ),
      makeContext({ examId: paidExam.id })
    );
    expect(examAccessBlocked.status).toBe(403);
    expect(((await examAccessBlocked.json()) as { code: string }).code).toBe(
      "TUITION_PAYMENT_REQUIRED"
    );

    const examStartBlocked = await studentExamAttemptsPost(
      makeTenantRequest(
        tenantA.slug,
        `/api/student/exams/${paidExam.id}/attempts`,
        {
          method: "POST",
          cookieHeader: studentA1.cookieHeader,
          jsonBody: { classGroupId: defaultClassGroup.id },
        }
      ),
      makeContext({ examId: paidExam.id })
    );
    expect(examStartBlocked.status).toBe(403);
    expect(((await examStartBlocked.json()) as { code: string }).code).toBe(
      "TUITION_PAYMENT_REQUIRED"
    );

    // 6. Teacher cannot call student tuition endpoint (403)
    const teacherTryStudentInvoices = await studentTuitionInvoicesGet(
      makeTenantRequest(tenantA.slug, "/api/student/tuition/invoices", {
        cookieHeader: teacherA.cookieHeader,
      })
    );
    expect(teacherTryStudentInvoices.status).toBe(403);

    // 7. Student A1 lists invoices, gets VietQR, submits receipt
    const studentInvRes = await studentTuitionInvoicesGet(
      makeTenantRequest(tenantA.slug, "/api/student/tuition/invoices", {
        cookieHeader: studentA1.cookieHeader,
      })
    );
    expect(studentInvRes.status).toBe(200);
    const { invoices: studentA1Invoices } = (await studentInvRes.json()) as {
      invoices: Array<{ id: string }>;
    };
    expect(studentA1Invoices).toHaveLength(1);
    const invoiceA1Id = studentA1Invoices[0]!.id;

    // Student A2 trying to get QR for Student A1's invoice -> 403 (Review Focus #5)
    const crossStudentQr = await studentInvoiceQrPost(
      makeTenantRequest(
        tenantA.slug,
        `/api/student/tuition/invoices/${invoiceA1Id}/qr`,
        {
          method: "POST",
          cookieHeader: studentA2.cookieHeader,
        }
      ),
      makeContext({ invoiceId: invoiceA1Id })
    );
    expect(crossStudentQr.status).toBe(403);

    const qrRes = await studentInvoiceQrPost(
      makeTenantRequest(
        tenantA.slug,
        `/api/student/tuition/invoices/${invoiceA1Id}/qr`,
        {
          method: "POST",
          cookieHeader: studentA1.cookieHeader,
        }
      ),
      makeContext({ invoiceId: invoiceA1Id })
    );
    expect(qrRes.status).toBe(200);
    const qrPayload = (await qrRes.json()) as { qrDataUrl: string };
    expect(qrPayload.qrDataUrl.startsWith("data:image/png;base64,")).toBe(true);

    // Submit receipt with valid R2 key
    const receiptRes = await studentInvoiceReceiptPost(
      makeTenantRequest(
        tenantA.slug,
        `/api/student/tuition/invoices/${invoiceA1Id}/receipt`,
        {
          method: "POST",
          cookieHeader: studentA1.cookieHeader,
          jsonBody: {
            receiptImageKey: `tenants/${tenantA.id}/receipts/2026/12/a1-bill.webp`,
          },
        }
      ),
      makeContext({ invoiceId: invoiceA1Id })
    );
    expect(receiptRes.status).toBe(200);

    // 8. Teacher lists invoices, approves via PATCH, and bulk-approves via POST
    const teacherInvListRes = await adminTuitionInvoicesGet(
      makeTenantRequest(
        tenantA.slug,
        `/api/admin/tuition/invoices?classGroupId=${defaultClassGroup.id}`,
        { cookieHeader: teacherA.cookieHeader }
      )
    );
    expect(teacherInvListRes.status).toBe(200);
    const teacherInvList = (await teacherInvListRes.json()) as {
      invoices: Array<{ id: string; status: InvoiceStatus }>;
      summary: { total: number; pendingReview: number };
    };
    expect(teacherInvList.summary.total).toBe(2);
    expect(teacherInvList.summary.pendingReview).toBe(1);

    // Teacher B cannot approve Teacher A's invoice (404)
    const crossTenantApprove = await adminTuitionInvoicePatch(
      makeTenantRequest(
        tenantB.slug,
        `/api/admin/tuition/invoices/${invoiceA1Id}`,
        {
          method: "PATCH",
          cookieHeader: teacherB.cookieHeader,
          jsonBody: { action: "APPROVE" },
        }
      ),
      makeContext({ invoiceId: invoiceA1Id })
    );
    expect(crossTenantApprove.status).toBe(404);

    // Teacher A approves Student A1's invoice -> Document & Exam now return 200!
    const approveRes = await adminTuitionInvoicePatch(
      makeTenantRequest(
        tenantA.slug,
        `/api/admin/tuition/invoices/${invoiceA1Id}`,
        {
          method: "PATCH",
          cookieHeader: teacherA.cookieHeader,
          jsonBody: { action: "APPROVE" },
        }
      ),
      makeContext({ invoiceId: invoiceA1Id })
    );
    expect(approveRes.status).toBe(200);

    // Re-approving an already settled single invoice via PATCH returns 409 INVOICE_STATUS_CONFLICT
    const duplicateApproveRes = await adminTuitionInvoicePatch(
      makeTenantRequest(
        tenantA.slug,
        `/api/admin/tuition/invoices/${invoiceA1Id}`,
        {
          method: "PATCH",
          cookieHeader: teacherA.cookieHeader,
          jsonBody: { action: "APPROVE" },
        }
      ),
      makeContext({ invoiceId: invoiceA1Id })
    );
    expect(duplicateApproveRes.status).toBe(409);
    expect(duplicateApproveRes.headers.get("cache-control")).toBe("no-store");
    const dupJson = (await duplicateApproveRes.json()) as { code: string };
    expect(dupJson.code).toBe("INVOICE_STATUS_CONFLICT");

    const docAllowed = await studentDocUrlGet(
      makeTenantRequest(
        tenantA.slug,
        `/api/student/documents/${paidDoc.id}/url`,
        { cookieHeader: studentA1.cookieHeader }
      ),
      makeContext({ documentId: paidDoc.id })
    );
    expect(docAllowed.status).toBe(200);

    const examAllowed = await studentExamAccessGet(
      makeTenantRequest(
        tenantA.slug,
        `/api/student/exams/${paidExam.id}/access`,
        { cookieHeader: studentA1.cookieHeader }
      ),
      makeContext({ examId: paidExam.id })
    );
    expect(examAllowed.status).toBe(200);

    // Bulk approve remaining invoice via POST /api/admin/tuition/invoices
    const invoiceA2Id = teacherInvList.invoices.find(
      (i) => i.id !== invoiceA1Id
    )!.id;
    const bulkRes = await adminTuitionInvoicesPost(
      makeTenantRequest(tenantA.slug, "/api/admin/tuition/invoices", {
        method: "POST",
        cookieHeader: teacherA.cookieHeader,
        jsonBody: { invoiceIds: [invoiceA2Id] },
      })
    );
    expect(bulkRes.status).toBe(200);

    // Invalid query filters must return 400 VALIDATION_ERROR via Zod schema
    const invalidStatusRes = await adminTuitionInvoicesGet(
      makeTenantRequest(
        tenantA.slug,
        "/api/admin/tuition/invoices?status=INVALID",
        { cookieHeader: teacherA.cookieHeader }
      )
    );
    expect(invalidStatusRes.status).toBe(400);
    const invalidStatusJson = (await invalidStatusRes.json()) as { code: string };
    expect(invalidStatusJson.code).toBe("VALIDATION_ERROR");

    const invalidModeRes = await adminTuitionInvoicesGet(
      makeTenantRequest(
        tenantA.slug,
        "/api/admin/tuition/invoices?billingMode=INVALID",
        { cookieHeader: teacherA.cookieHeader }
      )
    );
    expect(invalidModeRes.status).toBe(400);
    const invalidModeJson = (await invalidModeRes.json()) as { code: string };
    expect(invalidModeJson.code).toBe("VALIDATION_ERROR");

    // Manual access endpoint
    const manualRes = await adminManualAccessPatch(
      makeTenantRequest(
        tenantA.slug,
        `/api/admin/enrollments/${enrollA1.id}/manual-access`,
        {
          method: "PATCH",
          cookieHeader: teacherA.cookieHeader,
          jsonBody: { manualAccessUntil: "2026-12-31T23:59:59.000Z" },
        }
      ),
      makeContext({ enrollmentId: enrollA1.id })
    );
    expect(manualRes.status).toBe(200);

    // GET & DELETE /api/student/tuition/invoices/[invoiceId]/receipt
    const receiptGetOwner = await studentInvoiceReceiptGet(
      makeTenantRequest(
        tenantA.slug,
        `/api/student/tuition/invoices/${invoiceA1Id}/receipt`,
        { cookieHeader: studentA1.cookieHeader }
      ),
      makeContext({ invoiceId: invoiceA1Id })
    );
    expect(receiptGetOwner.status).toBe(200);
    expect(receiptGetOwner.headers.get("cache-control")).toBe("no-store");
    const receiptGetJson = (await receiptGetOwner.json()) as {
      receiptImageUrl: string;
    };
    expect(receiptGetJson.receiptImageUrl).toContain("X-Amz-Signature");

    const receiptGetPeer = await studentInvoiceReceiptGet(
      makeTenantRequest(
        tenantA.slug,
        `/api/student/tuition/invoices/${invoiceA1Id}/receipt`,
        { cookieHeader: studentA2.cookieHeader }
      ),
      makeContext({ invoiceId: invoiceA1Id })
    );
    expect(receiptGetPeer.status).toBe(403);

    const receiptGetTeacher = await studentInvoiceReceiptGet(
      makeTenantRequest(
        tenantA.slug,
        `/api/student/tuition/invoices/${invoiceA1Id}/receipt`,
        { cookieHeader: teacherA.cookieHeader }
      ),
      makeContext({ invoiceId: invoiceA1Id })
    );
    expect(receiptGetTeacher.status).toBe(403);

    const receiptDeleteOrphan = await studentInvoiceReceiptDelete(
      makeTenantRequest(
        tenantA.slug,
        `/api/student/tuition/invoices/${invoiceA1Id}/receipt`,
        {
          method: "DELETE",
          cookieHeader: studentA1.cookieHeader,
          jsonBody: {
            receiptImageKey: `tenants/${tenantA.id}/receipts/2026/12/orphan-upload.webp`,
          },
        }
      ),
      makeContext({ invoiceId: invoiceA1Id })
    );
    expect(receiptDeleteOrphan.status).toBe(200);
    expect((await receiptDeleteOrphan.json()) as { deleted: boolean }).toEqual({
      deleted: true,
    });
  });

  it("supports HTTP flexible ADJUST (optional note, settled & pending), DEFER_DEBT, status=DEBT filter, and bundled multi-month payment routes", async () => {
    const tenantA = await createTenant("bundle-http-a");
    const tenantB = await createTenant("bundle-http-b");
    const teacherA = await createUserWithSession({
      tenantId: tenantA.id,
      tenantSlug: tenantA.slug,
      role: UserRole.TEACHER,
      fullName: "Cô A",
    });
    const teacherB = await createUserWithSession({
      tenantId: tenantB.id,
      tenantSlug: tenantB.slug,
      role: UserRole.TEACHER,
      fullName: "Cô B",
    });
    const studentA = await createUserWithSession({
      tenantId: tenantA.id,
      tenantSlug: tenantA.slug,
      role: UserRole.STUDENT,
      fullName: "HS Gộp Tháng",
    });

    const { defaultClassGroup } = await createCourse(db, {
      tenantId: tenantA.id,
      title: "Toán 10",
      isPublished: true,
    });
    await db.enrollment.create({
      data: {
        userId: studentA.user.id,
        classGroupId: defaultClassGroup.id,
        status: EnrollmentStatus.ACTIVE,
      },
    });

    await adminBankAccountsPost(
      makeTenantRequest(tenantA.slug, "/api/admin/bank-accounts", {
        method: "POST",
        cookieHeader: teacherA.cookieHeader,
        jsonBody: {
          bankBin: "970422",
          bankShortName: "MBBank",
          accountNumber: "0888777666",
          accountHolder: "CO A",
          priorityOrder: 1,
        },
      })
    );
    await adminClassGroupPatch(
      makeTenantRequest(tenantA.slug, `/api/admin/class-groups/${defaultClassGroup.id}`, {
        method: "PATCH",
        cookieHeader: teacherA.cookieHeader,
        jsonBody: {
          billingMode: BillingMode.MONTHLY,
          tuitionAmount: 600_000,
          bankRoutingMode: BankRoutingMode.ROTATE_BY_CAP,
        },
      }),
      makeContext({ classGroupId: defaultClassGroup.id })
    );

    // Issue 2 billing cycles (Nov & Dec)
    const c1 = await adminBillingCyclesPost(
      makeTenantRequest(
        tenantA.slug,
        `/api/admin/class-groups/${defaultClassGroup.id}/billing-cycles`,
        {
          method: "POST",
          cookieHeader: teacherA.cookieHeader,
          jsonBody: {
            title: "Tháng 11/2026",
            amount: 600_000,
            dueDate: "2026-11-10T16:59:59.000Z",
            graceDays: 5,
            periodMonth: "2026-11",
          },
        }
      ),
      makeContext({ classGroupId: defaultClassGroup.id })
    );
    expect(c1.status).toBe(201);

    const c2 = await adminBillingCyclesPost(
      makeTenantRequest(
        tenantA.slug,
        `/api/admin/class-groups/${defaultClassGroup.id}/billing-cycles`,
        {
          method: "POST",
          cookieHeader: teacherA.cookieHeader,
          jsonBody: {
            title: "Tháng 12/2026",
            amount: 600_000,
            dueDate: "2026-12-10T16:59:59.000Z",
            graceDays: 5,
            periodMonth: "2026-12",
          },
        }
      ),
      makeContext({ classGroupId: defaultClassGroup.id })
    );
    expect(c2.status).toBe(201);

    const listRes = await adminTuitionInvoicesGet(
      makeTenantRequest(tenantA.slug, "/api/admin/tuition/invoices?status=ALL", {
        cookieHeader: teacherA.cookieHeader,
      })
    );
    const { invoices } = (await listRes.json()) as {
      invoices: Array<{ id: string; amount: number }>;
    };
    expect(invoices).toHaveLength(2);
    const [inv1, inv2] = invoices;

    // 1. Flexible ADJUST without note succeeds (200)
    const adjustRes = await adminTuitionInvoicePatch(
      makeTenantRequest(tenantA.slug, `/api/admin/tuition/invoices/${inv1!.id}`, {
        method: "PATCH",
        cookieHeader: teacherA.cookieHeader,
        jsonBody: { action: "ADJUST", amount: 500_000, applyToFutureMonths: true },
      }),
      makeContext({ invoiceId: inv1!.id })
    );
    expect(adjustRes.status).toBe(200);

    // 2. DEFER_DEBT with partial payment (200k paid, 300k remaining debt)
    const deferRes = await adminTuitionInvoicePatch(
      makeTenantRequest(tenantA.slug, `/api/admin/tuition/invoices/${inv1!.id}`, {
        method: "PATCH",
        cookieHeader: teacherA.cookieHeader,
        jsonBody: {
          action: "DEFER_DEBT",
          isDeferred: true,
          paidAmount: 200_000,
          debtNote: "Nợ 300k sang tháng sau",
        },
      }),
      makeContext({ invoiceId: inv1!.id })
    );
    expect(deferRes.status).toBe(200);

    // 3. status=DEBT query returns debt invoices cleanly
    const debtFilterRes = await adminTuitionInvoicesGet(
      makeTenantRequest(tenantA.slug, "/api/admin/tuition/invoices?status=DEBT", {
        cookieHeader: teacherA.cookieHeader,
      })
    );
    expect(debtFilterRes.status).toBe(200);
    const debtJson = (await debtFilterRes.json()) as {
      invoices: Array<{ id: string }>;
      summary: { totalDebtAmount: number };
    };
    expect(debtJson.invoices.some((i) => i.id === inv1!.id)).toBe(true);

    // 4. Student creates bundled VietQR for both months (300k + 600k = 900k)
    const batchQrRes = await studentBatchQrPost(
      makeTenantRequest(tenantA.slug, "/api/student/tuition/batches/qr", {
        method: "POST",
        cookieHeader: studentA.cookieHeader,
        jsonBody: { invoiceIds: [inv1!.id, inv2!.id] },
      })
    );
    expect(batchQrRes.status).toBe(200);
    const batchQrData = (await batchQrRes.json()) as {
      batch: { id: string; totalAmount: number; transferCode: string };
    };
    expect(batchQrData.batch.totalAmount).toBe(900_000);
    expect(batchQrData.batch.transferCode).toMatch(/^HP GOP /);

    // 5. Student submits 1 receipt for the batch
    const batchReceiptRes = await studentBatchReceiptPost(
      makeTenantRequest(
        tenantA.slug,
        `/api/student/tuition/batches/${batchQrData.batch.id}/receipt`,
        {
          method: "POST",
          cookieHeader: studentA.cookieHeader,
          jsonBody: {
            receiptImageKey: `tenants/${tenantA.id}/receipts/2026/12/http-batch.webp`,
          },
        }
      ),
      makeContext({ batchId: batchQrData.batch.id })
    );
    expect(batchReceiptRes.status).toBe(200);

    // 6. Cross-tenant teacher B cannot approve batch (404)
    const crossBatchApprove = await adminTuitionBatchPatch(
      makeTenantRequest(
        tenantB.slug,
        `/api/admin/tuition/batches/${batchQrData.batch.id}`,
        {
          method: "PATCH",
          cookieHeader: teacherB.cookieHeader,
          jsonBody: { action: "APPROVE" },
        }
      ),
      makeContext({ batchId: batchQrData.batch.id })
    );
    expect(crossBatchApprove.status).toBe(404);

    // 7. Teacher A approves entire batch in 1 click (200)
    const approveBatchRes = await adminTuitionBatchPatch(
      makeTenantRequest(
        tenantA.slug,
        `/api/admin/tuition/batches/${batchQrData.batch.id}`,
        {
          method: "PATCH",
          cookieHeader: teacherA.cookieHeader,
          jsonBody: { action: "APPROVE" },
        }
      ),
      makeContext({ batchId: batchQrData.batch.id })
    );
    expect(approveBatchRes.status).toBe(200);
    const approveJson = (await approveBatchRes.json()) as {
      approvedCount: number;
    };
    expect(approveJson.approvedCount).toBe(2);

    // 8. Enrollment custom tuition PATCH: rejects 1..999 with 400 and supports note-only updates
    const enrollment = await db.enrollment.findFirstOrThrow({
      where: { userId: studentA.user.id, classGroupId: defaultClassGroup.id },
    });

    const invalidCustomAmtRes = await adminClassEnrollmentsPatch(
      makeTenantRequest(
        tenantA.slug,
        `/api/admin/class-groups/${defaultClassGroup.id}/enrollments`,
        {
          method: "PATCH",
          cookieHeader: teacherA.cookieHeader,
          jsonBody: {
            enrollmentId: enrollment.id,
            customTuitionAmount: 500,
          },
        }
      ),
      makeContext({ classGroupId: defaultClassGroup.id })
    );
    expect(invalidCustomAmtRes.status).toBe(400);

    const noteOnlyPatchRes = await adminClassEnrollmentsPatch(
      makeTenantRequest(
        tenantA.slug,
        `/api/admin/class-groups/${defaultClassGroup.id}/enrollments`,
        {
          method: "PATCH",
          cookieHeader: teacherA.cookieHeader,
          jsonBody: {
            enrollmentId: enrollment.id,
            customTuitionNote: "Học bổng học kỳ II",
          },
        }
      ),
      makeContext({ classGroupId: defaultClassGroup.id })
    );
    expect(noteOnlyPatchRes.status).toBe(200);
    const noteOnlyJson = (await noteOnlyPatchRes.json()) as {
      enrollment: { customTuitionAmount: number | null; customTuitionNote: string | null };
    };
    expect(noteOnlyJson.enrollment.customTuitionAmount).toBe(500_000);
    expect(noteOnlyJson.enrollment.customTuitionNote).toBe("Học bổng học kỳ II");
  });
});
