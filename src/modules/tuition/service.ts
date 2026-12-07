import {
  BankRoutingMode,
  BillingMode,
  EnrollmentStatus,
  InvoiceStatus,
  Prisma,
  type PrismaClient,
  UserRole,
} from "@prisma/client";
import {
  createPresignedDownloadUrlForTenant,
  deleteObjectFromR2BestEffort,
} from "@/modules/storage/r2";
import {
  type BankAccountRecord,
  type PinnedBankHistoryEntry,
  type TuitionDbClient,
  getVnPeriodMonth,
  normalizePinnedHistoryFromDb,
  pinBankAccountForBatch,
  pinBankAccountForInvoice,
} from "./bank-routing";
import {
  TuitionAccessError,
  TuitionNotFoundError,
  TuitionValidationError,
} from "./domain-errors";
import {
  type PaywallEvaluationResult,
  SETTLED_INVOICE_STATUSES,
  getStudentClassPaywallState,
} from "./paywall";
import {
  buildVietQrPayload,
  generateTransferCodeCandidate,
  renderVietQrDataUrl,
} from "./vietqr";

const TENANT_ID_PATTERN = /^[A-Za-z0-9_-]+$/;
const PERIOD_MONTH_REGEX = /^\d{4}-(0[1-9]|1[0-2])$/;
const CONTROL_OR_SPACE_REGEX = /[\u0000-\u001F\u007F\s]/;
const MAX_R2_KEY_BYTES = 1024;
const MAX_AMOUNT_VND = 2_000_000_000;
const MAX_GRACE_DAYS = 60;
const MAX_BULK_APPROVE_COUNT = 200;
const VN_UTC_OFFSET_MS = 7 * 60 * 60 * 1000;

export function getVnDateString(date: Date): string {
  const vn = new Date(date.getTime() + VN_UTC_OFFSET_MS);
  const y = vn.getUTCFullYear();
  const m = String(vn.getUTCMonth() + 1).padStart(2, "0");
  const d = String(vn.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function validateBillingDueDateForPeriod(
  dueDate: Date,
  periodMonth: string
): void {
  if (!(dueDate instanceof Date) || Number.isNaN(dueDate.getTime())) {
    throw new TuitionValidationError(
      "Hạn thanh toán không hợp lệ.",
      "INVALID_DUE_DATE"
    );
  }
  const dueDateVn = getVnDateString(dueDate);
  const periodStart = `${periodMonth}-01`;
  if (dueDateVn < periodStart) {
    throw new TuitionValidationError(
      `Hạn thanh toán (${dueDateVn}) không được trước ngày bắt đầu của kỳ ${periodMonth} (${periodStart}).`,
      "INVALID_DUE_DATE"
    );
  }
}

export type TuitionPaymentStatus = "UNPAID" | "PAID";
export type TuitionReviewStatus =
  | "NOT_SUBMITTED"
  | "PENDING_REVIEW"
  | "APPROVED"
  | "REJECTED";
export type TuitionCardColor = "WHITE" | "YELLOW" | "GREEN";

export interface TuitionStatusBreakdown {
  paymentStatus: TuitionPaymentStatus;
  reviewStatus: TuitionReviewStatus;
  cardColor: TuitionCardColor;
}

export interface BillingCycleSummaryDto {
  id: string;
  classGroupId: string;
  classGroupName: string;
  courseTitle: string;
  title: string;
  amount: number;
  dueDate: Date;
  graceDays: number;
  periodMonth: string;
  createdAt: Date;
  stats: {
    total: number;
    unpaid: number;
    pendingReview: number;
    approved: number;
    rejected: number;
  };
}

export interface TuitionPaymentBatchSummaryDto {
  id: string;
  transferCode: string;
  totalAmount: number;
  status: InvoiceStatus;
  invoiceCount: number;
  invoiceIds: string[];
  itemLabels: string[];
  receiptImageKey: string | null;
  receiptImageUrl: string | null;
  rejectReason: string | null;
  bankAccount?: {
    id: string;
    bankBin: string;
    bankShortName: string;
    accountNumber: string;
    accountHolder: string;
  } | null;
}

export interface TeacherTuitionInvoiceDto extends TuitionStatusBreakdown {
  id: string;
  tenantId: string;
  transferCode: string;
  amount: number;
  paidAmount: number;
  remainingAmount: number;
  status: InvoiceStatus;
  isDeferred: boolean;
  debtDueDate: Date | null;
  debtNote: string | null;
  paymentBatchId: string | null;
  paymentBatch: TuitionPaymentBatchSummaryDto | null;
  receiptImageKey: string | null;
  receiptImageUrl: string | null;
  rejectReason: string | null;
  adjustmentNote: string | null;
  qrPinnedAt: Date | null;
  approvedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  pinnedHistory: PinnedBankHistoryEntry[];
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
    billingMode: BillingMode;
    bankRoutingMode: BankRoutingMode;
  };
  billingCycle: {
    id: string;
    title: string;
    periodMonth: string;
    dueDate: Date;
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

export interface TeacherTuitionInvoiceSummary {
  total: number;
  unpaid: number;
  pendingReview: number;
  approved: number;
  rejected: number;
  debtCount: number;
  deferredCount: number;
  totalAmountExpected: number;
  totalAmountConfirmed: number;
  totalDebtAmount: number;
}

export interface StudentTuitionInvoiceDto extends TuitionStatusBreakdown {
  id: string;
  transferCode: string;
  amount: number;
  paidAmount: number;
  remainingAmount: number;
  status: InvoiceStatus;
  isDeferred: boolean;
  debtDueDate: Date | null;
  debtNote: string | null;
  paymentBatchId: string | null;
  paymentBatch: TuitionPaymentBatchSummaryDto | null;
  receiptImageKey: string | null;
  receiptImageUrl: string | null;
  rejectReason: string | null;
  adjustmentNote: string | null;
  qrPinnedAt: Date | null;
  approvedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  classGroup: {
    id: string;
    name: string;
    courseId: string;
    courseTitle: string;
    billingMode: BillingMode;
  };
  billingCycle: {
    id: string;
    title: string;
    periodMonth: string;
    dueDate: Date;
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

export interface StudentInvoiceQrResult {
  invoice: {
    id: string;
    transferCode: string;
    amount: number;
    paidAmount: number;
    remainingAmount: number;
    status: InvoiceStatus;
    classGroupName: string;
    courseTitle: string;
    billingCycleTitle: string | null;
    dueDate: Date | null;
  };
  bankAccount: BankAccountRecord;
  qrPinnedAt: Date;
  pinnedHistory: PinnedBankHistoryEntry[];
  vietQrPayload: string;
  qrDataUrl: string;
}

export interface StudentBatchQrResult {
  batch: {
    id: string;
    transferCode: string;
    totalAmount: number;
    status: InvoiceStatus;
    invoices: Array<{
      id: string;
      transferCode: string;
      amount: number;
      paidAmount: number;
      remainingAmount: number;
      title: string;
      classGroupName: string;
      courseTitle: string;
      periodMonth: string | null;
    }>;
  };
  bankAccount: BankAccountRecord;
  qrPinnedAt: Date;
  pinnedHistory: PinnedBankHistoryEntry[];
  vietQrPayload: string;
  qrDataUrl: string;
}

export function computeRemainingAmount(
  amount: number,
  paidAmount: number,
  status: InvoiceStatus
): number {
  if (SETTLED_INVOICE_STATUSES.has(status)) {
    return 0;
  }
  return Math.max(0, amount - Math.max(0, paidAmount));
}

/**
 * Derive explicit payment status, review status, and UI card color from DB InvoiceStatus.
 * Card color strictly follows reviewStatus:
 * - WHITE: NOT_SUBMITTED or REJECTED
 * - YELLOW: PENDING_REVIEW
 * - GREEN: APPROVED (includes APPROVED, PAID_OFFLINE, WAIVED)
 */
export function deriveTuitionStatusBreakdown(
  status: InvoiceStatus
): TuitionStatusBreakdown {
  switch (status) {
    case InvoiceStatus.UNPAID:
      return {
        paymentStatus: "UNPAID",
        reviewStatus: "NOT_SUBMITTED",
        cardColor: "WHITE",
      };
    case InvoiceStatus.PENDING_REVIEW:
      return {
        paymentStatus: "PAID",
        reviewStatus: "PENDING_REVIEW",
        cardColor: "YELLOW",
      };
    case InvoiceStatus.APPROVED:
    case InvoiceStatus.PAID_OFFLINE:
    case InvoiceStatus.WAIVED:
      return {
        paymentStatus: "PAID",
        reviewStatus: "APPROVED",
        cardColor: "GREEN",
      };
    case InvoiceStatus.REJECTED:
      return {
        paymentStatus: "UNPAID",
        reviewStatus: "REJECTED",
        cardColor: "WHITE",
      };
  }
}

function requireTenantId(rawTenantId: string): string {
  if (typeof rawTenantId !== "string" || !rawTenantId.trim()) {
    throw new TuitionValidationError(
      "Không xác định được không gian giáo viên.",
      "INVALID_TENANT"
    );
  }
  const trimmed = rawTenantId.trim();
  if (!TENANT_ID_PATTERN.test(trimmed)) {
    throw new TuitionValidationError(
      "Không xác định được không gian giáo viên.",
      "INVALID_TENANT"
    );
  }
  return trimmed;
}

function requireEntityId(rawId: string, notFoundMessage: string): string {
  if (typeof rawId !== "string" || !rawId.trim()) {
    throw new TuitionNotFoundError(notFoundMessage);
  }
  return rawId.trim();
}

/**
 * Validate a receipt image R2 key strictly belongs to `tenants/<tenantId>/receipts/`.
 */
export function validateReceiptR2Key(tenantId: string, rawKey: string): string {
  const validTenantId = requireTenantId(tenantId);

  if (
    typeof rawKey !== "string" ||
    rawKey.length === 0 ||
    rawKey !== rawKey.trim() ||
    CONTROL_OR_SPACE_REGEX.test(rawKey) ||
    rawKey.includes("\\") ||
    rawKey.includes("%") ||
    Buffer.byteLength(rawKey, "utf8") > MAX_R2_KEY_BYTES
  ) {
    throw new TuitionValidationError(
      "Khóa tệp ảnh minh chứng chuyển khoản không hợp lệ.",
      "INVALID_RECEIPT_R2_KEY"
    );
  }

  const segments = rawKey.split("/");
  if (segments.some((seg) => seg === "" || seg === "." || seg === "..")) {
    throw new TuitionValidationError(
      "Khóa tệp ảnh minh chứng chuyển khoản không hợp lệ.",
      "INVALID_RECEIPT_R2_KEY"
    );
  }

  if (
    rawKey.startsWith("tenants/") &&
    !rawKey.startsWith(`tenants/${validTenantId}/`)
  ) {
    throw new TuitionAccessError(
      "Không thể gắn ảnh minh chứng thuộc không gian giáo viên khác.",
      "CROSS_TENANT_R2_KEY"
    );
  }

  const expectedPrefix = `tenants/${validTenantId}/receipts/`;
  if (!rawKey.startsWith(expectedPrefix)) {
    throw new TuitionValidationError(
      "Khóa ảnh minh chứng phải nằm trong thư mục receipts của không gian hiện tại.",
      "INVALID_RECEIPT_R2_KEY"
    );
  }

  return rawKey;
}

async function verifyActiveStudent(
  database: TuitionDbClient,
  tenantId: string,
  rawUserId: string
): Promise<{ id: string }> {
  const userId = typeof rawUserId === "string" ? rawUserId.trim() : "";
  if (!userId) {
    throw new TuitionAccessError("Bạn không có quyền truy cập mục học phí.");
  }

  const student = await database.user.findFirst({
    where: {
      id: userId,
      tenantId,
      role: UserRole.STUDENT,
      isActive: true,
    },
    select: { id: true },
  });

  if (!student) {
    throw new TuitionAccessError(
      "Tài khoản học sinh không hợp lệ hoặc đang bị tạm khóa."
    );
  }

  return student;
}

async function generateUniqueTransferCode(
  tx: Prisma.TransactionClient
): Promise<string> {
  for (let attempt = 0; attempt < 16; attempt++) {
    const candidate = generateTransferCodeCandidate();
    const existing = await tx.tuitionInvoice.findUnique({
      where: { transferCode: candidate },
      select: { id: true },
    });
    if (!existing) {
      return candidate;
    }
  }
  throw new TuitionValidationError(
    "Không thể sinh mã nội dung chuyển khoản duy nhất. Vui lòng thử lại.",
    "TRANSFER_CODE_GENERATION_FAILED",
    500
  );
}

async function createInvoiceWithUniqueTransferCode(
  tx: Prisma.TransactionClient,
  data: {
    tenantId: string;
    userId: string;
    classGroupId: string;
    billingCycleId: string | null;
    amount: number;
    adjustmentNote?: string | null;
  }
) {
  const isFreeOverride = data.amount === 0;
  for (let attempt = 0; attempt < 4; attempt++) {
    const transferCode = await generateUniqueTransferCode(tx);
    try {
      return await tx.tuitionInvoice.create({
        data: {
          tenantId: data.tenantId,
          userId: data.userId,
          classGroupId: data.classGroupId,
          billingCycleId: data.billingCycleId,
          transferCode,
          amount: data.amount,
          paidAmount: 0,
          status: isFreeOverride ? InvoiceStatus.WAIVED : InvoiceStatus.UNPAID,
          approvedAt: isFreeOverride ? new Date() : null,
          adjustmentNote: data.adjustmentNote ?? null,
          bankAccountId: null,
        },
        select: {
          id: true,
          tenantId: true,
          userId: true,
          classGroupId: true,
          billingCycleId: true,
          transferCode: true,
          amount: true,
          status: true,
          bankAccountId: true,
          createdAt: true,
        },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002" &&
        attempt < 3
      ) {
        continue;
      }
      throw error;
    }
  }

  throw new TuitionValidationError(
    "Không thể tạo hóa đơn do trùng mã thanh toán. Vui lòng thử lại.",
    "TRANSFER_CODE_CONFLICT",
    409
  );
}

async function generateUniqueBatchTransferCode(
  tx: Prisma.TransactionClient
): Promise<string> {
  for (let attempt = 0; attempt < 16; attempt++) {
    const suffix = generateTransferCodeCandidate().replace(/^HP\s*/i, "");
    const candidate = `HP GOP ${suffix}`.slice(0, 25).trim();
    const [existingBatch, existingInv] = await Promise.all([
      tx.tuitionPaymentBatch.findUnique({
        where: { transferCode: candidate },
        select: { id: true },
      }),
      tx.tuitionInvoice.findUnique({
        where: { transferCode: candidate },
        select: { id: true },
      }),
    ]);
    if (!existingBatch && !existingInv) {
      return candidate;
    }
  }
  throw new TuitionValidationError(
    "Không thể sinh mã nộp gộp duy nhất. Vui lòng thử lại.",
    "TRANSFER_CODE_GENERATION_FAILED",
    500
  );
}

async function acquireSortedTuitionLocks(
  tx: Prisma.TransactionClient,
  lockKeys: string[]
): Promise<void> {
  const sorted = Array.from(new Set(lockKeys)).sort();
  for (const key of sorted) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key})::bigint)`;
  }
}

async function isReceiptKeyReferencedInTenant(
  client: TuitionDbClient,
  tenantId: string,
  receiptImageKey: string,
  options?: { excludeInvoiceId?: string; excludeBatchId?: string }
): Promise<boolean> {
  const invoiceWhere: Prisma.TuitionInvoiceWhereInput = {
    tenantId,
    receiptImageKey,
    ...(options?.excludeInvoiceId
      ? { id: { not: options.excludeInvoiceId } }
      : {}),
    ...(options?.excludeBatchId
      ? {
          OR: [
            { paymentBatchId: null },
            { paymentBatchId: { not: options.excludeBatchId } },
          ],
        }
      : {}),
  };

  const batchWhere: Prisma.TuitionPaymentBatchWhereInput = {
    tenantId,
    receiptImageKey,
    ...(options?.excludeBatchId ? { id: { not: options.excludeBatchId } } : {}),
  };

  const [invRef, batchRef] = await Promise.all([
    client.tuitionInvoice.findFirst({
      where: invoiceWhere,
      select: { id: true },
    }),
    client.tuitionPaymentBatch.findFirst({
      where: batchWhere,
      select: { id: true },
    }),
  ]);

  return Boolean(invRef || batchRef);
}

async function reconcilePaymentBatchState(
  tx: Prisma.TransactionClient,
  tenantId: string,
  batchId: string | null,
  now: Date = new Date()
): Promise<void> {
  if (!batchId) return;
  const existingBatch = await tx.tuitionPaymentBatch.findFirst({
    where: { id: batchId, tenantId },
    select: { id: true, approvedAt: true, rejectReason: true },
  });
  if (!existingBatch) return;

  const members = await tx.tuitionInvoice.findMany({
    where: { tenantId, paymentBatchId: batchId },
    select: {
      id: true,
      amount: true,
      paidAmount: true,
      status: true,
      rejectReason: true,
    },
  });

  if (members.length === 0) {
    await tx.tuitionPaymentBatch.deleteMany({
      where: { id: batchId, tenantId },
    });
    return;
  }

  const totalAmount = members.reduce(
    (sum, member) =>
      sum +
      (SETTLED_INVOICE_STATUSES.has(member.status)
        ? member.amount
        : computeRemainingAmount(member.amount, member.paidAmount, member.status)),
    0
  );

  const hasPending = members.some(
    (m) => m.status === InvoiceStatus.PENDING_REVIEW
  );
  const allSettled = members.every((m) =>
    SETTLED_INVOICE_STATUSES.has(m.status)
  );
  const hasRejected = members.some((m) => m.status === InvoiceStatus.REJECTED);

  let nextStatus: InvoiceStatus = InvoiceStatus.UNPAID;
  let nextApprovedAt: Date | null = null;
  let nextRejectReason: string | null = null;

  if (hasPending) {
    nextStatus = InvoiceStatus.PENDING_REVIEW;
    nextApprovedAt = null;
    nextRejectReason = null;
  } else if (allSettled) {
    nextStatus = InvoiceStatus.APPROVED;
    nextApprovedAt = existingBatch.approvedAt ?? now;
    nextRejectReason = null;
  } else if (hasRejected) {
    nextStatus = InvoiceStatus.REJECTED;
    nextApprovedAt = null;
    nextRejectReason =
      members.find((m) => m.rejectReason)?.rejectReason ??
      existingBatch.rejectReason ??
      null;
  }

  await tx.tuitionPaymentBatch.updateMany({
    where: { id: batchId, tenantId },
    data: {
      totalAmount,
      status: nextStatus,
      approvedAt: nextApprovedAt,
      rejectReason: nextRejectReason,
    },
  });
}

async function detachInvoiceFromUnpaidBatch(
  tx: Prisma.TransactionClient,
  tenantId: string,
  invoiceId: string,
  currentBatchId: string | null
) {
  if (!currentBatchId) return;
  const batch = await tx.tuitionPaymentBatch.findFirst({
    where: { id: currentBatchId, tenantId },
    select: { id: true, status: true },
  });
  if (!batch) return;

  if (
    batch.status === InvoiceStatus.UNPAID ||
    batch.status === InvoiceStatus.REJECTED
  ) {
    // Detach ALL invoices from this stale unpaid/rejected batch and delete it
    await tx.tuitionInvoice.updateMany({
      where: { tenantId, paymentBatchId: batch.id },
      data: { paymentBatchId: null },
    });
    await tx.tuitionPaymentBatch.deleteMany({
      where: { id: batch.id, tenantId },
    });
  } else {
    // Only detach this single invoice if batch is already submitted/approved
    await tx.tuitionInvoice.updateMany({
      where: { id: invoiceId, tenantId },
      data: { paymentBatchId: null },
    });
  }
}

async function safeSignReceiptUrl(
  tenantId: string,
  receiptImageKey: string | null
): Promise<string | null> {
  if (!receiptImageKey) {
    return null;
  }
  if (!receiptImageKey.startsWith(`tenants/${tenantId}/receipts/`)) {
    return null;
  }
  try {
    return await createPresignedDownloadUrlForTenant(tenantId, receiptImageKey);
  } catch {
    return null;
  }
}

/**
 * List billing cycles for a ClassGroup (or all MONTHLY classes if classGroupId omitted) in `tenantId`.
 */
export async function listBillingCycles(
  database: PrismaClient,
  input: { tenantId: string; classGroupId?: string }
): Promise<BillingCycleSummaryDto[]> {
  const tenantId = requireTenantId(input.tenantId);

  if (input.classGroupId) {
    const group = await database.classGroup.findFirst({
      where: { id: input.classGroupId.trim(), tenantId },
      select: { id: true },
    });
    if (!group) {
      throw new TuitionNotFoundError("Không tìm thấy lớp học trong không gian của bạn.");
    }
  }

  const cycles = await database.billingCycle.findMany({
    where: {
      classGroup: {
        tenantId,
        ...(input.classGroupId ? { id: input.classGroupId.trim() } : {}),
      },
    },
    orderBy: [{ periodMonth: "desc" }, { createdAt: "desc" }],
    select: {
      id: true,
      classGroupId: true,
      title: true,
      amount: true,
      dueDate: true,
      graceDays: true,
      periodMonth: true,
      createdAt: true,
      classGroup: {
        select: {
          name: true,
          course: { select: { title: true } },
        },
      },
      invoices: {
        where: { tenantId },
        select: { status: true },
      },
    },
  });

  return cycles.map((cycle) => {
    let unpaid = 0;
    let pendingReview = 0;
    let approved = 0;
    let rejected = 0;
    for (const inv of cycle.invoices) {
      if (inv.status === InvoiceStatus.UNPAID) unpaid += 1;
      else if (inv.status === InvoiceStatus.PENDING_REVIEW) pendingReview += 1;
      else if (inv.status === InvoiceStatus.REJECTED) rejected += 1;
      else if (SETTLED_INVOICE_STATUSES.has(inv.status)) approved += 1;
    }

    return {
      id: cycle.id,
      classGroupId: cycle.classGroupId,
      classGroupName: cycle.classGroup.name,
      courseTitle: cycle.classGroup.course.title,
      title: cycle.title,
      amount: cycle.amount,
      dueDate: cycle.dueDate,
      graceDays: cycle.graceDays,
      periodMonth: cycle.periodMonth,
      createdAt: cycle.createdAt,
      stats: {
        total: cycle.invoices.length,
        unpaid,
        pendingReview,
        approved,
        rejected,
      },
    };
  });
}

/**
 * Issue a new MONTHLY BillingCycle and generate independent UNPAID TuitionInvoices
 * (bankAccountId = null) for every ACTIVE student in the class, preserving all
 * historical invoices from previous months untouched.
 */
export async function createBillingCycleAndInvoices(
  database: PrismaClient,
  input: {
    tenantId: string;
    classGroupId: string;
    title: string;
    amount: number;
    dueDate: Date;
    graceDays?: number;
    periodMonth: string;
  }
) {
  const tenantId = requireTenantId(input.tenantId);
  const classGroupId = requireEntityId(
    input.classGroupId,
    "Không tìm thấy lớp học trong không gian của bạn."
  );

  const title = typeof input.title === "string" ? input.title.trim() : "";
  if (title.length < 2 || title.length > 150) {
    throw new TuitionValidationError(
      "Tên đợt thu học phí phải từ 2 đến 150 ký tự.",
      "INVALID_CYCLE_TITLE"
    );
  }

  if (
    typeof input.amount !== "number" ||
    !Number.isInteger(input.amount) ||
    input.amount <= 0 ||
    input.amount > MAX_AMOUNT_VND
  ) {
    throw new TuitionValidationError(
      "Số tiền học phí phải là số nguyên dương (VND).",
      "INVALID_AMOUNT"
    );
  }

  if (!(input.dueDate instanceof Date) || Number.isNaN(input.dueDate.getTime())) {
    throw new TuitionValidationError(
      "Hạn thanh toán không hợp lệ.",
      "INVALID_DUE_DATE"
    );
  }

  const graceDays = input.graceDays ?? 5;
  if (
    typeof graceDays !== "number" ||
    !Number.isInteger(graceDays) ||
    graceDays < 0 ||
    graceDays > MAX_GRACE_DAYS
  ) {
    throw new TuitionValidationError(
      `Số ngày ân hạn phải là số nguyên từ 0 đến ${MAX_GRACE_DAYS}.`,
      "INVALID_GRACE_DAYS"
    );
  }

  const periodMonth =
    typeof input.periodMonth === "string" ? input.periodMonth.trim() : "";
  if (!PERIOD_MONTH_REGEX.test(periodMonth)) {
    throw new TuitionValidationError(
      "Kỳ tháng phải đúng định dạng YYYY-MM (VD: 2026-12).",
      "INVALID_PERIOD_MONTH"
    );
  }

  validateBillingDueDateForPeriod(input.dueDate, periodMonth);

  return database.$transaction(async (tx) => {
    const classGroup = await tx.classGroup.findFirst({
      where: { id: classGroupId, tenantId },
      select: {
        id: true,
        name: true,
        billingMode: true,
      },
    });

    if (!classGroup) {
      throw new TuitionNotFoundError(
        "Không tìm thấy lớp học trong không gian của bạn."
      );
    }

    if (classGroup.billingMode !== BillingMode.MONTHLY) {
      throw new TuitionValidationError(
        "Chỉ có thể phát hành đợt thu hàng tháng cho lớp đang cấu hình chế độ Thu theo tháng (MONTHLY).",
        "CLASS_NOT_MONTHLY"
      );
    }

    const billingCycle = await tx.billingCycle.create({
      data: {
        classGroupId: classGroup.id,
        title,
        amount: input.amount,
        dueDate: input.dueDate,
        graceDays,
        periodMonth,
      },
      select: {
        id: true,
        classGroupId: true,
        title: true,
        amount: true,
        dueDate: true,
        graceDays: true,
        periodMonth: true,
        createdAt: true,
      },
    });

    const activeEnrollments = await tx.enrollment.findMany({
      where: {
        classGroupId: classGroup.id,
        status: EnrollmentStatus.ACTIVE,
        user: {
          tenantId,
          isActive: true,
          role: UserRole.STUDENT,
        },
      },
      orderBy: [{ joinedAt: "asc" }],
      select: {
        userId: true,
        customTuitionAmount: true,
        customTuitionNote: true,
      },
    });

    const createdInvoices = [];
    for (const enrollment of activeEnrollments) {
      const effectiveAmount =
        enrollment.customTuitionAmount !== null
          ? enrollment.customTuitionAmount
          : billingCycle.amount;
      const effectiveNote =
        enrollment.customTuitionAmount !== null
          ? enrollment.customTuitionNote ??
            (effectiveAmount === 0
              ? "Miễn học phí (mức riêng)"
              : "Mức học phí riêng của học sinh")
          : null;
      const inv = await createInvoiceWithUniqueTransferCode(tx, {
        tenantId,
        userId: enrollment.userId,
        classGroupId: classGroup.id,
        billingCycleId: billingCycle.id,
        amount: effectiveAmount,
        adjustmentNote: effectiveNote,
      });
      createdInvoices.push(inv);
    }

    return {
      billingCycle,
      createdInvoiceCount: createdInvoices.length,
      invoices: createdInvoices,
    };
  });
}

/**
 * Update a MONTHLY BillingCycle's title, amount, dueDate, or graceDays strictly
 * scoped by `tenantId` & `classGroupId`. When `amount` changes, syncs untouched
 * UNPAID invoices (`adjustmentNote: null`, `receiptImageKey: null`) and clears
 * stale QR pins so students generate accurate VietQR codes.
 */
export async function updateBillingCycle(
  database: PrismaClient,
  input: {
    tenantId: string;
    classGroupId: string;
    billingCycleId: string;
    title?: string;
    amount?: number;
    dueDate?: Date;
    graceDays?: number;
  }
): Promise<BillingCycleSummaryDto> {
  const tenantId = requireTenantId(input.tenantId);
  const classGroupId = requireEntityId(
    input.classGroupId,
    "Không tìm thấy lớp học trong không gian của bạn."
  );
  const billingCycleId = requireEntityId(
    input.billingCycleId,
    "Không tìm thấy đợt thu học phí trong không gian của bạn."
  );

  const updates: Prisma.BillingCycleUpdateInput = {};

  if (input.title !== undefined) {
    const title = typeof input.title === "string" ? input.title.trim() : "";
    if (title.length < 2 || title.length > 150) {
      throw new TuitionValidationError(
        "Tên đợt thu học phí phải từ 2 đến 150 ký tự.",
        "INVALID_CYCLE_TITLE"
      );
    }
    updates.title = title;
  }

  if (input.amount !== undefined) {
    if (
      typeof input.amount !== "number" ||
      !Number.isInteger(input.amount) ||
      input.amount <= 0 ||
      input.amount > MAX_AMOUNT_VND
    ) {
      throw new TuitionValidationError(
        "Số tiền học phí phải là số nguyên dương (VND).",
        "INVALID_AMOUNT"
      );
    }
    updates.amount = input.amount;
  }

  if (input.graceDays !== undefined) {
    if (
      typeof input.graceDays !== "number" ||
      !Number.isInteger(input.graceDays) ||
      input.graceDays < 0 ||
      input.graceDays > MAX_GRACE_DAYS
    ) {
      throw new TuitionValidationError(
        `Số ngày ân hạn phải là số nguyên từ 0 đến ${MAX_GRACE_DAYS}.`,
        "INVALID_GRACE_DAYS"
      );
    }
    updates.graceDays = input.graceDays;
  }

  return database.$transaction(async (tx) => {
    const existing = await tx.billingCycle.findFirst({
      where: {
        id: billingCycleId,
        classGroupId,
        classGroup: { tenantId },
      },
      select: {
        id: true,
        amount: true,
        periodMonth: true,
      },
    });

    if (!existing) {
      throw new TuitionNotFoundError(
        "Không tìm thấy đợt thu học phí trong không gian của bạn."
      );
    }

    if (input.dueDate !== undefined) {
      validateBillingDueDateForPeriod(input.dueDate, existing.periodMonth);
      updates.dueDate = input.dueDate;
    }

    if (Object.keys(updates).length === 0) {
      throw new TuitionValidationError(
        "Vui lòng gửi ít nhất một thông tin cần cập nhật.",
        "EMPTY_CYCLE_UPDATE"
      );
    }

    await tx.billingCycle.update({
      where: { id: existing.id },
      data: updates,
    });

    if (input.amount !== undefined && input.amount !== existing.amount) {
      const customEnrollments = await tx.enrollment.findMany({
        where: {
          classGroupId,
          classGroup: { tenantId },
          customTuitionAmount: { not: null },
        },
        select: { userId: true },
      });
      const customUserIds = customEnrollments.map((e) => e.userId);

      const candidateSyncUsers = await tx.tuitionInvoice.findMany({
        where: {
          tenantId,
          billingCycleId: existing.id,
          status: InvoiceStatus.UNPAID,
        },
        select: { userId: true },
      });
      if (candidateSyncUsers.length > 0) {
        await acquireSortedTuitionLocks(
          tx,
          candidateSyncUsers.map((u) => `tuition-user:${tenantId}:${u.userId}`)
        );
      }

      const syncableInvoices = await tx.tuitionInvoice.findMany({
        where: {
          tenantId,
          billingCycleId: existing.id,
          status: InvoiceStatus.UNPAID,
          adjustmentNote: null,
          receiptImageKey: null,
          paidAmount: 0,
          isDeferred: false,
          ...(customUserIds.length > 0
            ? { userId: { notIn: customUserIds } }
            : {}),
        },
        select: { id: true, paymentBatchId: true },
      });

      if (syncableInvoices.length > 0) {
        const batchIds = Array.from(
          new Set(
            syncableInvoices
              .map((i) => i.paymentBatchId)
              .filter((id): id is string => id !== null)
          )
        );
        for (const batchId of batchIds) {
          await detachInvoiceFromUnpaidBatch(tx, tenantId, "", batchId);
        }

        await tx.tuitionInvoice.updateMany({
          where: {
            tenantId,
            id: { in: syncableInvoices.map((i) => i.id) },
            status: InvoiceStatus.UNPAID,
            adjustmentNote: null,
            receiptImageKey: null,
            paidAmount: 0,
            isDeferred: false,
          },
          data: {
            amount: input.amount,
            bankAccountId: null,
            qrPinnedAt: null,
            paymentBatchId: null,
          },
        });
      }
    }

    const refreshed = await tx.billingCycle.findUniqueOrThrow({
      where: { id: existing.id },
      select: {
        id: true,
        classGroupId: true,
        title: true,
        amount: true,
        dueDate: true,
        graceDays: true,
        periodMonth: true,
        createdAt: true,
        classGroup: {
          select: {
            name: true,
            course: { select: { title: true } },
          },
        },
        invoices: {
          where: { tenantId },
          select: { status: true },
        },
      },
    });

    let unpaid = 0;
    let pendingReview = 0;
    let approved = 0;
    let rejected = 0;

    for (const inv of refreshed.invoices) {
      if (inv.status === InvoiceStatus.UNPAID) unpaid += 1;
      else if (inv.status === InvoiceStatus.PENDING_REVIEW) pendingReview += 1;
      else if (inv.status === InvoiceStatus.REJECTED) rejected += 1;
      else if (SETTLED_INVOICE_STATUSES.has(inv.status)) approved += 1;
    }

    return {
      id: refreshed.id,
      classGroupId: refreshed.classGroupId,
      classGroupName: refreshed.classGroup.name,
      courseTitle: refreshed.classGroup.course.title,
      title: refreshed.title,
      amount: refreshed.amount,
      dueDate: refreshed.dueDate,
      graceDays: refreshed.graceDays,
      periodMonth: refreshed.periodMonth,
      createdAt: refreshed.createdAt,
      stats: {
        total: refreshed.invoices.length,
        unpaid,
        pendingReview,
        approved,
        rejected,
      },
    };
  });
}

/**
 * Delete a MONTHLY BillingCycle ONLY if no student has submitted a receipt or
 * been settled/rejected on any invoice in that cycle. Transactionally deletes
 * untouched UNPAID invoices first so `onDelete: SetNull` never leaves orphan
 * `billingCycleId: null` invoices behind.
 */
export async function deleteBillingCycle(
  database: PrismaClient,
  input: {
    tenantId: string;
    classGroupId: string;
    billingCycleId: string;
  }
): Promise<{ id: string; deleted: true }> {
  const tenantId = requireTenantId(input.tenantId);
  const classGroupId = requireEntityId(
    input.classGroupId,
    "Không tìm thấy lớp học trong không gian của bạn."
  );
  const billingCycleId = requireEntityId(
    input.billingCycleId,
    "Không tìm thấy đợt thu học phí trong không gian của bạn."
  );

  return database.$transaction(async (tx) => {
    const lockedCycles = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT bc.id
      FROM "BillingCycle" bc
      INNER JOIN "ClassGroup" cg ON cg.id = bc."classGroupId"
      WHERE bc.id = ${billingCycleId}
        AND bc."classGroupId" = ${classGroupId}
        AND cg."tenantId" = ${tenantId}
      FOR UPDATE OF bc
    `;

    const existingId = lockedCycles[0]?.id;
    if (!existingId) {
      throw new TuitionNotFoundError(
        "Không tìm thấy đợt thu học phí trong không gian của bạn."
      );
    }

    const blockingCount = await tx.tuitionInvoice.count({
      where: {
        tenantId,
        billingCycleId: existingId,
        OR: [
          { status: { not: InvoiceStatus.UNPAID } },
          { receiptImageKey: { not: null } },
        ],
      },
    });

    if (blockingCount > 0) {
      throw new TuitionValidationError(
        "Không thể xóa đợt thu đã có học sinh gửi minh chứng hoặc đã xác nhận thanh toán.",
        "BILLING_CYCLE_IN_USE",
        409
      );
    }

    const linkedBatches = await tx.tuitionInvoice.findMany({
      where: {
        tenantId,
        billingCycleId: existingId,
        status: InvoiceStatus.UNPAID,
        receiptImageKey: null,
        paymentBatchId: { not: null },
      },
      select: { id: true, paymentBatchId: true },
    });
    const staleBatchIds = Array.from(
      new Set(
        linkedBatches
          .map((i) => i.paymentBatchId)
          .filter((id): id is string => id !== null)
      )
    );
    for (const batchId of staleBatchIds) {
      await detachInvoiceFromUnpaidBatch(tx, tenantId, "", batchId);
    }

    await tx.tuitionInvoice.deleteMany({
      where: {
        tenantId,
        billingCycleId: existingId,
        status: InvoiceStatus.UNPAID,
        receiptImageKey: null,
      },
    });

    await tx.billingCycle.delete({
      where: { id: existingId },
    });

    return { id: existingId, deleted: true as const };
  });
}

/**
 * Ensure a student has invoices for their enrolled ONE_TIME classes and for the
 * latest active MONTHLY BillingCycle (never retroactively issuing old months
 * before the student joined).
 */
export async function ensureStudentTuitionInvoices(
  database: PrismaClient,
  input: {
    tenantId: string;
    userId: string;
    now?: Date;
  }
): Promise<{ createdCount: number }> {
  const tenantId = requireTenantId(input.tenantId);
  const student = await verifyActiveStudent(database, tenantId, input.userId);
  const lockKey = `tuition-ensure:${tenantId}:${student.id}`;

  return database.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey})::bigint)`;

    const enrollments = await tx.enrollment.findMany({
      where: {
        userId: student.id,
        status: EnrollmentStatus.ACTIVE,
        classGroup: {
          tenantId,
          isActive: true,
          billingMode: { not: BillingMode.FREE },
        },
      },
      select: {
        classGroupId: true,
        joinedAt: true,
        customTuitionAmount: true,
        customTuitionNote: true,
        classGroup: {
          select: {
            id: true,
            billingMode: true,
            tuitionAmount: true,
            billingCycles: {
              orderBy: [{ periodMonth: "desc" }, { createdAt: "desc" }],
              take: 1,
              select: {
                id: true,
                periodMonth: true,
                amount: true,
                dueDate: true,
                createdAt: true,
              },
            },
          },
        },
      },
    });

    if (enrollments.length === 0) {
      return { createdCount: 0 };
    }

    const existingInvoices = await tx.tuitionInvoice.findMany({
      where: {
        tenantId,
        userId: student.id,
        classGroupId: { in: enrollments.map((e) => e.classGroupId) },
      },
      select: {
        id: true,
        classGroupId: true,
        billingCycleId: true,
      },
    });

    const invoicesByClass = new Map<string, Array<{ billingCycleId: string | null }>>();
    for (const inv of existingInvoices) {
      const list = invoicesByClass.get(inv.classGroupId) ?? [];
      list.push({ billingCycleId: inv.billingCycleId });
      invoicesByClass.set(inv.classGroupId, list);
    }

    let createdCount = 0;

    for (const enrollment of enrollments) {
      const group = enrollment.classGroup;
      const classInvoices = invoicesByClass.get(group.id) ?? [];

      if (group.billingMode === BillingMode.ONE_TIME) {
        const effectiveAmount =
          enrollment.customTuitionAmount !== null
            ? enrollment.customTuitionAmount
            : group.tuitionAmount;
        if (
          classInvoices.length === 0 &&
          (effectiveAmount > 0 || enrollment.customTuitionAmount === 0)
        ) {
          await createInvoiceWithUniqueTransferCode(tx, {
            tenantId,
            userId: student.id,
            classGroupId: group.id,
            billingCycleId: null,
            amount: effectiveAmount,
            adjustmentNote:
              enrollment.customTuitionAmount !== null
                ? enrollment.customTuitionNote ?? "Mức học phí riêng của học sinh"
                : null,
          });
          createdCount += 1;
        }
        continue;
      }

      if (group.billingMode === BillingMode.MONTHLY) {
        const latestCycle = group.billingCycles[0];
        if (!latestCycle) {
          continue;
        }

        const alreadyHasLatest = classInvoices.some(
          (inv) => inv.billingCycleId === latestCycle.id
        );
        if (alreadyHasLatest) {
          continue;
        }

        const joinedVnPeriodMonth = getVnPeriodMonth(enrollment.joinedAt);
        const cycleIsRelevantToStudent =
          latestCycle.periodMonth >= joinedVnPeriodMonth ||
          latestCycle.createdAt.getTime() >= enrollment.joinedAt.getTime() ||
          latestCycle.dueDate.getTime() >= enrollment.joinedAt.getTime();

        if (cycleIsRelevantToStudent) {
          const lockedCycles = await tx.$queryRaw<Array<{ id: string }>>`
            SELECT id FROM "BillingCycle" WHERE id = ${latestCycle.id} FOR SHARE
          `;
          if (lockedCycles.length === 0) {
            continue;
          }
          const effectiveAmount =
            enrollment.customTuitionAmount !== null
              ? enrollment.customTuitionAmount
              : latestCycle.amount;
          await createInvoiceWithUniqueTransferCode(tx, {
            tenantId,
            userId: student.id,
            classGroupId: group.id,
            billingCycleId: latestCycle.id,
            amount: effectiveAmount,
            adjustmentNote:
              enrollment.customTuitionAmount !== null
                ? enrollment.customTuitionNote ?? "Mức học phí riêng của học sinh"
                : null,
          });
          createdCount += 1;
        }
      }
    }

    return { createdCount };
  });
}

/**
 * List all TuitionInvoices belonging to a student inside `tenantId`, auto-ensuring
 * ONE_TIME and latest MONTHLY invoices first.
 */
export async function listStudentTuitionInvoices(
  database: PrismaClient,
  input: {
    tenantId: string;
    userId: string;
    now?: Date;
  }
): Promise<{
  invoices: StudentTuitionInvoiceDto[];
  classPaywalls: Record<string, PaywallEvaluationResult>;
}> {
  const tenantId = requireTenantId(input.tenantId);
  const student = await verifyActiveStudent(database, tenantId, input.userId);
  const now = input.now ?? new Date();

  await ensureStudentTuitionInvoices(database, {
    tenantId,
    userId: student.id,
    now,
  });

  const [rows, activeEnrollments] = await Promise.all([
    database.tuitionInvoice.findMany({
      where: {
        tenantId,
        userId: student.id,
      },
      orderBy: [{ createdAt: "desc" }],
      select: {
        id: true,
        transferCode: true,
        amount: true,
        paidAmount: true,
        status: true,
        isDeferred: true,
        debtDueDate: true,
        debtNote: true,
        paymentBatchId: true,
        paymentBatch: {
          select: {
            id: true,
            transferCode: true,
            totalAmount: true,
            status: true,
            receiptImageKey: true,
            rejectReason: true,
            bankAccount: {
              select: {
                id: true,
                bankBin: true,
                bankShortName: true,
                accountNumber: true,
                accountHolder: true,
              },
            },
            invoices: {
              where: { tenantId },
              orderBy: [{ createdAt: "asc" }],
              select: {
                id: true,
                billingCycle: { select: { title: true } },
                classGroup: { select: { name: true } },
              },
            },
          },
        },
        receiptImageKey: true,
        rejectReason: true,
        adjustmentNote: true,
        qrPinnedAt: true,
        approvedAt: true,
        createdAt: true,
        updatedAt: true,
        classGroup: {
          select: {
            id: true,
            name: true,
            courseId: true,
            billingMode: true,
            course: { select: { title: true } },
          },
        },
        billingCycle: {
          select: {
            id: true,
            title: true,
            periodMonth: true,
            dueDate: true,
            graceDays: true,
          },
        },
        bankAccount: {
          select: {
            id: true,
            bankBin: true,
            bankShortName: true,
            accountNumber: true,
            accountHolder: true,
          },
        },
      },
    }),
    database.enrollment.findMany({
      where: {
        userId: student.id,
        status: EnrollmentStatus.ACTIVE,
        classGroup: { tenantId, isActive: true },
      },
      select: { classGroupId: true },
    }),
  ]);

  const invoices: StudentTuitionInvoiceDto[] = await Promise.all(
    rows.map(async (row) => {
      const batchReceiptUrl = row.paymentBatch?.receiptImageKey
        ? await safeSignReceiptUrl(tenantId, row.paymentBatch.receiptImageKey)
        : null;
      return {
        id: row.id,
        transferCode: row.transferCode,
        amount: row.amount,
        paidAmount: row.paidAmount,
        remainingAmount: computeRemainingAmount(
          row.amount,
          row.paidAmount,
          row.status
        ),
        status: row.status,
        isDeferred: row.isDeferred,
        debtDueDate: row.debtDueDate,
        debtNote: row.debtNote,
        paymentBatchId: row.paymentBatchId,
        paymentBatch: row.paymentBatch
          ? {
              id: row.paymentBatch.id,
              transferCode: row.paymentBatch.transferCode,
              totalAmount: row.paymentBatch.totalAmount,
              status: row.paymentBatch.status,
              invoiceCount: row.paymentBatch.invoices.length,
              invoiceIds: row.paymentBatch.invoices.map((i) => i.id),
              itemLabels: row.paymentBatch.invoices.map(
                (i) => i.billingCycle?.title ?? i.classGroup.name
              ),
              receiptImageKey: row.paymentBatch.receiptImageKey,
              receiptImageUrl: batchReceiptUrl,
              rejectReason: row.paymentBatch.rejectReason,
              bankAccount: row.paymentBatch.bankAccount,
            }
          : null,
        ...deriveTuitionStatusBreakdown(row.status),
        receiptImageKey: row.receiptImageKey,
        receiptImageUrl: await safeSignReceiptUrl(tenantId, row.receiptImageKey),
        rejectReason: row.rejectReason,
        adjustmentNote: row.adjustmentNote,
        qrPinnedAt: row.qrPinnedAt,
        approvedAt: row.approvedAt,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        classGroup: {
          id: row.classGroup.id,
          name: row.classGroup.name,
          courseId: row.classGroup.courseId,
          courseTitle: row.classGroup.course.title,
          billingMode: row.classGroup.billingMode,
        },
        billingCycle: row.billingCycle,
        bankAccount: row.bankAccount,
      };
    })
  );

  const classPaywalls: Record<string, PaywallEvaluationResult> = {};
  for (const enrollment of activeEnrollments) {
    classPaywalls[enrollment.classGroupId] = await getStudentClassPaywallState(
      database,
      {
        tenantId,
        userId: student.id,
        classGroupId: enrollment.classGroupId,
        now,
      }
    );
  }

  return { invoices, classPaywalls };
}

/**
 * Pin a bank account (FIXED or ROTATE_BY_CAP) for the student's own invoice
 * and generate the Napas EMVCo VietQR payload + PNG data URL.
 */
export async function getStudentInvoiceQr(
  database: PrismaClient,
  input: {
    tenantId: string;
    userId: string;
    invoiceId: string;
    now?: Date;
  }
): Promise<StudentInvoiceQrResult> {
  const tenantId = requireTenantId(input.tenantId);
  const invoiceId = requireEntityId(
    input.invoiceId,
    "Không tìm thấy hóa đơn học phí."
  );

  const [student, invoice] = await Promise.all([
    verifyActiveStudent(database, tenantId, input.userId),
    database.tuitionInvoice.findFirst({
      where: { id: invoiceId, tenantId },
      select: {
        id: true,
        userId: true,
        transferCode: true,
        amount: true,
        paidAmount: true,
        status: true,
        classGroup: {
          select: {
            name: true,
            course: { select: { title: true } },
          },
        },
        billingCycle: {
          select: {
            title: true,
            dueDate: true,
          },
        },
      },
    }),
  ]);

  if (!invoice) {
    throw new TuitionNotFoundError("Không tìm thấy hóa đơn học phí.");
  }

  if (invoice.userId !== student.id) {
    throw new TuitionAccessError(
      "Bạn chỉ được lấy mã thanh toán cho hóa đơn của chính mình."
    );
  }

  const remainingAmount = computeRemainingAmount(
    invoice.amount,
    invoice.paidAmount,
    invoice.status
  );
  if (remainingAmount <= 0) {
    throw new TuitionValidationError(
      "Khoản học phí này không còn số dư cần thanh toán.",
      "ZERO_REMAINING_AMOUNT"
    );
  }

  const pinned = await pinBankAccountForInvoice(database, {
    tenantId,
    invoiceId: invoice.id,
    now: input.now,
  });

  const vietQrPayload = buildVietQrPayload({
    bankBin: pinned.bankAccount.bankBin,
    accountNumber: pinned.bankAccount.accountNumber,
    amount: remainingAmount,
    purpose: invoice.transferCode,
  });
  const qrDataUrl = await renderVietQrDataUrl(vietQrPayload);

  return {
    invoice: {
      id: invoice.id,
      transferCode: invoice.transferCode,
      amount: invoice.amount,
      paidAmount: invoice.paidAmount,
      remainingAmount,
      status: invoice.status,
      classGroupName: invoice.classGroup.name,
      courseTitle: invoice.classGroup.course.title,
      billingCycleTitle: invoice.billingCycle?.title ?? null,
      dueDate: invoice.billingCycle?.dueDate ?? null,
    },
    bankAccount: pinned.bankAccount,
    qrPinnedAt: pinned.qrPinnedAt,
    pinnedHistory: pinned.pinnedHistory,
    vietQrPayload,
    qrDataUrl,
  };
}

/**
 * Submit (or resubmit after rejection) a receipt image R2 key for the student's
 * own invoice. Enforces strict tenant R2 prefix and blocks reusing the same
 * receipt key across multiple invoices.
 */
export async function submitTuitionReceipt(
  database: PrismaClient,
  input: {
    tenantId: string;
    userId: string;
    invoiceId: string;
    receiptImageKey: string;
  }
) {
  const tenantId = requireTenantId(input.tenantId);
  const student = await verifyActiveStudent(database, tenantId, input.userId);
  const invoiceId = requireEntityId(
    input.invoiceId,
    "Không tìm thấy hóa đơn học phí."
  );
  const safeKey = validateReceiptR2Key(tenantId, input.receiptImageKey);
  const lockKey = `tuition-receipt:${tenantId}:${safeKey}`;

  const result = await database.$transaction(async (tx) => {
    await acquireSortedTuitionLocks(tx, [
      `tuition-user:${tenantId}:${student.id}`,
      lockKey,
    ]);

    const invoice = await tx.tuitionInvoice.findFirst({
      where: { id: invoiceId, tenantId },
      select: {
        id: true,
        userId: true,
        status: true,
        receiptImageKey: true,
        billingCycleId: true,
        paymentBatchId: true,
      },
    });

    if (!invoice) {
      throw new TuitionNotFoundError("Không tìm thấy hóa đơn học phí.");
    }

    if (invoice.billingCycleId) {
      const lockedCycles = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM "BillingCycle" WHERE id = ${invoice.billingCycleId} FOR SHARE
      `;
      if (lockedCycles.length === 0) {
        throw new TuitionNotFoundError("Không tìm thấy hóa đơn học phí.");
      }
    }

    if (invoice.userId !== student.id) {
      throw new TuitionAccessError(
        "Bạn không có quyền gửi minh chứng cho hóa đơn của học sinh khác."
      );
    }

    if (
      invoice.status !== InvoiceStatus.UNPAID &&
      invoice.status !== InvoiceStatus.REJECTED
    ) {
      throw new TuitionValidationError(
        "Chỉ có thể gửi ảnh minh chứng cho hóa đơn chưa thanh toán hoặc bị từ chối.",
        "INVALID_INVOICE_STATUS"
      );
    }

    const duplicateUsage = await isReceiptKeyReferencedInTenant(
      tx,
      tenantId,
      safeKey,
      { excludeInvoiceId: invoiceId }
    );

    if (duplicateUsage) {
      throw new TuitionValidationError(
        "Ảnh minh chứng này đã được sử dụng cho một khoản học phí khác.",
        "DUPLICATE_RECEIPT_IMAGE",
        409
      );
    }

    await detachInvoiceFromUnpaidBatch(tx, tenantId, invoice.id, invoice.paymentBatchId);

    const [row] = await tx.tuitionInvoice.updateManyAndReturn({
      where: {
        id: invoiceId,
        tenantId,
        userId: student.id,
        status: { in: [InvoiceStatus.UNPAID, InvoiceStatus.REJECTED] },
      },
      data: {
        receiptImageKey: safeKey,
        paymentBatchId: null,
        status: InvoiceStatus.PENDING_REVIEW,
        rejectReason: null,
      },
      select: {
        id: true,
        transferCode: true,
        amount: true,
        status: true,
        receiptImageKey: true,
        rejectReason: true,
        updatedAt: true,
      },
    });

    if (!row) {
      throw new TuitionValidationError(
        "Trạng thái hóa đơn đã thay đổi, vui lòng tải lại trang.",
        "INVOICE_STATUS_CONFLICT",
        409
      );
    }

    return {
      row,
      previousReceiptKey: invoice.receiptImageKey,
    };
  });

  if (
    result.previousReceiptKey &&
    result.previousReceiptKey !== result.row.receiptImageKey
  ) {
    const stillReferenced = await isReceiptKeyReferencedInTenant(
      database,
      tenantId,
      result.previousReceiptKey
    );
    if (!stillReferenced) {
      await deleteObjectFromR2BestEffort(tenantId, result.previousReceiptKey);
    }
  }

  return {
    ...result.row,
    ...deriveTuitionStatusBreakdown(result.row.status),
  };
}

/**
 * Return a fresh short-lived presigned download URL for a student's own
 * invoice receipt image.
 */
export async function getStudentTuitionReceiptUrl(
  database: PrismaClient,
  input: {
    tenantId: string;
    userId: string;
    invoiceId: string;
  }
): Promise<{ receiptImageUrl: string }> {
  const tenantId = requireTenantId(input.tenantId);
  const student = await verifyActiveStudent(database, tenantId, input.userId);
  const invoiceId = requireEntityId(
    input.invoiceId,
    "Không tìm thấy hóa đơn học phí."
  );

  const invoice = await database.tuitionInvoice.findFirst({
    where: { id: invoiceId, tenantId },
    select: {
      id: true,
      userId: true,
      receiptImageKey: true,
    },
  });

  if (!invoice) {
    throw new TuitionNotFoundError("Không tìm thấy hóa đơn học phí.");
  }

  if (invoice.userId !== student.id) {
    throw new TuitionAccessError(
      "Bạn chỉ được xem ảnh minh chứng cho hóa đơn của chính mình."
    );
  }

  if (!invoice.receiptImageKey) {
    throw new TuitionNotFoundError("Hóa đơn này chưa có ảnh minh chứng.");
  }

  const safeKey = validateReceiptR2Key(tenantId, invoice.receiptImageKey);
  const receiptImageUrl = await createPresignedDownloadUrlForTenant(
    tenantId,
    safeKey
  );

  return { receiptImageUrl };
}

/**
 * Clean up an orphaned R2 receipt object uploaded by a student if POST .../receipt
 * failed or was aborted before committing. Never deletes keys referenced in DB.
 */
export async function cleanupOrphanedTuitionReceiptKey(
  database: PrismaClient,
  input: {
    tenantId: string;
    userId: string;
    invoiceId: string;
    receiptImageKey: string;
  }
): Promise<{ deleted: boolean }> {
  const tenantId = requireTenantId(input.tenantId);
  const student = await verifyActiveStudent(database, tenantId, input.userId);
  const invoiceId = requireEntityId(
    input.invoiceId,
    "Không tìm thấy hóa đơn học phí."
  );
  const safeKey = validateReceiptR2Key(tenantId, input.receiptImageKey);

  const invoice = await database.tuitionInvoice.findFirst({
    where: { id: invoiceId, tenantId },
    select: {
      id: true,
      userId: true,
    },
  });

  if (!invoice) {
    throw new TuitionNotFoundError("Không tìm thấy hóa đơn học phí.");
  }

  if (invoice.userId !== student.id) {
    throw new TuitionAccessError(
      "Bạn không có quyền xóa ảnh minh chứng của học sinh khác."
    );
  }

  const referenced = await isReceiptKeyReferencedInTenant(
    database,
    tenantId,
    safeKey
  );

  if (referenced) {
    return { deleted: false };
  }

  await deleteObjectFromR2BestEffort(tenantId, safeKey);
  return { deleted: true };
}

/**
 * List invoices for the teacher dashboard with rich filters, summary stats,
 * signed receipt download URLs, and pinned bank history.
 */
export async function listTeacherTuitionInvoices(
  database: PrismaClient,
  input: {
    tenantId: string;
    classGroupId?: string;
    billingCycleId?: string;
    billingMode?: BillingMode;
    status?: InvoiceStatus | "SETTLED" | "DEBT" | "ALL";
    search?: string;
  }
): Promise<{
  invoices: TeacherTuitionInvoiceDto[];
  summary: TeacherTuitionInvoiceSummary;
}> {
  const tenantId = requireTenantId(input.tenantId);
  const classGroupId = input.classGroupId?.trim() || undefined;
  const billingCycleId = input.billingCycleId?.trim() || undefined;
  const search = input.search?.trim() || undefined;
  const now = new Date();

  const baseScopeWhere: Prisma.TuitionInvoiceWhereInput = {
    tenantId,
    ...(classGroupId ? { classGroupId } : {}),
    ...(billingCycleId ? { billingCycleId } : {}),
    ...(input.billingMode ? { classGroup: { billingMode: input.billingMode } } : {}),
    ...(search
      ? {
          OR: [
            { transferCode: { contains: search, mode: "insensitive" } },
            {
              paymentBatch: {
                transferCode: { contains: search, mode: "insensitive" },
              },
            },
            { user: { fullName: { contains: search, mode: "insensitive" } } },
            { user: { phone: { contains: search, mode: "insensitive" } } },
            { classGroup: { name: { contains: search, mode: "insensitive" } } },
          ],
        }
      : {}),
  };

  let statusWhere: Prisma.TuitionInvoiceWhereInput = {};
  if (input.status && input.status !== "ALL") {
    if (input.status === "SETTLED") {
      statusWhere = {
        status: {
          in: [
            InvoiceStatus.APPROVED,
            InvoiceStatus.PAID_OFFLINE,
            InvoiceStatus.WAIVED,
          ],
        },
      };
    } else if (input.status === "DEBT") {
      statusWhere = {
        status: {
          in: [InvoiceStatus.UNPAID, InvoiceStatus.REJECTED],
        },
        OR: [
          { isDeferred: true },
          { paidAmount: { gt: 0 } },
          { billingCycle: { dueDate: { lt: now } } },
        ],
      };
    } else {
      statusWhere = { status: input.status };
    }
  }

  const [scopeSummaryRows, rows] = await Promise.all([
    database.tuitionInvoice.findMany({
      where: baseScopeWhere,
      select: {
        status: true,
        amount: true,
        paidAmount: true,
        isDeferred: true,
        billingCycle: { select: { dueDate: true } },
      },
    }),
    database.tuitionInvoice.findMany({
      where: {
        AND: [baseScopeWhere, statusWhere],
      },
      orderBy: [{ updatedAt: "desc" }, { createdAt: "desc" }],
      select: {
        id: true,
        tenantId: true,
        transferCode: true,
        amount: true,
        paidAmount: true,
        status: true,
        isDeferred: true,
        debtDueDate: true,
        debtNote: true,
        paymentBatchId: true,
        paymentBatch: {
          select: {
            id: true,
            transferCode: true,
            totalAmount: true,
            status: true,
            receiptImageKey: true,
            rejectReason: true,
            bankAccount: {
              select: {
                id: true,
                bankBin: true,
                bankShortName: true,
                accountNumber: true,
                accountHolder: true,
              },
            },
            invoices: {
              where: { tenantId },
              orderBy: [{ createdAt: "asc" }],
              select: {
                id: true,
                billingCycle: { select: { title: true } },
                classGroup: { select: { name: true } },
              },
            },
          },
        },
        receiptImageKey: true,
        rejectReason: true,
        adjustmentNote: true,
        qrPinnedAt: true,
        approvedAt: true,
        createdAt: true,
        updatedAt: true,
        pinnedHistoryJson: true,
        user: {
          select: {
            id: true,
            fullName: true,
            phone: true,
            schoolGrade: true,
          },
        },
        classGroup: {
          select: {
            id: true,
            name: true,
            courseId: true,
            billingMode: true,
            bankRoutingMode: true,
            course: { select: { title: true } },
          },
        },
        billingCycle: {
          select: {
            id: true,
            title: true,
            periodMonth: true,
            dueDate: true,
            graceDays: true,
          },
        },
        bankAccount: {
          select: {
            id: true,
            bankBin: true,
            bankShortName: true,
            accountNumber: true,
            accountHolder: true,
          },
        },
      },
    }),
  ]);

  const summary: TeacherTuitionInvoiceSummary = {
    total: scopeSummaryRows.length,
    unpaid: 0,
    pendingReview: 0,
    approved: 0,
    rejected: 0,
    debtCount: 0,
    deferredCount: 0,
    totalAmountExpected: 0,
    totalAmountConfirmed: 0,
    totalDebtAmount: 0,
  };

  for (const row of scopeSummaryRows) {
    if (row.status !== InvoiceStatus.WAIVED) {
      summary.totalAmountExpected += row.amount;
    }
    if (row.status === InvoiceStatus.UNPAID) {
      summary.unpaid += 1;
    } else if (row.status === InvoiceStatus.PENDING_REVIEW) {
      summary.pendingReview += 1;
    } else if (row.status === InvoiceStatus.REJECTED) {
      summary.rejected += 1;
    } else if (SETTLED_INVOICE_STATUSES.has(row.status)) {
      summary.approved += 1;
      if (row.status !== InvoiceStatus.WAIVED) {
        summary.totalAmountConfirmed += row.amount;
      }
    }

    if (
      row.status === InvoiceStatus.UNPAID ||
      row.status === InvoiceStatus.REJECTED
    ) {
      const remaining = computeRemainingAmount(
        row.amount,
        row.paidAmount,
        row.status
      );
      if (row.paidAmount > 0) {
        summary.totalAmountConfirmed += row.paidAmount;
      }
      const isOverdue =
        row.billingCycle?.dueDate != null &&
        row.billingCycle.dueDate.getTime() < now.getTime();
      if (row.isDeferred) {
        summary.deferredCount += 1;
      }
      if (row.isDeferred || row.paidAmount > 0 || isOverdue) {
        summary.debtCount += 1;
        summary.totalDebtAmount += remaining;
      }
    }
  }

  const invoices: TeacherTuitionInvoiceDto[] = await Promise.all(
    rows.map(async (row) => {
      const batchReceiptUrl = row.paymentBatch?.receiptImageKey
        ? await safeSignReceiptUrl(tenantId, row.paymentBatch.receiptImageKey)
        : null;
      return {
        id: row.id,
        tenantId: row.tenantId,
        transferCode: row.transferCode,
        amount: row.amount,
        paidAmount: row.paidAmount,
        remainingAmount: computeRemainingAmount(
          row.amount,
          row.paidAmount,
          row.status
        ),
        status: row.status,
        isDeferred: row.isDeferred,
        debtDueDate: row.debtDueDate,
        debtNote: row.debtNote,
        paymentBatchId: row.paymentBatchId,
        paymentBatch: row.paymentBatch
          ? {
              id: row.paymentBatch.id,
              transferCode: row.paymentBatch.transferCode,
              totalAmount: row.paymentBatch.totalAmount,
              status: row.paymentBatch.status,
              invoiceCount: row.paymentBatch.invoices.length,
              invoiceIds: row.paymentBatch.invoices.map((i) => i.id),
              itemLabels: row.paymentBatch.invoices.map(
                (i) => i.billingCycle?.title ?? i.classGroup.name
              ),
              receiptImageKey: row.paymentBatch.receiptImageKey,
              receiptImageUrl: batchReceiptUrl,
              rejectReason: row.paymentBatch.rejectReason,
              bankAccount: row.paymentBatch.bankAccount,
            }
          : null,
        ...deriveTuitionStatusBreakdown(row.status),
        receiptImageKey: row.receiptImageKey,
        receiptImageUrl: await safeSignReceiptUrl(tenantId, row.receiptImageKey),
        rejectReason: row.rejectReason,
        adjustmentNote: row.adjustmentNote,
        qrPinnedAt: row.qrPinnedAt,
        approvedAt: row.approvedAt,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        pinnedHistory: normalizePinnedHistoryFromDb(row.pinnedHistoryJson),
        student: row.user,
        classGroup: {
          id: row.classGroup.id,
          name: row.classGroup.name,
          courseId: row.classGroup.courseId,
          courseTitle: row.classGroup.course.title,
          billingMode: row.classGroup.billingMode,
          bankRoutingMode: row.classGroup.bankRoutingMode,
        },
        billingCycle: row.billingCycle,
        bankAccount: row.bankAccount,
      };
    })
  );

  return { invoices, summary };
}

/**
 * Approve one or multiple invoices in a single transaction scoped strictly by `tenantId`.
 * Automatically attaches `fixedBankAccountId` if missing on a `FIXED` routing class.
 */
export async function approveTuitionInvoices(
  database: PrismaClient,
  input: {
    tenantId: string;
    invoiceIds: string[];
    now?: Date;
  }
): Promise<{
  approvedCount: number;
  approvedIds: string[];
  skippedIds: string[];
}> {
  const tenantId = requireTenantId(input.tenantId);
  const now = input.now ?? new Date();

  const uniqueIds = Array.from(
    new Set(
      (input.invoiceIds ?? [])
        .filter((id): id is string => typeof id === "string")
        .map((id) => id.trim())
        .filter((id) => id.length > 0)
    )
  );

  if (uniqueIds.length === 0) {
    throw new TuitionValidationError(
      "Vui lòng chọn ít nhất một hóa đơn để xác nhận thanh toán.",
      "EMPTY_INVOICE_IDS"
    );
  }

  if (uniqueIds.length > MAX_BULK_APPROVE_COUNT) {
    throw new TuitionValidationError(
      `Chỉ có thể duyệt tối đa ${MAX_BULK_APPROVE_COUNT} hóa đơn trong một lượt.`,
      "TOO_MANY_INVOICE_IDS"
    );
  }

  return database.$transaction(async (tx) => {
    const candidateUsers = await tx.tuitionInvoice.findMany({
      where: {
        tenantId,
        id: { in: uniqueIds },
      },
      select: { userId: true },
    });

    if (candidateUsers.length === 0) {
      throw new TuitionNotFoundError(
        "Không tìm thấy hóa đơn học phí trong không gian của bạn."
      );
    }

    await acquireSortedTuitionLocks(
      tx,
      candidateUsers.map((u) => `tuition-user:${tenantId}:${u.userId}`)
    );

    const invoices = await tx.tuitionInvoice.findMany({
      where: {
        tenantId,
        id: { in: uniqueIds },
      },
      select: {
        id: true,
        amount: true,
        status: true,
        bankAccountId: true,
        billingCycleId: true,
        paymentBatchId: true,
        classGroup: {
          select: {
            bankRoutingMode: true,
            fixedBankAccountId: true,
          },
        },
      },
    });

    if (invoices.length === 0) {
      throw new TuitionNotFoundError(
        "Không tìm thấy hóa đơn học phí trong không gian của bạn."
      );
    }

    const cycleIdsToLock = Array.from(
      new Set(
        invoices
          .map((inv) => inv.billingCycleId)
          .filter((id): id is string => id !== null)
      )
    ).sort();
    const activeLockedCycleIds = new Set<string>();
    for (const cycleId of cycleIdsToLock) {
      const lockedCycles = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM "BillingCycle" WHERE id = ${cycleId} FOR SHARE
      `;
      if (lockedCycles.length > 0) {
        activeLockedCycleIds.add(cycleId);
      }
    }

    const fixedBankIds = Array.from(
      new Set(
        invoices
          .map((inv) =>
            inv.bankAccountId === null &&
            inv.classGroup.bankRoutingMode === BankRoutingMode.FIXED
              ? inv.classGroup.fixedBankAccountId
              : null
          )
          .filter((id): id is string => id !== null)
      )
    );

    const validFixedBanks =
      fixedBankIds.length > 0
        ? new Set(
            (
              await tx.bankAccount.findMany({
                where: { tenantId, id: { in: fixedBankIds } },
                select: { id: true },
              })
            ).map((b) => b.id)
          )
        : new Set<string>();

    const approvableStatuses = new Set<InvoiceStatus>([
      InvoiceStatus.UNPAID,
      InvoiceStatus.PENDING_REVIEW,
      InvoiceStatus.REJECTED,
    ]);

    const approvedIds: string[] = [];
    const skippedIds: string[] = [];

    for (const inv of invoices) {
      if (inv.billingCycleId && !activeLockedCycleIds.has(inv.billingCycleId)) {
        skippedIds.push(inv.id);
        continue;
      }
      if (!approvableStatuses.has(inv.status)) {
        skippedIds.push(inv.id);
        continue;
      }

      const fallbackBankId =
        inv.bankAccountId === null &&
        inv.classGroup.bankRoutingMode === BankRoutingMode.FIXED &&
        inv.classGroup.fixedBankAccountId &&
        validFixedBanks.has(inv.classGroup.fixedBankAccountId)
          ? inv.classGroup.fixedBankAccountId
          : undefined;

      const updated = await tx.tuitionInvoice.updateMany({
        where: {
          id: inv.id,
          tenantId,
          status: {
            in: [
              InvoiceStatus.UNPAID,
              InvoiceStatus.PENDING_REVIEW,
              InvoiceStatus.REJECTED,
            ],
          },
        },
        data: {
          status: InvoiceStatus.APPROVED,
          paidAmount: inv.amount,
          isDeferred: false,
          debtDueDate: null,
          approvedAt: now,
          rejectReason: null,
          ...(fallbackBankId ? { bankAccountId: fallbackBankId } : {}),
        },
      });

      if (updated.count > 0) {
        approvedIds.push(inv.id);
      } else {
        skippedIds.push(inv.id);
      }
    }

    // Sync any linked paymentBatch state
    const touchedBatchIds = Array.from(
      new Set(
        invoices
          .map((i) => i.paymentBatchId)
          .filter((id): id is string => id !== null)
      )
    );
    for (const batchId of touchedBatchIds) {
      await reconcilePaymentBatchState(tx, tenantId, batchId, now);
    }

    return {
      approvedCount: approvedIds.length,
      approvedIds,
      skippedIds,
    };
  });
}

/**
 * Reject a PENDING_REVIEW invoice with a mandatory reason so the student is
 * notified and can resubmit a clearer receipt photo.
 */
export async function rejectTuitionInvoice(
  database: PrismaClient,
  input: {
    tenantId: string;
    invoiceId: string;
    rejectReason: string;
  }
) {
  const tenantId = requireTenantId(input.tenantId);
  const invoiceId = requireEntityId(
    input.invoiceId,
    "Không tìm thấy hóa đơn học phí trong không gian của bạn."
  );

  const reason =
    typeof input.rejectReason === "string" ? input.rejectReason.trim() : "";
  if (reason.length < 2 || reason.length > 500) {
    throw new TuitionValidationError(
      "Vui lòng nhập lý do từ chối minh chứng (từ 2 đến 500 ký tự).",
      "REJECT_REASON_REQUIRED"
    );
  }

  const updated = await database.$transaction(async (tx) => {
    const target = await tx.tuitionInvoice.findFirst({
      where: { id: invoiceId, tenantId },
      select: { userId: true },
    });
    if (!target) {
      throw new TuitionNotFoundError(
        "Không tìm thấy hóa đơn học phí trong không gian của bạn."
      );
    }

    await acquireSortedTuitionLocks(tx, [
      `tuition-user:${tenantId}:${target.userId}`,
      `tuition-invoice:${tenantId}:${invoiceId}`,
    ]);

    const existing = await tx.tuitionInvoice.findFirst({
      where: { id: invoiceId, tenantId },
      select: { id: true, status: true, paymentBatchId: true },
    });

    if (!existing) {
      throw new TuitionNotFoundError(
        "Không tìm thấy hóa đơn học phí trong không gian của bạn."
      );
    }

    if (existing.status !== InvoiceStatus.PENDING_REVIEW) {
      throw new TuitionValidationError(
        "Chỉ có thể từ chối minh chứng đối với hóa đơn đang chờ duyệt.",
        "INVALID_INVOICE_TRANSITION"
      );
    }

    const [row] = await tx.tuitionInvoice.updateManyAndReturn({
      where: {
        id: invoiceId,
        tenantId,
        status: InvoiceStatus.PENDING_REVIEW,
      },
      data: {
        status: InvoiceStatus.REJECTED,
        rejectReason: reason,
        approvedAt: null,
      },
      select: {
        id: true,
        transferCode: true,
        amount: true,
        status: true,
        rejectReason: true,
        approvedAt: true,
        updatedAt: true,
      },
    });

    if (!row) {
      throw new TuitionValidationError(
        "Trạng thái hóa đơn đã thay đổi, vui lòng tải lại.",
        "INVOICE_STATUS_CONFLICT",
        409
      );
    }

    if (existing.paymentBatchId) {
      await reconcilePaymentBatchState(tx, tenantId, existing.paymentBatchId);
    }

    return row;
  });

  return {
    ...updated,
    ...deriveTuitionStatusBreakdown(updated.status),
  };
}

/**
 * Manually mark an invoice as PAID_OFFLINE (cash/outside transfer) or WAIVED (scholarship/free).
 */
export async function settleTuitionInvoiceManually(
  database: PrismaClient,
  input: {
    tenantId: string;
    invoiceId: string;
    status: "PAID_OFFLINE" | "WAIVED";
    now?: Date;
  }
) {
  const tenantId = requireTenantId(input.tenantId);
  const invoiceId = requireEntityId(
    input.invoiceId,
    "Không tìm thấy hóa đơn học phí trong không gian của bạn."
  );
  const now = input.now ?? new Date();

  if (
    input.status !== InvoiceStatus.PAID_OFFLINE &&
    input.status !== InvoiceStatus.WAIVED
  ) {
    throw new TuitionValidationError(
      "Trạng thái xử lý thủ công chỉ nhận PAID_OFFLINE hoặc WAIVED.",
      "INVALID_SETTLE_STATUS"
    );
  }

  const updated = await database.$transaction(async (tx) => {
    const target = await tx.tuitionInvoice.findFirst({
      where: { id: invoiceId, tenantId },
      select: { userId: true },
    });
    if (!target) {
      throw new TuitionNotFoundError(
        "Không tìm thấy hóa đơn học phí trong không gian của bạn."
      );
    }

    await acquireSortedTuitionLocks(tx, [
      `tuition-user:${tenantId}:${target.userId}`,
      `tuition-invoice:${tenantId}:${invoiceId}`,
    ]);

    const existing = await tx.tuitionInvoice.findFirst({
      where: { id: invoiceId, tenantId },
      select: {
        id: true,
        amount: true,
        status: true,
        billingCycleId: true,
        paymentBatchId: true,
      },
    });
    if (!existing) {
      throw new TuitionNotFoundError(
        "Không tìm thấy hóa đơn học phí trong không gian của bạn."
      );
    }
    if (SETTLED_INVOICE_STATUSES.has(existing.status)) {
      throw new TuitionValidationError(
        "Hóa đơn này đã được xác nhận thanh toán trước đó. Hãy mở lại trạng thái trước nếu cần.",
        "INVOICE_STATUS_CONFLICT",
        409
      );
    }
    if (existing.billingCycleId) {
      const lockedCycles = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM "BillingCycle" WHERE id = ${existing.billingCycleId} FOR SHARE
      `;
      if (lockedCycles.length === 0) {
        throw new TuitionNotFoundError(
          "Không tìm thấy hóa đơn học phí trong không gian của bạn."
        );
      }
    }

    await detachInvoiceFromUnpaidBatch(
      tx,
      tenantId,
      existing.id,
      existing.paymentBatchId
    );

    const [row] = await tx.tuitionInvoice.updateManyAndReturn({
      where: {
        id: invoiceId,
        tenantId,
        status: { notIn: Array.from(SETTLED_INVOICE_STATUSES) },
      },
      data: {
        status: input.status,
        paidAmount:
          input.status === InvoiceStatus.PAID_OFFLINE ? existing.amount : 0,
        isDeferred: false,
        debtDueDate: null,
        paymentBatchId: null,
        approvedAt: now,
        rejectReason: null,
      },
      select: {
        id: true,
        transferCode: true,
        amount: true,
        paidAmount: true,
        status: true,
        isDeferred: true,
        rejectReason: true,
        approvedAt: true,
        updatedAt: true,
      },
    });

    if (!row) {
      throw new TuitionValidationError(
        "Trạng thái hóa đơn đã thay đổi, vui lòng tải lại.",
        "INVOICE_STATUS_CONFLICT",
        409
      );
    }

    if (existing.paymentBatchId) {
      await reconcilePaymentBatchState(
        tx,
        tenantId,
        existing.paymentBatchId,
        now
      );
    }

    return row;
  });

  return {
    ...updated,
    remainingAmount: computeRemainingAmount(
      updated.amount,
      updated.paidAmount,
      updated.status
    ),
    ...deriveTuitionStatusBreakdown(updated.status),
  };
}

/**
 * Reopen a mistakenly confirmed invoice back to REJECTED (if receipt exists) or UNPAID,
 * recording the adjustment reason so the student can resubmit cleanly.
 */
export async function reopenTuitionInvoice(
  database: PrismaClient,
  input: {
    tenantId: string;
    invoiceId: string;
    reason: string;
  }
) {
  const tenantId = requireTenantId(input.tenantId);
  const invoiceId = requireEntityId(
    input.invoiceId,
    "Không tìm thấy hóa đơn học phí trong không gian của bạn."
  );

  const REOPEN_REASON_PREFIX = "[Điều chỉnh bởi giáo viên] ";
  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  if (reason.length < 2 || REOPEN_REASON_PREFIX.length + reason.length > 500) {
    throw new TuitionValidationError(
      "Vui lòng nhập lý do điều chỉnh lại trạng thái hóa đơn (2–470 ký tự).",
      "REOPEN_REASON_REQUIRED"
    );
  }

  const updated = await database.$transaction(async (tx) => {
    const target = await tx.tuitionInvoice.findFirst({
      where: { id: invoiceId, tenantId },
      select: { userId: true },
    });
    if (!target) {
      throw new TuitionNotFoundError(
        "Không tìm thấy hóa đơn học phí trong không gian của bạn."
      );
    }

    await acquireSortedTuitionLocks(tx, [
      `tuition-user:${tenantId}:${target.userId}`,
      `tuition-invoice:${tenantId}:${invoiceId}`,
    ]);

    const existing = await tx.tuitionInvoice.findFirst({
      where: { id: invoiceId, tenantId },
      select: {
        id: true,
        status: true,
        receiptImageKey: true,
        paymentBatchId: true,
      },
    });

    if (!existing) {
      throw new TuitionNotFoundError(
        "Không tìm thấy hóa đơn học phí trong không gian của bạn."
      );
    }

    if (!SETTLED_INVOICE_STATUSES.has(existing.status)) {
      throw new TuitionValidationError(
        "Chỉ có thể điều chỉnh lại các hóa đơn đã được xác nhận thanh toán.",
        "INVALID_INVOICE_TRANSITION"
      );
    }

    const nextStatus = existing.receiptImageKey
      ? InvoiceStatus.REJECTED
      : InvoiceStatus.UNPAID;

    const [row] = await tx.tuitionInvoice.updateManyAndReturn({
      where: {
        id: invoiceId,
        tenantId,
        status: { in: Array.from(SETTLED_INVOICE_STATUSES) },
      },
      data: {
        status: nextStatus,
        paidAmount: 0,
        paymentBatchId: null,
        approvedAt: null,
        rejectReason: `[Điều chỉnh bởi giáo viên] ${reason}`,
      },
      select: {
        id: true,
        transferCode: true,
        amount: true,
        status: true,
        rejectReason: true,
        approvedAt: true,
        updatedAt: true,
      },
    });

    if (!row) {
      throw new TuitionValidationError(
        "Trạng thái hóa đơn đã thay đổi, vui lòng tải lại.",
        "INVOICE_STATUS_CONFLICT",
        409
      );
    }

    if (existing.paymentBatchId) {
      await reconcilePaymentBatchState(tx, tenantId, existing.paymentBatchId);
    }

    return row;
  });

  return {
    ...updated,
    ...deriveTuitionStatusBreakdown(updated.status),
  };
}

/**
 * Adjust the VND amount (and optional note) of ANY individual tuition invoice —
 * including UNPAID, PENDING_REVIEW, REJECTED, and settled (APPROVED/PAID_OFFLINE/WAIVED)
 * invoices so the teacher can freely customize a student's tuition at any time.
 * Optionally persists the new amount as `Enrollment.customTuitionAmount` for future months.
 */
export async function adjustTuitionInvoice(
  database: PrismaClient,
  input: {
    tenantId: string;
    invoiceId: string;
    amount: number;
    adjustmentNote?: string | null;
    applyToFutureMonths?: boolean;
  }
) {
  const tenantId = requireTenantId(input.tenantId);
  const invoiceId = requireEntityId(
    input.invoiceId,
    "Không tìm thấy hóa đơn học phí trong không gian của bạn."
  );

  const amount = Number(input.amount);
  if (
    !Number.isInteger(amount) ||
    amount < 0 ||
    (amount > 0 && amount < 1000) ||
    amount > 100_000_000
  ) {
    throw new TuitionValidationError(
      "Số tiền điều chỉnh phải là 0 đ hoặc từ 1.000 đ đến 100.000.000 đ.",
      "INVALID_AMOUNT"
    );
  }

  let adjustmentNote: string | null = null;
  if (typeof input.adjustmentNote === "string") {
    const trimmed = input.adjustmentNote.trim();
    if (trimmed.length > 300) {
      throw new TuitionValidationError(
        "Ghi chú điều chỉnh học phí tối đa 300 ký tự.",
        "ADJUSTMENT_NOTE_TOO_LONG"
      );
    }
    adjustmentNote = trimmed.length > 0 ? trimmed : null;
  }

  const updated = await database.$transaction(async (tx) => {
    const target = await tx.tuitionInvoice.findFirst({
      where: { id: invoiceId, tenantId },
      select: { userId: true },
    });
    if (!target) {
      throw new TuitionNotFoundError(
        "Không tìm thấy hóa đơn học phí trong không gian của bạn."
      );
    }

    await acquireSortedTuitionLocks(tx, [
      `tuition-user:${tenantId}:${target.userId}`,
      `tuition-invoice:${tenantId}:${invoiceId}`,
    ]);

    const existing = await tx.tuitionInvoice.findFirst({
      where: { id: invoiceId, tenantId },
      select: {
        id: true,
        userId: true,
        classGroupId: true,
        amount: true,
        paidAmount: true,
        status: true,
        bankAccountId: true,
        qrPinnedAt: true,
        paymentBatchId: true,
      },
    });

    if (!existing) {
      throw new TuitionNotFoundError(
        "Không tìm thấy hóa đơn học phí trong không gian của bạn."
      );
    }

    const now = new Date();
    const amountChanged = existing.amount !== amount;
    const isUnsettled = !SETTLED_INVOICE_STATUSES.has(existing.status);

    // Compute updated paidAmount, status & batch/pin cleanup cleanly across all transitions
    let nextPaidAmount = existing.paidAmount;
    let nextStatus = existing.status;
    let nextApprovedAt: Date | null | undefined = undefined;
    let clearDebtAndBatch = false;
    let shouldResetQrPin =
      (existing.status === InvoiceStatus.UNPAID ||
        existing.status === InvoiceStatus.REJECTED) &&
      amountChanged;

    if (amount === 0) {
      nextPaidAmount = 0;
      if (isUnsettled) {
        nextStatus = InvoiceStatus.WAIVED;
        nextApprovedAt = now;
        clearDebtAndBatch = true;
      } else {
        nextStatus = InvoiceStatus.WAIVED;
      }
    } else if (
      existing.status === InvoiceStatus.WAIVED &&
      existing.amount === 0
    ) {
      // Re-charging an invoice previously auto-waived at 0 đ
      nextPaidAmount = 0;
      nextStatus = InvoiceStatus.UNPAID;
      nextApprovedAt = null;
      shouldResetQrPin = true;
    } else if (
      existing.status === InvoiceStatus.APPROVED ||
      existing.status === InvoiceStatus.PAID_OFFLINE
    ) {
      nextPaidAmount = amount;
    } else if (isUnsettled && existing.paidAmount >= amount) {
      // Recorded partial payment now covers 100% of the newly reduced tuition amount
      nextPaidAmount = amount;
      nextStatus =
        existing.status === InvoiceStatus.PENDING_REVIEW
          ? InvoiceStatus.APPROVED
          : InvoiceStatus.PAID_OFFLINE;
      nextApprovedAt = now;
      clearDebtAndBatch = true;
    }

    if ((shouldResetQrPin || clearDebtAndBatch) && existing.paymentBatchId) {
      await detachInvoiceFromUnpaidBatch(
        tx,
        tenantId,
        existing.id,
        existing.paymentBatchId
      );
    }

    const [row] = await tx.tuitionInvoice.updateManyAndReturn({
      where: {
        id: invoiceId,
        tenantId,
      },
      data: {
        amount,
        paidAmount: nextPaidAmount,
        status: nextStatus,
        ...(nextApprovedAt !== undefined ? { approvedAt: nextApprovedAt } : {}),
        ...(input.adjustmentNote !== undefined ? { adjustmentNote } : {}),
        ...(clearDebtAndBatch
          ? {
              isDeferred: false,
              debtDueDate: null,
              rejectReason: null,
              paymentBatchId: null,
            }
          : {}),
        ...(shouldResetQrPin
          ? { bankAccountId: null, qrPinnedAt: null, paymentBatchId: null }
          : {}),
      },
      select: {
        id: true,
        transferCode: true,
        amount: true,
        paidAmount: true,
        adjustmentNote: true,
        status: true,
        isDeferred: true,
        debtDueDate: true,
        debtNote: true,
        rejectReason: true,
        qrPinnedAt: true,
        approvedAt: true,
        updatedAt: true,
      },
    });

    if (!row) {
      throw new TuitionValidationError(
        "Trạng thái hóa đơn đã thay đổi, vui lòng tải lại.",
        "INVOICE_STATUS_CONFLICT",
        409
      );
    }

    if (existing.paymentBatchId) {
      await reconcilePaymentBatchState(tx, tenantId, existing.paymentBatchId, now);
    }

    if (input.applyToFutureMonths === true) {
      await tx.enrollment.updateMany({
        where: {
          userId: existing.userId,
          classGroupId: existing.classGroupId,
          classGroup: { tenantId },
        },
        data: {
          customTuitionAmount: amount,
          customTuitionNote: adjustmentNote,
        },
      });
    }

    return row;
  });

  return {
    ...updated,
    remainingAmount: computeRemainingAmount(
      updated.amount,
      updated.paidAmount,
      updated.status
    ),
    ...deriveTuitionStatusBreakdown(updated.status),
  };
}

/**
 * Mark/unmark an unsettled invoice as deferred monthly debt (`isDeferred`) and/or
 * record a partial payment (`0 <= paidAmount < amount`) so the student can keep
 * studying while carrying a clear remaining balance to pay later or bundle.
 */
export async function deferOrRecordPartialTuitionInvoice(
  database: PrismaClient,
  input: {
    tenantId: string;
    invoiceId: string;
    isDeferred: boolean;
    debtDueDate?: Date | null;
    debtNote?: string | null;
    paidAmount?: number;
  }
) {
  const tenantId = requireTenantId(input.tenantId);
  const invoiceId = requireEntityId(
    input.invoiceId,
    "Không tìm thấy hóa đơn học phí trong không gian của bạn."
  );

  if (
    input.debtDueDate !== undefined &&
    input.debtDueDate !== null &&
    (!(input.debtDueDate instanceof Date) ||
      Number.isNaN(input.debtDueDate.getTime()))
  ) {
    throw new TuitionValidationError(
      "Ngày hẹn trả nợ không hợp lệ.",
      "INVALID_DEBT_DUE_DATE"
    );
  }

  let cleanDebtNote: string | null | undefined = undefined;
  if (input.debtNote !== undefined) {
    if (input.debtNote === null) {
      cleanDebtNote = null;
    } else {
      const trimmed = input.debtNote.trim();
      if (trimmed.length > 300) {
        throw new TuitionValidationError(
          "Ghi chú ghi nợ tối đa 300 ký tự.",
          "DEBT_NOTE_TOO_LONG"
        );
      }
      cleanDebtNote = trimmed.length > 0 ? trimmed : null;
    }
  }

  const updated = await database.$transaction(async (tx) => {
    const target = await tx.tuitionInvoice.findFirst({
      where: { id: invoiceId, tenantId },
      select: { userId: true },
    });
    if (!target) {
      throw new TuitionNotFoundError(
        "Không tìm thấy hóa đơn học phí trong không gian của bạn."
      );
    }

    await acquireSortedTuitionLocks(tx, [
      `tuition-user:${tenantId}:${target.userId}`,
      `tuition-invoice:${tenantId}:${invoiceId}`,
    ]);

    const existing = await tx.tuitionInvoice.findFirst({
      where: { id: invoiceId, tenantId },
      select: {
        id: true,
        amount: true,
        paidAmount: true,
        status: true,
        paymentBatchId: true,
      },
    });

    if (!existing) {
      throw new TuitionNotFoundError(
        "Không tìm thấy hóa đơn học phí trong không gian của bạn."
      );
    }

    if (SETTLED_INVOICE_STATUSES.has(existing.status)) {
      throw new TuitionValidationError(
        "Hóa đơn đã tất toán không thể ghi nợ. Hãy mở lại trạng thái trước nếu cần.",
        "INVALID_INVOICE_TRANSITION"
      );
    }

    let nextPaidAmount = existing.paidAmount;
    if (input.paidAmount !== undefined) {
      const parsedPaid = Number(input.paidAmount);
      if (!Number.isInteger(parsedPaid) || parsedPaid < 0) {
        throw new TuitionValidationError(
          "Số tiền đã đóng một phần phải là số nguyên không âm.",
          "INVALID_PAID_AMOUNT"
        );
      }
      if (parsedPaid >= existing.amount) {
        throw new TuitionValidationError(
          "Số tiền đã đóng bằng hoặc lớn hơn tổng học phí — hãy chọn \"Thu tiền mặt / Xác nhận thanh toán\" thay vì ghi nợ.",
          "PARTIAL_AMOUNT_COVERS_FULL"
        );
      }
      nextPaidAmount = parsedPaid;
    }

    const paidChanged = nextPaidAmount !== existing.paidAmount;
    if (
      paidChanged &&
      (existing.status === InvoiceStatus.UNPAID ||
        existing.status === InvoiceStatus.REJECTED)
    ) {
      await detachInvoiceFromUnpaidBatch(
        tx,
        tenantId,
        existing.id,
        existing.paymentBatchId
      );
    }

    const [row] = await tx.tuitionInvoice.updateManyAndReturn({
      where: {
        id: invoiceId,
        tenantId,
        status: { notIn: Array.from(SETTLED_INVOICE_STATUSES) },
      },
      data: {
        isDeferred: Boolean(input.isDeferred),
        debtDueDate: input.isDeferred ? (input.debtDueDate ?? null) : null,
        ...(cleanDebtNote !== undefined
          ? { debtNote: cleanDebtNote }
          : !input.isDeferred
            ? { debtNote: null }
            : {}),
        paidAmount: nextPaidAmount,
        ...(paidChanged &&
        (existing.status === InvoiceStatus.UNPAID ||
          existing.status === InvoiceStatus.REJECTED)
          ? { bankAccountId: null, qrPinnedAt: null, paymentBatchId: null }
          : {}),
      },
      select: {
        id: true,
        transferCode: true,
        amount: true,
        paidAmount: true,
        status: true,
        isDeferred: true,
        debtDueDate: true,
        debtNote: true,
        adjustmentNote: true,
        rejectReason: true,
        qrPinnedAt: true,
        approvedAt: true,
        updatedAt: true,
      },
    });

    if (!row) {
      throw new TuitionValidationError(
        "Trạng thái hóa đơn đã thay đổi, vui lòng tải lại.",
        "INVOICE_STATUS_CONFLICT",
        409
      );
    }

    if (
      paidChanged &&
      existing.paymentBatchId &&
      existing.status !== InvoiceStatus.UNPAID &&
      existing.status !== InvoiceStatus.REJECTED
    ) {
      await reconcilePaymentBatchState(tx, tenantId, existing.paymentBatchId);
    }

    return row;
  });

  return {
    ...updated,
    remainingAmount: computeRemainingAmount(
      updated.amount,
      updated.paidAmount,
      updated.status
    ),
    ...deriveTuitionStatusBreakdown(updated.status),
  };
}

/**
 * Create (or reuse an exact matching unpaid) bundled multi-month payment batch
 * for a student, pin a bank account, and return a single VietQR payload for the
 * combined remaining balance across all selected invoices.
 */
export async function createOrGetStudentPaymentBatchQr(
  database: PrismaClient,
  input: {
    tenantId: string;
    userId: string;
    invoiceIds: string[];
    now?: Date;
  }
): Promise<StudentBatchQrResult> {
  const tenantId = requireTenantId(input.tenantId);
  const student = await verifyActiveStudent(database, tenantId, input.userId);
  const now = input.now ?? new Date();

  const uniqueIds = Array.from(
    new Set(
      (input.invoiceIds ?? [])
        .filter((id): id is string => typeof id === "string")
        .map((id) => id.trim())
        .filter((id) => id.length > 0)
    )
  ).sort();

  if (uniqueIds.length < 2) {
    throw new TuitionValidationError(
      "Vui lòng chọn ít nhất 2 khoản học phí để nộp gộp.",
      "BATCH_MIN_TWO_INVOICES"
    );
  }
  if (uniqueIds.length > 24) {
    throw new TuitionValidationError(
      "Chỉ có thể nộp gộp tối đa 24 khoản học phí trong một lượt.",
      "BATCH_TOO_MANY_INVOICES"
    );
  }

  const batchLockKey = `tuition-batch:${tenantId}:${student.id}`;

  const prepared = await database.$transaction(async (tx) => {
    await acquireSortedTuitionLocks(tx, [
      `tuition-user:${tenantId}:${student.id}`,
      batchLockKey,
    ]);

    const invoices = await tx.tuitionInvoice.findMany({
      where: {
        tenantId,
        id: { in: uniqueIds },
      },
      orderBy: [{ createdAt: "asc" }],
      select: {
        id: true,
        userId: true,
        transferCode: true,
        amount: true,
        paidAmount: true,
        status: true,
        paymentBatchId: true,
        classGroup: {
          select: {
            id: true,
            name: true,
            course: { select: { title: true } },
          },
        },
        billingCycle: {
          select: {
            title: true,
            periodMonth: true,
          },
        },
      },
    });

    if (invoices.length !== uniqueIds.length) {
      throw new TuitionNotFoundError(
        "Một hoặc nhiều khoản học phí không tồn tại."
      );
    }

    for (const inv of invoices) {
      if (inv.userId !== student.id) {
        throw new TuitionAccessError(
          "Bạn chỉ được nộp gộp các khoản học phí của chính mình."
        );
      }
      if (
        inv.status !== InvoiceStatus.UNPAID &&
        inv.status !== InvoiceStatus.REJECTED
      ) {
        throw new TuitionValidationError(
          "Chỉ có thể nộp gộp các khoản học phí chưa thanh toán hoặc bị từ chối.",
          "INVALID_INVOICE_STATUS"
        );
      }
      const rem = computeRemainingAmount(inv.amount, inv.paidAmount, inv.status);
      if (rem <= 0) {
        throw new TuitionValidationError(
          "Có khoản học phí không còn số dư cần đóng trong danh sách gộp.",
          "ZERO_REMAINING_AMOUNT"
        );
      }
    }

    const totalAmount = invoices.reduce(
      (sum, inv) =>
        sum + computeRemainingAmount(inv.amount, inv.paidAmount, inv.status),
      0
    );

    // Check if an existing UNPAID/REJECTED batch already matches this exact invoice set & total
    const sharedBatchId = invoices[0]?.paymentBatchId;
    if (
      sharedBatchId &&
      invoices.every((inv) => inv.paymentBatchId === sharedBatchId)
    ) {
      const existingBatch = await tx.tuitionPaymentBatch.findFirst({
        where: {
          id: sharedBatchId,
          tenantId,
          userId: student.id,
          status: { in: [InvoiceStatus.UNPAID, InvoiceStatus.REJECTED] },
        },
        select: {
          id: true,
          transferCode: true,
          totalAmount: true,
          status: true,
          _count: { select: { invoices: true } },
        },
      });
      if (
        existingBatch &&
        existingBatch._count.invoices === invoices.length &&
        existingBatch.totalAmount === totalAmount
      ) {
        return { batch: existingBatch, invoices };
      }
    }

    // Detach any old unpaid/rejected batches linked to these invoices
    const oldBatchIds = Array.from(
      new Set(
        invoices
          .map((i) => i.paymentBatchId)
          .filter((id): id is string => id !== null)
      )
    );
    for (const oldId of oldBatchIds) {
      const oldBatch = await tx.tuitionPaymentBatch.findFirst({
        where: { id: oldId, tenantId },
        select: { id: true, status: true },
      });
      if (
        oldBatch &&
        (oldBatch.status === InvoiceStatus.UNPAID ||
          oldBatch.status === InvoiceStatus.REJECTED)
      ) {
        await tx.tuitionInvoice.updateMany({
          where: { tenantId, paymentBatchId: oldBatch.id },
          data: { paymentBatchId: null },
        });
        await tx.tuitionPaymentBatch.deleteMany({
          where: { id: oldBatch.id, tenantId },
        });
      }
    }

    const transferCode = await generateUniqueBatchTransferCode(tx);
    const createdBatch = await tx.tuitionPaymentBatch.create({
      data: {
        tenantId,
        userId: student.id,
        transferCode,
        totalAmount,
        status: InvoiceStatus.UNPAID,
      },
      select: {
        id: true,
        transferCode: true,
        totalAmount: true,
        status: true,
      },
    });

    await tx.tuitionInvoice.updateMany({
      where: {
        tenantId,
        userId: student.id,
        id: { in: uniqueIds },
      },
      data: {
        paymentBatchId: createdBatch.id,
      },
    });

    return { batch: createdBatch, invoices };
  });

  const pinned = await pinBankAccountForBatch(database, {
    tenantId,
    batchId: prepared.batch.id,
    now,
  });

  const vietQrPayload = buildVietQrPayload({
    bankBin: pinned.bankAccount.bankBin,
    accountNumber: pinned.bankAccount.accountNumber,
    amount: prepared.batch.totalAmount,
    purpose: prepared.batch.transferCode,
  });
  const qrDataUrl = await renderVietQrDataUrl(vietQrPayload);

  return {
    batch: {
      id: prepared.batch.id,
      transferCode: prepared.batch.transferCode,
      totalAmount: prepared.batch.totalAmount,
      status: prepared.batch.status,
      invoices: prepared.invoices.map((inv) => ({
        id: inv.id,
        transferCode: inv.transferCode,
        amount: inv.amount,
        paidAmount: inv.paidAmount,
        remainingAmount: computeRemainingAmount(
          inv.amount,
          inv.paidAmount,
          inv.status
        ),
        title:
          inv.billingCycle?.title ??
          `Học phí khóa: ${inv.classGroup.course.title}`,
        classGroupName: inv.classGroup.name,
        courseTitle: inv.classGroup.course.title,
        periodMonth: inv.billingCycle?.periodMonth ?? null,
      })),
    },
    bankAccount: pinned.bankAccount,
    qrPinnedAt: pinned.qrPinnedAt,
    pinnedHistory: pinned.pinnedHistory,
    vietQrPayload,
    qrDataUrl,
  };
}

/**
 * Submit a single receipt image for an entire bundled multi-month payment batch,
 * moving the batch and all its linked invoices atomically to PENDING_REVIEW.
 */
export async function submitStudentPaymentBatchReceipt(
  database: PrismaClient,
  input: {
    tenantId: string;
    userId: string;
    batchId: string;
    receiptImageKey: string;
  }
) {
  const tenantId = requireTenantId(input.tenantId);
  const student = await verifyActiveStudent(database, tenantId, input.userId);
  const batchId = requireEntityId(
    input.batchId,
    "Không tìm thấy gói nộp gộp học phí."
  );
  const safeKey = validateReceiptR2Key(tenantId, input.receiptImageKey);
  const lockKey = `tuition-receipt:${tenantId}:${safeKey}`;

  const txResult = await database.$transaction(async (tx) => {
    await acquireSortedTuitionLocks(tx, [
      `tuition-user:${tenantId}:${student.id}`,
      lockKey,
    ]);

    const batch = await tx.tuitionPaymentBatch.findFirst({
      where: { id: batchId, tenantId },
      select: {
        id: true,
        userId: true,
        transferCode: true,
        totalAmount: true,
        status: true,
        bankAccountId: true,
        qrPinnedAt: true,
        pinnedHistoryJson: true,
        receiptImageKey: true,
        invoices: {
          where: { tenantId, userId: student.id },
          select: {
            id: true,
            amount: true,
            paidAmount: true,
            status: true,
            billingCycleId: true,
          },
        },
      },
    });

    if (!batch) {
      throw new TuitionNotFoundError("Không tìm thấy gói nộp gộp học phí.");
    }
    if (batch.userId !== student.id) {
      throw new TuitionAccessError(
        "Bạn không có quyền gửi minh chứng cho gói nộp gộp của học sinh khác."
      );
    }
    if (
      batch.status !== InvoiceStatus.UNPAID &&
      batch.status !== InvoiceStatus.REJECTED
    ) {
      throw new TuitionValidationError(
        "Chỉ có thể gửi ảnh minh chứng cho gói nộp gộp chưa thanh toán hoặc bị từ chối.",
        "INVALID_INVOICE_STATUS"
      );
    }
    if (batch.invoices.length < 2) {
      throw new TuitionValidationError(
        "Gói nộp gộp không còn đủ hóa đơn hợp lệ. Vui lòng tạo lại mã VietQR gộp.",
        "INVALID_BATCH_STATE"
      );
    }

    const cycleIdsToLock = Array.from(
      new Set(
        batch.invoices
          .map((inv) => inv.billingCycleId)
          .filter((id): id is string => id !== null)
      )
    ).sort();
    for (const cycleId of cycleIdsToLock) {
      const lockedCycles = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM "BillingCycle" WHERE id = ${cycleId} FOR SHARE
      `;
      if (lockedCycles.length === 0) {
        throw new TuitionValidationError(
          "Một đợt thu trong gói nộp gộp không còn tồn tại. Vui lòng tải lại trang.",
          "INVOICE_STATUS_CONFLICT",
          409
        );
      }
    }

    if (
      batch.invoices.some(
        (inv) =>
          inv.status !== InvoiceStatus.UNPAID &&
          inv.status !== InvoiceStatus.REJECTED
      )
    ) {
      throw new TuitionValidationError(
        "Một khoản học phí trong gói gộp đã thay đổi trạng thái. Vui lòng tải lại trang.",
        "INVOICE_STATUS_CONFLICT",
        409
      );
    }

    const recomputedTotal = batch.invoices.reduce(
      (sum, inv) =>
        sum + computeRemainingAmount(inv.amount, inv.paidAmount, inv.status),
      0
    );
    if (recomputedTotal !== batch.totalAmount) {
      throw new TuitionValidationError(
        "Số tiền các tháng trong gói gộp đã được giáo viên điều chỉnh. Vui lòng tạo lại mã VietQR mới.",
        "INVOICE_STATUS_CONFLICT",
        409
      );
    }

    // Block reusing a receipt image already attached to any invoice or batch outside this batch
    const duplicateOutsideBatch = await isReceiptKeyReferencedInTenant(
      tx,
      tenantId,
      safeKey,
      { excludeBatchId: batch.id }
    );
    if (duplicateOutsideBatch) {
      throw new TuitionValidationError(
        "Ảnh minh chứng này đã được sử dụng cho một khoản học phí khác.",
        "DUPLICATE_RECEIPT_IMAGE",
        409
      );
    }

    const batchUpdated = await tx.tuitionPaymentBatch.updateMany({
      where: {
        id: batch.id,
        tenantId,
        userId: student.id,
        status: { in: [InvoiceStatus.UNPAID, InvoiceStatus.REJECTED] },
      },
      data: {
        status: InvoiceStatus.PENDING_REVIEW,
        receiptImageKey: safeKey,
        rejectReason: null,
      },
    });
    if (batchUpdated.count === 0) {
      throw new TuitionValidationError(
        "Trạng thái gói nộp gộp đã thay đổi, vui lòng tải lại trang.",
        "INVOICE_STATUS_CONFLICT",
        409
      );
    }

    await tx.tuitionInvoice.updateMany({
      where: {
        tenantId,
        userId: student.id,
        paymentBatchId: batch.id,
        status: { in: [InvoiceStatus.UNPAID, InvoiceStatus.REJECTED] },
      },
      data: {
        status: InvoiceStatus.PENDING_REVIEW,
        receiptImageKey: safeKey,
        rejectReason: null,
        ...(batch.bankAccountId
          ? {
              bankAccountId: batch.bankAccountId,
              qrPinnedAt: batch.qrPinnedAt,
              ...(batch.pinnedHistoryJson !== null
                ? {
                    pinnedHistoryJson:
                      batch.pinnedHistoryJson as Prisma.InputJsonValue,
                  }
                : {}),
            }
          : {}),
      },
    });

    return {
      previousReceiptKey: batch.receiptImageKey,
      response: {
        batchId: batch.id,
        transferCode: batch.transferCode,
        totalAmount: batch.totalAmount,
        invoiceCount: batch.invoices.length,
        status: InvoiceStatus.PENDING_REVIEW,
        ...deriveTuitionStatusBreakdown(InvoiceStatus.PENDING_REVIEW),
      },
    };
  });

  if (
    txResult.previousReceiptKey &&
    txResult.previousReceiptKey !== safeKey
  ) {
    const stillReferenced = await isReceiptKeyReferencedInTenant(
      database,
      tenantId,
      txResult.previousReceiptKey
    );
    if (!stillReferenced) {
      await deleteObjectFromR2BestEffort(tenantId, txResult.previousReceiptKey);
    }
  }

  return txResult.response;
}

/**
 * Approve an entire bundled multi-month payment batch and settle all its invoices in one click.
 */
export async function approveTuitionPaymentBatch(
  database: PrismaClient,
  input: {
    tenantId: string;
    batchId: string;
    now?: Date;
  }
) {
  const tenantId = requireTenantId(input.tenantId);
  const batchId = requireEntityId(
    input.batchId,
    "Không tìm thấy gói nộp gộp trong không gian của bạn."
  );
  const now = input.now ?? new Date();

  return database.$transaction(async (tx) => {
    const targetBatch = await tx.tuitionPaymentBatch.findFirst({
      where: { id: batchId, tenantId },
      select: { userId: true },
    });
    if (!targetBatch) {
      throw new TuitionNotFoundError(
        "Không tìm thấy gói nộp gộp trong không gian của bạn."
      );
    }

    await acquireSortedTuitionLocks(tx, [
      `tuition-user:${tenantId}:${targetBatch.userId}`,
      `tuition-batch-admin:${tenantId}:${batchId}`,
    ]);

    const batch = await tx.tuitionPaymentBatch.findFirst({
      where: { id: batchId, tenantId },
      select: {
        id: true,
        transferCode: true,
        totalAmount: true,
        status: true,
        bankAccountId: true,
        invoices: {
          where: { tenantId },
          select: {
            id: true,
            amount: true,
            status: true,
            bankAccountId: true,
            billingCycleId: true,
          },
        },
      },
    });

    if (!batch) {
      throw new TuitionNotFoundError(
        "Không tìm thấy gói nộp gộp trong không gian của bạn."
      );
    }

    if (SETTLED_INVOICE_STATUSES.has(batch.status)) {
      throw new TuitionValidationError(
        "Gói nộp gộp này đã được xác nhận hoặc trạng thái đã thay đổi, vui lòng tải lại.",
        "INVOICE_STATUS_CONFLICT",
        409
      );
    }

    const cycleIdsToLock = Array.from(
      new Set(
        batch.invoices
          .map((inv) => inv.billingCycleId)
          .filter((id): id is string => id !== null)
      )
    ).sort();
    const activeLockedCycleIds = new Set<string>();
    for (const cycleId of cycleIdsToLock) {
      const lockedCycles = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM "BillingCycle" WHERE id = ${cycleId} FOR SHARE
      `;
      if (lockedCycles.length > 0) {
        activeLockedCycleIds.add(cycleId);
      }
    }

    const approvedIds: string[] = [];
    for (const inv of batch.invoices) {
      if (inv.billingCycleId && !activeLockedCycleIds.has(inv.billingCycleId)) {
        continue;
      }
      if (SETTLED_INVOICE_STATUSES.has(inv.status)) continue;
      const res = await tx.tuitionInvoice.updateMany({
        where: {
          id: inv.id,
          tenantId,
          status: { notIn: Array.from(SETTLED_INVOICE_STATUSES) },
        },
        data: {
          status: InvoiceStatus.APPROVED,
          paidAmount: inv.amount,
          isDeferred: false,
          debtDueDate: null,
          approvedAt: now,
          rejectReason: null,
          ...(batch.bankAccountId ? { bankAccountId: batch.bankAccountId } : {}),
        },
      });
      if (res.count > 0) approvedIds.push(inv.id);
    }

    if (approvedIds.length === 0) {
      throw new TuitionValidationError(
        "Gói nộp gộp này đã được xác nhận hoặc trạng thái đã thay đổi, vui lòng tải lại.",
        "INVOICE_STATUS_CONFLICT",
        409
      );
    }

    await reconcilePaymentBatchState(tx, tenantId, batch.id, now);

    return {
      batchId: batch.id,
      approvedCount: approvedIds.length,
      approvedIds,
    };
  });
}

/**
 * Reject an entire bundled multi-month payment batch with one reason.
 */
export async function rejectTuitionPaymentBatch(
  database: PrismaClient,
  input: {
    tenantId: string;
    batchId: string;
    rejectReason: string;
  }
) {
  const tenantId = requireTenantId(input.tenantId);
  const batchId = requireEntityId(
    input.batchId,
    "Không tìm thấy gói nộp gộp trong không gian của bạn."
  );

  const reason =
    typeof input.rejectReason === "string" ? input.rejectReason.trim() : "";
  if (reason.length < 2 || reason.length > 500) {
    throw new TuitionValidationError(
      "Vui lòng nhập lý do từ chối minh chứng (2–500 ký tự).",
      "REJECT_REASON_REQUIRED"
    );
  }

  return database.$transaction(async (tx) => {
    const targetBatch = await tx.tuitionPaymentBatch.findFirst({
      where: { id: batchId, tenantId },
      select: { userId: true },
    });
    if (!targetBatch) {
      throw new TuitionNotFoundError(
        "Không tìm thấy gói nộp gộp trong không gian của bạn."
      );
    }

    await acquireSortedTuitionLocks(tx, [
      `tuition-user:${tenantId}:${targetBatch.userId}`,
      `tuition-batch-admin:${tenantId}:${batchId}`,
    ]);

    const batch = await tx.tuitionPaymentBatch.findFirst({
      where: { id: batchId, tenantId },
      select: { id: true, status: true },
    });

    if (!batch) {
      throw new TuitionNotFoundError(
        "Không tìm thấy gói nộp gộp trong không gian của bạn."
      );
    }
    if (batch.status !== InvoiceStatus.PENDING_REVIEW) {
      throw new TuitionValidationError(
        "Chỉ có thể từ chối gói nộp gộp đang chờ duyệt.",
        "INVALID_INVOICE_TRANSITION"
      );
    }

    await tx.tuitionPaymentBatch.updateMany({
      where: { id: batch.id, tenantId },
      data: {
        status: InvoiceStatus.REJECTED,
        rejectReason: reason,
        approvedAt: null,
      },
    });

    const updated = await tx.tuitionInvoice.updateMany({
      where: {
        tenantId,
        paymentBatchId: batch.id,
        status: InvoiceStatus.PENDING_REVIEW,
      },
      data: {
        status: InvoiceStatus.REJECTED,
        rejectReason: reason,
        approvedAt: null,
      },
    });

    return {
      batchId: batch.id,
      rejectedCount: updated.count,
      rejectReason: reason,
    };
  });
}

/**
 * Grant or revoke a temporary manual paywall exception (`manualAccessUntil`) on a student's enrollment.
 */
export async function grantManualAccessUntil(
  database: PrismaClient,
  input: {
    tenantId: string;
    enrollmentId: string;
    manualAccessUntil: Date | null;
  }
): Promise<{
  id: string;
  userId: string;
  classGroupId: string;
  manualAccessUntil: Date | null;
}> {
  const tenantId = requireTenantId(input.tenantId);
  const enrollmentId = requireEntityId(
    input.enrollmentId,
    "Không tìm thấy thông tin ghi danh của học sinh."
  );

  if (
    input.manualAccessUntil !== null &&
    (!(input.manualAccessUntil instanceof Date) ||
      Number.isNaN(input.manualAccessUntil.getTime()))
  ) {
    throw new TuitionValidationError(
      "Thời hạn mở khóa tạm thời không hợp lệ.",
      "INVALID_MANUAL_ACCESS_DATE"
    );
  }

  const [updated] = await database.enrollment.updateManyAndReturn({
    where: {
      id: enrollmentId,
      classGroup: { tenantId },
      user: { tenantId },
    },
    data: {
      manualAccessUntil: input.manualAccessUntil,
    },
    select: {
      id: true,
      userId: true,
      classGroupId: true,
      manualAccessUntil: true,
    },
  });

  if (!updated) {
    throw new TuitionNotFoundError(
      "Không tìm thấy thông tin ghi danh của học sinh trong không gian của bạn."
    );
  }

  return updated;
}
