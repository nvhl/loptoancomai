"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Camera,
  Check,
  Copy,
  Loader2,
  QrCode,
  Upload,
  X,
} from "lucide-react";
import { compressEssayImageToWebP } from "@/lib/image-compress";
import { isHeicImageFile } from "@/app/(student)/student/exams/[examId]/_components/types";
import { shouldDismissPaymentModalOnEscape } from "@/app/(student)/student/_lib/portal-helpers";
import {
  type StudentInvoiceDto,
  type StudentInvoiceQrDto,
  extractApiError,
  formatShortViDate,
  formatVnd,
} from "./types";

interface VietQrPaymentModalProps {
  invoice: StudentInvoiceDto;
  onClose: () => void;
  onReceiptSubmitted: () => Promise<void>;
}

const RECEIPT_MAX_DIMENSION = 1400;
const RECEIPT_MAX_BYTES = 1024 * 1024;

export function VietQrPaymentModal({
  invoice,
  onClose,
  onReceiptSubmitted,
}: VietQrPaymentModalProps) {
  const [qrData, setQrData] = useState<StudentInvoiceQrDto | null>(null);
  const [loadingQr, setLoadingQr] = useState(true);
  const [qrError, setQrError] = useState<string | null>(null);

  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [uploadStep, setUploadStep] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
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
      try {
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
        setQrData(data);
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
  }, [invoice.id]);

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
      setUploadError("Trình duyệt không hỗ trợ sao chép nhanh. Vui lòng sao chép thủ công.");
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
    try {
      await fetch(`/api/student/tuition/invoices/${invoice.id}/receipt`, {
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
      const submitRes = await fetch(
        `/api/student/tuition/invoices/${invoice.id}/receipt`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ receiptImageKey: key }),
        }
      );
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

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="vietqr-modal-title"
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-4"
      onClick={handleSafeClose}
    >
      <div
        className="flex max-h-[94vh] w-full max-w-2xl flex-col overflow-hidden rounded-t-2xl border border-[#E4E3DD] bg-[#F8F7F4] shadow-2xl sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-[#E4E3DD] bg-white px-4 py-3.5 sm:px-5">
          <div className="min-w-0">
            <h2
              id="vietqr-modal-title"
              className="truncate text-base font-bold text-[#18181B]"
            >
              Chuyển khoản VietQR &amp; Gửi minh chứng
            </h2>
            <p className="truncate text-xs text-[#52525B]">
              {invoice.billingCycle?.title ??
                `Học phí khóa: ${invoice.classGroup.courseTitle}`}{" "}
              · {invoice.classGroup.name}
            </p>
          </div>

          <button
            ref={closeBtnRef}
            type="button"
            disabled={uploadStep !== null}
            onClick={handleSafeClose}
            aria-label="Đóng cửa sổ thanh toán"
            className="inline-flex min-h-[44px] min-w-[44px] shrink-0 cursor-pointer items-center justify-center rounded-lg border border-[#E4E3DD] bg-white text-[#52525B] hover:bg-[#F2F0EA] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-4 sm:p-5">
          {invoice.rejectReason && (
            <div className="flex items-start gap-2.5 rounded-xl border border-[#FECACA] bg-[#FEF2F2] p-3.5 text-xs text-[#B91C1C]">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <div>
                <div className="font-semibold">
                  Minh chứng lần trước bị từ chối:
                </div>
                <p className="mt-0.5">{invoice.rejectReason}</p>
              </div>
            </div>
          )}

          {/* Step 1: VietQR & Bank Transfer Info */}
          <section className="rounded-xl border border-[#E4E3DD] bg-white p-4">
            <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-[#18181B]">
              <QrCode className="h-4 w-4 text-[#1D4ED8]" />
              <span>Bước 1: Quét mã VietQR hoặc chuyển khoản đúng nội dung</span>
            </div>

            {loadingQr ? (
              <div className="flex flex-col items-center justify-center gap-2 py-10 text-sm text-[#52525B]">
                <Loader2 className="h-6 w-6 animate-spin text-[#1D4ED8]" />
                <span>Đang sinh mã VietQR dành riêng cho bạn...</span>
              </div>
            ) : qrError ? (
              <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-3.5 text-sm text-[#B91C1C]">
                {qrError}
              </div>
            ) : qrData ? (
              <div className="grid gap-4 sm:grid-cols-[210px_1fr] sm:items-center">
                <div className="flex flex-col items-center rounded-xl border border-[#E4E3DD] bg-[#F8F7F4] p-3">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={qrData.qrDataUrl}
                    alt={`Mã VietQR thanh toán ${qrData.invoice.transferCode}`}
                    className="h-44 w-44 rounded-lg bg-white p-1.5 shadow-xs"
                  />
                  <span className="mt-2 text-[11px] font-medium text-[#52525B]">
                    Mở app Ngân hàng để quét mã
                  </span>
                </div>

                <div className="space-y-2.5 text-xs">
                  <div className="rounded-lg bg-[#F8F7F4] px-3 py-2">
                    <div className="text-[#52525B]">Ngân hàng &amp; Chủ TK</div>
                    <div className="mt-0.5 font-semibold text-[#18181B]">
                      {qrData.bankAccount.bankShortName} —{" "}
                      {qrData.bankAccount.accountHolder}
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 rounded-lg bg-[#F8F7F4] px-3 py-2">
                    <div className="min-w-0">
                      <div className="text-[#52525B]">Số tài khoản</div>
                      <div className="mt-0.5 truncate font-mono text-sm font-bold text-[#18181B] tabular-nums">
                        {qrData.bankAccount.accountNumber}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        void handleCopy(
                          "accountNumber",
                          qrData.bankAccount.accountNumber
                        )
                      }
                      className="inline-flex min-h-[44px] shrink-0 cursor-pointer items-center gap-1 rounded-md border border-[#E4E3DD] bg-white px-2.5 py-1.5 text-xs font-medium text-[#18181B] hover:bg-[#F2F0EA] sm:min-h-[40px]"
                    >
                      {copiedField === "accountNumber" ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-[#047857]" />
                          <span className="text-[#047857]">Đã copy</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5 text-[#52525B]" />
                          <span>Copy STK</span>
                        </>
                      )}
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-2 rounded-lg bg-[#F8F7F4] px-3 py-2">
                    <div className="min-w-0">
                      <div className="text-[#52525B]">Số tiền chính xác</div>
                      <div className="mt-0.5 font-mono text-sm font-bold text-[#1D4ED8] tabular-nums">
                        {formatVnd(qrData.invoice.amount)}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        void handleCopy("amount", String(qrData.invoice.amount))
                      }
                      className="inline-flex min-h-[44px] shrink-0 cursor-pointer items-center gap-1 rounded-md border border-[#E4E3DD] bg-white px-2.5 py-1.5 text-xs font-medium text-[#18181B] hover:bg-[#F2F0EA] sm:min-h-[40px]"
                    >
                      {copiedField === "amount" ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-[#047857]" />
                          <span className="text-[#047857]">Đã copy</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5 text-[#52525B]" />
                          <span>Copy tiền</span>
                        </>
                      )}
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-2 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-3 py-2">
                    <div className="min-w-0">
                      <div className="text-[#1E40AF]">
                        Nội dung chuyển khoản (bắt buộc giữ nguyên)
                      </div>
                      <div className="mt-0.5 font-mono text-sm font-bold text-[#1D4ED8]">
                        {qrData.invoice.transferCode}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        void handleCopy(
                          "transferCode",
                          qrData.invoice.transferCode
                        )
                      }
                      className="inline-flex min-h-[44px] shrink-0 cursor-pointer items-center gap-1 rounded-md bg-[#1D4ED8] px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-[#1E40AF] sm:min-h-[40px]"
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

                  {qrData.invoice.dueDate && (
                    <p className="text-[11px] text-[#52525B] tabular-nums">
                      Hạn thanh toán: {formatShortViDate(qrData.invoice.dueDate)}
                    </p>
                  )}
                </div>
              </div>
            ) : null}
          </section>

          {/* Step 2: Upload Receipt Photo */}
          <section className="rounded-xl border border-[#E4E3DD] bg-white p-4">
            <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-[#18181B]">
              <Camera className="h-4 w-4 text-[#047857]" />
              <span>Bước 2: Tải ảnh chụp giao dịch thành công</span>
            </div>
            <p className="text-xs text-[#52525B]">
              Sau khi chuyển khoản thành công, chụp ảnh màn hình biên lai và tải lên đây. Hệ thống sẽ tự động nén nhẹ ảnh trước khi gửi giáo viên duyệt.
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

            <div className="mt-3 space-y-3">
              <button
                type="button"
                disabled={uploadStep !== null}
                onClick={() => fileInputRef.current?.click()}
                className="flex min-h-[52px] w-full cursor-pointer items-center justify-center gap-2 rounded-xl border-2 border-dashed border-[#D4D3CC] bg-[#F8F7F4] px-4 py-3 text-sm font-medium text-[#18181B] transition-colors hover:border-[#1D4ED8] hover:bg-[#EFF6FF]/50 disabled:opacity-60"
              >
                <Upload className="h-4 w-4 text-[#1D4ED8]" />
                <span>
                  {selectedFile
                    ? `Đổi ảnh biên lai (${selectedFile.name})`
                    : "Chọn ảnh chụp màn hình chuyển khoản"}
                </span>
              </button>

              {previewUrl && (
                <div className="overflow-hidden rounded-lg border border-[#E4E3DD] bg-[#F8F7F4] p-2 text-center">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={previewUrl}
                    alt="Xem trước ảnh minh chứng chuyển khoản"
                    className="mx-auto max-h-56 rounded object-contain"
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

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-[#E4E3DD] bg-white px-4 py-3.5 sm:px-5">
          <button
            type="button"
            disabled={uploadStep !== null}
            onClick={handleSafeClose}
            className="inline-flex min-h-[44px] cursor-pointer items-center rounded-lg border border-[#E4E3DD] bg-white px-4 py-2 text-sm font-medium text-[#18181B] hover:bg-[#F2F0EA] disabled:opacity-50"
          >
            Để sau
          </button>

          <button
            type="button"
            disabled={!selectedFile || uploadStep !== null}
            onClick={() => void handleSubmitReceipt()}
            className="inline-flex min-h-[44px] flex-1 cursor-pointer items-center justify-center gap-2 rounded-lg bg-[#047857] px-5 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#065F46] disabled:cursor-not-allowed disabled:opacity-50 sm:flex-none"
          >
            {uploadStep !== null ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>{uploadStep}</span>
              </>
            ) : (
              <>
                <Check className="h-4 w-4" />
                <span>Gửi xác nhận đã đóng</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
