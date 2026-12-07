import { BillingMode, InvoiceStatus } from "@prisma/client";
import { getVnPeriodMonth, type TuitionDbClient } from "./bank-routing";
import { TuitionNotFoundError, TuitionValidationError } from "./domain-errors";

const MS_PER_DAY = 86_400_000;
const TENANT_ID_PATTERN = /^[A-Za-z0-9_-]+$/;

export const SETTLED_INVOICE_STATUSES: ReadonlySet<InvoiceStatus> = new Set([
  InvoiceStatus.APPROVED,
  InvoiceStatus.PAID_OFFLINE,
  InvoiceStatus.WAIVED,
]);

export type PaywallReason =
  | "FREE_CLASS"
  | "MANUAL_ACCESS"
  | "SETTLED_ALL"
  | "WITHIN_GRACE"
  | "DEFERRED_DEBT"
  | "FIRST_PAYMENT_REQUIRED"
  | "ONE_TIME_UNPAID"
  | "MONTHLY_PAST_DUE";

export interface PaywallEvaluationResult {
  unlocked: boolean;
  reason: PaywallReason;
  overdueInvoiceId: string | null;
  graceEndsAt: Date | null;
}

export interface PaywallInvoiceSnapshot {
  id: string;
  status: InvoiceStatus;
  billingCycleId?: string | null;
  dueDate: Date | null;
  graceDays: number;
  isDeferred?: boolean;
  debtDueDate?: Date | null;
}

/**
 * Determine whether an unsettled invoice is currently covered by a teacher-granted
 * debt deferral (`isDeferred = true`, optionally bounded by `debtDueDate`).
 */
export function isInvoiceDeferredCurrently(
  inv: { isDeferred?: boolean; debtDueDate?: Date | null },
  now: Date = new Date()
): boolean {
  if (!inv.isDeferred) {
    return false;
  }
  if (!inv.debtDueDate) {
    return true;
  }
  return now.getTime() <= inv.debtDueDate.getTime();
}

/**
 * Pure paywall evaluator following Spec Section 5.4:
 * 1. FREE class -> always unlocked.
 * 2. manualAccessUntil >= now -> unlocked (teacher temporary exception).
 * 3. ONE_TIME -> unlocked once at least one invoice is APPROVED/PAID_OFFLINE/WAIVED.
 * 4. MONTHLY:
 *    - First cycle (settledCount === 0): NO graceDays; locked whenever an unsettled
 *      invoice exists or the class already has any billing cycle.
 *    - From 2nd cycle onward (settledCount >= 1): apply graceDays (default 5) after dueDate;
 *      soft-lock only after `now > dueDate + graceDays`.
 *    - Mid-term students who settle their cycle(s) have settledCount >= 1 and no overdue
 *      unsettled invoices, so all earlier chapters unlock automatically (except unlockLocked).
 */
export function evaluateClassPaywallFromRecords(input: {
  billingMode: BillingMode;
  manualAccessUntil: Date | null;
  hasAnyBillingCycles: boolean;
  invoices: ReadonlyArray<PaywallInvoiceSnapshot>;
  now?: Date;
}): PaywallEvaluationResult {
  const now = input.now ?? new Date();

  if (input.billingMode === BillingMode.FREE) {
    return {
      unlocked: true,
      reason: "FREE_CLASS",
      overdueInvoiceId: null,
      graceEndsAt: null,
    };
  }

  if (
    input.manualAccessUntil !== null &&
    now.getTime() <= input.manualAccessUntil.getTime()
  ) {
    return {
      unlocked: true,
      reason: "MANUAL_ACCESS",
      overdueInvoiceId: null,
      graceEndsAt: null,
    };
  }

  const settledInvoices = input.invoices.filter((inv) =>
    SETTLED_INVOICE_STATUSES.has(inv.status)
  );
  const unsettledInvoices = input.invoices.filter(
    (inv) => !SETTLED_INVOICE_STATUSES.has(inv.status)
  );

  if (input.billingMode === BillingMode.ONE_TIME) {
    const oneTimeInvoices = input.invoices.filter(
      (inv) => inv.billingCycleId === undefined || inv.billingCycleId === null
    );
    const settledOneTime = oneTimeInvoices.filter((inv) =>
      SETTLED_INVOICE_STATUSES.has(inv.status)
    );
    const unsettledOneTime = oneTimeInvoices.filter(
      (inv) => !SETTLED_INVOICE_STATUSES.has(inv.status)
    );

    if (settledOneTime.length > 0) {
      return {
        unlocked: true,
        reason: "SETTLED_ALL",
        overdueInvoiceId: null,
        graceEndsAt: null,
      };
    }

    if (
      unsettledOneTime.length > 0 &&
      unsettledOneTime.every((inv) => isInvoiceDeferredCurrently(inv, now))
    ) {
      let nearestDeferredDue: Date | null = null;
      for (const inv of unsettledOneTime) {
        if (
          inv.debtDueDate &&
          (nearestDeferredDue === null ||
            inv.debtDueDate.getTime() < nearestDeferredDue.getTime())
        ) {
          nearestDeferredDue = inv.debtDueDate;
        }
      }
      return {
        unlocked: true,
        reason: "DEFERRED_DEBT",
        overdueInvoiceId: null,
        graceEndsAt: nearestDeferredDue,
      };
    }

    const blockingOneTime =
      unsettledOneTime.find((inv) => !isInvoiceDeferredCurrently(inv, now)) ??
      unsettledOneTime[0];

    return {
      unlocked: false,
      reason: "ONE_TIME_UNPAID",
      overdueInvoiceId: blockingOneTime?.id ?? null,
      graceEndsAt: null,
    };
  }

  // MONTHLY mode
  const hasAnyActiveDeferral = unsettledInvoices.some((inv) =>
    isInvoiceDeferredCurrently(inv, now)
  );
  if (settledInvoices.length === 0 && !hasAnyActiveDeferral) {
    if (unsettledInvoices.length > 0) {
      return {
        unlocked: false,
        reason: "FIRST_PAYMENT_REQUIRED",
        overdueInvoiceId: unsettledInvoices[0]?.id ?? null,
        graceEndsAt: null,
      };
    }

    if (input.hasAnyBillingCycles) {
      return {
        unlocked: false,
        reason: "FIRST_PAYMENT_REQUIRED",
        overdueInvoiceId: null,
        graceEndsAt: null,
      };
    }

    return {
      unlocked: true,
      reason: "SETTLED_ALL",
      overdueInvoiceId: null,
      graceEndsAt: null,
    };
  }

  if (unsettledInvoices.length === 0) {
    return {
      unlocked: true,
      reason: "SETTLED_ALL",
      overdueInvoiceId: null,
      graceEndsAt: null,
    };
  }

  let earliestOverdue: { id: string; graceEndsAt: Date } | null = null;
  let nearestGraceEndsAt: Date | null = null;
  let hasActiveDeferredDebt = false;

  for (const inv of unsettledInvoices) {
    if (isInvoiceDeferredCurrently(inv, now)) {
      hasActiveDeferredDebt = true;
      if (
        inv.debtDueDate &&
        (nearestGraceEndsAt === null ||
          inv.debtDueDate.getTime() < nearestGraceEndsAt.getTime())
      ) {
        nearestGraceEndsAt = inv.debtDueDate;
      }
      continue;
    }

    if (inv.dueDate === null) {
      if (inv.isDeferred && inv.debtDueDate && now.getTime() > inv.debtDueDate.getTime()) {
        if (
          earliestOverdue === null ||
          inv.debtDueDate.getTime() < earliestOverdue.graceEndsAt.getTime()
        ) {
          earliestOverdue = { id: inv.id, graceEndsAt: inv.debtDueDate };
        }
      }
      continue;
    }

    const graceDays =
      Number.isInteger(inv.graceDays) && inv.graceDays >= 0 ? inv.graceDays : 5;
    const baseGraceEndsAt = new Date(
      inv.dueDate.getTime() + graceDays * MS_PER_DAY
    );
    const effectiveDeadline =
      inv.isDeferred &&
      inv.debtDueDate &&
      inv.debtDueDate.getTime() > baseGraceEndsAt.getTime()
        ? inv.debtDueDate
        : baseGraceEndsAt;

    if (now.getTime() > effectiveDeadline.getTime()) {
      if (
        earliestOverdue === null ||
        effectiveDeadline.getTime() < earliestOverdue.graceEndsAt.getTime()
      ) {
        earliestOverdue = { id: inv.id, graceEndsAt: effectiveDeadline };
      }
    } else if (
      nearestGraceEndsAt === null ||
      effectiveDeadline.getTime() < nearestGraceEndsAt.getTime()
    ) {
      nearestGraceEndsAt = effectiveDeadline;
    }
  }

  if (earliestOverdue !== null) {
    return {
      unlocked: false,
      reason: "MONTHLY_PAST_DUE",
      overdueInvoiceId: earliestOverdue.id,
      graceEndsAt: earliestOverdue.graceEndsAt,
    };
  }

  return {
    unlocked: true,
    reason: hasActiveDeferredDebt ? "DEFERRED_DEBT" : "WITHIN_GRACE",
    overdueInvoiceId: null,
    graceEndsAt: nearestGraceEndsAt,
  };
}

/**
 * Read-only DB wrapper evaluating paywall state for a student's enrollment in a ClassGroup.
 */
export async function getStudentClassPaywallState(
  database: TuitionDbClient,
  input: {
    tenantId: string;
    userId: string;
    classGroupId: string;
    now?: Date;
  }
): Promise<PaywallEvaluationResult> {
  const tenantId =
    typeof input.tenantId === "string" ? input.tenantId.trim() : "";
  if (!tenantId || !TENANT_ID_PATTERN.test(tenantId)) {
    throw new TuitionValidationError(
      "Không xác định được không gian giáo viên.",
      "INVALID_TENANT"
    );
  }

  const userId = typeof input.userId === "string" ? input.userId.trim() : "";
  const classGroupId =
    typeof input.classGroupId === "string" ? input.classGroupId.trim() : "";
  if (!userId || !classGroupId) {
    throw new TuitionNotFoundError(
      "Không tìm thấy thông tin ghi danh lớp học."
    );
  }

  const now = input.now ?? new Date();

  const [enrollment, invoices] = await Promise.all([
    database.enrollment.findFirst({
      where: {
        userId,
        classGroupId,
        user: { tenantId },
        classGroup: { tenantId },
      },
      select: {
        joinedAt: true,
        manualAccessUntil: true,
        classGroup: {
          select: {
            billingMode: true,
            billingCycles: {
              select: {
                periodMonth: true,
                createdAt: true,
                dueDate: true,
              },
            },
          },
        },
      },
    }),
    database.tuitionInvoice.findMany({
      where: {
        tenantId,
        userId,
        classGroupId,
      },
      orderBy: [{ createdAt: "asc" }],
      select: {
        id: true,
        status: true,
        billingCycleId: true,
        isDeferred: true,
        debtDueDate: true,
        billingCycle: {
          select: {
            dueDate: true,
            graceDays: true,
          },
        },
      },
    }),
  ]);

  if (!enrollment) {
    throw new TuitionNotFoundError(
      "Không tìm thấy thông tin ghi danh của học sinh trong lớp học này."
    );
  }

  if (enrollment.classGroup.billingMode === BillingMode.FREE) {
    return {
      unlocked: true,
      reason: "FREE_CLASS",
      overdueInvoiceId: null,
      graceEndsAt: null,
    };
  }

  const joinedVnPeriodMonth = getVnPeriodMonth(enrollment.joinedAt);
  const hasRelevantBillingCycles = enrollment.classGroup.billingCycles.some(
    (cycle) =>
      cycle.periodMonth >= joinedVnPeriodMonth ||
      cycle.createdAt.getTime() >= enrollment.joinedAt.getTime() ||
      cycle.dueDate.getTime() >= enrollment.joinedAt.getTime()
  );

  return evaluateClassPaywallFromRecords({
    billingMode: enrollment.classGroup.billingMode,
    manualAccessUntil: enrollment.manualAccessUntil,
    hasAnyBillingCycles: hasRelevantBillingCycles,
    invoices: invoices.map((inv) => ({
      id: inv.id,
      status: inv.status,
      billingCycleId: inv.billingCycleId,
      dueDate: inv.billingCycle?.dueDate ?? null,
      graceDays: inv.billingCycle?.graceDays ?? 5,
      isDeferred: inv.isDeferred,
      debtDueDate: inv.debtDueDate,
    })),
    now,
  });
}

export const evaluateStudentClassPaywall = getStudentClassPaywallState;
