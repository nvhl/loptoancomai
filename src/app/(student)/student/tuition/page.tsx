import { db } from "@/lib/db";
import { requireActiveTenantShell } from "@/modules/tenant/context";
import { listStudentTuitionInvoices } from "@/modules/tuition/service";
import { StudentTuitionWorkspace } from "./_components/StudentTuitionWorkspace";
import type { StudentInvoiceDto } from "./_components/types";

export const dynamic = "force-dynamic";

export default async function StudentTuitionPage() {
  const { tenant, session } = await requireActiveTenantShell("/student/tuition");

  const { invoices } = await listStudentTuitionInvoices(db, {
    tenantId: tenant.id,
    userId: session.user.id,
  });

  const initialInvoices: StudentInvoiceDto[] = invoices.map((inv) => ({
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
  }));

  return <StudentTuitionWorkspace initialInvoices={initialInvoices} />;
}
