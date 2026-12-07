import type { BillingMode, InvoiceStatus } from "@prisma/client";
import type {
  TuitionCardColor,
  TuitionPaymentStatus,
  TuitionReviewStatus,
} from "@/modules/tuition/service";

export interface StudentPaymentBatchSummaryDto {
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

export interface StudentInvoiceDto {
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
  paymentBatch: StudentPaymentBatchSummaryDto | null;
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

export interface StudentInvoiceQrDto {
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
    dueDate: string | null;
  };
  bankAccount: {
    id: string;
    bankBin: string;
    bankShortName: string;
    accountNumber: string;
    accountHolder: string;
  };
  qrPinnedAt: string;
  vietQrPayload: string;
  qrDataUrl: string;
}

export interface StudentBatchQrDto {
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
  bankAccount: {
    id: string;
    bankBin: string;
    bankShortName: string;
    accountNumber: string;
    accountHolder: string;
  };
  qrPinnedAt: string;
  vietQrPayload: string;
  qrDataUrl: string;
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
  PENDING_REVIEW: "Đã gửi minh chứng – Chờ giáo viên xác nhận",
  APPROVED: "Đã xác nhận thanh toán",
  PAID_OFFLINE: "Đã thu tiền mặt / ngoài",
  WAIVED: "Miễn học phí",
  REJECTED: "Minh chứng bị từ chối — Cần gửi lại",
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
  const parsed = new Date(isoDate);
  if (Number.isNaN(parsed.getTime())) return "—";
  return parsed.toLocaleDateString("vi-VN", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

export function formatViDateTime(isoDate: string | null): string {
  if (!isoDate) return "—";
  const parsed = new Date(isoDate);
  if (Number.isNaN(parsed.getTime())) return "—";
  return parsed.toLocaleString("vi-VN", {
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
    // Ignore invalid JSON
  }
  return fallback;
}
