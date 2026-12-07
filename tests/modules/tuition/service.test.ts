import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BankRoutingMode,
  BillingMode,
  EnrollmentStatus,
  InvoiceStatus,
  UserRole,
} from "@prisma/client";
import { db } from "@/lib/db";
import { createCourse, updateClassGroup } from "@/modules/courses/service";
import { createBankAccount } from "@/modules/tuition/bank-routing";
import {
  TuitionAccessError,
  TuitionNotFoundError,
  TuitionValidationError,
} from "@/modules/tuition/errors";
import { getStudentClassPaywallState } from "@/modules/tuition/paywall";
import {
  adjustTuitionInvoice,
  approveTuitionInvoices,
  approveTuitionPaymentBatch,
  cleanupOrphanedTuitionReceiptKey,
  createBillingCycleAndInvoices,
  createOrGetStudentPaymentBatchQr,
  deferOrRecordPartialTuitionInvoice,
  deleteBillingCycle,
  deriveTuitionStatusBreakdown,
  ensureStudentTuitionInvoices,
  getStudentInvoiceQr,
  getStudentTuitionReceiptUrl,
  grantManualAccessUntil,
  listBillingCycles,
  listStudentTuitionInvoices,
  listTeacherTuitionInvoices,
  rejectTuitionInvoice,
  rejectTuitionPaymentBatch,
  reopenTuitionInvoice,
  settleTuitionInvoiceManually,
  submitStudentPaymentBatchReceipt,
  submitTuitionReceipt,
  updateBillingCycle,
} from "@/modules/tuition/service";
import * as r2Module from "@/modules/storage/r2";

describe("tuition/service (billing cycles, invoices, VietQR, receipts, approval & history)", () => {
  const createdTenantIds: string[] = [];
  const R2_TEST_ENV_KEYS = [
    "APP_URL",
    "SESSION_SECRET",
    "R2_ACCOUNT_ID",
    "R2_ACCESS_KEY_ID",
    "R2_SECRET_ACCESS_KEY",
    "R2_BUCKET_NAME",
  ] as const;
  const savedEnv: Partial<Record<(typeof R2_TEST_ENV_KEYS)[number], string | undefined>> = {};

  function setTestR2Env() {
    for (const key of R2_TEST_ENV_KEYS) {
      if (!(key in savedEnv)) {
        savedEnv[key] = process.env[key];
      }
    }
    process.env.APP_URL = "http://localhost:3000";
    process.env.SESSION_SECRET =
      "test-session-secret-that-is-longer-than-32-characters";
    process.env.R2_ACCOUNT_ID = "test-account-id";
    process.env.R2_ACCESS_KEY_ID = "test-access-key-id";
    process.env.R2_SECRET_ACCESS_KEY = "test-secret-access-key";
    process.env.R2_BUCKET_NAME = "webchambai-private";
  }

  function restoreTestEnv() {
    for (const key of R2_TEST_ENV_KEYS) {
      if (key in savedEnv) {
        if (savedEnv[key] === undefined) {
          delete process.env[key];
        } else {
          process.env[key] = savedEnv[key];
        }
        delete savedEnv[key];
      }
    }
  }

  function uniqueSlug(prefix: string) {
    return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  }

  async function createTenant(prefix: string) {
    const slug = uniqueSlug(prefix);
    const tenant = await db.tenant.create({
      data: { slug, name: `Workspace ${slug}`, isActive: true },
    });
    createdTenantIds.push(tenant.id);
    return tenant;
  }

  async function createStudent(tenantId: string, fullName: string) {
    return db.user.create({
      data: {
        tenantId,
        role: UserRole.STUDENT,
        phone: `09${Math.floor(10_000_000 + Math.random() * 89_999_999)}`,
        fullName,
        isActive: true,
      },
    });
  }

  beforeEach(() => {
    setTestR2Env();
  });

  afterEach(async () => {
    restoreTestEnv();
    if (createdTenantIds.length > 0) {
      await db.tenant.deleteMany({
        where: { id: { in: createdTenantIds } },
      });
      createdTenantIds.length = 0;
    }
  });

  it("separates paymentStatus, reviewStatus, and cardColor cleanly across all invoice states", () => {
    expect(deriveTuitionStatusBreakdown(InvoiceStatus.UNPAID)).toEqual({
      paymentStatus: "UNPAID",
      reviewStatus: "NOT_SUBMITTED",
      cardColor: "WHITE",
    });
    expect(deriveTuitionStatusBreakdown(InvoiceStatus.PENDING_REVIEW)).toEqual({
      paymentStatus: "PAID",
      reviewStatus: "PENDING_REVIEW",
      cardColor: "YELLOW",
    });
    expect(deriveTuitionStatusBreakdown(InvoiceStatus.APPROVED)).toEqual({
      paymentStatus: "PAID",
      reviewStatus: "APPROVED",
      cardColor: "GREEN",
    });
    expect(deriveTuitionStatusBreakdown(InvoiceStatus.PAID_OFFLINE)).toEqual({
      paymentStatus: "PAID",
      reviewStatus: "APPROVED",
      cardColor: "GREEN",
    });
    expect(deriveTuitionStatusBreakdown(InvoiceStatus.WAIVED)).toEqual({
      paymentStatus: "PAID",
      reviewStatus: "APPROVED",
      cardColor: "GREEN",
    });
    expect(deriveTuitionStatusBreakdown(InvoiceStatus.REJECTED)).toEqual({
      paymentStatus: "UNPAID",
      reviewStatus: "REJECTED",
      cardColor: "WHITE",
    });
  });

  it("creates billing cycles for ACTIVE students only, preserves prior monthly history, and ensures only the latest cycle for mid-term students", async () => {
    const tenant = await createTenant("svc-monthly");
    const { defaultClassGroup } = await createCourse(db, {
      tenantId: tenant.id,
      title: "Toán 12",
      isPublished: true,
    });

    await updateClassGroup(db, {
      tenantId: tenant.id,
      classGroupId: defaultClassGroup.id,
      billingMode: BillingMode.MONTHLY,
      tuitionAmount: 600_000,
      bankRoutingMode: BankRoutingMode.ROTATE_BY_CAP,
    });

    const activeStudent = await createStudent(tenant.id, "Nguyễn Văn Active");
    const pendingStudent = await createStudent(tenant.id, "Trần Thị Pending");
    const suspendedStudent = await createStudent(tenant.id, "Lê Văn Suspended");

    await db.enrollment.createMany({
      data: [
        {
          userId: activeStudent.id,
          classGroupId: defaultClassGroup.id,
          status: EnrollmentStatus.ACTIVE,
          joinedAt: new Date("2026-10-01T00:00:00.000Z"),
        },
        {
          userId: pendingStudent.id,
          classGroupId: defaultClassGroup.id,
          status: EnrollmentStatus.PENDING,
        },
        {
          userId: suspendedStudent.id,
          classGroupId: defaultClassGroup.id,
          status: EnrollmentStatus.SUSPENDED,
        },
      ],
    });

    const cycleOct = await createBillingCycleAndInvoices(db, {
      tenantId: tenant.id,
      classGroupId: defaultClassGroup.id,
      title: "Học phí Tháng 10/2026",
      amount: 600_000,
      dueDate: new Date("2026-10-10T00:00:00.000Z"),
      graceDays: 5,
      periodMonth: "2026-10",
    });

    expect(cycleOct.createdInvoiceCount).toBe(1);
    expect(cycleOct.invoices[0]?.userId).toBe(activeStudent.id);
    expect(cycleOct.invoices[0]?.bankAccountId).toBeNull();

    // Approve Oct invoice for activeStudent
    await approveTuitionInvoices(db, {
      tenantId: tenant.id,
      invoiceIds: [cycleOct.invoices[0]!.id],
      now: new Date("2026-10-05T00:00:00.000Z"),
    });

    // Now create Nov cycle -> Oct invoice stays APPROVED untouched!
    const cycleNov = await createBillingCycleAndInvoices(db, {
      tenantId: tenant.id,
      classGroupId: defaultClassGroup.id,
      title: "Học phí Tháng 11/2026",
      amount: 650_000,
      dueDate: new Date("2026-11-10T00:00:00.000Z"),
      graceDays: 5,
      periodMonth: "2026-11",
    });
    expect(cycleNov.createdInvoiceCount).toBe(1);

    const octRowAfterNov = await db.tuitionInvoice.findUniqueOrThrow({
      where: { id: cycleOct.invoices[0]!.id },
    });
    expect(octRowAfterNov.status).toBe(InvoiceStatus.APPROVED);

    // Mid-term student joins in November after both Oct and Nov cycles exist
    const midTermStudent = await createStudent(tenant.id, "Phạm Minh Giữa Kỳ");
    await db.enrollment.create({
      data: {
        userId: midTermStudent.id,
        classGroupId: defaultClassGroup.id,
        status: EnrollmentStatus.ACTIVE,
        joinedAt: new Date("2026-11-02T00:00:00.000Z"),
      },
    });

    await ensureStudentTuitionInvoices(db, {
      tenantId: tenant.id,
      userId: midTermStudent.id,
      now: new Date("2026-11-03T00:00:00.000Z"),
    });

    const midTermInvoices = await db.tuitionInvoice.findMany({
      where: { tenantId: tenant.id, userId: midTermStudent.id },
    });
    // Must only get Nov invoice, NOT Oct!
    expect(midTermInvoices).toHaveLength(1);
    expect(midTermInvoices[0]?.billingCycleId).toBe(cycleNov.billingCycle.id);

    const cycles = await listBillingCycles(db, {
      tenantId: tenant.id,
      classGroupId: defaultClassGroup.id,
    });
    expect(cycles).toHaveLength(2);
    expect(cycles[0]?.periodMonth).toBe("2026-11");
  });

  it("runs full VietQR -> receipt upload -> reject -> re-submit -> approve -> paywall unlock lifecycle, plus manual settle & reopen", async () => {
    const tenant = await createTenant("svc-flow");
    const bank = await createBankAccount(db, {
      tenantId: tenant.id,
      bankBin: "970422",
      bankShortName: "MB",
      accountNumber: "0987654321",
      accountHolder: "NGUYEN THI MAI",
      monthlyTargetCap: 20_000_000,
    });

    const { defaultClassGroup } = await createCourse(db, {
      tenantId: tenant.id,
      title: "Toán 12 Trọn gói",
      isPublished: true,
    });

    await updateClassGroup(db, {
      tenantId: tenant.id,
      classGroupId: defaultClassGroup.id,
      billingMode: BillingMode.ONE_TIME,
      tuitionAmount: 1_500_000,
      bankRoutingMode: BankRoutingMode.FIXED,
      fixedBankAccountId: bank.id,
    });

    const studentA = await createStudent(tenant.id, "Học sinh A");
    const studentB = await createStudent(tenant.id, "Học sinh B");

    const enrollA = await db.enrollment.create({
      data: {
        userId: studentA.id,
        classGroupId: defaultClassGroup.id,
        status: EnrollmentStatus.ACTIVE,
      },
    });
    await db.enrollment.create({
      data: {
        userId: studentB.id,
        classGroupId: defaultClassGroup.id,
        status: EnrollmentStatus.ACTIVE,
      },
    });

    // Listing student invoices auto-ensures ONE_TIME invoice
    const listA = await listStudentTuitionInvoices(db, {
      tenantId: tenant.id,
      userId: studentA.id,
    });
    expect(listA.invoices).toHaveLength(1);
    const invA = listA.invoices[0]!;
    expect(invA.amount).toBe(1_500_000);
    expect(invA.paymentStatus).toBe("UNPAID");
    expect(invA.reviewStatus).toBe("NOT_SUBMITTED");
    expect(invA.cardColor).toBe("WHITE");

    // Student A fetches VietQR
    const qrResult = await getStudentInvoiceQr(db, {
      tenantId: tenant.id,
      userId: studentA.id,
      invoiceId: invA.id,
    });
    expect(qrResult.bankAccount.id).toBe(bank.id);
    expect(qrResult.qrDataUrl.startsWith("data:image/png;base64,")).toBe(true);
    expect(qrResult.vietQrPayload).toContain(invA.transferCode);

    // Student B CANNOT view QR or submit receipt for Student A's invoice (Review Focus #5)
    await expect(
      getStudentInvoiceQr(db, {
        tenantId: tenant.id,
        userId: studentB.id,
        invoiceId: invA.id,
      })
    ).rejects.toThrow(TuitionAccessError);

    await expect(
      submitTuitionReceipt(db, {
        tenantId: tenant.id,
        userId: studentB.id,
        invoiceId: invA.id,
        receiptImageKey: `tenants/${tenant.id}/receipts/2026/12/bill-b.webp`,
      })
    ).rejects.toThrow(TuitionAccessError);

    // Wrong R2 prefix (essays/) or cross-tenant prefix rejected
    await expect(
      submitTuitionReceipt(db, {
        tenantId: tenant.id,
        userId: studentA.id,
        invoiceId: invA.id,
        receiptImageKey: `tenants/${tenant.id}/essays/2026/12/wrong.webp`,
      })
    ).rejects.toThrow(TuitionValidationError);

    await expect(
      submitTuitionReceipt(db, {
        tenantId: tenant.id,
        userId: studentA.id,
        invoiceId: invA.id,
        receiptImageKey: `tenants/other-tenant/receipts/2026/12/evil.webp`,
      })
    ).rejects.toThrow(TuitionAccessError);

    // Valid receipt submission -> PENDING_REVIEW (YELLOW)
    const billKey1 = `tenants/${tenant.id}/receipts/2026/12/bill-a1.webp`;
    const submitted = await submitTuitionReceipt(db, {
      tenantId: tenant.id,
      userId: studentA.id,
      invoiceId: invA.id,
      receiptImageKey: billKey1,
    });
    expect(submitted.status).toBe(InvoiceStatus.PENDING_REVIEW);
    expect(submitted.paymentStatus).toBe("PAID");
    expect(submitted.reviewStatus).toBe("PENDING_REVIEW");
    expect(submitted.cardColor).toBe("YELLOW");

    // Duplicate receipt key across another student's invoice is blocked!
    const listB = await listStudentTuitionInvoices(db, {
      tenantId: tenant.id,
      userId: studentB.id,
    });
    const invB = listB.invoices[0]!;
    await expect(
      submitTuitionReceipt(db, {
        tenantId: tenant.id,
        userId: studentB.id,
        invoiceId: invB.id,
        receiptImageKey: billKey1,
      })
    ).rejects.toThrow(TuitionValidationError);

    // Teacher lists invoices & gets signed receipt URL + stats
    const teacherList = await listTeacherTuitionInvoices(db, {
      tenantId: tenant.id,
      classGroupId: defaultClassGroup.id,
    });
    expect(teacherList.summary.total).toBe(2);
    expect(teacherList.summary.pendingReview).toBe(1);
    expect(teacherList.summary.unpaid).toBe(1);
    const invARow = teacherList.invoices.find((i) => i.id === invA.id);
    expect(invARow?.receiptImageUrl).toBeTruthy();

    // Teacher rejects Student A with mandatory reason -> REJECTED (WHITE)
    await expect(
      rejectTuitionInvoice(db, {
        tenantId: tenant.id,
        invoiceId: invA.id,
        rejectReason: " ",
      })
    ).rejects.toThrow(TuitionValidationError);

    const rejected = await rejectTuitionInvoice(db, {
      tenantId: tenant.id,
      invoiceId: invA.id,
      rejectReason: "Ảnh bị mờ không thấy số tiền và mã giao dịch.",
    });
    expect(rejected.status).toBe(InvoiceStatus.REJECTED);
    expect(rejected.paymentStatus).toBe("UNPAID");
    expect(rejected.reviewStatus).toBe("REJECTED");
    expect(rejected.cardColor).toBe("WHITE");
    expect(rejected.rejectReason).toContain("Ảnh bị mờ");

    // Student A resubmits new receipt -> PENDING_REVIEW
    const billKey2 = `tenants/${tenant.id}/receipts/2026/12/bill-a2.webp`;
    const resubmitted = await submitTuitionReceipt(db, {
      tenantId: tenant.id,
      userId: studentA.id,
      invoiceId: invA.id,
      receiptImageKey: billKey2,
    });
    expect(resubmitted.status).toBe(InvoiceStatus.PENDING_REVIEW);
    expect(resubmitted.rejectReason).toBeNull();

    // Paywall still locked while PENDING_REVIEW
    const paywallBefore = await getStudentClassPaywallState(db, {
      tenantId: tenant.id,
      userId: studentA.id,
      classGroupId: defaultClassGroup.id,
    });
    expect(paywallBefore.unlocked).toBe(false);

    // Teacher approves Student A -> APPROVED (GREEN) -> Paywall unlocks!
    const approved = await approveTuitionInvoices(db, {
      tenantId: tenant.id,
      invoiceIds: [invA.id],
    });
    expect(approved.approvedCount).toBe(1);

    const paywallAfter = await getStudentClassPaywallState(db, {
      tenantId: tenant.id,
      userId: studentA.id,
      classGroupId: defaultClassGroup.id,
    });
    expect(paywallAfter.unlocked).toBe(true);

    // Teacher can reopen a mistakenly approved invoice with reason
    const reopened = await reopenTuitionInvoice(db, {
      tenantId: tenant.id,
      invoiceId: invA.id,
      reason: "Xác nhận nhầm giao dịch của học sinh khác",
    });
    expect(reopened.status).toBe(InvoiceStatus.REJECTED);
    expect(reopened.rejectReason).toContain("Xác nhận nhầm");

    // Teacher manually settles Student B as PAID_OFFLINE and grants manualAccessUntil to Student A
    const settledB = await settleTuitionInvoiceManually(db, {
      tenantId: tenant.id,
      invoiceId: invB.id,
      status: InvoiceStatus.PAID_OFFLINE,
    });
    expect(settledB.status).toBe(InvoiceStatus.PAID_OFFLINE);
    expect(settledB.cardColor).toBe("GREEN");

    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const manualAccess = await grantManualAccessUntil(db, {
      tenantId: tenant.id,
      enrollmentId: enrollA.id,
      manualAccessUntil: tomorrow,
    });
    expect(manualAccess.manualAccessUntil?.toISOString()).toBe(tomorrow.toISOString());

    // Cross-tenant isolation on teacher actions & fixedBankAccountId (Review Focus #5)
    const tenantOther = await createTenant("svc-other");
    await expect(
      approveTuitionInvoices(db, {
        tenantId: tenantOther.id,
        invoiceIds: [invA.id],
      })
    ).rejects.toThrow(TuitionNotFoundError);

    const { defaultClassGroup: otherClass } = await createCourse(db, {
      tenantId: tenantOther.id,
      title: "Lớp bên B",
      isPublished: true,
    });
    await expect(
      updateClassGroup(db, {
        tenantId: tenantOther.id,
        classGroupId: otherClass.id,
        billingMode: BillingMode.ONE_TIME,
        tuitionAmount: 500_000,
        bankRoutingMode: BankRoutingMode.FIXED,
        fixedBankAccountId: bank.id, // Bank belongs to Tenant A!
      })
    ).rejects.toThrow();
  });

  it("does not retroactively bill mid-term joiners for expired prior months and guards concurrent receipt/reopen mutations", async () => {
    const tenant = await createTenant("svc-hardening");
    const { defaultClassGroup } = await createCourse(db, {
      tenantId: tenant.id,
      title: "Hóa 12",
      isPublished: true,
    });

    await updateClassGroup(db, {
      tenantId: tenant.id,
      classGroupId: defaultClassGroup.id,
      billingMode: BillingMode.MONTHLY,
      tuitionAmount: 550_000,
      bankRoutingMode: BankRoutingMode.ROTATE_BY_CAP,
    });

    // Expired cycle from September (dueDate & createdAt before Nov 15 join date)
    await db.billingCycle.create({
      data: {
        classGroupId: defaultClassGroup.id,
        title: "Học phí Tháng 09/2026",
        amount: 550_000,
        dueDate: new Date("2026-09-10T10:00:00.000Z"),
        graceDays: 5,
        periodMonth: "2026-09",
        createdAt: new Date("2026-09-01T00:00:00.000Z"),
      },
    });

    const lateStudent = await createStudent(tenant.id, "Học sinh vào tháng 11");
    await db.enrollment.create({
      data: {
        userId: lateStudent.id,
        classGroupId: defaultClassGroup.id,
        status: EnrollmentStatus.ACTIVE,
        joinedAt: new Date("2026-11-15T08:00:00.000Z"),
      },
    });

    const ensureBeforeNov = await ensureStudentTuitionInvoices(db, {
      tenantId: tenant.id,
      userId: lateStudent.id,
      now: new Date("2026-11-15T09:00:00.000Z"),
    });
    expect(ensureBeforeNov.createdCount).toBe(0);

    // Issue November cycle (even if dueDate was Nov 10, periodMonth is 2026-11 >= join month 2026-11)
    const novCycle = await db.billingCycle.create({
      data: {
        classGroupId: defaultClassGroup.id,
        title: "Học phí Tháng 11/2026",
        amount: 550_000,
        dueDate: new Date("2026-11-10T10:00:00.000Z"),
        graceDays: 5,
        periodMonth: "2026-11",
        createdAt: new Date("2026-11-01T00:00:00.000Z"),
      },
    });

    const ensureNov = await ensureStudentTuitionInvoices(db, {
      tenantId: tenant.id,
      userId: lateStudent.id,
      now: new Date("2026-11-15T09:05:00.000Z"),
    });
    expect(ensureNov.createdCount).toBe(1);

    const lateInvoices = await db.tuitionInvoice.findMany({
      where: { tenantId: tenant.id, userId: lateStudent.id },
    });
    expect(lateInvoices).toHaveLength(1);
    expect(lateInvoices[0]?.billingCycleId).toBe(novCycle.id);

    // Concurrent duplicate receipt key submissions -> 1 succeeds, 1 fails 409 DUPLICATE_RECEIPT_IMAGE
    const peerStudent = await createStudent(tenant.id, "Học sinh cùng lớp");
    await db.enrollment.create({
      data: {
        userId: peerStudent.id,
        classGroupId: defaultClassGroup.id,
        status: EnrollmentStatus.ACTIVE,
        joinedAt: new Date("2026-11-01T00:00:00.000Z"),
      },
    });
    const peerEnsure = await ensureStudentTuitionInvoices(db, {
      tenantId: tenant.id,
      userId: peerStudent.id,
    });
    expect(peerEnsure.createdCount).toBe(1);
    const peerInv = await db.tuitionInvoice.findFirstOrThrow({
      where: { tenantId: tenant.id, userId: peerStudent.id },
    });

    const sharedBillKey = `tenants/${tenant.id}/receipts/2026/11/concurrent-bill.webp`;
    const raceResults = await Promise.allSettled([
      submitTuitionReceipt(db, {
        tenantId: tenant.id,
        userId: lateStudent.id,
        invoiceId: lateInvoices[0]!.id,
        receiptImageKey: sharedBillKey,
      }),
      submitTuitionReceipt(db, {
        tenantId: tenant.id,
        userId: peerStudent.id,
        invoiceId: peerInv.id,
        receiptImageKey: sharedBillKey,
      }),
    ]);
    expect(raceResults.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejectedRace = raceResults.find((r) => r.status === "rejected");
    expect(rejectedRace?.status).toBe("rejected");
    if (rejectedRace?.status === "rejected") {
      expect(rejectedRace.reason).toBeInstanceOf(TuitionValidationError);
      expect((rejectedRace.reason as TuitionValidationError).code).toBe(
        "DUPLICATE_RECEIPT_IMAGE"
      );
    }

    // Concurrent reopen calls on an approved invoice -> only 1 succeeds
    await approveTuitionInvoices(db, {
      tenantId: tenant.id,
      invoiceIds: [lateInvoices[0]!.id],
    });
    const reopenRace = await Promise.allSettled([
      reopenTuitionInvoice(db, {
        tenantId: tenant.id,
        invoiceId: lateInvoices[0]!.id,
        reason: "Kiểm tra lại giao dịch lần 1",
      }),
      reopenTuitionInvoice(db, {
        tenantId: tenant.id,
        invoiceId: lateInvoices[0]!.id,
        reason: "Kiểm tra lại giao dịch lần 2",
      }),
    ]);
    expect(reopenRace.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(reopenRace.filter((r) => r.status === "rejected")).toHaveLength(1);
  });

  it("adjusts individual unsettled invoice amount & note, resets UNPAID QR pin on change, blocks settled invoices & cross-tenant access", async () => {
    const tenant = await createTenant("adjust");
    const otherTenant = await createTenant("adjust-iso");
    const student = await createStudent(tenant.id, "Nguyễn Giảm Học Phí");

    const { defaultClassGroup } = await createCourse(db, {
      tenantId: tenant.id,
      title: "Toán 9 - Nhóm điều chỉnh",
    });
    const bank = await createBankAccount(db, {
      tenantId: tenant.id,
      bankBin: "970422",
      bankShortName: "MBBank",
      accountNumber: "0909888777",
      accountHolder: "CO MAI",
      priorityOrder: 1,
    });
    await updateClassGroup(db, {
      tenantId: tenant.id,
      classGroupId: defaultClassGroup.id,
      billingMode: BillingMode.ONE_TIME,
      tuitionAmount: 1_000_000,
      bankRoutingMode: BankRoutingMode.FIXED,
      fixedBankAccountId: bank.id,
    });
    await db.enrollment.create({
      data: {
        userId: student.id,
        classGroupId: defaultClassGroup.id,
        status: EnrollmentStatus.ACTIVE,
      },
    });

    await ensureStudentTuitionInvoices(db, {
      tenantId: tenant.id,
      userId: student.id,
    });
    const inv = await db.tuitionInvoice.findFirstOrThrow({
      where: { tenantId: tenant.id, userId: student.id },
    });

    // Pin VietQR before adjusting amount
    await getStudentInvoiceQr(db, {
      tenantId: tenant.id,
      userId: student.id,
      invoiceId: inv.id,
    });
    const pinnedBefore = await db.tuitionInvoice.findUniqueOrThrow({
      where: { id: inv.id },
    });
    expect(pinnedBefore.qrPinnedAt).not.toBeNull();

    // Cross-tenant adjustment must fail 404
    await expect(
      adjustTuitionInvoice(db, {
        tenantId: otherTenant.id,
        invoiceId: inv.id,
        amount: 750_000,
        adjustmentNote: "Trùng khác không gian",
      })
    ).rejects.toThrow(TuitionNotFoundError);

    // Invalid amount (1..999) rejected; optional note and >300 char note validated
    await expect(
      adjustTuitionInvoice(db, {
        tenantId: tenant.id,
        invoiceId: inv.id,
        amount: 500,
        adjustmentNote: "Quá nhỏ",
      })
    ).rejects.toThrow(TuitionValidationError);
    await expect(
      adjustTuitionInvoice(db, {
        tenantId: tenant.id,
        invoiceId: inv.id,
        amount: 750_000,
        adjustmentNote: "a".repeat(301),
      })
    ).rejects.toThrow(TuitionValidationError);

    // Valid adjustment updates amount & note and resets QR pin (also supports blank/optional note)
    const adjustedNoNote = await adjustTuitionInvoice(db, {
      tenantId: tenant.id,
      invoiceId: inv.id,
      amount: 800_000,
      adjustmentNote: " ",
    });
    expect(adjustedNoNote.amount).toBe(800_000);
    expect(adjustedNoNote.adjustmentNote).toBeNull();
    expect(adjustedNoNote.qrPinnedAt).toBeNull();

    const adjusted = await adjustTuitionInvoice(db, {
      tenantId: tenant.id,
      invoiceId: inv.id,
      amount: 750_000,
      adjustmentNote: "Nghỉ 2 buổi có phép",
    });
    expect(adjusted.amount).toBe(750_000);
    expect(adjusted.adjustmentNote).toBe("Nghỉ 2 buổi có phép");

    const [teacherList, studentList] = await Promise.all([
      listTeacherTuitionInvoices(db, { tenantId: tenant.id }),
      listStudentTuitionInvoices(db, { tenantId: tenant.id, userId: student.id }),
    ]);
    expect(teacherList.invoices.find((i) => i.id === inv.id)?.adjustmentNote).toBe(
      "Nghỉ 2 buổi có phép"
    );
    expect(studentList.invoices.find((i) => i.id === inv.id)?.adjustmentNote).toBe(
      "Nghỉ 2 buổi có phép"
    );

    // Teacher can ALSO adjust tuition after receipt submission (PENDING_REVIEW) AND after settlement (PAID_OFFLINE/APPROVED)
    await submitTuitionReceipt(db, {
      tenantId: tenant.id,
      userId: student.id,
      invoiceId: inv.id,
      receiptImageKey: `tenants/${tenant.id}/receipts/2026/12/adjust-pending.webp`,
    });
    const adjustedPending = await adjustTuitionInvoice(db, {
      tenantId: tenant.id,
      invoiceId: inv.id,
      amount: 650_000,
      adjustmentNote: "Điều chỉnh khi đang chờ duyệt",
    });
    expect(adjustedPending.amount).toBe(650_000);
    expect(adjustedPending.status).toBe(InvoiceStatus.PENDING_REVIEW);

    await settleTuitionInvoiceManually(db, {
      tenantId: tenant.id,
      invoiceId: inv.id,
      status: InvoiceStatus.PAID_OFFLINE,
    });
    const adjustedSettled = await adjustTuitionInvoice(db, {
      tenantId: tenant.id,
      invoiceId: inv.id,
      amount: 600_000,
      adjustmentNote: "Điều chỉnh sau khi thu tiền mặt",
    });
    expect(adjustedSettled.amount).toBe(600_000);
    expect(adjustedSettled.paidAmount).toBe(600_000);
  });

  it("supports per-student custom tuition for future months, monthly debt deferral/partial payments, and bundled multi-month VietQR payment", async () => {
    const tenant = await createTenant("debt-bundle");
    const otherTenant = await createTenant("debt-bundle-iso");
    const student = await createStudent(tenant.id, "Lê Nợ Và Gộp Tháng");
    const peer = await createStudent(tenant.id, "Trần Bạn Cùng Lớp");

    const { defaultClassGroup } = await createCourse(db, {
      tenantId: tenant.id,
      title: "Toán 12 - Nợ & Gộp",
    });
    const bank = await createBankAccount(db, {
      tenantId: tenant.id,
      bankBin: "970422",
      bankShortName: "MBBank",
      accountNumber: "0999888777",
      accountHolder: "CO MAI",
      priorityOrder: 1,
    });
    await updateClassGroup(db, {
      tenantId: tenant.id,
      classGroupId: defaultClassGroup.id,
      billingMode: BillingMode.MONTHLY,
      tuitionAmount: 600_000,
      bankRoutingMode: BankRoutingMode.FIXED,
      fixedBankAccountId: bank.id,
    });
    await db.enrollment.createMany({
      data: [
        {
          userId: student.id,
          classGroupId: defaultClassGroup.id,
          status: EnrollmentStatus.ACTIVE,
        },
        {
          userId: peer.id,
          classGroupId: defaultClassGroup.id,
          status: EnrollmentStatus.ACTIVE,
        },
      ],
    });

    // Issue Month 10 (overdue) and adjust student's tuition with applyToFutureMonths = true (500k)
    const octCycle = await createBillingCycleAndInvoices(db, {
      tenantId: tenant.id,
      classGroupId: defaultClassGroup.id,
      title: "Học phí Tháng 10/2026",
      amount: 600_000,
      dueDate: new Date("2026-10-10T16:59:59Z"),
      graceDays: 5,
      periodMonth: "2026-10",
    });
    const octInv = octCycle.invoices.find((i) => i.userId === student.id)!;

    await adjustTuitionInvoice(db, {
      tenantId: tenant.id,
      invoiceId: octInv.id,
      amount: 500_000,
      adjustmentNote: "Giảm học phí 2 anh em",
      applyToFutureMonths: true,
    });

    // Issue Month 11 & Month 12 -> student automatically inherits custom 500k while peer gets 600k!
    const novCycle = await createBillingCycleAndInvoices(db, {
      tenantId: tenant.id,
      classGroupId: defaultClassGroup.id,
      title: "Học phí Tháng 11/2026",
      amount: 600_000,
      dueDate: new Date("2026-11-10T16:59:59Z"),
      graceDays: 5,
      periodMonth: "2026-11",
    });
    const decCycle = await createBillingCycleAndInvoices(db, {
      tenantId: tenant.id,
      classGroupId: defaultClassGroup.id,
      title: "Học phí Tháng 12/2026",
      amount: 600_000,
      dueDate: new Date("2026-12-10T16:59:59Z"),
      graceDays: 5,
      periodMonth: "2026-12",
    });

    const novInv = novCycle.invoices.find((i) => i.userId === student.id)!;
    const decInv = decCycle.invoices.find((i) => i.userId === student.id)!;
    const novPeer = novCycle.invoices.find((i) => i.userId === peer.id)!;
    expect(novInv.amount).toBe(500_000);
    expect(decInv.amount).toBe(500_000);
    expect(novPeer.amount).toBe(600_000);

    // Defer Oct (with 200k partial payment -> 300k remaining debt) and defer Nov & Dec
    const evalDate = new Date("2026-12-20T00:00:00Z");
    const lockedBeforeDefer = await getStudentClassPaywallState(db, {
      tenantId: tenant.id,
      userId: student.id,
      classGroupId: defaultClassGroup.id,
      now: evalDate,
    });
    expect(lockedBeforeDefer.unlocked).toBe(false);

    const deferredOct = await deferOrRecordPartialTuitionInvoice(db, {
      tenantId: tenant.id,
      invoiceId: octInv.id,
      isDeferred: true,
      debtDueDate: new Date("2026-12-31T16:59:59Z"),
      debtNote: "Đóng trước 200k tiền mặt, nợ 300k",
      paidAmount: 200_000,
    });
    expect(deferredOct.paidAmount).toBe(200_000);
    expect(deferredOct.remainingAmount).toBe(300_000);
    expect(deferredOct.isDeferred).toBe(true);

    await deferOrRecordPartialTuitionInvoice(db, {
      tenantId: tenant.id,
      invoiceId: novInv.id,
      isDeferred: true,
      debtDueDate: new Date("2026-12-31T16:59:59Z"),
      debtNote: "Xin gộp đóng cùng tháng 12",
    });
    await deferOrRecordPartialTuitionInvoice(db, {
      tenantId: tenant.id,
      invoiceId: decInv.id,
      isDeferred: true,
      debtDueDate: new Date("2026-12-31T16:59:59Z"),
    });

    // Paywall UNLOCKED with reason DEFERRED_DEBT while within debtDueDate!
    const unlockedDuringDefer = await getStudentClassPaywallState(db, {
      tenantId: tenant.id,
      userId: student.id,
      classGroupId: defaultClassGroup.id,
      now: evalDate,
    });
    expect(unlockedDuringDefer.unlocked).toBe(true);
    expect(unlockedDuringDefer.reason).toBe("DEFERRED_DEBT");

    // Single invoice VietQR for partial-paid Oct encodes exact remaining 300,000 VND
    const octQr = await getStudentInvoiceQr(db, {
      tenantId: tenant.id,
      userId: student.id,
      invoiceId: octInv.id,
    });
    expect(octQr.invoice.remainingAmount).toBe(300_000);

    // Teacher DEBT filter finds student's debt invoices accurately
    const debtView = await listTeacherTuitionInvoices(db, {
      tenantId: tenant.id,
      status: "DEBT",
      search: "Lê Nợ",
    });
    expect(debtView.invoices).toHaveLength(3);
    expect(debtView.summary.totalDebtAmount).toBe(1_300_000); // 300k + 500k + 500k

    // Student bundles all 3 months into ONE VietQR payment batch (300k + 500k + 500k = 1,300,000 VND)
    const batchQr = await createOrGetStudentPaymentBatchQr(db, {
      tenantId: tenant.id,
      userId: student.id,
      invoiceIds: [octInv.id, novInv.id, decInv.id],
    });
    expect(batchQr.batch.totalAmount).toBe(1_300_000);
    expect(batchQr.batch.transferCode).toMatch(/^HP GOP /);
    expect(batchQr.batch.invoices).toHaveLength(3);

    // Peer cannot bundle or submit receipt for student's invoices
    await expect(
      createOrGetStudentPaymentBatchQr(db, {
        tenantId: tenant.id,
        userId: peer.id,
        invoiceIds: [octInv.id, novInv.id],
      })
    ).rejects.toThrow(TuitionAccessError);

    // Student submits ONE receipt image for all 3 bundled months
    const sharedReceiptKey = `tenants/${tenant.id}/receipts/2026/12/bundled-3-months.webp`;
    const submittedBatch = await submitStudentPaymentBatchReceipt(db, {
      tenantId: tenant.id,
      userId: student.id,
      batchId: batchQr.batch.id,
      receiptImageKey: sharedReceiptKey,
    });
    expect(submittedBatch.invoiceCount).toBe(3);
    expect(submittedBatch.status).toBe(InvoiceStatus.PENDING_REVIEW);

    // Reusing the same receipt image on an invoice OUTSIDE the batch is still blocked (409)
    await expect(
      submitTuitionReceipt(db, {
        tenantId: tenant.id,
        userId: peer.id,
        invoiceId: novPeer.id,
        receiptImageKey: sharedReceiptKey,
      })
    ).rejects.toThrow(TuitionValidationError);

    // Cross-tenant batch approval blocked (404)
    await expect(
      approveTuitionPaymentBatch(db, {
        tenantId: otherTenant.id,
        batchId: batchQr.batch.id,
      })
    ).rejects.toThrow(TuitionNotFoundError);

    // Teacher rejects batch -> all 3 invoices move to REJECTED; student resubmits -> teacher approves all 3 in 1 click!
    const rejectedBatch = await rejectTuitionPaymentBatch(db, {
      tenantId: tenant.id,
      batchId: batchQr.batch.id,
      rejectReason: "Ảnh bị mờ số tiền",
    });
    expect(rejectedBatch.rejectedCount).toBe(3);

    await submitStudentPaymentBatchReceipt(db, {
      tenantId: tenant.id,
      userId: student.id,
      batchId: batchQr.batch.id,
      receiptImageKey: `tenants/${tenant.id}/receipts/2026/12/bundled-3-months-v2.webp`,
    });

    const approvedBatch = await approveTuitionPaymentBatch(db, {
      tenantId: tenant.id,
      batchId: batchQr.batch.id,
    });
    expect(approvedBatch.approvedCount).toBe(3);

    const finalPaywall = await getStudentClassPaywallState(db, {
      tenantId: tenant.id,
      userId: student.id,
      classGroupId: defaultClassGroup.id,
      now: new Date("2027-01-15T00:00:00Z"),
    });
    expect(finalPaywall.unlocked).toBe(true);
    expect(finalPaywall.reason).toBe("SETTLED_ALL");
  });

  it("cleans up prior REJECTED receipt R2 key on resubmit, serves fresh receipt URLs, and safely deletes unreferenced orphan keys only", async () => {
    const deleteSpy = vi
      .spyOn(r2Module, "deleteObjectFromR2BestEffort")
      .mockResolvedValue(undefined);

    try {
      const tenant = await createTenant("tuition-r2-cleanup");
      const otherTenant = await createTenant("tuition-r2-other");
      const student1 = await createStudent(tenant.id, "Học sinh 1");
      const student2 = await createStudent(tenant.id, "Học sinh 2");

      const { course, defaultClassGroup } = await createCourse(db, {
        tenantId: tenant.id,
        title: "Lý 12",
      });
      await db.enrollment.create({
        data: {
          userId: student1.id,
          classGroupId: defaultClassGroup.id,
          status: EnrollmentStatus.ACTIVE,
        },
      });
      await updateClassGroup(db, {
        tenantId: tenant.id,
        classGroupId: defaultClassGroup.id,
        billingMode: BillingMode.ONE_TIME,
        tuitionAmount: 800_000,
        bankRoutingMode: BankRoutingMode.ROTATE_BY_CAP,
      });
      await ensureStudentTuitionInvoices(db, {
        tenantId: tenant.id,
        userId: student1.id,
      });

      const list = await listStudentTuitionInvoices(db, {
        tenantId: tenant.id,
        userId: student1.id,
      });
      const invId = list.invoices[0]!.id;

      // Missing receipt -> 404 on getStudentTuitionReceiptUrl
      await expect(
        getStudentTuitionReceiptUrl(db, {
          tenantId: tenant.id,
          userId: student1.id,
          invoiceId: invId,
        })
      ).rejects.toThrow(TuitionNotFoundError);

      const firstKey = `tenants/${tenant.id}/receipts/2026/12/bill-1.webp`;
      await submitTuitionReceipt(db, {
        tenantId: tenant.id,
        userId: student1.id,
        invoiceId: invId,
        receiptImageKey: firstKey,
      });
      expect(deleteSpy).not.toHaveBeenCalled();

      // Owner gets presigned URL; peer gets TuitionAccessError
      const signed = await getStudentTuitionReceiptUrl(db, {
        tenantId: tenant.id,
        userId: student1.id,
        invoiceId: invId,
      });
      expect(signed.receiptImageUrl).toContain("X-Amz-Signature");

      await expect(
        getStudentTuitionReceiptUrl(db, {
          tenantId: tenant.id,
          userId: student2.id,
          invoiceId: invId,
        })
      ).rejects.toThrow(TuitionAccessError);

      // cleanupOrphanedTuitionReceiptKey refuses to delete committed key
      const committedCleanup = await cleanupOrphanedTuitionReceiptKey(db, {
        tenantId: tenant.id,
        userId: student1.id,
        invoiceId: invId,
        receiptImageKey: firstKey,
      });
      expect(committedCleanup).toEqual({ deleted: false });
      expect(deleteSpy).not.toHaveBeenCalled();

      // Reject then resubmit -> deletes firstKey from R2 best-effort
      await rejectTuitionInvoice(db, {
        tenantId: tenant.id,
        invoiceId: invId,
        rejectReason: "Ảnh mờ",
      });
      const secondKey = `tenants/${tenant.id}/receipts/2026/12/bill-2.webp`;
      await submitTuitionReceipt(db, {
        tenantId: tenant.id,
        userId: student1.id,
        invoiceId: invId,
        receiptImageKey: secondKey,
      });
      expect(deleteSpy).toHaveBeenCalledTimes(1);
      expect(deleteSpy).toHaveBeenCalledWith(tenant.id, firstKey);

      // Unreferenced orphan cleanup deletes R2 key, while cross-tenant / invalid prefix fail
      const orphanKey = `tenants/${tenant.id}/receipts/2026/12/orphan.webp`;
      const orphanRes = await cleanupOrphanedTuitionReceiptKey(db, {
        tenantId: tenant.id,
        userId: student1.id,
        invoiceId: invId,
        receiptImageKey: orphanKey,
      });
      expect(orphanRes).toEqual({ deleted: true });
      expect(deleteSpy).toHaveBeenCalledWith(tenant.id, orphanKey);

      await expect(
        cleanupOrphanedTuitionReceiptKey(db, {
          tenantId: tenant.id,
          userId: student1.id,
          invoiceId: invId,
          receiptImageKey: `tenants/${otherTenant.id}/receipts/2026/12/x.webp`,
        })
      ).rejects.toThrow(TuitionAccessError);

      await expect(
        cleanupOrphanedTuitionReceiptKey(db, {
          tenantId: tenant.id,
          userId: student1.id,
          invoiceId: invId,
          receiptImageKey: `tenants/${tenant.id}/exams/2026/12/x.pdf`,
        })
      ).rejects.toThrow(TuitionValidationError);
      void course;
    } finally {
      deleteSpy.mockRestore();
    }
  });

  it("validates dueDate >= periodMonth-01, updates BillingCycle & syncs untouched UNPAID invoices, and safely deletes UNPAID-only cycles without orphans", async () => {
    const tenant = await createTenant("cycle-crud");
    const otherTenant = await createTenant("cycle-crud-other");
    const { defaultClassGroup } = await createCourse(db, {
      tenantId: tenant.id,
      title: "Toán 12 Cycle CRUD",
      isPublished: true,
    });

    await updateClassGroup(db, {
      tenantId: tenant.id,
      classGroupId: defaultClassGroup.id,
      billingMode: BillingMode.MONTHLY,
      tuitionAmount: 600_000,
      bankRoutingMode: BankRoutingMode.ROTATE_BY_CAP,
    });

    const bank = await createBankAccount(db, {
      tenantId: tenant.id,
      bankBin: "970422",
      bankShortName: "MB",
      accountNumber: "7766554433",
      accountHolder: "CO MAI CYCLE",
    });

    const s1 = await createStudent(tenant.id, "HS Cycle 1");
    const s2 = await createStudent(tenant.id, "HS Cycle 2");
    await db.enrollment.createMany({
      data: [
        { userId: s1.id, classGroupId: defaultClassGroup.id, status: EnrollmentStatus.ACTIVE },
        { userId: s2.id, classGroupId: defaultClassGroup.id, status: EnrollmentStatus.ACTIVE },
      ],
    });

    // Rejects dueDate before periodMonth-01
    await expect(
      createBillingCycleAndInvoices(db, {
        tenantId: tenant.id,
        classGroupId: defaultClassGroup.id,
        title: "Học phí Tháng 12/2026",
        amount: 600_000,
        dueDate: new Date("2025-01-01T23:59:59+07:00"),
        graceDays: 5,
        periodMonth: "2026-12",
      })
    ).rejects.toMatchObject({ code: "INVALID_DUE_DATE", status: 400 });

    const created = await createBillingCycleAndInvoices(db, {
      tenantId: tenant.id,
      classGroupId: defaultClassGroup.id,
      title: "Học phí Tháng 12/2026",
      amount: 600_000,
      dueDate: new Date("2026-12-15T23:59:59+07:00"),
      graceDays: 5,
      periodMonth: "2026-12",
    });

    const inv1 = created.invoices.find((i) => i.userId === s1.id)!;
    const inv2 = created.invoices.find((i) => i.userId === s2.id)!;

    // Pin QR on inv1 (still UNPAID untouched), adjust inv2 (adjusted note -> should NOT sync amount)
    await db.tuitionInvoice.update({
      where: { id: inv1.id },
      data: { bankAccountId: bank.id, qrPinnedAt: new Date() },
    });
    await adjustTuitionInvoice(db, {
      tenantId: tenant.id,
      invoiceId: inv2.id,
      amount: 450_000,
      adjustmentNote: "Giảm học phí riêng",
    });

    // Update cycle amount -> inv1 updates to 700_000 & clears stale QR pin; inv2 keeps 450_000
    const updatedCycle = await updateBillingCycle(db, {
      tenantId: tenant.id,
      classGroupId: defaultClassGroup.id,
      billingCycleId: created.billingCycle.id,
      title: "Học phí Tháng 12 (Điều chỉnh)",
      amount: 700_000,
      dueDate: new Date("2026-12-20T23:59:59+07:00"),
      graceDays: 7,
    });
    expect(updatedCycle.title).toBe("Học phí Tháng 12 (Điều chỉnh)");
    expect(updatedCycle.amount).toBe(700_000);
    expect(updatedCycle.graceDays).toBe(7);

    const inv1After = await db.tuitionInvoice.findUniqueOrThrow({ where: { id: inv1.id } });
    const inv2After = await db.tuitionInvoice.findUniqueOrThrow({ where: { id: inv2.id } });
    expect(inv1After.amount).toBe(700_000);
    expect(inv1After.bankAccountId).toBeNull();
    expect(inv1After.qrPinnedAt).toBeNull();
    expect(inv2After.amount).toBe(450_000);

    // Cross-tenant update/delete fails with 404
    await expect(
      updateBillingCycle(db, {
        tenantId: otherTenant.id,
        classGroupId: defaultClassGroup.id,
        billingCycleId: created.billingCycle.id,
        title: "Hack",
      })
    ).rejects.toThrow(TuitionNotFoundError);

    await expect(
      deleteBillingCycle(db, {
        tenantId: otherTenant.id,
        classGroupId: defaultClassGroup.id,
        billingCycleId: created.billingCycle.id,
      })
    ).rejects.toThrow(TuitionNotFoundError);

    // Deleting a cycle that has a settled/submitted invoice is blocked with 409
    await settleTuitionInvoiceManually(db, {
      tenantId: tenant.id,
      invoiceId: inv2.id,
      status: InvoiceStatus.PAID_OFFLINE,
    });

    await expect(
      deleteBillingCycle(db, {
        tenantId: tenant.id,
        classGroupId: defaultClassGroup.id,
        billingCycleId: created.billingCycle.id,
      })
    ).rejects.toMatchObject({ code: "BILLING_CYCLE_IN_USE", status: 409 });

    // A cycle with ONLY untouched UNPAID invoices deletes cleanly AND deletes its UNPAID invoices (no orphan billingCycleId: null)
    const cleanCycle = await createBillingCycleAndInvoices(db, {
      tenantId: tenant.id,
      classGroupId: defaultClassGroup.id,
      title: "Học phí Tháng 01/2027",
      amount: 650_000,
      dueDate: new Date("2027-01-10T23:59:59+07:00"),
      graceDays: 5,
      periodMonth: "2027-01",
    });
    expect(cleanCycle.createdInvoiceCount).toBe(2);

    const delRes = await deleteBillingCycle(db, {
      tenantId: tenant.id,
      classGroupId: defaultClassGroup.id,
      billingCycleId: cleanCycle.billingCycle.id,
    });
    expect(delRes.deleted).toBe(true);

    const remainingCleanInvoices = await db.tuitionInvoice.findMany({
      where: {
        id: { in: cleanCycle.invoices.map((i) => i.id) },
      },
    });
    expect(remainingCleanInvoices).toHaveLength(0);
  });

  it("never orphans a TuitionInvoice with billingCycleId: null under concurrent deleteBillingCycle vs submitTuitionReceipt or ensureStudentTuitionInvoices", async () => {
    const tenant = await createTenant("cycle-race");
    const student = await createStudent(tenant.id, "HS Race");
    const student2 = await createStudent(tenant.id, "HS Race 2");

    const { defaultClassGroup: cls } = await createCourse(db, {
      tenantId: tenant.id,
      title: "Toán Race",
      isPublished: true,
    });
    await updateClassGroup(db, {
      tenantId: tenant.id,
      classGroupId: cls.id,
      billingMode: BillingMode.MONTHLY,
      tuitionAmount: 500_000,
      bankRoutingMode: BankRoutingMode.ROTATE_BY_CAP,
    });
    await db.enrollment.create({
      data: {
        userId: student.id,
        classGroupId: cls.id,
        status: EnrollmentStatus.ACTIVE,
      },
    });

    const { billingCycle: cycle, invoices } = await createBillingCycleAndInvoices(
      db,
      {
        tenantId: tenant.id,
        classGroupId: cls.id,
        title: "Học phí Race 12/2026",
        amount: 500_000,
        dueDate: new Date("2026-12-20T23:59:59+07:00"),
        graceDays: 5,
        periodMonth: "2026-12",
      }
    );
    const invoice = invoices[0]!;

    const [deleteRes, submitRes] = await Promise.allSettled([
      deleteBillingCycle(db, {
        tenantId: tenant.id,
        classGroupId: cls.id,
        billingCycleId: cycle.id,
      }),
      submitTuitionReceipt(db, {
        tenantId: tenant.id,
        userId: student.id,
        invoiceId: invoice.id,
        receiptImageKey: `tenants/${tenant.id}/receipts/2026/12/race.jpg`,
      }),
    ]);

    const orphanCount = await db.tuitionInvoice.count({
      where: {
        tenantId: tenant.id,
        classGroupId: cls.id,
        billingCycleId: null,
      },
    });
    expect(orphanCount).toBe(0);
    expect(
      deleteRes.status === "fulfilled" && submitRes.status === "fulfilled"
    ).toBe(false);

    // Also verify concurrent deleteBillingCycle vs ensureStudentTuitionInvoices for a newly active student
    await db.enrollment.create({
      data: {
        userId: student2.id,
        classGroupId: cls.id,
        status: EnrollmentStatus.ACTIVE,
        joinedAt: new Date("2026-12-01T00:00:00.000Z"),
      },
    });
    const cycle2 = await createBillingCycleAndInvoices(db, {
      tenantId: tenant.id,
      classGroupId: cls.id,
      title: "Học phí Race 01/2027",
      amount: 500_000,
      dueDate: new Date("2027-01-20T23:59:59+07:00"),
      graceDays: 5,
      periodMonth: "2027-01",
    });

    await Promise.allSettled([
      deleteBillingCycle(db, {
        tenantId: tenant.id,
        classGroupId: cls.id,
        billingCycleId: cycle2.billingCycle.id,
      }),
      ensureStudentTuitionInvoices(db, {
        tenantId: tenant.id,
        userId: student2.id,
      }),
    ]);

    const orphanCountAfterEnsure = await db.tuitionInvoice.count({
      where: {
        tenantId: tenant.id,
        classGroupId: cls.id,
        billingCycleId: null,
      },
    });
    expect(orphanCountAfterEnsure).toBe(0);
  });

  it("excludes WAIVED invoices from totalAmountExpected and totalAmountConfirmed in listTeacherTuitionInvoices summary", async () => {
    const tenant = await createTenant("waived-summary");
    const sPaid = await createStudent(tenant.id, "HS Đã Đóng");
    const sWaived = await createStudent(tenant.id, "HS Miễn Học Phí");
    const sUnpaid = await createStudent(tenant.id, "HS Chưa Đóng");

    const { defaultClassGroup } = await createCourse(db, {
      tenantId: tenant.id,
      title: "Toán 10 Waived",
      isPublished: true,
    });
    await updateClassGroup(db, {
      tenantId: tenant.id,
      classGroupId: defaultClassGroup.id,
      billingMode: BillingMode.ONE_TIME,
      tuitionAmount: 1_000_000,
      bankRoutingMode: BankRoutingMode.ROTATE_BY_CAP,
    });
    await db.enrollment.createMany({
      data: [
        { userId: sPaid.id, classGroupId: defaultClassGroup.id, status: EnrollmentStatus.ACTIVE },
        { userId: sWaived.id, classGroupId: defaultClassGroup.id, status: EnrollmentStatus.ACTIVE },
        { userId: sUnpaid.id, classGroupId: defaultClassGroup.id, status: EnrollmentStatus.ACTIVE },
      ],
    });

    await Promise.all([
      ensureStudentTuitionInvoices(db, { tenantId: tenant.id, userId: sPaid.id }),
      ensureStudentTuitionInvoices(db, { tenantId: tenant.id, userId: sWaived.id }),
      ensureStudentTuitionInvoices(db, { tenantId: tenant.id, userId: sUnpaid.id }),
    ]);

    const [invPaid, invWaived] = await Promise.all([
      db.tuitionInvoice.findFirstOrThrow({
        where: { tenantId: tenant.id, userId: sPaid.id },
      }),
      db.tuitionInvoice.findFirstOrThrow({
        where: { tenantId: tenant.id, userId: sWaived.id },
      }),
    ]);

    await settleTuitionInvoiceManually(db, {
      tenantId: tenant.id,
      invoiceId: invPaid.id,
      status: InvoiceStatus.PAID_OFFLINE,
    });
    await settleTuitionInvoiceManually(db, {
      tenantId: tenant.id,
      invoiceId: invWaived.id,
      status: InvoiceStatus.WAIVED,
    });

    const listed = await listTeacherTuitionInvoices(db, {
      tenantId: tenant.id,
      classGroupId: defaultClassGroup.id,
    });

    expect(listed.summary.total).toBe(3);
    expect(listed.summary.approved).toBe(2);
    expect(listed.summary.unpaid).toBe(1);
    // Expected excludes WAIVED (1_000_000 paid + 1_000_000 unpaid = 2_000_000, NOT 3_000_000)
    expect(listed.summary.totalAmountExpected).toBe(2_000_000);
    expect(listed.summary.totalAmountConfirmed).toBe(1_000_000);
  });

  it("reconciles TuitionPaymentBatch state, R2 receipt cleanup, cycle updates/deletes, and single-invoice edits/rejects/reopens without orphan rows or R2 leaks", async () => {
    const deleteSpy = vi
      .spyOn(r2Module, "deleteObjectFromR2BestEffort")
      .mockResolvedValue(undefined);

    try {
      const tenant = await createTenant("batch-edge-integrity");
      const s1 = await createStudent(tenant.id, "HS Batch Edge 1");
      const s2 = await createStudent(tenant.id, "HS Batch Edge 2");

      const { defaultClassGroup } = await createCourse(db, {
        tenantId: tenant.id,
        title: "Toán 12 Batch Edge",
        isPublished: true,
      });
      await createBankAccount(db, {
        tenantId: tenant.id,
        bankBin: "970422",
        bankShortName: "MBBank",
        accountNumber: "0999888777",
        accountHolder: "CO MAI BATCH EDGE",
        priorityOrder: 1,
      });
      await updateClassGroup(db, {
        tenantId: tenant.id,
        classGroupId: defaultClassGroup.id,
        billingMode: BillingMode.MONTHLY,
        tuitionAmount: 600_000,
        bankRoutingMode: BankRoutingMode.ROTATE_BY_CAP,
      });
      await db.enrollment.createMany({
        data: [
          { userId: s1.id, classGroupId: defaultClassGroup.id, status: EnrollmentStatus.ACTIVE },
          { userId: s2.id, classGroupId: defaultClassGroup.id, status: EnrollmentStatus.ACTIVE },
        ],
      });

      const cOct = await createBillingCycleAndInvoices(db, {
        tenantId: tenant.id,
        classGroupId: defaultClassGroup.id,
        title: "Tháng 10/2026",
        amount: 600_000,
        dueDate: new Date("2026-10-10T16:59:59Z"),
        periodMonth: "2026-10",
      });
      const cNov = await createBillingCycleAndInvoices(db, {
        tenantId: tenant.id,
        classGroupId: defaultClassGroup.id,
        title: "Tháng 11/2026",
        amount: 600_000,
        dueDate: new Date("2026-11-10T16:59:59Z"),
        periodMonth: "2026-11",
      });
      const cDec = await createBillingCycleAndInvoices(db, {
        tenantId: tenant.id,
        classGroupId: defaultClassGroup.id,
        title: "Tháng 12/2026",
        amount: 600_000,
        dueDate: new Date("2026-12-10T16:59:59Z"),
        periodMonth: "2026-12",
      });

      const s1Oct = cOct.invoices.find((i) => i.userId === s1.id)!;
      const s1Nov = cNov.invoices.find((i) => i.userId === s1.id)!;
      const s1Dec = cDec.invoices.find((i) => i.userId === s1.id)!;

      // 1. Create UNPAID batch for Oct + Dec, then updateBillingCycle on Dec -> stale UNPAID batch MUST be cleaned up!
      const draftBatch = await createOrGetStudentPaymentBatchQr(db, {
        tenantId: tenant.id,
        userId: s1.id,
        invoiceIds: [s1Oct.id, s1Dec.id],
      });
      await updateBillingCycle(db, {
        tenantId: tenant.id,
        classGroupId: defaultClassGroup.id,
        billingCycleId: cDec.billingCycle.id,
        amount: 650_000,
      });
      const staleDraftAfterUpdate = await db.tuitionPaymentBatch.findUnique({
        where: { id: draftBatch.batch.id },
      });
      expect(staleDraftAfterUpdate).toBeNull();

      // 2. Create UNPAID batch for Nov + Dec, then deleteBillingCycle on Dec -> stale UNPAID batch MUST be cleaned up!
      const draftBatch2 = await createOrGetStudentPaymentBatchQr(db, {
        tenantId: tenant.id,
        userId: s1.id,
        invoiceIds: [s1Nov.id, s1Dec.id],
      });
      await deleteBillingCycle(db, {
        tenantId: tenant.id,
        classGroupId: defaultClassGroup.id,
        billingCycleId: cDec.billingCycle.id,
      });
      const staleDraftAfterDelete = await db.tuitionPaymentBatch.findUnique({
        where: { id: draftBatch2.batch.id },
      });
      expect(staleDraftAfterDelete).toBeNull();

      // 3. Partial payment recorded on s2's Nov invoice (paidAmount = 500k) -> lowering cycle amount to 400k must NOT corrupt s2's partial-paid invoice!
      const s2Nov = cNov.invoices.find((i) => i.userId === s2.id)!;
      await deferOrRecordPartialTuitionInvoice(db, {
        tenantId: tenant.id,
        invoiceId: s2Nov.id,
        isDeferred: false,
        paidAmount: 500_000,
      });
      await updateBillingCycle(db, {
        tenantId: tenant.id,
        classGroupId: defaultClassGroup.id,
        billingCycleId: cNov.billingCycle.id,
        amount: 400_000,
      });
      const s2NovAfter = await db.tuitionInvoice.findUniqueOrThrow({
        where: { id: s2Nov.id },
      });
      expect(s2NovAfter.amount).toBe(600_000);
      expect(s2NovAfter.paidAmount).toBe(500_000);

      // 4. Create batch for s1 Oct (600k) + s1 Nov (400k) = 1,000,000 -> submit receipt v1 -> reject -> resubmit receipt v2 MUST delete v1 from R2!
      const activeBatch = await createOrGetStudentPaymentBatchQr(db, {
        tenantId: tenant.id,
        userId: s1.id,
        invoiceIds: [s1Oct.id, s1Nov.id],
      });
      expect(activeBatch.batch.totalAmount).toBe(1_000_000);

      // Teacher view exposes pinned bankAccount on batch even before receipt submission
      const beforeSubmitList = await listTeacherTuitionInvoices(db, {
        tenantId: tenant.id,
        search: "Batch Edge 1",
      });
      expect(beforeSubmitList.invoices[0]?.paymentBatch?.bankAccount).not.toBeNull();

      const batchKey1 = `tenants/${tenant.id}/receipts/2026/12/batch-edge-v1.webp`;
      await submitStudentPaymentBatchReceipt(db, {
        tenantId: tenant.id,
        userId: s1.id,
        batchId: activeBatch.batch.id,
        receiptImageKey: batchKey1,
      });

      // cleanupOrphanedTuitionReceiptKey refuses to delete committed batch key
      const keepRes = await cleanupOrphanedTuitionReceiptKey(db, {
        tenantId: tenant.id,
        userId: s1.id,
        invoiceId: s1Oct.id,
        receiptImageKey: batchKey1,
      });
      expect(keepRes).toEqual({ deleted: false });

      // Teacher rejects BOTH invoices individually (one by one) -> batch status MUST reconcile to REJECTED so student can resubmit!
      await rejectTuitionInvoice(db, {
        tenantId: tenant.id,
        invoiceId: s1Oct.id,
        rejectReason: "Thiếu chữ ký",
      });
      await rejectTuitionInvoice(db, {
        tenantId: tenant.id,
        invoiceId: s1Nov.id,
        rejectReason: "Thiếu chữ ký",
      });
      const batchAfterIndivRejects = await db.tuitionPaymentBatch.findUniqueOrThrow({
        where: { id: activeBatch.batch.id },
      });
      expect(batchAfterIndivRejects.status).toBe(InvoiceStatus.REJECTED);

      // Student resubmits batchKey2 -> batchKey1 MUST be deleted from R2!
      const batchKey2 = `tenants/${tenant.id}/receipts/2026/12/batch-edge-v2.webp`;
      await submitStudentPaymentBatchReceipt(db, {
        tenantId: tenant.id,
        userId: s1.id,
        batchId: activeBatch.batch.id,
        receiptImageKey: batchKey2,
      });
      expect(deleteSpy).toHaveBeenCalledWith(tenant.id, batchKey1);

      // Teacher adjusts s1Oct while PENDING_REVIEW from 600k -> 500k -> batch.totalAmount syncs to 900k!
      await adjustTuitionInvoice(db, {
        tenantId: tenant.id,
        invoiceId: s1Oct.id,
        amount: 500_000,
      });
      const batchAfterAdjust = await db.tuitionPaymentBatch.findUniqueOrThrow({
        where: { id: activeBatch.batch.id },
      });
      expect(batchAfterAdjust.totalAmount).toBe(900_000);

      // Teacher approves batch -> succeeds once; second call rejects with 409 INVOICE_STATUS_CONFLICT!
      const firstApprove = await approveTuitionPaymentBatch(db, {
        tenantId: tenant.id,
        batchId: activeBatch.batch.id,
      });
      expect(firstApprove.approvedCount).toBe(2);

      await expect(
        approveTuitionPaymentBatch(db, {
          tenantId: tenant.id,
          batchId: activeBatch.batch.id,
        })
      ).rejects.toMatchObject({ code: "INVOICE_STATUS_CONFLICT", status: 409 });

      // Reopening 1 invoice from a settled batch detaches it cleanly without reverting the remaining settled invoice
      await reopenTuitionInvoice(db, {
        tenantId: tenant.id,
        invoiceId: s1Oct.id,
        reason: "Đối soát lại tháng 10",
      });
      const s1OctReopened = await db.tuitionInvoice.findUniqueOrThrow({
        where: { id: s1Oct.id },
      });
      expect(s1OctReopened.status).toBe(InvoiceStatus.REJECTED);
      expect(s1OctReopened.paymentBatchId).toBeNull();
    } finally {
      deleteSpy.mockRestore();
    }
  });

  it("serializes concurrent batch vs single-invoice mutations (ADJUST, PAID_OFFLINE/WAIVED, receipt upload, batch approve), auto-settles partial-paid invoices reduced <= paidAmount, reverses 0đ WAIVED -> UNPAID, and caps reopen reason <= 500 chars", async () => {
    const tenant = await createTenant("batch-concurrency-hardening");
    const student = await createStudent(tenant.id, "HS Race Batch");

    const { defaultClassGroup } = await createCourse(db, {
      tenantId: tenant.id,
      title: "Toán 12 Concurrency",
      isPublished: true,
    });
    const bank1 = await createBankAccount(db, {
      tenantId: tenant.id,
      bankBin: "970436",
      bankShortName: "VCB",
      accountNumber: "111222333",
      accountHolder: "CO MAI VCB",
      priorityOrder: 1,
    });
    const bank2 = await createBankAccount(db, {
      tenantId: tenant.id,
      bankBin: "970422",
      bankShortName: "MB",
      accountNumber: "444555666",
      accountHolder: "CO MAI MB",
      priorityOrder: 2,
    });
    await updateClassGroup(db, {
      tenantId: tenant.id,
      classGroupId: defaultClassGroup.id,
      billingMode: BillingMode.MONTHLY,
      tuitionAmount: 600_000,
      bankRoutingMode: BankRoutingMode.ROTATE_BY_CAP,
    });
    await db.enrollment.create({
      data: {
        userId: student.id,
        classGroupId: defaultClassGroup.id,
        status: EnrollmentStatus.ACTIVE,
      },
    });

    const c1 = await createBillingCycleAndInvoices(db, {
      tenantId: tenant.id,
      classGroupId: defaultClassGroup.id,
      title: "Tháng 09/2026",
      amount: 600_000,
      dueDate: new Date("2026-09-10T16:59:59Z"),
      periodMonth: "2026-09",
    });
    const c2 = await createBillingCycleAndInvoices(db, {
      tenantId: tenant.id,
      classGroupId: defaultClassGroup.id,
      title: "Tháng 10/2026",
      amount: 600_000,
      dueDate: new Date("2026-10-10T16:59:59Z"),
      periodMonth: "2026-10",
    });
    const c3 = await createBillingCycleAndInvoices(db, {
      tenantId: tenant.id,
      classGroupId: defaultClassGroup.id,
      title: "Tháng 11/2026",
      amount: 600_000,
      dueDate: new Date("2026-11-10T16:59:59Z"),
      periodMonth: "2026-11",
    });
    const inv1 = c1.invoices[0]!;
    const inv2 = c2.invoices[0]!;
    const inv3 = c3.invoices[0]!;

    // 1. Partial-paid deferred invoice (600k, paid 400k -> remaining 200k) reduced via ADJUST to 400k (or 350k)
    // MUST auto-settle to PAID_OFFLINE with remainingAmount = 0, clear isDeferred, unlock paywall, and NOT stay in DEBT!
    await deferOrRecordPartialTuitionInvoice(db, {
      tenantId: tenant.id,
      invoiceId: inv3.id,
      isDeferred: true,
      debtDueDate: new Date("2026-11-25T16:59:59Z"),
      paidAmount: 400_000,
    });
    const settledByAdjust = await adjustTuitionInvoice(db, {
      tenantId: tenant.id,
      invoiceId: inv3.id,
      amount: 350_000,
      adjustmentNote: "Nghỉ phép nửa tháng, tiền đóng trước đã đủ",
    });
    expect(settledByAdjust.status).toBe(InvoiceStatus.PAID_OFFLINE);
    expect(settledByAdjust.paidAmount).toBe(350_000);
    expect(settledByAdjust.remainingAmount).toBe(0);
    expect(settledByAdjust.isDeferred).toBe(false);
    expect(settledByAdjust.debtDueDate).toBeNull();

    const debtAfterAutoSettle = await listTeacherTuitionInvoices(db, {
      tenantId: tenant.id,
      status: "DEBT",
      billingCycleId: c3.billingCycle.id,
    });
    expect(debtAfterAutoSettle.invoices).toHaveLength(0);

    // 2. Adjusting an invoice to 0đ (WAIVED) then raising it back to 500,000đ MUST transition back to UNPAID!
    await reopenTuitionInvoice(db, {
      tenantId: tenant.id,
      invoiceId: inv3.id,
      reason: "Kiểm tra miễn rồi thu lại",
    });
    await deferOrRecordPartialTuitionInvoice(db, {
      tenantId: tenant.id,
      invoiceId: inv3.id,
      isDeferred: true,
      debtDueDate: new Date("2026-12-01T16:59:59Z"),
      paidAmount: 0,
    });
    const waivedZero = await adjustTuitionInvoice(db, {
      tenantId: tenant.id,
      invoiceId: inv3.id,
      amount: 0,
    });
    expect(waivedZero.status).toBe(InvoiceStatus.WAIVED);
    expect(waivedZero.isDeferred).toBe(false);
    expect(waivedZero.debtDueDate).toBeNull();

    const unwaived = await adjustTuitionInvoice(db, {
      tenantId: tenant.id,
      invoiceId: inv3.id,
      amount: 500_000,
    });
    expect(unwaived.status).toBe(InvoiceStatus.UNPAID);
    expect(unwaived.amount).toBe(500_000);
    expect(unwaived.paidAmount).toBe(0);
    expect(unwaived.remainingAmount).toBe(500_000);
    expect(unwaived.approvedAt).toBeNull();

    // 3. Reopen reason with 490 chars must reject cleanly with 400 (not write >500-char rejectReason)
    await settleTuitionInvoiceManually(db, {
      tenantId: tenant.id,
      invoiceId: inv3.id,
      status: InvoiceStatus.PAID_OFFLINE,
    });
    await expect(
      reopenTuitionInvoice(db, {
        tenantId: tenant.id,
        invoiceId: inv3.id,
        reason: "r".repeat(490),
      })
    ).rejects.toMatchObject({ code: "REOPEN_REASON_REQUIRED", status: 400 });

    // Double manual settlement on an already settled invoice rejects with 409 INVOICE_STATUS_CONFLICT
    await expect(
      settleTuitionInvoiceManually(db, {
        tenantId: tenant.id,
        invoiceId: inv3.id,
        status: InvoiceStatus.WAIVED,
      })
    ).rejects.toMatchObject({ code: "INVOICE_STATUS_CONFLICT", status: 409 });

    // 4. Concurrent submitStudentPaymentBatchReceipt with DIFFERENT R2 keys -> exactly 1 succeeds, 1 rejects with 400/409, batch & invoices carry identical receiptImageKey!
    await db.tuitionInvoice.update({
      where: { id: inv1.id },
      data: { bankAccountId: bank1.id, qrPinnedAt: new Date() },
    });
    const batchQr = await createOrGetStudentPaymentBatchQr(db, {
      tenantId: tenant.id,
      userId: student.id,
      invoiceIds: [inv1.id, inv2.id],
    });
    // Force batch onto bank2 to also verify approveTuitionPaymentBatch syncs bank2 over stale bank1 on inv1
    await db.tuitionPaymentBatch.update({
      where: { id: batchQr.batch.id },
      data: { bankAccountId: bank2.id },
    });

    const keyA = `tenants/${tenant.id}/receipts/2026/12/race-batch-key-a.webp`;
    const keyB = `tenants/${tenant.id}/receipts/2026/12/race-batch-key-b.webp`;
    const uploadRace = await Promise.allSettled([
      submitStudentPaymentBatchReceipt(db, {
        tenantId: tenant.id,
        userId: student.id,
        batchId: batchQr.batch.id,
        receiptImageKey: keyA,
      }),
      submitStudentPaymentBatchReceipt(db, {
        tenantId: tenant.id,
        userId: student.id,
        batchId: batchQr.batch.id,
        receiptImageKey: keyB,
      }),
    ]);
    expect(uploadRace.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(uploadRace.filter((r) => r.status === "rejected")).toHaveLength(1);

    const batchAfterUploadRace = await db.tuitionPaymentBatch.findUniqueOrThrow({
      where: { id: batchQr.batch.id },
      include: { invoices: true },
    });
    expect(batchAfterUploadRace.status).toBe(InvoiceStatus.PENDING_REVIEW);
    for (const member of batchAfterUploadRace.invoices) {
      expect(member.receiptImageKey).toBe(batchAfterUploadRace.receiptImageKey);
    }

    // 5. Concurrent adjustTuitionInvoice (lowering inv1 from 600k -> 400k) vs approveTuitionPaymentBatch:
    // MUST NEVER crash with PostgreSQL 23514 paidAmount > amount check violation, and approved inv1 MUST have paidAmount === amount === 400k (or 600k -> 400k synced) and bankAccountId === bank2.id!
    const [adjustRaceRes, approveRaceRes] = await Promise.all([
      adjustTuitionInvoice(db, {
        tenantId: tenant.id,
        invoiceId: inv1.id,
        amount: 400_000,
      }),
      approveTuitionPaymentBatch(db, {
        tenantId: tenant.id,
        batchId: batchQr.batch.id,
      }),
    ]);
    expect(adjustRaceRes.amount).toBe(400_000);
    expect(approveRaceRes.approvedCount).toBe(2);

    const [inv1Final, inv2Final, batchFinal] = await Promise.all([
      db.tuitionInvoice.findUniqueOrThrow({ where: { id: inv1.id } }),
      db.tuitionInvoice.findUniqueOrThrow({ where: { id: inv2.id } }),
      db.tuitionPaymentBatch.findUniqueOrThrow({ where: { id: batchQr.batch.id } }),
    ]);
    expect(inv1Final.status).toBe(InvoiceStatus.APPROVED);
    expect(inv1Final.amount).toBe(400_000);
    expect(inv1Final.paidAmount).toBe(400_000);
    expect(inv1Final.bankAccountId).toBe(bank2.id);
    expect(inv2Final.status).toBe(InvoiceStatus.APPROVED);
    expect(inv2Final.paidAmount).toBe(600_000);
    expect(inv2Final.bankAccountId).toBe(bank2.id);
    expect(batchFinal.status).toBe(InvoiceStatus.APPROVED);
    expect(batchFinal.totalAmount).toBe(1_000_000);
  });
});
