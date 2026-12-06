import { InvoiceStatus } from "@prisma/client";
import { db } from "@/lib/db";
import { listTeacherCourses } from "@/modules/courses/service";
import { requireActiveTenantShell } from "@/modules/tenant/context";
import { listBankAccounts } from "@/modules/tuition/bank-routing";
import {
  listBillingCycles,
  listTeacherTuitionInvoices,
} from "@/modules/tuition/service";
import { TuitionAdminWorkspace } from "./_components/TuitionAdminWorkspace";
import type {
  AdminTuitionInvoiceDto,
  BankAccountDto,
  BillingCycleDto,
  TuitionClassOptionDto,
} from "./_components/types";

export const dynamic = "force-dynamic";

export default async function AdminTuitionPage() {
  const { tenant } = await requireActiveTenantShell("/admin/tuition");

  const [courses, banks, cycles, invoiceResult] = await Promise.all([
    listTeacherCourses(db, tenant.id),
    listBankAccounts(db, tenant.id),
    listBillingCycles(db, { tenantId: tenant.id }),
    listTeacherTuitionInvoices(db, {
      tenantId: tenant.id,
      status: InvoiceStatus.PENDING_REVIEW,
    }),
  ]);

  const initialClassGroups: TuitionClassOptionDto[] = courses.flatMap((course) =>
    course.classGroups.map((group) => ({
      id: group.id,
      name: group.name,
      courseId: course.id,
      courseTitle: course.title,
      billingMode: group.billingMode,
      tuitionAmount: group.tuitionAmount,
      bankRoutingMode: group.bankRoutingMode,
      fixedBankAccountId: group.fixedBankAccountId,
      activeCount: group.activeCount,
    }))
  );

  const initialBankAccounts: BankAccountDto[] = banks.map((bank) => ({
    id: bank.id,
    bankBin: bank.bankBin,
    bankShortName: bank.bankShortName,
    accountNumber: bank.accountNumber,
    accountHolder: bank.accountHolder,
    monthlyTargetCap: bank.monthlyTargetCap,
    priorityOrder: bank.priorityOrder,
    isActive: bank.isActive,
    approvedAmount: bank.approvedAmount,
    pendingAmount: bank.pendingAmount,
    activePinnedUnpaidAmount: bank.activePinnedUnpaidAmount,
    totalTrackedLoad: bank.totalTrackedLoad,
  }));

  const initialBillingCycles: BillingCycleDto[] = cycles.map((cycle) => ({
    id: cycle.id,
    classGroupId: cycle.classGroupId,
    classGroupName: cycle.classGroupName,
    courseTitle: cycle.courseTitle,
    title: cycle.title,
    amount: cycle.amount,
    dueDate: cycle.dueDate.toISOString(),
    graceDays: cycle.graceDays,
    periodMonth: cycle.periodMonth,
    createdAt: cycle.createdAt.toISOString(),
    stats: cycle.stats,
  }));

  const initialInvoices: AdminTuitionInvoiceDto[] = invoiceResult.invoices.map(
    (inv) => ({
      id: inv.id,
      transferCode: inv.transferCode,
      amount: inv.amount,
      paidAmount: inv.paidAmount,
      remainingAmount: inv.remainingAmount,
      status: inv.status,
      isDeferred: inv.isDeferred,
      debtDueDate: inv.debtDueDate ? inv.debtDueDate.toISOString() : null,
      debtNote: inv.debtNote,
      paymentBatchId: inv.paymentBatchId,
      paymentBatch: inv.paymentBatch,
      paymentStatus: inv.paymentStatus,
      reviewStatus: inv.reviewStatus,
      cardColor: inv.cardColor,
      receiptImageKey: inv.receiptImageKey,
      receiptImageUrl: inv.receiptImageUrl,
      rejectReason: inv.rejectReason,
      adjustmentNote: inv.adjustmentNote,
      qrPinnedAt: inv.qrPinnedAt ? inv.qrPinnedAt.toISOString() : null,
      approvedAt: inv.approvedAt ? inv.approvedAt.toISOString() : null,
      createdAt: inv.createdAt.toISOString(),
      updatedAt: inv.updatedAt.toISOString(),
      pinnedHistory: inv.pinnedHistory,
      student: inv.student,
      classGroup: inv.classGroup,
      billingCycle: inv.billingCycle
        ? {
            id: inv.billingCycle.id,
            title: inv.billingCycle.title,
            periodMonth: inv.billingCycle.periodMonth,
            dueDate: inv.billingCycle.dueDate.toISOString(),
            graceDays: inv.billingCycle.graceDays,
          }
        : null,
      bankAccount: inv.bankAccount,
    })
  );

  return (
    <TuitionAdminWorkspace
      initialClassGroups={initialClassGroups}
      initialBankAccounts={initialBankAccounts}
      initialBillingCycles={initialBillingCycles}
      initialInvoices={initialInvoices}
      initialSummary={invoiceResult.summary}
    />
  );
}
