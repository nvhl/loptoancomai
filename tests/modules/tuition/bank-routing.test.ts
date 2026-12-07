import { afterEach, describe, expect, it } from "vitest";
import {
  BankRoutingMode,
  BillingMode,
  InvoiceStatus,
  UserRole,
} from "@prisma/client";
import { db } from "@/lib/db";
import {
  TuitionNotFoundError,
  TuitionValidationError,
} from "@/modules/tuition/errors";
import {
  QR_PIN_TTL_MS,
  createBankAccount,
  deleteBankAccount,
  getMonthlyBankLoads,
  getVnCalendarMonthRange,
  listBankAccounts,
  pinBankAccountForBatch,
  pinBankAccountForInvoice,
  selectBankAccountForRotateByCap,
  updateBankAccount,
} from "@/modules/tuition/bank-routing";

describe("tuition/bank-routing (BankAccount CRUD, ROTATE_BY_CAP, 72h pinning, tenant isolation)", () => {
  const createdTenantIds: string[] = [];

  function uniqueSlug(prefix: string) {
    return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  }

  async function seedTenantWithClassAndStudents(options?: {
    bankRoutingMode?: BankRoutingMode;
    fixedBankAccountId?: string | null;
  }) {
    const slug = uniqueSlug("bank-routing");
    const tenant = await db.tenant.create({
      data: {
        slug,
        name: `Tenant ${slug}`,
        isActive: true,
      },
    });
    createdTenantIds.push(tenant.id);

    const course = await db.course.create({
      data: {
        tenantId: tenant.id,
        title: "Toán 12",
        slug: uniqueSlug("toan-12"),
        isPublished: true,
      },
    });

    const classGroup = await db.classGroup.create({
      data: {
        tenantId: tenant.id,
        courseId: course.id,
        name: "Toán 12 - Ca A",
        joinCode: uniqueSlug("T12").replace(/[^A-Z0-9]/gi, "").slice(0, 12).toUpperCase(),
        billingMode: BillingMode.MONTHLY,
        tuitionAmount: 600_000,
        bankRoutingMode: options?.bankRoutingMode ?? BankRoutingMode.ROTATE_BY_CAP,
        fixedBankAccountId: options?.fixedBankAccountId ?? null,
      },
    });

    const student1 = await db.user.create({
      data: {
        tenantId: tenant.id,
        role: UserRole.STUDENT,
        phone: `09${Math.floor(10_000_000 + Math.random() * 89_999_999)}`,
        fullName: "Nguyễn Văn An",
      },
    });

    const student2 = await db.user.create({
      data: {
        tenantId: tenant.id,
        role: UserRole.STUDENT,
        phone: `09${Math.floor(10_000_000 + Math.random() * 89_999_999)}`,
        fullName: "Trần Thị Bình",
      },
    });

    return { tenant, course, classGroup, student1, student2 };
  }

  afterEach(async () => {
    if (createdTenantIds.length > 0) {
      await db.tenant.deleteMany({
        where: { id: { in: createdTenantIds } },
      });
      createdTenantIds.length = 0;
    }
  });

  it("computes Vietnam (+07:00) calendar month boundaries accurately", () => {
    // 2026-12-01 00:30:00 +07:00 = 2026-11-30T17:30:00.000Z
    const vnStartOfDec = new Date("2026-11-30T17:30:00.000Z");
    const range = getVnCalendarMonthRange(vnStartOfDec);

    expect(range.start.toISOString()).toBe("2026-11-30T17:00:00.000Z");
    expect(range.end.toISOString()).toBe("2026-12-31T17:00:00.000Z");
  });

  it("supports BankAccount CRUD scoped strictly by tenantId and validates inputs", async () => {
    const { tenant: tenantA } = await seedTenantWithClassAndStudents();
    const { tenant: tenantB } = await seedTenantWithClassAndStudents();

    const created = await createBankAccount(db, {
      tenantId: tenantA.id,
      bankBin: "970422",
      bankShortName: "MB",
      accountNumber: "0123456789",
      accountHolder: "NGUYEN THI MAI",
      monthlyTargetCap: 10_000_000,
      priorityOrder: 1,
    });

    expect(created.tenantId).toBe(tenantA.id);
    expect(created.bankBin).toBe("970422");
    expect(created.monthlyTargetCap).toBe(10_000_000);
    expect(created.isActive).toBe(true);

    // Invalid monthlyTargetCap or bankBin must throw TuitionValidationError
    await expect(
      createBankAccount(db, {
        tenantId: tenantA.id,
        bankBin: "97042",
        bankShortName: "MB",
        accountNumber: "0123456789",
        accountHolder: "NGUYEN THI MAI",
      })
    ).rejects.toThrow(TuitionValidationError);

    await expect(
      createBankAccount(db, {
        tenantId: tenantA.id,
        bankBin: "970422",
        bankShortName: "MB",
        accountNumber: "0123456789",
        accountHolder: "NGUYEN THI MAI",
        monthlyTargetCap: 0,
      })
    ).rejects.toThrow(TuitionValidationError);

    // Cross-tenant isolation (Review Focus #5)
    const listB = await listBankAccounts(db, tenantB.id);
    expect(listB).toHaveLength(0);

    await expect(
      updateBankAccount(db, {
        tenantId: tenantB.id,
        bankAccountId: created.id,
        accountHolder: "HACKED",
      })
    ).rejects.toThrow(TuitionNotFoundError);

    await expect(
      deleteBankAccount(db, {
        tenantId: tenantB.id,
        bankAccountId: created.id,
      })
    ).rejects.toThrow(TuitionNotFoundError);

    // Same-tenant update and delete succeed when unused
    const updated = await updateBankAccount(db, {
      tenantId: tenantA.id,
      bankAccountId: created.id,
      monthlyTargetCap: 15_000_000,
      isActive: false,
    });
    expect(updated.monthlyTargetCap).toBe(15_000_000);
    expect(updated.isActive).toBe(false);

    const deleted = await deleteBankAccount(db, {
      tenantId: tenantA.id,
      bankAccountId: created.id,
    });
    expect(deleted.deleted).toBe(true);
  });

  it("blocks deleting a BankAccount that is referenced by an invoice or classGroup", async () => {
    const { tenant, classGroup, student1 } = await seedTenantWithClassAndStudents();
    const bank = await createBankAccount(db, {
      tenantId: tenant.id,
      bankBin: "970436",
      bankShortName: "VCB",
      accountNumber: "1020304050",
      accountHolder: "CO MAI",
    });

    await db.tuitionInvoice.create({
      data: {
        tenantId: tenant.id,
        userId: student1.id,
        classGroupId: classGroup.id,
        transferCode: `HP ${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
        amount: 600_000,
        status: InvoiceStatus.UNPAID,
        bankAccountId: bank.id,
      },
    });

    await expect(
      deleteBankAccount(db, {
        tenantId: tenant.id,
        bankAccountId: bank.id,
      })
    ).rejects.toThrow(TuitionValidationError);
  });

  it("rotates concurrent ROTATE_BY_CAP QR pins via advisory lock, keeps <72h pins, and preserves pinnedHistoryJson after >72h (Review Focus #1)", async () => {
    const { tenant, classGroup, student1, student2 } =
      await seedTenantWithClassAndStudents({
        bankRoutingMode: BankRoutingMode.ROTATE_BY_CAP,
      });

    const bank1 = await createBankAccount(db, {
      tenantId: tenant.id,
      bankBin: "970422",
      bankShortName: "MB",
      accountNumber: "1111111111",
      accountHolder: "CO MAI TK 1",
      monthlyTargetCap: 1_000_000,
      priorityOrder: 1,
    });

    const bank2 = await createBankAccount(db, {
      tenantId: tenant.id,
      bankBin: "970436",
      bankShortName: "VCB",
      accountNumber: "2222222222",
      accountHolder: "CO MAI TK 2",
      monthlyTargetCap: 1_000_000,
      priorityOrder: 2,
    });

    const t0 = new Date("2026-12-05T08:00:00.000Z");

    const inv1 = await db.tuitionInvoice.create({
      data: {
        tenantId: tenant.id,
        userId: student1.id,
        classGroupId: classGroup.id,
        transferCode: `HP A1${Date.now().toString().slice(-4)}`,
        amount: 600_000,
        status: InvoiceStatus.UNPAID,
      },
    });

    const inv2 = await db.tuitionInvoice.create({
      data: {
        tenantId: tenant.id,
        userId: student2.id,
        classGroupId: classGroup.id,
        transferCode: `HP B2${Date.now().toString().slice(-4)}`,
        amount: 600_000,
        status: InvoiceStatus.UNPAID,
      },
    });

    // Concurrent pinning of two 600k invoices against 1M cap on Bank #1
    const [pin1, pin2] = await Promise.all([
      pinBankAccountForInvoice(db, {
        tenantId: tenant.id,
        invoiceId: inv1.id,
        now: t0,
      }),
      pinBankAccountForInvoice(db, {
        tenantId: tenant.id,
        invoiceId: inv2.id,
        now: t0,
      }),
    ]);

    const assignedIds = [pin1.bankAccount.id, pin2.bankAccount.id].sort();
    expect(assignedIds).toEqual([bank1.id, bank2.id].sort());

    // Identify whichever invoice got pinned to bank1
    const invOnBank1 = pin1.bankAccount.id === bank1.id ? inv1 : inv2;

    // Re-calling within < 72h keeps the exact same pinned bank account (idempotent)
    const tWithin72h = new Date(t0.getTime() + QR_PIN_TTL_MS - 60_000);
    const samePin = await pinBankAccountForInvoice(db, {
      tenantId: tenant.id,
      invoiceId: invOnBank1.id,
      now: tWithin72h,
    });
    expect(samePin.bankAccount.id).toBe(bank1.id);
    expect(samePin.pinnedHistory).toHaveLength(1);

    // Now fill bank1's cap with an APPROVED invoice in the same calendar month
    await db.tuitionInvoice.create({
      data: {
        tenantId: tenant.id,
        userId: student1.id,
        classGroupId: classGroup.id,
        transferCode: `HP C3${Date.now().toString().slice(-4)}`,
        amount: 1_000_000,
        status: InvoiceStatus.APPROVED,
        bankAccountId: bank1.id,
        approvedAt: new Date("2026-12-06T08:00:00.000Z"),
      },
    });

    // After 72h + 1 minute, re-pinning invOnBank1 rotates to bank2 and preserves both in pinnedHistoryJson
    const tAfter72h = new Date(t0.getTime() + QR_PIN_TTL_MS + 60_000);
    const rotatedPin = await pinBankAccountForInvoice(db, {
      tenantId: tenant.id,
      invoiceId: invOnBank1.id,
      now: tAfter72h,
    });

    expect(rotatedPin.bankAccount.id).toBe(bank2.id);
    expect(rotatedPin.pinnedHistory).toHaveLength(2);
    expect(rotatedPin.pinnedHistory[0]?.bankAccountId).toBe(bank1.id);
    expect(rotatedPin.pinnedHistory[1]?.bankAccountId).toBe(bank2.id);

    // Check monthly bank loads accurately reflect approved + active pinned
    const loads = await getMonthlyBankLoads(db, tenant.id, tAfter72h);
    expect(loads.get(bank1.id)?.approvedAmount).toBe(1_000_000);
    expect(loads.get(bank2.id)?.activePinnedUnpaidAmount).toBe(600_000);
  });

  it("distributes evenly by lowest load-to-cap ratio when all accounts exceed monthlyTargetCap", () => {
    const selected1 = selectBankAccountForRotateByCap(
      [
        { id: "b1", monthlyTargetCap: 1_000_000, priorityOrder: 1, currentLoad: 1_500_000 },
        { id: "b2", monthlyTargetCap: 1_000_000, priorityOrder: 2, currentLoad: 1_100_000 },
      ],
      600_000
    );
    expect(selected1).toBe("b2");

    const selected2 = selectBankAccountForRotateByCap(
      [
        { id: "b1", monthlyTargetCap: 2_000_000, priorityOrder: 1, currentLoad: 2_200_000 }, // ratio 1.1
        { id: "b2", monthlyTargetCap: 1_000_000, priorityOrder: 2, currentLoad: 1_300_000 }, // ratio 1.3
      ],
      600_000
    );
    expect(selected2).toBe("b1");
  });

  it("uses the configured fixedBankAccountId when class uses FIXED routing mode", async () => {
    const { tenant, classGroup, student1 } = await seedTenantWithClassAndStudents({
      bankRoutingMode: BankRoutingMode.FIXED,
    });

    const fixedBank = await createBankAccount(db, {
      tenantId: tenant.id,
      bankBin: "970407",
      bankShortName: "Techcombank",
      accountNumber: "9988776655",
      accountHolder: "CO MAI FIXED",
      priorityOrder: 2,
    });

    await db.classGroup.update({
      where: { id: classGroup.id },
      data: { fixedBankAccountId: fixedBank.id },
    });

    const inv = await db.tuitionInvoice.create({
      data: {
        tenantId: tenant.id,
        userId: student1.id,
        classGroupId: classGroup.id,
        transferCode: `HP F1${Date.now().toString().slice(-4)}`,
        amount: 500_000,
        status: InvoiceStatus.UNPAID,
      },
    });

    const pinned = await pinBankAccountForInvoice(db, {
      tenantId: tenant.id,
      invoiceId: inv.id,
    });

    expect(pinned.bankAccount.id).toBe(fixedBank.id);
    expect(pinned.pinnedHistory).toHaveLength(1);
    expect(pinned.pinnedHistory[0]?.accountNumber).toBe("9988776655");
  });

  it("blocks deactivating a BankAccount pinned by an active paid FIXED ClassGroup (409 BANK_ACCOUNT_IN_FIXED_USE) while allowing inactive/FREE/ROTATE_BY_CAP classes", async () => {
    const { tenant, classGroup } = await seedTenantWithClassAndStudents({
      bankRoutingMode: BankRoutingMode.FIXED,
    });

    const fixedBank = await createBankAccount(db, {
      tenantId: tenant.id,
      bankBin: "970422",
      bankShortName: "MB",
      accountNumber: "5544332211",
      accountHolder: "CO MAI FIXED GUARD",
    });

    await db.classGroup.update({
      where: { id: classGroup.id },
      data: {
        billingMode: BillingMode.MONTHLY,
        tuitionAmount: 600_000,
        bankRoutingMode: BankRoutingMode.FIXED,
        fixedBankAccountId: fixedBank.id,
        isActive: true,
      },
    });

    await expect(
      updateBankAccount(db, {
        tenantId: tenant.id,
        bankAccountId: fixedBank.id,
        isActive: false,
      })
    ).rejects.toMatchObject({
      code: "BANK_ACCOUNT_IN_FIXED_USE",
      status: 409,
    });

    // Updating non-isActive fields on a FIXED bank still succeeds
    const renamed = await updateBankAccount(db, {
      tenantId: tenant.id,
      bankAccountId: fixedBank.id,
      accountHolder: "CO MAI RENAMED",
    });
    expect(renamed.accountHolder).toBe("CO MAI RENAMED");

    // Once class switches to ROTATE_BY_CAP or FREE or becomes inactive, deactivation succeeds
    await db.classGroup.update({
      where: { id: classGroup.id },
      data: { bankRoutingMode: BankRoutingMode.ROTATE_BY_CAP },
    });

    const deactivated = await updateBankAccount(db, {
      tenantId: tenant.id,
      bankAccountId: fixedBank.id,
      isActive: false,
    });
    expect(deactivated.isActive).toBe(false);
  });

  it("tracks active <72h TuitionPaymentBatch pins in ROTATE_BY_CAP loads without double-counting, routes partial-paid invoices by remainingAmount, and blocks deleting batch-referenced BankAccount", async () => {
    const { tenant, classGroup, student1, student2 } =
      await seedTenantWithClassAndStudents({
        bankRoutingMode: BankRoutingMode.ROTATE_BY_CAP,
      });

    const bank1 = await createBankAccount(db, {
      tenantId: tenant.id,
      bankBin: "970436",
      bankShortName: "VCB",
      accountNumber: "111000111",
      accountHolder: "CO MAI BANK 1",
      monthlyTargetCap: 1_000_000,
      priorityOrder: 1,
    });
    const bank2 = await createBankAccount(db, {
      tenantId: tenant.id,
      bankBin: "970415",
      bankShortName: "VietinBank",
      accountNumber: "222000222",
      accountHolder: "CO MAI BANK 2",
      monthlyTargetCap: 2_000_000,
      priorityOrder: 2,
    });

    const now = new Date("2026-12-15T08:00:00.000Z");
    const inv1 = await db.tuitionInvoice.create({
      data: {
        tenantId: tenant.id,
        userId: student1.id,
        classGroupId: classGroup.id,
        transferCode: "HP BRBATCH01",
        amount: 500_000,
        status: InvoiceStatus.UNPAID,
      },
    });
    const inv2 = await db.tuitionInvoice.create({
      data: {
        tenantId: tenant.id,
        userId: student1.id,
        classGroupId: classGroup.id,
        transferCode: "HP BRBATCH02",
        amount: 500_000,
        status: InvoiceStatus.UNPAID,
      },
    });

    // Suppose inv1 was previously pinned individually on bank1, then bundled into a 1,000,000 batch
    await pinBankAccountForInvoice(db, {
      tenantId: tenant.id,
      invoiceId: inv1.id,
      now,
    });

    const batch = await db.tuitionPaymentBatch.create({
      data: {
        tenantId: tenant.id,
        userId: student1.id,
        transferCode: "HP GOP BRBATCH1",
        totalAmount: 1_000_000,
        status: InvoiceStatus.UNPAID,
      },
    });
    await db.tuitionInvoice.updateMany({
      where: { id: { in: [inv1.id, inv2.id] } },
      data: { paymentBatchId: batch.id },
    });

    const pinnedBatch = await pinBankAccountForBatch(db, {
      tenantId: tenant.id,
      batchId: batch.id,
      now,
    });
    expect(pinnedBatch.bankAccount.id).toBe(bank1.id);

    // Monthly load on bank1 MUST equal 1,000,000 (NOT 0 and NOT 1,500,000 double-counted!)
    const loadsAfterBatch = await getMonthlyBankLoads(db, tenant.id, now);
    expect(loadsAfterBatch.get(bank1.id)?.activePinnedUnpaidAmount).toBe(1_000_000);
    expect(loadsAfterBatch.get(bank1.id)?.totalTrackedLoad).toBe(1_000_000);

    // Cannot delete bank1 while referenced ONLY by TuitionPaymentBatch (even if inv1 is cleared)
    await db.tuitionInvoice.update({
      where: { id: inv1.id },
      data: { bankAccountId: null, qrPinnedAt: null },
    });
    await expect(
      deleteBankAccount(db, { tenantId: tenant.id, bankAccountId: bank1.id })
    ).rejects.toMatchObject({ code: "BANK_ACCOUNT_IN_USE", status: 409 });

    // Next student with a partial-paid invoice (amount 800k, paidAmount 500k -> remaining 300k):
    // bank1 is now full at 1,000,000 / 1,000,000, so it must rotate to bank2!
    const invPartial = await db.tuitionInvoice.create({
      data: {
        tenantId: tenant.id,
        userId: student2.id,
        classGroupId: classGroup.id,
        transferCode: "HP BRPARTIAL1",
        amount: 800_000,
        paidAmount: 500_000,
        status: InvoiceStatus.UNPAID,
      },
    });
    const pinnedPartial = await pinBankAccountForInvoice(db, {
      tenantId: tenant.id,
      invoiceId: invPartial.id,
      now,
    });
    expect(pinnedPartial.bankAccount.id).toBe(bank2.id);

    // Load on bank2 tracks remainingAmount (300,000), NOT full amount (800,000)
    const loadsAfterPartial = await getMonthlyBankLoads(db, tenant.id, now);
    expect(loadsAfterPartial.get(bank2.id)?.activePinnedUnpaidAmount).toBe(300_000);

    // If student1 abandons the UNPAID 1,000,000 batch and instead opens single-invoice QR for inv1 (500,000):
    // pinBankAccountForInvoice MUST detach/clean the stale UNPAID batch so bank1 is NOT blocked at 1,000,000/1,000,000!
    await db.tuitionInvoice.update({
      where: { id: inv1.id },
      data: { bankAccountId: null, qrPinnedAt: null },
    });
    const singlePinAfterAbandonedBatch = await pinBankAccountForInvoice(db, {
      tenantId: tenant.id,
      invoiceId: inv1.id,
      now,
    });
    expect(singlePinAfterAbandonedBatch.bankAccount.id).toBe(bank1.id);

    const staleBatchAfterSinglePin = await db.tuitionPaymentBatch.findUnique({
      where: { id: batch.id },
    });
    expect(staleBatchAfterSinglePin).toBeNull();

    const loadsAfterSwitchToSingle = await getMonthlyBankLoads(db, tenant.id, now);
    expect(loadsAfterSwitchToSingle.get(bank1.id)?.activePinnedUnpaidAmount).toBe(500_000);
  });
});
