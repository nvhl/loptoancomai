import { InvoiceStatus } from "@prisma/client";
import type {
  TuitionCardColor,
  TuitionPaymentBatchSummaryDto,
  TuitionPaymentStatus,
  TuitionReviewStatus,
} from "./service";

export interface GroupableTeacherInvoice {
  id: string;
  transferCode: string;
  amount: number;
  paidAmount: number;
  remainingAmount: number;
  status: InvoiceStatus;
  isDeferred: boolean;
  debtDueDate: string | Date | null;
  debtNote: string | null;
  paymentBatchId: string | null;
  paymentBatch: TuitionPaymentBatchSummaryDto | null;
  paymentStatus: TuitionPaymentStatus;
  reviewStatus: TuitionReviewStatus;
  cardColor: TuitionCardColor;
  receiptImageUrl: string | null;
  rejectReason: string | null;
  createdAt: string | Date;
  updatedAt: string | Date;
  student: {
    id: string;
    fullName: string;
    phone: string | null;
    schoolGrade: string | null;
  };
  classGroup: {
    id: string;
    name: string;
    courseId: string;
    courseTitle: string;
  };
  billingCycle: {
    id: string;
    title: string;
    periodMonth: string;
    dueDate: string | Date;
    graceDays: number;
  } | null;
  bankAccount: {
    id: string;
    bankBin: string;
    bankShortName: string;
    accountNumber: string;
    accountHolder: string;
  } | null;
}

export interface SingleInvoiceDisplayItem<T extends GroupableTeacherInvoice> {
  kind: "single";
  key: string;
  invoice: T;
}

export interface BatchInvoiceDisplayItem<T extends GroupableTeacherInvoice> {
  kind: "batch";
  key: string;
  batch: TuitionPaymentBatchSummaryDto;
  invoices: T[];
  primaryInvoice: T;
  monthCount: number;
  isPartialView: boolean;
  totalAmount: number;
  compactPeriodLabels: string[];
  compactPeriodsText: string;
  classNamesText: string;
  courseTitlesText: string;
  status: InvoiceStatus;
  cardColor: TuitionCardColor;
  paymentStatus: TuitionPaymentStatus;
  reviewStatus: TuitionReviewStatus;
  isFullySettled: boolean;
  hasDeferred: boolean;
  approvableInvoiceIds: string[];
  receiptImageUrl: string | null;
  rejectReason: string | null;
  bankAccount: T["bankAccount"];
  latestUpdatedAt: string | Date;
}

export type AdminTuitionDisplayItem<T extends GroupableTeacherInvoice> =
  | SingleInvoiceDisplayItem<T>
  | BatchInvoiceDisplayItem<T>;

export function isTuitionInvoiceApprovable(status: InvoiceStatus): boolean {
  return (
    status === InvoiceStatus.UNPAID ||
    status === InvoiceStatus.PENDING_REVIEW ||
    status === InvoiceStatus.REJECTED
  );
}

export function isTuitionInvoiceSettled(status: InvoiceStatus): boolean {
  return (
    status === InvoiceStatus.APPROVED ||
    status === InvoiceStatus.PAID_OFFLINE ||
    status === InvoiceStatus.WAIVED
  );
}

/**
 * Formats a billing period compactly for batch summaries, e.g. "2026-10" -> "T10/2026".
 */
export function formatCompactInvoicePeriod(
  invoice: Pick<GroupableTeacherInvoice, "billingCycle" | "classGroup">
): string {
  const period = invoice.billingCycle?.periodMonth?.trim();
  if (period) {
    const match = /^(\d{4})-(\d{2})$/.exec(period);
    if (match) {
      return `T${Number(match[2])}/${match[1]}`;
    }
    return period;
  }
  return invoice.billingCycle?.title ?? invoice.classGroup.name;
}

function toTimestamp(value: string | Date): number {
  if (value instanceof Date) return value.getTime();
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? 0 : parsed;
}

function compareBatchMembers(
  a: GroupableTeacherInvoice,
  b: GroupableTeacherInvoice
): number {
  const periodA = a.billingCycle?.periodMonth ?? "";
  const periodB = b.billingCycle?.periodMonth ?? "";
  if (periodA !== periodB) {
    if (!periodA) return 1;
    if (!periodB) return -1;
    return periodA.localeCompare(periodB);
  }
  const timeDiff = toTimestamp(a.createdAt) - toTimestamp(b.createdAt);
  if (timeDiff !== 0) return timeDiff;
  return a.id.localeCompare(b.id);
}

/**
 * Collapses invoices that belong to the same multi-month TuitionPaymentBatch
 * (when 2+ invoices of that batch are present in the filtered list) into one
 * unified display row/card so teachers see "Gộp nộp N tháng" + total amount
 * instead of N duplicated rows/cards.
 */
export function groupTeacherInvoicesForDisplay<
  T extends GroupableTeacherInvoice,
>(invoices: T[]): AdminTuitionDisplayItem<T>[] {
  const membersByBatchId = new Map<string, T[]>();

  for (const inv of invoices) {
    if (inv.paymentBatch && inv.paymentBatch.invoiceCount >= 2) {
      const list = membersByBatchId.get(inv.paymentBatch.id);
      if (list) {
        list.push(inv);
      } else {
        membersByBatchId.set(inv.paymentBatch.id, [inv]);
      }
    }
  }

  const emittedBatchIds = new Set<string>();
  const result: AdminTuitionDisplayItem<T>[] = [];

  for (const inv of invoices) {
    const batch = inv.paymentBatch;
    if (!batch || batch.invoiceCount < 2) {
      result.push({
        kind: "single",
        key: `single:${inv.id}`,
        invoice: inv,
      });
      continue;
    }

    const rawMembers = membersByBatchId.get(batch.id) ?? [];
    if (rawMembers.length < 2) {
      // Only 1 member matched the active filter (e.g. filtered to a single billing cycle)
      result.push({
        kind: "single",
        key: `single:${inv.id}`,
        invoice: inv,
      });
      continue;
    }

    if (emittedBatchIds.has(batch.id)) {
      continue;
    }
    emittedBatchIds.add(batch.id);

    const members = [...rawMembers].sort(compareBatchMembers);
    const primaryInvoice = members[0]!;
    const isPartialView = members.length < batch.invoiceCount;
    const isFullySettled = members.every((m) =>
      isTuitionInvoiceSettled(m.status)
    );
    const hasPending = members.some(
      (m) => m.status === InvoiceStatus.PENDING_REVIEW
    );
    const hasRejected = members.some(
      (m) => m.status === InvoiceStatus.REJECTED
    );

    let status: InvoiceStatus;
    let cardColor: TuitionCardColor;
    let paymentStatus: TuitionPaymentStatus;
    let reviewStatus: TuitionReviewStatus;

    if (hasPending) {
      status = InvoiceStatus.PENDING_REVIEW;
      cardColor = "YELLOW";
      paymentStatus = "UNPAID";
      reviewStatus = "PENDING_REVIEW";
    } else if (isFullySettled) {
      status = InvoiceStatus.APPROVED;
      cardColor = "GREEN";
      paymentStatus = "PAID";
      reviewStatus = "APPROVED";
    } else if (hasRejected) {
      status = InvoiceStatus.REJECTED;
      cardColor = "WHITE";
      paymentStatus = "UNPAID";
      reviewStatus = "REJECTED";
    } else {
      status = InvoiceStatus.UNPAID;
      cardColor = "WHITE";
      paymentStatus = "UNPAID";
      reviewStatus = "NOT_SUBMITTED";
    }

    const totalAmount = isPartialView
      ? members.reduce(
          (sum, m) =>
            sum +
            (isTuitionInvoiceSettled(m.status) ? m.amount : m.remainingAmount),
          0
        )
      : batch.totalAmount;

    const compactPeriodLabels = members.map((m) =>
      formatCompactInvoicePeriod(m)
    );
    const uniqueClassNames = Array.from(
      new Set(members.map((m) => m.classGroup.name))
    );
    const uniqueCourseTitles = Array.from(
      new Set(members.map((m) => m.classGroup.courseTitle))
    );

    const latestUpdatedAt = members.reduce<string | Date>(
      (latest, m) =>
        toTimestamp(m.updatedAt) > toTimestamp(latest) ? m.updatedAt : latest,
      primaryInvoice.updatedAt
    );

    result.push({
      kind: "batch",
      key: `batch:${batch.id}`,
      batch,
      invoices: members,
      primaryInvoice,
      monthCount: members.length,
      isPartialView,
      totalAmount,
      compactPeriodLabels,
      compactPeriodsText: compactPeriodLabels.join(" · "),
      classNamesText: uniqueClassNames.join(", "),
      courseTitlesText: uniqueCourseTitles.join(", "),
      status,
      cardColor,
      paymentStatus,
      reviewStatus,
      isFullySettled,
      hasDeferred: members.some(
        (m) => m.isDeferred && !isTuitionInvoiceSettled(m.status)
      ),
      approvableInvoiceIds: members
        .filter((m) => isTuitionInvoiceApprovable(m.status))
        .map((m) => m.id),
      receiptImageUrl:
        batch.receiptImageUrl ??
        members.find((m) => m.receiptImageUrl)?.receiptImageUrl ??
        null,
      rejectReason:
        batch.rejectReason ??
        members.find((m) => m.rejectReason)?.rejectReason ??
        null,
      bankAccount:
        batch.bankAccount ??
        members.find((m) => m.bankAccount)?.bankAccount ??
        null,
      latestUpdatedAt,
    });
  }

  return result;
}
