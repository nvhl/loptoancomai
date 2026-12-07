import type { BankRoutingMode, BillingMode, InvoiceStatus } from "@prisma/client";
import type {
  TuitionCardColor,
  TuitionPaymentStatus,
  TuitionReviewStatus,
} from "@/modules/tuition/service";

export interface TuitionClassOptionDto {
  id: string;
  name: string;
  courseId: string;
  courseTitle: string;
  billingMode: BillingMode;
  tuitionAmount: number;
  bankRoutingMode: BankRoutingMode;
  fixedBankAccountId: string | null;
  activeCount: number;
}

export interface BankAccountDto {
  id: string;
  bankBin: string;
  bankShortName: string;
  accountNumber: string;
  accountHolder: string;
  monthlyTargetCap: number | null;
  priorityOrder: number;
  isActive: boolean;
  approvedAmount: number;
  pendingAmount: number;
  activePinnedUnpaidAmount: number;
  totalTrackedLoad: number;
}

export interface BillingCycleDto {
  id: string;
  classGroupId: string;
  classGroupName: string;
  courseTitle: string;
  title: string;
  amount: number;
  dueDate: string;
  graceDays: number;
  periodMonth: string;
  createdAt: string;
  stats: {
    total: number;
    unpaid: number;
    pendingReview: number;
    approved: number;
    rejected: number;
  };
}

export interface PinnedHistoryEntryDto {
  bankAccountId: string;
  bankShortName: string;
  accountNumber: string;
  accountHolder: string;
  pinnedAt: string;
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

export interface AdminTuitionInvoiceDto {
  id: string;
  transferCode: string;
  amount: number;
  paidAmount: number;
  remainingAmount: number;
  status: InvoiceStatus;
  isDeferred: boolean;
  debtDueDate: string | null;
  debtNote: string | null;
  paymentBatchId: string | null;
  paymentBatch: TuitionPaymentBatchSummaryDto | null;
  paymentStatus: TuitionPaymentStatus;
  reviewStatus: TuitionReviewStatus;
  cardColor: TuitionCardColor;
  receiptImageKey: string | null;
  receiptImageUrl: string | null;
  rejectReason: string | null;
  adjustmentNote: string | null;
  qrPinnedAt: string | null;
  approvedAt: string | null;
  createdAt: string;
  updatedAt: string;
  pinnedHistory: PinnedHistoryEntryDto[];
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
    dueDate: string;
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

export interface AdminTuitionSummaryDto {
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

export const PAYMENT_STATUS_LABELS: Record<TuitionPaymentStatus, string> = {
  UNPAID: "Chưa thanh toán",
  PAID: "Đã thanh toán",
};

export const REVIEW_STATUS_LABELS: Record<TuitionReviewStatus, string> = {
  NOT_SUBMITTED: "Chưa gửi minh chứng",
  PENDING_REVIEW: "Chờ giáo viên duyệt",
  APPROVED: "Đã xác nhận",
  REJECTED: "Bị từ chối",
};

export const INVOICE_STATUS_LABELS: Record<InvoiceStatus, string> = {
  UNPAID: "Chưa thanh toán",
  PENDING_REVIEW: "Đã gửi minh chứng – Chờ xác nhận",
  APPROVED: "Đã xác nhận thanh toán",
  PAID_OFFLINE: "Đã thu tiền mặt / ngoài",
  WAIVED: "Miễn học phí",
  REJECTED: "Minh chứng bị từ chối",
};

export const BILLING_MODE_LABELS: Record<BillingMode, string> = {
  FREE: "Miễn phí",
  ONE_TIME: "Theo khóa học",
  MONTHLY: "Theo tháng",
};

export function formatVnd(amount: number): string {
  return `${new Intl.NumberFormat("vi-VN").format(amount)} đ`;
}

export function formatShortViDate(isoDate: string | null): string {
  if (!isoDate) return "—";
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString("vi-VN", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

export function formatViDateTime(isoDate: string | null): string {
  if (!isoDate) return "—";
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("vi-VN", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export async function extractApiError(
  response: Response,
  fallback: string
): Promise<string> {
  try {
    const data = (await response.json()) as { error?: unknown };
    if (typeof data?.error === "string" && data.error.trim()) {
      return data.error;
    }
  } catch {
    // Ignore malformed JSON
  }
  return fallback;
}

export const TUITION_PAGE_SIZE = 20;

export interface TuitionPaginatedResult<T> {
  items: T[];
  totalItems: number;
  totalPages: number;
  currentPage: number;
  startIndex: number;
  endIndex: number;
}

export function paginateTuitionItems<T>(
  allItems: ReadonlyArray<T>,
  requestedPage: number,
  pageSize = TUITION_PAGE_SIZE
): TuitionPaginatedResult<T> {
  const safePageSize = Math.max(1, pageSize);
  const totalItems = allItems.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / safePageSize));
  const currentPage = Math.min(Math.max(1, requestedPage), totalPages);
  const startIndex = (currentPage - 1) * safePageSize;
  const items = allItems.slice(startIndex, startIndex + safePageSize);
  const endIndex = startIndex + items.length;
  return {
    items,
    totalItems,
    totalPages,
    currentPage,
    startIndex,
    endIndex,
  };
}

const VN_UTC_OFFSET_MS = 7 * 60 * 60 * 1000;
const DATE_INPUT_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;
const PERIOD_MONTH_REGEX = /^\d{4}-(0[1-9]|1[0-2])$/;

export function getTodayVnDateStr(now: Date = new Date()): string {
  const vn = new Date(now.getTime() + VN_UTC_OFFSET_MS);
  const y = vn.getUTCFullYear();
  const m = String(vn.getUTCMonth() + 1).padStart(2, "0");
  const d = String(vn.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function getDefaultVnPeriodMonth(now: Date = new Date()): string {
  return getTodayVnDateStr(now).slice(0, 7);
}

export function getDefaultVnDueDate(
  periodMonth: string,
  now: Date = new Date()
): string {
  if (PERIOD_MONTH_REGEX.test(periodMonth.trim())) {
    return `${periodMonth.trim()}-10`;
  }
  return getTodayVnDateStr(new Date(now.getTime() + 10 * 86_400_000));
}

export function validateBillingCycleDueDateInput(input: {
  dueDate: string;
  periodMonth: string;
  requireNotPast?: boolean;
  now?: Date;
}): { ok: true; iso: string } | { ok: false; error: string } {
  const trimmedDate = typeof input.dueDate === "string" ? input.dueDate.trim() : "";
  const match = DATE_INPUT_REGEX.exec(trimmedDate);
  if (!match) {
    return {
      ok: false,
      error: "Hạn thanh toán không hợp lệ. Vui lòng chọn đúng ngày (YYYY-MM-DD).",
    };
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const calendarCheck = new Date(Date.UTC(year, month - 1, day));
  if (
    Number.isNaN(calendarCheck.getTime()) ||
    calendarCheck.getUTCFullYear() !== year ||
    calendarCheck.getUTCMonth() + 1 !== month ||
    calendarCheck.getUTCDate() !== day
  ) {
    return {
      ok: false,
      error: "Ngày hạn thanh toán không tồn tại trên lịch.",
    };
  }

  const parsed = new Date(`${trimmedDate}T23:59:59+07:00`);
  if (Number.isNaN(parsed.getTime())) {
    return {
      ok: false,
      error: "Hạn thanh toán không hợp lệ.",
    };
  }

  const periodMonth =
    typeof input.periodMonth === "string" ? input.periodMonth.trim() : "";
  if (PERIOD_MONTH_REGEX.test(periodMonth)) {
    const periodStart = `${periodMonth}-01`;
    if (trimmedDate < periodStart) {
      return {
        ok: false,
        error: `Hạn thanh toán (${trimmedDate}) không được trước ngày bắt đầu của kỳ ${periodMonth} (${periodStart}).`,
      };
    }
  }

  if (input.requireNotPast) {
    const todayVn = getTodayVnDateStr(input.now ?? new Date());
    if (trimmedDate < todayVn) {
      return {
        ok: false,
        error: `Hạn thanh toán (${trimmedDate}) không thể nằm trong quá khứ (hôm nay là ${todayVn}).`,
      };
    }
  }

  return { ok: true, iso: parsed.toISOString() };
}
