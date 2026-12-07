"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowDown,
  Check,
  Copy,
  Layers,
  Loader2,
  Upload,
  X,
} from "lucide-react";
import { compressEssayImageToWebP } from "@/lib/image-compress";
import { isHeicImageFile } from "@/app/(student)/student/exams/[examId]/_components/types";
import { shouldDismissPaymentModalOnEscape } from "@/app/(student)/student/_lib/portal-helpers";
import {
  type StudentBatchQrDto,
  type StudentInvoiceDto,
  type StudentInvoiceQrDto,
  extractApiError,
  formatShortViDate,
  formatVnd,
} from "./types";

interface VietQrPaymentModalProps {
  invoice?: StudentInvoiceDto | null;
  batchInvoices?: StudentInvoiceDto[];
  onClose: () => void;
  onReceiptSubmitted: () => Promise<void>;
}

const RECEIPT_MAX_DIMENSION = 1400;
const RECEIPT_MAX_BYTES = 1024 * 1024;

export function VietQrPaymentModal({
  invoice,
  batchInvoices,
  onClose,
  onReceiptSubmitted,
}: VietQrPaymentModalProps) {
  const isBatchMode = Array.isArray(batchInvoices) && batchInvoices.length >= 2;
  const batchIdsKey = isBatchMode
    ? batchInvoices.map((i) => i.id).sort().join(",")
    : "";

  const [singleQrData, setSingleQrData] = useState<StudentInvoiceQrDto | null>(
    null
  );
  const [batchQrData, setBatchQrData] = useState<StudentBatchQrDto | null>(null);
  const [loadingQr, setLoadingQr] = useState(true);
  const [qrError, setQrError] = useState<string | null>(null);

  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [uploadStep, setUploadStep] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const step2SectionRef = useRef<HTMLElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const submittingRef = useRef(false);

  useEffect(() => {
    closeBtnRef.current?.focus();
  }, []);

  const handleSafeClose = useCallback(() => {
    if (uploadStep !== null || submittingRef.current) {
      return;
    }
    onClose();
  }, [uploadStep, onClose]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        shouldDismissPaymentModalOnEscape({
          key: event.key,
          uploadStep,
          isSubmitting: submittingRef.current,
        })
      ) {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [uploadStep, onClose]);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    async function loadQr() {
      setLoadingQr(true);
      setQrError(null);
      setSingleQrData(null);
      setBatchQrData(null);

      try {
        if (isBatchMode) {
          const ids = batchIdsKey.split(",").filter(Boolean);
          const res = await fetch("/api/student/tuition/batches/qr", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ invoiceIds: ids }),
            signal: controller.signal,
          });
          if (!active) return;

          if (!res.ok) {
            setQrError(
              await extractApiError(
                res,
                "Không thể tạo mã VietQR gộp lúc này. Vui lòng thử lại hoặc báo giáo viên."
              )
            );
            return;
          }

          const data = (await res.json()) as StudentBatchQrDto;
          if (!active) return;
          setBatchQrData(data);
        } else if (invoice) {
          const res = await fetch(
            `/api/student/tuition/invoices/${invoice.id}/qr`,
            {
              method: "POST",
              signal: controller.signal,
            }
          );
          if (!active) return;

          if (!res.ok) {
            setQrError(
              await extractApiError(
                res,
                "Không thể tạo mã VietQR lúc này. Vui lòng thử lại hoặc báo giáo viên."
              )
            );
            return;
          }

          const data = (await res.json()) as StudentInvoiceQrDto;
          if (!active) return;
          setSingleQrData(data);
        }
      } catch (err) {
        if (!active || (err instanceof Error && err.name === "AbortError")) {
          return;
        }
        setQrError("Không thể kết nối máy chủ để tải mã VietQR.");
      } finally {
        if (active) {
          setLoadingQr(false);
        }
      }
    }

    void loadQr();

    return () => {
      active = false;
      controller.abort();
    };
  }, [isBatchMode, batchIdsKey, invoice?.id]);

  useEffect(() => {
    return () => {
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
      }
    };
  }, [previewUrl]);

  async function handleCopy(field: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(field);
      setTimeout(() => {
        setCopiedField((cur) => (cur === field ? null : cur));
      }, 2000);
    } catch {
      setUploadError(
        "Trình duyệt không hỗ trợ sao chép nhanh. Vui lòng sao chép thủ công."
      );
    }
  }

  function handleFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0] ?? null;
    setUploadError(null);
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      setPreviewUrl(null);
    }
    if (file && isHeicImageFile(file)) {
      event.target.value = "";
      setSelectedFile(null);
      setUploadError(
        "Ảnh định dạng HEIC/HEIF từ iPhone chưa được hỗ trợ trực tiếp trên trình duyệt này. Vui lòng chụp ảnh màn hình biên lai hoặc chọn ảnh JPG/PNG."
      );
      return;
    }
    setSelectedFile(file);
    if (file) {
      setPreviewUrl(URL.createObjectURL(file));
    }
  }

  async function cleanupOrphanReceipt(receiptImageKey: string) {
    const targetInvoiceId = invoice?.id ?? batchInvoices?.[0]?.id;
    if (!targetInvoiceId) return;
    try {
      await fetch(`/api/student/tuition/invoices/${targetInvoiceId}/receipt`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        keepalive: true,
        body: JSON.stringify({ receiptImageKey }),
      });
    } catch {
      // Best-effort orphan cleanup only
    }
  }

  async function handleSubmitReceipt() {
    if (!selectedFile || uploadStep !== null || submittingRef.current) return;
    if (isHeicImageFile(selectedFile)) {
      setUploadError(
        "Ảnh định dạng HEIC/HEIF từ iPhone chưa được hỗ trợ trực tiếp trên trình duyệt này. Vui lòng chụp ảnh màn hình biên lai hoặc chọn ảnh JPG/PNG."
      );
      return;
    }
    if (isBatchMode && !batchQrData) return;
    if (!isBatchMode && !invoice) return;
    submittingRef.current = true;
    setUploadError(null);
    let uploadedR2Key: string | null = null;

    try {
      setUploadStep("Đang nén ảnh hóa đơn...");
      const compressed = await compressEssayImageToWebP(selectedFile, {
        maxDimension: RECEIPT_MAX_DIMENSION,
        maxBytes: RECEIPT_MAX_BYTES,
      });

      setUploadStep("Đang xin liên kết tải ảnh lên...");
      const presignRes = await fetch("/api/storage/presign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          purpose: "TUITION_RECEIPT",
          contentType: compressed.type,
          contentLength: compressed.size,
        }),
      });
      if (!presignRes.ok) {
        setUploadError(
          await extractApiError(presignRes, "Không thể tạo liên kết tải ảnh.")
        );
        return;
      }

      const { uploadUrl, key } = (await presignRes.json()) as {
        uploadUrl: string;
        key: string;
      };

      setUploadStep("Đang tải ảnh minh chứng lên hệ thống...");
      const putRes = await fetch(uploadUrl, {
        method: "PUT",
        headers: { "Content-Type": compressed.type },
        body: compressed,
      });
      if (!putRes.ok) {
        setUploadError(
          "Tải ảnh lên kho lưu trữ thất bại. Vui lòng kiểm tra mạng và thử lại."
        );
        return;
      }
      uploadedR2Key = key;

      setUploadStep("Đang gửi xác nhận đã đóng học phí...");
      const endpoint =
        isBatchMode && batchQrData
          ? `/api/student/tuition/batches/${batchQrData.batch.id}/receipt`
          : `/api/student/tuition/invoices/${invoice!.id}/receipt`;

      const submitRes = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ receiptImageKey: key }),
      });
      if (!submitRes.ok) {
        await cleanupOrphanReceipt(key);
        uploadedR2Key = null;
        setUploadError(
          await extractApiError(
            submitRes,
            "Không thể gửi minh chứng thanh toán."
          )
        );
        return;
      }

      uploadedR2Key = null;
      await onReceiptSubmitted();
      onClose();
    } catch (err) {
      if (uploadedR2Key) {
        await cleanupOrphanReceipt(uploadedR2Key);
      }
      setUploadError(
        err instanceof Error
          ? err.message
          : "Đã xảy ra lỗi khi gửi ảnh minh chứng."
      );
    } finally {
      submittingRef.current = false;
      setUploadStep(null);
    }
  }

  const displayBank = isBatchMode
    ? batchQrData?.bankAccount ?? null
    : singleQrData?.bankAccount ?? null;
  const displayQrUrl = isBatchMode
    ? batchQrData?.qrDataUrl ?? null
    : singleQrData?.qrDataUrl ?? null;
  const displayAmount = isBatchMode
    ? batchQrData?.batch.totalAmount ?? 0
    : singleQrData?.invoice.remainingAmount ?? singleQrData?.invoice.amount ?? 0;
  const displayTransferCode = isBatchMode
    ? batchQrData?.batch.transferCode ?? ""
    : singleQrData?.invoice.transferCode ?? "";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="vietqr-modal-title"
      className="wdh-modal-backdrop fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4"
      onClick={handleSafeClose}
    >
      <div
        className="wdh-modal-shell flex max-h-[94vh] w-full max-w-2xl flex-col overflow-hidden rounded-b-none sm:rounded-b-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-[#E2E8F0] bg-white px-4 py-3 sm:px-5 sm:py-3.5">
          <div className="min-w-0">
            <h2
              id="vietqr-modal-title"
              className="text-sm font-bold leading-snug text-[#0F172A] sm:text-base"
            >
              {isBatchMode
                ? `Nộp gộp ${batchInvoices!.length} khoản học phí (VietQR)`
                : "Chuyển khoản VietQR & Gửi minh chứng"}
            </h2>
            <p className="truncate text-xs text-[#475569]">
              {isBatchMode
                ? "Chuyển khoản 1 lần duy nhất và gửi 1 ảnh biên lai cho tất cả các tháng đã chọn."
                : `${
                    invoice?.billingCycle?.title ??
                    `Học phí khóa: ${invoice?.classGroup.courseTitle ?? ""}`
                  } · ${invoice?.classGroup.name ?? ""}`}
            </p>
          </div>

          <button
            ref={closeBtnRef}
            type="button"
            disabled={uploadStep !== null}
            onClick={handleSafeClose}
            aria-label="Đóng cửa sổ thanh toán"
            className="inline-flex min-h-[44px] min-w-[44px] shrink-0 cursor-pointer items-center justify-center rounded-lg border border-[#CBD5E1] bg-white text-[#475569] hover:bg-[#F8FAFC] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Flat hairline-divided 2-step body (zero nested cards) */}
        <div className="flex-1 divide-y divide-[#E2E8F0] overflow-y-auto bg-white">
          {(() => {
            const activeRejectReason = isBatchMode
              ? batchInvoices?.find((item) => item.rejectReason)?.rejectReason ??
                null
              : invoice?.rejectReason ?? null;
            if (!activeRejectReason) return null;
            return (
              <div className="flex items-start gap-2.5 bg-[#FEF2F2] px-4 py-3 text-xs text-[#B91C1C] sm:px-5 sm:py-3.5">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  <div className="font-bold">
                    Minh chứng lần trước bị từ chối:
                  </div>
                  <p className="mt-0.5">{activeRejectReason}</p>
                </div>
              </div>
            );
          })()}

          {isBatchMode && batchQrData && (
            <section className="bg-[#EFF6FF]/60 px-4 py-3 text-xs sm:px-5 sm:py-3.5">
              <div className="mb-2 flex items-center gap-1.5 font-semibold text-[#1E3A8A]">
                <Layers className="h-4 w-4 shrink-0 text-[#1D4ED8]" />
                <span>
                  Chi tiết {batchQrData.batch.invoices.length} khoản gộp trong giao dịch này:
                </span>
              </div>
              <ul className="divide-y divide-[#BFDBFE]/60 rounded-lg border border-[#BFDBFE] bg-white">
                {batchQrData.batch.invoices.map((item) => (
                  <li
                    key={item.id}
                    className="flex items-center justify-between gap-2 px-3 py-2"
                  >
                    <div className="min-w-0">
                      <span className="font-semibold text-[#18181B]">
                        {item.title}
                      </span>
                      <span className="text-[#52525B]">
                        {" "}
                        · {item.classGroupName}
                      </span>
                      {item.paidAmount > 0 && (
                        <span className="ml-1 text-[11px] text-[#B45309]">
                          (đã đóng {formatVnd(item.paidAmount)})
                        </span>
                      )}
                    </div>
                    <span className="shrink-0 font-mono font-bold text-[#1D4ED8] tabular-nums">
                      {formatVnd(item.remainingAmount)}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/* Step 1: VietQR & Bank Transfer Info */}
          <section className="px-4 py-3 sm:px-5 sm:py-5">
            <div className="mb-2.5 flex items-center gap-2.5 sm:mb-3.5">
              <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#1D4ED8] text-xs font-bold text-white">
                1
              </span>
              <h3 className="text-sm font-bold leading-snug text-[#0F172A]">
                Bước 1: Quét mã VietQR hoặc chuyển khoản đúng nội dung
              </h3>
            </div>

            {loadingQr ? (
              <div className="flex flex-col items-center justify-center gap-2 py-10 text-sm text-[#475569]">
                <Loader2 className="h-6 w-6 animate-spin text-[#1D4ED8]" />
                <span>
                  {isBatchMode
                    ? "Đang tổng hợp và sinh mã VietQR nộp gộp..."
                    : "Đang sinh mã VietQR dành riêng cho bạn..."}
                </span>
              </div>
            ) : qrError ? (
              <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-3.5 text-sm text-[#B91C1C]">
                {qrError}
              </div>
            ) : displayBank && displayQrUrl ? (
              <div className="grid gap-3 sm:grid-cols-[200px_minmax(0,1fr)] sm:items-start sm:gap-5">
                <div className="flex flex-col items-center rounded-xl border border-[#D5DDE8] bg-[#F8FAFC] p-2.5 sm:p-3">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={displayQrUrl}
                    alt={`Mã VietQR thanh toán ${displayTransferCode}`}
                    className="h-32 w-32 rounded-lg bg-white p-1.5 shadow-xs sm:h-44 sm:w-44"
                  />
                  <span className="mt-1.5 text-center text-[11px] font-medium text-[#475569] sm:mt-2">
                    Mở app Ngân hàng để quét mã
                  </span>
                </div>

                <div className="divide-y divide-[#E2E8F0] rounded-xl border border-[#E2E8F0] bg-white text-xs">
                  <div className="px-3 py-2 sm:px-3.5 sm:py-2.5">
                    <div className="text-[11px] font-medium text-[#475569]">Ngân hàng &amp; Chủ TK</div>
                    <div className="mt-0.5 text-sm font-semibold text-[#0F172A]">
                      {displayBank.bankShortName} — {displayBank.accountHolder}
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 px-3 py-2 sm:px-3.5 sm:py-2.5">
                    <div className="min-w-0">
                      <div className="text-[11px] font-medium text-[#475569]">Số tài khoản</div>
                      <div className="mt-0.5 truncate font-mono text-sm font-bold text-[#0F172A] tabular-nums">
                        {displayBank.accountNumber}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        void handleCopy(
                          "accountNumber",
                          displayBank.accountNumber
                        )
                      }
                      className="inline-flex min-h-[44px] shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#334155] hover:bg-[#F8FAFC] sm:min-h-[34px]"
                    >
                      {copiedField === "accountNumber" ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-[#047857]" />
                          <span className="text-[#047857]">Đã copy</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5 text-[#475569]" />
                          <span>Copy STK</span>
                        </>
                      )}
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-2 px-3 py-2 sm:px-3.5 sm:py-2.5">
                    <div className="min-w-0">
                      <div className="text-[11px] font-medium text-[#475569]">
                        {isBatchMode
                          ? "Tổng số tiền nộp gộp"
                          : singleQrData && singleQrData.invoice.paidAmount > 0
                            ? `Số tiền còn nợ (đã đóng ${formatVnd(singleQrData.invoice.paidAmount)})`
                            : "Số tiền chính xác"}
                      </div>
                      <div className="mt-0.5 font-sans text-base font-bold whitespace-nowrap text-[#1D4ED8] tabular-nums">
                        {formatVnd(displayAmount)}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        void handleCopy("amount", String(displayAmount))
                      }
                      className="inline-flex min-h-[44px] shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#334155] hover:bg-[#F8FAFC] sm:min-h-[34px]"
                    >
                      {copiedField === "amount" ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-[#047857]" />
                          <span className="text-[#047857]">Đã copy</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5 text-[#475569]" />
                          <span>Copy tiền</span>
                        </>
                      )}
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-2 bg-[#EFF6FF]/75 px-3 py-2 sm:px-3.5 sm:py-2.5">
                    <div className="min-w-0">
                      <div className="text-[11px] font-semibold text-[#1E40AF]">
                        Nội dung chuyển khoản (bắt buộc giữ nguyên)
                      </div>
                      <div className="mt-0.5 font-mono text-sm font-bold text-[#1D4ED8]">
                        {displayTransferCode}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        void handleCopy("transferCode", displayTransferCode)
                      }
                      className="inline-flex min-h-[44px] shrink-0 cursor-pointer items-center gap-1 rounded-lg bg-[#1D4ED8] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1E40AF] sm:min-h-[34px]"
                    >
                      {copiedField === "transferCode" ? (
                        <>
                          <Check className="h-3.5 w-3.5" />
                          <span>Đã copy</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" />
                          <span>Copy mã</span>
                        </>
                      )}
                    </button>
                  </div>

                  {!isBatchMode && singleQrData?.invoice.dueDate && (
                    <div className="px-3 py-1.5 text-[11px] font-medium text-[#475569] tabular-nums sm:px-3.5 sm:py-2">
                      Hạn thanh toán:{" "}
                      {formatShortViDate(singleQrData.invoice.dueDate)}
                    </div>
                  )}
                </div>
              </div>
            ) : null}
          </section>

          {/* Step 2: Upload Receipt Photo */}
          <section ref={step2SectionRef} className="px-4 py-4 sm:px-5 sm:py-5">
            <div className="mb-1.5 flex items-center gap-2.5">
              <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#047857] text-xs font-bold text-white">
                2
              </span>
              <h3 className="text-sm font-bold leading-snug text-[#0F172A]">
                Bước 2: Tải ảnh chụp giao dịch thành công
              </h3>
            </div>
            <p className="pl-8 text-xs text-[#475569]">
              {isBatchMode
                ? "Chỉ cần tải 1 ảnh chụp màn hình biên lai chuyển khoản gộp — tất cả các tháng đã chọn sẽ tự động chuyển sang Chờ giáo viên duyệt."
                : "Sau khi chuyển khoản thành công, chụp ảnh màn hình biên lai và tải lên đây. Hệ thống sẽ tự động nén nhẹ ảnh trước khi gửi giáo viên duyệt."}
            </p>

            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={handleFileChange}
              className="sr-only"
              id="tuition-receipt-file-input"
              aria-label="Chọn ảnh chụp màn hình chuyển khoản"
            />

            <div className="mt-3 space-y-3 pl-0 sm:pl-8">
              <button
                type="button"
                disabled={uploadStep !== null}
                onClick={() => fileInputRef.current?.click()}
                className="flex min-h-[52px] w-full cursor-pointer items-center justify-center gap-2 rounded-xl border-2 border-dashed border-[#94A3B8] bg-[#F8FAFC] px-4 py-3 text-sm font-semibold text-[#0F172A] transition-colors hover:border-[#1D4ED8] hover:bg-[#EFF6FF]/60 disabled:opacity-60"
              >
                <Upload className="h-4 w-4 shrink-0 text-[#1D4ED8]" />
                <span>
                  {selectedFile
                    ? `Đổi ảnh biên lai (${selectedFile.name})`
                    : "Chọn ảnh chụp màn hình chuyển khoản"}
                </span>
              </button>

              {previewUrl && (
                <div className="overflow-hidden rounded-xl border border-[#D5DDE8] bg-[#DCE3EE] p-2 text-center">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={previewUrl}
                    alt="Xem trước ảnh minh chứng chuyển khoản"
                    className="mx-auto max-h-56 rounded-lg object-contain shadow-xs"
                  />
                </div>
              )}

              {uploadError && (
                <div
                  role="alert"
                  className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-xs text-[#B91C1C]"
                >
                  {uploadError}
                </div>
              )}
            </div>
          </section>
        </div>

        {/* Sticky Footer */}
        <div className="space-y-2 border-t border-[#E2E8F0] bg-[#F8FAFC] px-4 py-3 sm:px-5 sm:py-3.5">
          {!selectedFile && uploadStep === null && (
            <button
              type="button"
              onClick={() =>
                step2SectionRef.current?.scrollIntoView({
                  behavior: "smooth",
                  block: "start",
                })
              }
              className="flex min-h-[44px] w-full cursor-pointer items-center justify-between gap-2 rounded-lg border border-[#A7F3D0] bg-[#ECFDF5] px-3 py-2 text-left text-xs font-semibold text-[#047857] transition-colors hover:bg-[#D1FAE5] sm:min-h-[34px]"
            >
              <span>Chuyển khoản xong? Tải ảnh biên lai ở Bước 2 để gửi duyệt</span>
              <ArrowDown className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            </button>
          )}
          <div className="flex flex-wrap items-center justify-end gap-2.5">
            <button
              type="button"
              disabled={uploadStep !== null}
              onClick={handleSafeClose}
              className="inline-flex min-h-[44px] cursor-pointer items-center rounded-lg border border-[#CBD5E1] bg-white px-4 py-2 text-sm font-semibold text-[#334155] hover:bg-[#F1F5F9] disabled:opacity-50 sm:min-h-[40px]"
            >
              Để sau
            </button>

            <button
              type="button"
              disabled={
                !selectedFile ||
                uploadStep !== null ||
                loadingQr ||
                qrError !== null
              }
              onClick={() => void handleSubmitReceipt()}
              className="inline-flex min-h-[44px] flex-1 cursor-pointer items-center justify-center gap-2 rounded-lg bg-[#047857] px-5 py-2 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-[#065F46] disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-[40px] sm:flex-none"
            >
              {uploadStep !== null ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>{uploadStep}</span>
                </>
              ) : (
                <>
                  <Check className="h-4 w-4" />
                  <span>
                    {isBatchMode
                      ? `Gửi biên lai gộp (${batchInvoices!.length} khoản)`
                      : "Gửi xác nhận đã đóng"}
                  </span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
