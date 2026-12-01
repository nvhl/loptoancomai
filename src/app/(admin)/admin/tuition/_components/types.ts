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

export interface AdminTuitionInvoiceDto {
  id: string;
  transferCode: string;
  amount: number;
  status: InvoiceStatus;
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
  totalAmountExpected: number;
  totalAmountConfirmed: number;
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
