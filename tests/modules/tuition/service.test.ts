import { afterEach, beforeEach, describe, expect, it } from "vitest";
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
  createBillingCycleAndInvoices,
  deriveTuitionStatusBreakdown,
  ensureStudentTuitionInvoices,
  getStudentInvoiceQr,
  grantManualAccessUntil,
  listBillingCycles,
  listStudentTuitionInvoices,
  listTeacherTuitionInvoices,
  rejectTuitionInvoice,
  reopenTuitionInvoice,
  settleTuitionInvoiceManually,
  submitTuitionReceipt,
} from "@/modules/tuition/service";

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

    // Invalid amount or empty note rejected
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
        adjustmentNote: " ",
      })
    ).rejects.toThrow(TuitionValidationError);

    // Valid adjustment updates amount & note and resets QR pin
    const adjusted = await adjustTuitionInvoice(db, {
      tenantId: tenant.id,
      invoiceId: inv.id,
      amount: 750_000,
      adjustmentNote: "Nghỉ 2 buổi có phép",
    });
    expect(adjusted.amount).toBe(750_000);
    expect(adjusted.adjustmentNote).toBe("Nghỉ 2 buổi có phép");
    expect(adjusted.qrPinnedAt).toBeNull();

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

    // Settled invoice cannot be adjusted without reopening first
    await settleTuitionInvoiceManually(db, {
      tenantId: tenant.id,
      invoiceId: inv.id,
      status: InvoiceStatus.PAID_OFFLINE,
    });
    await expect(
      adjustTuitionInvoice(db, {
        tenantId: tenant.id,
        invoiceId: inv.id,
        amount: 600_000,
        adjustmentNote: "Thử sửa sau khi duyệt",
      })
    ).rejects.toThrow(TuitionValidationError);
  });
});
