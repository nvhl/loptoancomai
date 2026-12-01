"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { InvoiceStatus } from "@prisma/client";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  ExternalLink,
  QrCode,
  RefreshCw,
  Wallet,
} from "lucide-react";
import {
  BILLING_MODE_LABELS,
  INVOICE_STATUS_LABELS,
  PAYMENT_STATUS_LABELS,
  REVIEW_STATUS_LABELS,
  type StudentInvoiceDto,
  formatShortViDate,
  formatViDateTime,
  formatVnd,
} from "./types";
import { VietQrPaymentModal } from "./VietQrPaymentModal";

interface StudentTuitionWorkspaceProps {
  initialInvoices: StudentInvoiceDto[];
}

const CARD_SURFACE_CLASS: Record<StudentInvoiceDto["cardColor"], string> = {
  WHITE: "border-[#E4E3DD] bg-white",
  YELLOW: "border-[#F59E0B] bg-[#FFFBEB]",
  GREEN: "border-[#34D399] bg-[#ECFDF5]",
};

export function StudentTuitionWorkspace({
  initialInvoices,
}: StudentTuitionWorkspaceProps) {
  const [invoices, setInvoices] =
    useState<StudentInvoiceDto[]>(initialInvoices);
  const [activePaymentInvoice, setActivePaymentInvoice] =
    useState<StudentInvoiceDto | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [feedbackMessage, setFeedbackMessage] = useState<string | null>(null);
  const refreshSeqRef = useRef(0);
  const refreshAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      refreshSeqRef.current += 1;
      refreshAbortRef.current?.abort();
    };
  }, []);

  const stats = useMemo(() => {
    let unpaidOrRejected = 0;
    let pending = 0;
    let confirmed = 0;
    for (const inv of invoices) {
      if (inv.reviewStatus === "APPROVED") confirmed += 1;
      else if (inv.reviewStatus === "PENDING_REVIEW") pending += 1;
      else unpaidOrRejected += 1;
    }
    return { unpaidOrRejected, pending, confirmed };
  }, [invoices]);

  const refreshInvoices = useCallback(async (showSuccessBanner = false) => {
    const seq = ++refreshSeqRef.current;
    refreshAbortRef.current?.abort();
    const controller = new AbortController();
    refreshAbortRef.current = controller;

    setRefreshing(true);
    try {
      const res = await fetch("/api/student/tuition/invoices", {
        cache: "no-store",
        signal: controller.signal,
      });
      if (seq !== refreshSeqRef.current || !res.ok) return;
      const data = (await res.json()) as { invoices: StudentInvoiceDto[] };
      if (seq !== refreshSeqRef.current) return;
      setInvoices(data.invoices ?? []);
      if (showSuccessBanner) {
        setFeedbackMessage(
          "Đã gửi ảnh minh chứng thành công! Khoản học phí chuyển sang trạng thái chờ giáo viên xác nhận."
        );
      }
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") {
        return;
      }
    } finally {
      if (refreshAbortRef.current === controller) {
        refreshAbortRef.current = null;
      }
      if (seq === refreshSeqRef.current) {
        setRefreshing(false);
      }
    }
  }, []);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Link
            href="/student"
            className="inline-flex min-h-[44px] items-center gap-1.5 text-xs font-medium text-[#52525B] hover:text-[#18181B] sm:min-h-[36px]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Quay lại lớp học của tôi</span>
          </Link>
          <h1 className="mt-1 text-xl font-bold tracking-[-0.02em] text-[#18181B] sm:text-2xl">
            Học phí &amp; Thanh toán VietQR
          </h1>
          <p className="mt-1 text-sm text-[#52525B]">
            Mỗi khoản học phí có một mã thanh toán riêng biệt. Sau khi chuyển khoản và tải ảnh minh chứng, giáo viên sẽ kiểm tra và xác nhận mở khóa học liệu cho bạn.
          </p>
        </div>

        <button
          type="button"
          disabled={refreshing}
          onClick={() => void refreshInvoices(false)}
          className="inline-flex min-h-[44px] sm:min-h-[36px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#E4E3DD] bg-white px-3 py-2 text-xs font-medium text-[#18181B] hover:bg-[#F2F0EA] disabled:opacity-60"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`}
          />
          <span>Cập nhật trạng thái</span>
        </button>
      </div>

      {/* Summary strip */}
      <div className="grid grid-cols-3 gap-3">
        <div className="rounded-xl border border-[#E4E3DD] bg-white p-3.5">
          <div className="text-xs font-medium text-[#52525B]">Cần thanh toán</div>
          <div className="mt-1 font-mono text-xl font-bold text-[#18181B] tabular-nums">
            {stats.unpaidOrRejected}
          </div>
        </div>
        <div className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-3.5">
          <div className="text-xs font-medium text-[#B45309]">Chờ duyệt</div>
          <div className="mt-1 font-mono text-xl font-bold text-[#B45309] tabular-nums">
            {stats.pending}
          </div>
        </div>
        <div className="rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] p-3.5">
          <div className="text-xs font-medium text-[#047857]">Đã xác nhận</div>
          <div className="mt-1 font-mono text-xl font-bold text-[#047857] tabular-nums">
            {stats.confirmed}
          </div>
        </div>
      </div>

      {feedbackMessage && (
        <div
          role="status"
          className="rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] px-4 py-3 text-sm text-[#047857]"
        >
          {feedbackMessage}
        </div>
      )}

      {invoices.length === 0 ? (
        <section className="rounded-xl border border-dashed border-[#E4E3DD] bg-white px-6 py-12 text-center">
          <Wallet className="mx-auto h-9 w-9 text-[#52525B]/50" />
          <p className="mt-3 text-sm font-semibold text-[#18181B]">
            Hiện tại bạn chưa có khoản học phí nào cần đóng.
          </p>
          <p className="mt-1 text-xs text-[#52525B]">
            Khi bạn tham gia lớp có thu học phí hoặc khi giáo viên phát hành kỳ thu tháng mới, hóa đơn và mã VietQR sẽ hiển thị tại đây.
          </p>
        </section>
      ) : (
        <div className="space-y-4">
          {invoices.map((inv) => {
            const canPay =
              inv.status === InvoiceStatus.UNPAID ||
              inv.status === InvoiceStatus.REJECTED;

            return (
              <article
                key={inv.id}
                className={`rounded-2xl border-2 p-4 sm:p-5 ${
                  CARD_SURFACE_CLASS[inv.cardColor]
                }`}
              >
                <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded border border-[#E4E3DD] bg-white px-2 py-0.5 text-[11px] font-medium text-[#52525B]">
                        {BILLING_MODE_LABELS[inv.classGroup.billingMode]}
                      </span>
                      <span className="font-mono text-xs font-bold text-[#1D4ED8]">
                        Mã CK: {inv.transferCode}
                      </span>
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
                          · Hạn nộp: {formatShortViDate(inv.billingCycle.dueDate)}
                        </span>
                      )}
                    </p>

                    {/* Explicit separated statuses */}
                    <div className="flex flex-wrap gap-2 pt-1 text-xs">
                      <span className="inline-flex items-center rounded-md border border-black/10 bg-white/80 px-2.5 py-1 text-[#18181B]">
                        Thanh toán:{" "}
                        <strong className="ml-1">
                          {PAYMENT_STATUS_LABELS[inv.paymentStatus]}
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
                        <span>Duyệt: {REVIEW_STATUS_LABELS[inv.reviewStatus]}</span>
                      </span>
                    </div>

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
                        <strong>Ghi chú điều chỉnh học phí:</strong> {inv.adjustmentNote}
                      </p>
                    )}

                    {inv.rejectReason && inv.status === InvoiceStatus.REJECTED && (
                      <div className="mt-2 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#B91C1C]">
                        <strong>Lý do từ chối từ giáo viên:</strong>{" "}
                        {inv.rejectReason}
                      </div>
                    )}
                  </div>

                  <div className="flex shrink-0 flex-col items-stretch gap-2.5 sm:items-end">
                    <div className="font-mono text-xl font-bold text-[#18181B] tabular-nums">
                      {formatVnd(inv.amount)}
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
                      <a
                        href={inv.receiptImageUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-black/10 bg-white px-3 py-1.5 text-xs font-medium text-[#1D4ED8] hover:bg-[#EFF6FF] sm:min-h-[36px]"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        <span>Xem ảnh minh chứng đã gửi</span>
                      </a>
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
          onReceiptSubmitted={() => refreshInvoices(true)}
        />
      )}
    </div>
  );
}
