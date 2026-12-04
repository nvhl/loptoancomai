"use client";

import { useEffect, useRef, useState } from "react";
import { toPng } from "html-to-image";
import { Award, Download, Loader2, X } from "lucide-react";

export interface ScoreCardPayload {
  brandName: string;
  teacherName: string;
  primaryColor: string;
  studentName: string;
  classGroupName?: string | null;
  examTitle: string;
  totalScore: number | null;
  autoScore: number | null;
  essayScore: number | null;
  totalMaxScore: number;
  teacherComment?: string | null;
  autoComment?: string | null;
  submittedAt: string;
}

export function BrandedScoreCardModal({
  payload,
  onClose,
}: {
  payload: ScoreCardPayload | null;
  onClose: () => void;
}) {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const exportingRef = useRef(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isZaloWebView, setIsZaloWebView] = useState(false);
  const [exportedImageUrl, setExportedImageUrl] = useState<string | null>(null);

  useEffect(() => {
    setIsZaloWebView(/Zalo/i.test(navigator.userAgent));
  }, []);

  useEffect(() => {
    setExportedImageUrl(null);
    setError(null);
    if (!payload) return;

    closeBtnRef.current?.focus();
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [payload]);

  if (!payload) return null;

  const displayScore = payload.totalScore ?? payload.autoScore ?? 0;
  const formattedDate = new Intl.DateTimeFormat("vi-VN", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    timeZone: "Asia/Ho_Chi_Minh",
  }).format(new Date(payload.submittedAt));

  async function handleDownloadPng() {
    if (!cardRef.current || !payload || exporting || exportingRef.current) return;
    exportingRef.current = true;
    setExporting(true);
    setError(null);
    try {
      const node = cardRef.current;
      const baseWidth = Math.max(node.clientWidth, node.scrollWidth, 1);
      const exportPixelRatio = Math.max(3, Math.ceil(1000 / baseWidth));
      const dataUrl = await toPng(node, {
        pixelRatio: exportPixelRatio,
        cacheBust: true,
        backgroundColor: "#F8F7F4",
      });
      setExportedImageUrl(dataUrl);
      const safeName = `${payload.studentName}-${payload.examTitle}`
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[^A-Za-z0-9_-]+/g, "-")
        .slice(0, 50);
      const link = document.createElement("a");
      link.download = `phieu-diem-${safeName || "hoc-sinh"}.png`;
      link.href = dataUrl;
      link.click();
    } catch {
      setError("Không thể xuất ảnh PNG trên trình duyệt này. Vui lòng thử lại.");
    } finally {
      exportingRef.current = false;
      setExporting(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Xuất phiếu điểm gửi Zalo"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="max-h-[92vh] w-full max-w-md overflow-y-auto rounded-2xl border border-[#E4E3DD] bg-white p-5 shadow-xl"
      >
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-base font-bold text-[#18181B]">
            Phiếu Báo Điểm (Ảnh Zalo)
          </h3>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-[#E4E3DD] text-[#52525B] hover:bg-[#F8F7F4] sm:min-h-[36px] sm:min-w-[36px]"
            aria-label="Đóng"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Rendered Score Card captured to PNG */}
        <div
          ref={cardRef}
          className="overflow-hidden rounded-2xl border border-[#E4E3DD] bg-[#F8F7F4]"
          style={{ fontFamily: "system-ui, -apple-system, sans-serif" }}
        >
          <div
            className="px-5 py-4 text-white"
            style={{ backgroundColor: payload.primaryColor || "#1D4ED8" }}
          >
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider opacity-90">
                  Phiếu báo kết quả học tập
                </p>
                <p className="mt-0.5 text-lg font-bold">{payload.brandName}</p>
              </div>
              <Award className="h-7 w-7 opacity-90" />
            </div>
          </div>

          <div className="space-y-4 p-5">
            <div className="rounded-xl border border-[#E4E3DD] bg-white p-4">
              <p className="text-xs font-medium text-[#52525B]">Học sinh</p>
              <p className="mt-0.5 text-lg font-bold text-[#18181B]">
                {payload.studentName}
              </p>
              <div className="mt-1 flex flex-wrap gap-2 text-xs text-[#52525B]">
                {payload.classGroupName && (
                  <span>Lớp: {payload.classGroupName}</span>
                )}
                <span>· Ngày nộp: {formattedDate}</span>
              </div>
            </div>

            <div className="rounded-xl border border-[#E4E3DD] bg-white p-4 text-center">
              <p className="text-xs font-semibold text-[#52525B]">
                {payload.examTitle}
              </p>
              <div className="mt-2 flex items-baseline justify-center gap-1.5">
                <span
                  className="text-5xl font-extrabold tabular-nums"
                  style={{ color: payload.primaryColor || "#1D4ED8" }}
                >
                  {displayScore}
                </span>
                <span className="text-lg font-semibold text-[#52525B] tabular-nums">
                  / {payload.totalMaxScore}
                </span>
              </div>

              {(payload.autoScore !== null || payload.essayScore !== null) && (
                <div className="mt-3 flex justify-center gap-3 text-xs font-medium text-[#52525B] tabular-nums">
                  {payload.autoScore !== null && (
                    <span className="rounded-lg bg-[#F2F0EA] px-2.5 py-1">
                      Trắc nghiệm: {payload.autoScore}đ
                    </span>
                  )}
                  {payload.essayScore !== null && (
                    <span className="rounded-lg bg-[#F2F0EA] px-2.5 py-1">
                      Tự luận: {payload.essayScore}đ
                    </span>
                  )}
                </div>
              )}
            </div>

            {(payload.teacherComment || payload.autoComment) && (
              <div className="rounded-xl border border-[#E4E3DD] bg-white p-4">
                <p className="text-xs font-semibold text-[#52525B]">
                  {payload.teacherComment
                    ? `Nhận xét của ${payload.teacherName}`
                    : "Nhận xét hệ thống"}
                </p>
                <p className="mt-1.5 whitespace-pre-line text-sm leading-relaxed text-[#18181B]">
                  {payload.teacherComment || payload.autoComment}
                </p>
              </div>
            )}

            <div className="flex items-center justify-between pt-1 text-[11px] text-[#52525B]">
              <span>Giáo viên: {payload.teacherName}</span>
              <span>{payload.brandName}</span>
            </div>
          </div>
        </div>

        {error && (
          <p
            role="alert"
            className="mt-3 rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#B91C1C]"
          >
            {error}
          </p>
        )}

        {isZaloWebView && exportedImageUrl && (
          <div className="mt-3 space-y-2 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-3">
            <p className="text-xs font-medium text-[#92400E]">
              Nếu Zalo không tự lưu file tải về, hãy nhấn giữ vào ảnh bên dưới để Lưu ảnh hoặc gửi trực tiếp:
            </p>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={exportedImageUrl}
              alt="Ảnh phiếu điểm PNG đã xuất"
              className="mx-auto max-h-60 w-auto rounded-lg border border-[#E4E3DD] bg-white object-contain"
            />
          </div>
        )}

        {isZaloWebView && !exportedImageUrl && (
          <p className="mt-3 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-xs text-[#92400E]">
            Đang mở trong Zalo: sau khi bấm Tải ảnh, bạn có thể nhấn giữ ảnh xem trước để lưu trực tiếp về máy.
          </p>
        )}

        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] rounded-xl border border-[#E4E3DD] bg-[#F8F7F4] px-4 text-sm font-medium text-[#18181B]"
          >
            Đóng
          </button>
          <button
            type="button"
            onClick={handleDownloadPng}
            disabled={exporting}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#1D4ED8] px-4 text-sm font-semibold text-white hover:bg-[#1E40AF] disabled:opacity-60"
          >
            {exporting ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Download className="h-4 w-4" />
            )}
            Tải ảnh PNG gửi Zalo
          </button>
        </div>
      </div>
    </div>
  );
}
