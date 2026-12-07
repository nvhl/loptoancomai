"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { InvoiceStatus } from "@prisma/client";
import {
  AlertTriangle,
  ArrowLeft,
  CalendarClock,
  CheckCircle2,
  Clock,
  ExternalLink,
  Eye,
  Layers,
  Loader2,
  QrCode,
  RefreshCw,
  Wallet,
  X,
} from "lucide-react";
import {
  BILLING_MODE_LABELS,
  INVOICE_STATUS_LABELS,
  PAYMENT_STATUS_LABELS,
  REVIEW_STATUS_LABELS,
  type StudentInvoiceDto,
  extractApiError,
  formatShortViDate,
  formatViDateTime,
  formatVnd,
} from "./types";
import { VietQrPaymentModal } from "./VietQrPaymentModal";
import { resolveTuitionInvoicesBodyState } from "@/app/(student)/student/_lib/portal-helpers";

interface StudentTuitionWorkspaceProps {
  initialInvoices: StudentInvoiceDto[];
}

interface ReceiptPreviewState {
  invoiceId: string;
  title: string;
  transferCode: string;
  url: string | null;
  loading: boolean;
  error: string | null;
}

const CARD_SURFACE_CLASS: Record<StudentInvoiceDto["cardColor"], string> = {
  WHITE: "border-[#D5DDE8] bg-white",
  YELLOW: "border-[#FCD34D] bg-white",
  GREEN: "border-[#A7F3D0] bg-white",
};

function isPayableInvoice(inv: StudentInvoiceDto): boolean {
  return (
    (inv.status === InvoiceStatus.UNPAID ||
      inv.status === InvoiceStatus.REJECTED) &&
    inv.remainingAmount > 0
  );
}

export function StudentTuitionWorkspace({
  initialInvoices,
}: StudentTuitionWorkspaceProps) {
  const router = useRouter();
  const [invoices, setInvoices] =
    useState<StudentInvoiceDto[]>(initialInvoices);
  const [activePaymentInvoice, setActivePaymentInvoice] =
    useState<StudentInvoiceDto | null>(null);
  const [receiptPreview, setReceiptPreview] =
    useState<ReceiptPreviewState | null>(null);
  const [selectedBatchIds, setSelectedBatchIds] = useState<string[]>([]);
  const [showBatchModal, setShowBatchModal] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [feedbackMessage, setFeedbackMessage] = useState<string | null>(null);
  const refreshSeqRef = useRef(0);
  const refreshAbortRef = useRef<AbortController | null>(null);
  const previewSeqRef = useRef(0);
  const previewAbortRef = useRef<AbortController | null>(null);
  const previewCloseBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    setInvoices(initialInvoices);
  }, [initialInvoices]);

  useEffect(() => {
    return () => {
      refreshSeqRef.current += 1;
      refreshAbortRef.current?.abort();
      previewSeqRef.current += 1;
      previewAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!receiptPreview) {
      return;
    }
    previewCloseBtnRef.current?.focus();
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setReceiptPreview(null);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [receiptPreview]);

  const payableInvoices = useMemo(
    () => invoices.filter(isPayableInvoice),
    [invoices]
  );

  const selectedInvoices = useMemo(
    () => payableInvoices.filter((inv) => selectedBatchIds.includes(inv.id)),
    [payableInvoices, selectedBatchIds]
  );

  const selectedTotalAmount = useMemo(
    () => selectedInvoices.reduce((sum, inv) => sum + inv.remainingAmount, 0),
    [selectedInvoices]
  );

  const stats = useMemo(() => {
    let unpaidOrRejected = 0;
    let pending = 0;
    let confirmed = 0;
    let totalDueVnd = 0;
    for (const inv of invoices) {
      if (inv.reviewStatus === "APPROVED") confirmed += 1;
      else if (inv.reviewStatus === "PENDING_REVIEW") pending += 1;
      else {
        unpaidOrRejected += 1;
        totalDueVnd += inv.remainingAmount;
      }
    }
    return { unpaidOrRejected, pending, confirmed, totalDueVnd };
  }, [invoices]);

  function toggleBatchSelect(invoiceId: string) {
    setSelectedBatchIds((prev) =>
      prev.includes(invoiceId)
        ? prev.filter((id) => id !== invoiceId)
        : [...prev, invoiceId]
    );
  }

  function toggleSelectAllPayable() {
    if (selectedInvoices.length === payableInvoices.length) {
      setSelectedBatchIds([]);
    } else {
      setSelectedBatchIds(payableInvoices.map((i) => i.id));
    }
  }

  const refreshInvoices = useCallback(
    async (showSuccessBanner = false): Promise<boolean> => {
      const seq = ++refreshSeqRef.current;
      refreshAbortRef.current?.abort();
      const controller = new AbortController();
      refreshAbortRef.current = controller;

      setRefreshing(true);
      setRefreshError(null);
      setFeedbackMessage(null);
      try {
        const res = await fetch("/api/student/tuition/invoices", {
          cache: "no-store",
          signal: controller.signal,
        });
        if (seq !== refreshSeqRef.current) return false;
        if (!res.ok) {
          setRefreshError(
            await extractApiError(
              res,
              "Không thể tải danh sách học phí lúc này. Vui lòng thử lại."
            )
          );
          return false;
        }
        const data = (await res.json()) as { invoices: StudentInvoiceDto[] };
        if (seq !== refreshSeqRef.current) return false;
        setInvoices(data.invoices ?? []);
        setSelectedBatchIds([]);
        if (showSuccessBanner) {
          setFeedbackMessage(
            "Đã gửi ảnh minh chứng thành công! Khoản học phí chuyển sang trạng thái chờ giáo viên xác nhận."
          );
        }
        return true;
      } catch (err) {
        if (err instanceof Error && err.name === "AbortError") {
          return false;
        }
        if (seq === refreshSeqRef.current) {
          setRefreshError(
            "Không thể kết nối máy chủ để cập nhật danh sách học phí."
          );
        }
        return false;
      } finally {
        if (refreshAbortRef.current === controller) {
          refreshAbortRef.current = null;
        }
        if (seq === refreshSeqRef.current) {
          setRefreshing(false);
        }
      }
    },
    []
  );

  const openReceiptPreview = useCallback(
    async (inv: StudentInvoiceDto, clearPreviewUrl = false) => {
      const seq = ++previewSeqRef.current;
      previewAbortRef.current?.abort();
      const controller = new AbortController();
      previewAbortRef.current = controller;

      setActivePaymentInvoice(null);
      setReceiptPreview({
        invoiceId: inv.id,
        title:
          inv.billingCycle?.title ??
          `Học phí khóa: ${inv.classGroup.courseTitle}`,
        transferCode: inv.transferCode,
        url: clearPreviewUrl ? null : inv.receiptImageUrl,
        loading: true,
        error: null,
      });
      try {
        const res = await fetch(
          `/api/student/tuition/invoices/${inv.id}/receipt`,
          {
            cache: "no-store",
            signal: controller.signal,
          }
        );
        if (seq !== previewSeqRef.current) return;
        if (!res.ok) {
          const errMsg = await extractApiError(
            res,
            "Không thể tải liên kết ảnh minh chứng mới."
          );
          setReceiptPreview((prev) =>
            prev && prev.invoiceId === inv.id
              ? {
                  ...prev,
                  loading: false,
                  error: prev.url ? null : errMsg,
                }
              : prev
          );
          return;
        }
        const data = (await res.json()) as { receiptImageUrl?: string };
        if (seq !== previewSeqRef.current) return;
        setReceiptPreview((prev) =>
          prev && prev.invoiceId === inv.id
            ? {
                ...prev,
                url: data.receiptImageUrl ?? prev.url,
                loading: false,
                error: null,
              }
            : prev
        );
      } catch (err) {
        if (err instanceof Error && err.name === "AbortError") {
          return;
        }
        if (seq === previewSeqRef.current) {
          setReceiptPreview((prev) =>
            prev && prev.invoiceId === inv.id
              ? {
                  ...prev,
                  loading: false,
                  error: prev.url
                    ? null
                    : "Không thể kết nối máy chủ để tải ảnh minh chứng.",
                }
              : prev
          );
        }
      } finally {
        if (previewAbortRef.current === controller) {
          previewAbortRef.current = null;
        }
      }
    },
    []
  );

  const bodyState = resolveTuitionInvoicesBodyState({
    error: refreshError,
    invoiceCount: invoices.length,
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0 flex-1">
          <Link
            href="/student"
            className="inline-flex min-h-[44px] items-center gap-1.5 text-xs font-semibold text-[#475569] hover:text-[#0F172A] sm:min-h-[34px]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Quay lại lớp học của tôi</span>
          </Link>
          <h1 className="mt-1 text-2xl font-bold tracking-[-0.025em] text-[#0F172A]">
            Học phí &amp; Thanh toán VietQR
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-[#475569]">
            Bạn có thể đóng từng tháng riêng hoặc tích chọn nhiều tháng (gồm cả tháng đang ghi nợ) để nộp gộp trong 1 lần chuyển khoản duy nhất. Sau khi tải ảnh minh chứng, giáo viên sẽ kiểm tra và xác nhận mở khóa học liệu cho bạn.
          </p>
        </div>

        <button
          type="button"
          disabled={refreshing}
          onClick={() => void refreshInvoices(false)}
          className="inline-flex min-h-[44px] shrink-0 cursor-pointer items-center justify-center gap-1.5 self-start rounded-lg border border-[#CBD5E1] bg-white px-3.5 py-2 text-xs font-semibold text-[#0F172A] shadow-xs hover:bg-[#F8FAFC] disabled:opacity-60 sm:min-h-[38px] sm:self-auto"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 text-[#1D4ED8] ${refreshing ? "animate-spin" : ""}`}
          />
          <span>Cập nhật trạng thái</span>
        </button>
      </div>

      {/* Unified 3-metric KPI ribbon */}
      <div className="wdh-card grid grid-cols-3 divide-x divide-[#E2E8F0] overflow-hidden">
        <div className="flex flex-col justify-between px-3 py-3 sm:px-4 sm:py-3.5">
          <div className="flex items-start gap-1.5 text-xs font-medium leading-tight text-[#475569]">
            <span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-[#64748B]" aria-hidden="true" />
            <span>Cần đóng / Nợ</span>
          </div>
          <div className="mt-2 font-sans text-xl font-bold leading-none text-[#0F172A] tabular-nums">
            {stats.unpaidOrRejected}
          </div>
          {stats.totalDueVnd > 0 && (
            <div className="mt-0.5 truncate whitespace-nowrap font-mono text-[11px] font-semibold text-[#1D4ED8] tabular-nums">
              {formatVnd(stats.totalDueVnd)}
            </div>
          )}
        </div>
        <div className="flex flex-col justify-between px-3 py-3 sm:px-4 sm:py-3.5">
          <div className="flex items-start gap-1.5 text-xs font-medium leading-tight text-[#B45309]">
            <span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-[#D97706]" aria-hidden="true" />
            <span>Chờ duyệt</span>
          </div>
          <div className="mt-2 font-sans text-xl font-bold leading-none text-[#B45309] tabular-nums">
            {stats.pending}
          </div>
        </div>
        <div className="flex flex-col justify-between px-3 py-3 sm:px-4 sm:py-3.5">
          <div className="flex items-start gap-1.5 text-xs font-medium leading-tight text-[#047857]">
            <span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-[#059669]" aria-hidden="true" />
            <span>Đã xác nhận</span>
          </div>
          <div className="mt-2 font-sans text-xl font-bold leading-none text-[#047857] tabular-nums">
            {stats.confirmed}
          </div>
        </div>
      </div>

      {/* Bundled Multi-Month Payment Action Bar */}
      {payableInvoices.length >= 2 && (
        <section className="flex flex-col gap-3 rounded-2xl border border-[#BFDBFE] bg-[#EFF6FF] p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-2.5">
            <Layers className="mt-0.5 h-5 w-5 shrink-0 text-[#1D4ED8]" />
            <div>
              <p className="text-sm font-bold text-[#1E3A8A]">
                Nộp gộp nhiều tháng trong 1 lần chuyển khoản
              </p>
              <p className="mt-0.5 text-xs text-[#1E40AF]">
                Tích chọn từ 2 khoản học phí bên dưới (hoặc bấm Chọn tất cả) để lấy 1 mã VietQR tổng và gửi 1 ảnh biên lai.
              </p>
            </div>
          </div>

          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
            <button
              type="button"
              onClick={toggleSelectAllPayable}
              className="inline-flex min-h-[44px] w-full cursor-pointer items-center justify-center rounded-lg border border-[#93C5FD] bg-white px-3.5 py-2 text-xs font-semibold text-[#1D4ED8] hover:bg-[#DBEAFE] sm:min-h-[40px] sm:w-auto"
            >
              {selectedInvoices.length === payableInvoices.length
                ? "Bỏ chọn tất cả"
                : `Chọn tất cả (${payableInvoices.length} khoản)`}
            </button>

            <button
              type="button"
              disabled={selectedInvoices.length < 2}
              onClick={() => setShowBatchModal(true)}
              className="inline-flex min-h-[44px] w-full cursor-pointer items-center justify-center gap-2 rounded-lg bg-[#1D4ED8] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1E40AF] disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-[40px] sm:w-auto"
            >
              <QrCode className="h-4 w-4 shrink-0" />
              <span>
                {selectedInvoices.length >= 2
                  ? `Nộp gộp ${selectedInvoices.length} khoản (${formatVnd(selectedTotalAmount)})`
                  : "Chọn từ 2 khoản để nộp gộp"}
              </span>
            </button>
          </div>
        </section>
      )}

      {feedbackMessage && (
        <div
          role="status"
          className="rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] px-4 py-3 text-sm text-[#047857]"
        >
          {feedbackMessage}
        </div>
      )}

      {refreshError && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-sm text-[#B91C1C]"
        >
          <span>{refreshError}</span>
          <button
            type="button"
            disabled={refreshing}
            onClick={() => void refreshInvoices(false)}
            className="inline-flex min-h-[44px] shrink-0 cursor-pointer items-center gap-1.5 rounded-lg bg-[#B91C1C] px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#991B1B] disabled:opacity-60 sm:min-h-[38px]"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`}
            />
            <span>Thử lại</span>
          </button>
        </div>
      )}

      {bodyState === "error" ? null : bodyState === "empty" ? (
        <section className="wdh-card border-dashed px-6 py-12 text-center">
          <Wallet className="mx-auto h-9 w-9 text-[#475569]/60" />
          <p className="mt-3 text-sm font-semibold text-[#0F172A]">
            Hiện tại bạn chưa có khoản học phí nào cần đóng.
          </p>
          <p className="mt-1 text-xs text-[#475569]">
            Khi bạn tham gia lớp có thu học phí hoặc khi giáo viên phát hành kỳ thu tháng mới, hóa đơn và mã VietQR sẽ hiển thị tại đây.
          </p>
        </section>
      ) : (
        <div className="space-y-4">
          {invoices.map((inv) => {
            const canPay = isPayableInvoice(inv);
            const checkedForBatch = selectedBatchIds.includes(inv.id);

            return (
              <article
                key={inv.id}
                className={`rounded-xl border p-4 shadow-[0_1px_2px_rgba(15,23,42,0.05)] sm:p-5 ${
                  checkedForBatch
                    ? "border-[#1D4ED8] bg-[#EFF6FF]/40 ring-1 ring-[#1D4ED8]"
                    : CARD_SURFACE_CLASS[inv.cardColor]
                }`}
              >
                <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                  <div className="flex min-w-0 items-start gap-3">
                    {canPay && payableInvoices.length >= 2 && (
                      <label className="-m-2 inline-flex min-h-[44px] min-w-[44px] shrink-0 cursor-pointer items-center justify-center sm:m-0 sm:mt-1 sm:min-h-0 sm:min-w-0">
                        <input
                          type="checkbox"
                          checked={checkedForBatch}
                          onChange={() => toggleBatchSelect(inv.id)}
                          aria-label={`Chọn nộp gộp ${
                            inv.billingCycle?.title ?? inv.classGroup.name
                          }`}
                          className="h-5 w-5 shrink-0 cursor-pointer rounded border-[#CBD5E1] accent-[#1D4ED8]"
                        />
                      </label>
                    )}

                    <div className="min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded border border-[#E4E3DD] bg-white px-2 py-0.5 text-[11px] font-medium text-[#52525B]">
                          {BILLING_MODE_LABELS[inv.classGroup.billingMode]}
                        </span>
                        <span className="font-mono text-xs font-bold text-[#1D4ED8]">
                          Mã CK: {inv.transferCode}
                        </span>
                        {inv.isDeferred && canPay && (
                          <span className="inline-flex items-center gap-1 rounded border border-[#DDD6FE] bg-[#F5F3FF] px-2 py-0.5 text-[11px] font-semibold text-[#6D28D9]">
                            <CalendarClock className="h-3 w-3" />
                            <span>
                              Đang ghi nợ
                              {inv.debtDueDate
                                ? ` · Hẹn ${formatShortViDate(inv.debtDueDate)}`
                                : ""}
                            </span>
                          </span>
                        )}
                        {inv.paymentBatch && inv.paymentBatch.invoiceCount >= 2 && (
                          <span className="inline-flex items-center gap-1 rounded border border-[#BFDBFE] bg-[#EFF6FF] px-2 py-0.5 font-mono text-[11px] font-semibold text-[#1D4ED8]">
                            <Layers className="h-3 w-3" />
                            <span>
                              Gộp {inv.paymentBatch.invoiceCount} tháng (
                              {inv.paymentBatch.transferCode})
                            </span>
                          </span>
                        )}
                      </div>

                      <h2 className="text-base font-bold text-[#18181B]">
                        {inv.billingCycle?.title ??
                          `Học phí khóa: ${inv.classGroup.courseTitle}`}
                      </h2>

                      <p className="text-xs text-[#52525B]">
                        {inv.classGroup.courseTitle} · {inv.classGroup.name}
                        {inv.billingCycle?.dueDate && (
                          <span className="tabular-nums">
                            {" "}
                            · Hạn nộp:{" "}
                            {formatShortViDate(inv.billingCycle.dueDate)}
                          </span>
                        )}
                      </p>

                      {/* Explicit separated statuses */}
                      <div className="flex flex-wrap gap-2 pt-1 text-xs">
                        <span className="inline-flex items-center rounded-md border border-black/10 bg-white/80 px-2.5 py-1 text-[#18181B]">
                          Thanh toán:{" "}
                          <strong className="ml-1">
                            {inv.status === InvoiceStatus.PENDING_REVIEW
                              ? "Đã chuyển · Chờ đối soát"
                              : PAYMENT_STATUS_LABELS[inv.paymentStatus]}
                          </strong>
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 font-semibold ${
                            inv.reviewStatus === "APPROVED"
                              ? "border-[#A7F3D0] bg-white text-[#047857]"
                              : inv.reviewStatus === "PENDING_REVIEW"
                                ? "border-[#FDE68A] bg-white text-[#B45309]"
                                : inv.reviewStatus === "REJECTED"
                                  ? "border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]"
                                  : "border-[#E4E3DD] bg-[#F8F7F4] text-[#52525B]"
                          }`}
                        >
                          {inv.reviewStatus === "APPROVED" ? (
                            <CheckCircle2 className="h-3.5 w-3.5" />
                          ) : inv.reviewStatus === "PENDING_REVIEW" ? (
                            <Clock className="h-3.5 w-3.5" />
                          ) : inv.reviewStatus === "REJECTED" ? (
                            <AlertTriangle className="h-3.5 w-3.5" />
                          ) : null}
                          <span>
                            Duyệt: {REVIEW_STATUS_LABELS[inv.reviewStatus]}
                          </span>
                        </span>
                      </div>

                      {inv.paidAmount > 0 && canPay && (
                        <p className="pt-1 text-xs font-medium text-[#B45309] tabular-nums">
                          Đã đóng trước: <strong>{formatVnd(inv.paidAmount)}</strong>{" "}
                          · Còn nợ:{" "}
                          <strong>{formatVnd(inv.remainingAmount)}</strong>
                        </p>
                      )}

                      {inv.debtNote && canPay && (
                        <p className="mt-1.5 rounded-lg border border-[#DDD6FE] bg-[#F5F3FF] px-3 py-2 text-xs text-[#5B21B6]">
                          <strong>Ghi chú nợ học phí:</strong> {inv.debtNote}
                        </p>
                      )}

                      {inv.reviewStatus === "PENDING_REVIEW" && (
                        <p className="pt-1 text-xs font-medium text-[#B45309]">
                          {INVOICE_STATUS_LABELS[inv.status]}. Học liệu sẽ tự động mở ngay khi giáo viên xác nhận.
                        </p>
                      )}

                      {inv.reviewStatus === "APPROVED" && inv.approvedAt && (
                        <p className="pt-1 text-xs text-[#047857] tabular-nums">
                          {INVOICE_STATUS_LABELS[inv.status]} lúc{" "}
                          {formatViDateTime(inv.approvedAt)}.
                        </p>
                      )}

                      {inv.adjustmentNote && (
                        <p className="mt-1.5 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-3 py-2 text-xs text-[#1E3A8A]">
                          <strong>Ghi chú điều chỉnh học phí:</strong>{" "}
                          {inv.adjustmentNote}
                        </p>
                      )}

                      {inv.rejectReason &&
                        inv.status === InvoiceStatus.REJECTED && (
                          <div className="mt-2 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#B91C1C]">
                            <strong>Lý do từ chối từ giáo viên:</strong>{" "}
                            {inv.rejectReason}
                          </div>
                        )}
                    </div>
                  </div>

                  <div className="flex shrink-0 flex-col items-stretch gap-2.5 sm:items-end">
                    <div className="text-left sm:text-right">
                      <div className="font-sans text-xl font-bold whitespace-nowrap text-[#18181B] tabular-nums">
                        {formatVnd(
                          canPay && inv.paidAmount > 0
                            ? inv.remainingAmount
                            : inv.amount
                        )}
                      </div>
                      {canPay && inv.paidAmount > 0 && (
                        <div className="font-mono text-[11px] text-[#52525B] line-through tabular-nums">
                          Tổng gốc: {formatVnd(inv.amount)}
                        </div>
                      )}
                    </div>

                    {canPay && (
                      <button
                        type="button"
                        onClick={() => setActivePaymentInvoice(inv)}
                        className="inline-flex min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-lg bg-[#1D4ED8] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#1E40AF]"
                      >
                        <QrCode className="h-4 w-4" />
                        <span>
                          {inv.status === InvoiceStatus.REJECTED
                            ? "Lấy mã QR & Gửi lại bill"
                            : "Đóng học phí (VietQR)"}
                        </span>
                      </button>
                    )}

                    {inv.receiptImageUrl && (
                      <button
                        type="button"
                        onClick={() => void openReceiptPreview(inv)}
                        className="inline-flex min-h-[44px] cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-black/10 bg-white px-3 py-1.5 text-xs font-medium text-[#1D4ED8] hover:bg-[#EFF6FF] sm:min-h-[38px]"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        <span>Xem ảnh minh chứng đã gửi</span>
                      </button>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {activePaymentInvoice && (
        <VietQrPaymentModal
          invoice={activePaymentInvoice}
          onClose={() => setActivePaymentInvoice(null)}
          onReceiptSubmitted={async () => {
            const refreshed = await refreshInvoices(true);
            if (refreshed) {
              router.refresh();
            }
          }}
        />
      )}

      {receiptPreview && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="receipt-preview-modal-title"
          className="wdh-modal-backdrop fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4"
          onClick={() => setReceiptPreview(null)}
        >
          <div
            className="wdh-modal-shell flex max-h-[92vh] w-full max-w-xl flex-col overflow-hidden rounded-b-none sm:rounded-b-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 border-b border-[#E2E8F0] px-4 py-3.5 sm:px-5">
              <div className="min-w-0">
                <h2
                  id="receipt-preview-modal-title"
                  className="truncate text-base font-bold text-[#0F172A]"
                >
                  Ảnh minh chứng chuyển khoản
                </h2>
                <p className="truncate text-xs text-[#475569]">
                  {receiptPreview.title} ·{" "}
                  <span className="font-mono font-semibold text-[#1D4ED8]">
                    {receiptPreview.transferCode}
                  </span>
                </p>
              </div>
              <button
                ref={previewCloseBtnRef}
                type="button"
                onClick={() => setReceiptPreview(null)}
                aria-label="Đóng xem ảnh minh chứng"
                className="inline-flex min-h-[44px] min-w-[44px] shrink-0 cursor-pointer items-center justify-center rounded-lg border border-[#CBD5E1] bg-white text-[#475569] hover:bg-[#F8FAFC]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto bg-[#DCE3EE] p-4 sm:p-5">
              {receiptPreview.loading && !receiptPreview.url ? (
                <div className="flex flex-col items-center justify-center gap-2 py-12 text-sm text-[#52525B]">
                  <Loader2 className="h-6 w-6 animate-spin text-[#1D4ED8]" />
                  <span>Đang tải ảnh minh chứng...</span>
                </div>
              ) : receiptPreview.error ? (
                <div
                  role="alert"
                  className="space-y-3 rounded-xl border border-[#FECACA] bg-[#FEF2F2] p-4 text-sm text-[#B91C1C]"
                >
                  <p>{receiptPreview.error}</p>
                  <button
                    type="button"
                    onClick={() => {
                      const target = invoices.find(
                        (item) => item.id === receiptPreview.invoiceId
                      );
                      if (target) {
                        void openReceiptPreview(target, true);
                      }
                    }}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-[#B91C1C] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#991B1B] sm:min-h-[36px]"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    <span>Thử tải lại</span>
                  </button>
                </div>
              ) : receiptPreview.url ? (
                <div className="space-y-3">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={receiptPreview.url}
                    alt={`Ảnh minh chứng ${receiptPreview.transferCode}`}
                    onError={() =>
                      setReceiptPreview((prev) =>
                        prev
                          ? {
                              ...prev,
                              error:
                                "Không thể hiển thị ảnh minh chứng (liên kết có thể đã hết hạn). Vui lòng bấm Thử tải lại.",
                            }
                          : prev
                      )
                    }
                    className="mx-auto max-h-[62vh] w-full rounded-lg border border-[#CBD5E1] bg-white object-contain shadow-sm"
                  />
                </div>
              ) : null}
            </div>
            <div className="flex items-center justify-between gap-2 border-t border-[#E2E8F0] bg-[#F8FAFC] px-4 py-3 sm:px-5">
              {receiptPreview.url ? (
                <a
                  href={receiptPreview.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-semibold text-[#1D4ED8] hover:bg-[#EFF6FF] sm:min-h-[36px]"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  <span>Mở ở tab mới</span>
                </a>
              ) : (
                <span />
              )}
              <button
                type="button"
                onClick={() => setReceiptPreview(null)}
                className="min-h-[44px] cursor-pointer rounded-lg border border-[#CBD5E1] bg-white px-4 py-1.5 text-xs font-semibold text-[#334155] hover:bg-[#F1F5F9] sm:min-h-[36px]"
              >
                Đóng
              </button>
            </div>
          </div>
        </div>
      )}

      {showBatchModal && selectedInvoices.length >= 2 && (
        <VietQrPaymentModal
          batchInvoices={selectedInvoices}
          onClose={() => setShowBatchModal(false)}
          onReceiptSubmitted={async () => {
            const refreshed = await refreshInvoices(true);
            if (refreshed) {
              router.refresh();
            }
          }}
        />
      )}
    </div>
  );
}
