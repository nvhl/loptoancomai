"use client";

import { useEffect, useState } from "react";
import {
  Check,
  Copy,
  ExternalLink,
  FileText,
  Lock,
  Maximize2,
  Minimize2,
  RotateCcw,
  ShieldCheck,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  formatViDateTime,
  isImageSheetUrl,
} from "@/app/(student)/student/exams/[examId]/_components/types";

interface ExamPdfViewerPaneProps {
  title: string;
  examPdfUrl: string | null;
  availability: "BEFORE_OPEN" | "OPEN" | "CLOSED";
  openAt: string | null;
  isResizing?: boolean;
}

const MIN_ZOOM_PCT = 60;
const MAX_ZOOM_PCT = 200;
const ZOOM_STEP_PCT = 20;

export function ExamPdfViewerPane({
  title,
  examPdfUrl,
  availability,
  openAt,
  isResizing = false,
}: ExamPdfViewerPaneProps) {
  const [mobileExpanded, setMobileExpanded] = useState(false);
  const [zoomPct, setZoomPct] = useState(100);
  const [pageHref, setPageHref] = useState<string>("");
  const [isZaloWebView, setIsZaloWebView] = useState(false);
  const [copiedPageLink, setCopiedPageLink] = useState(false);

  useEffect(() => {
    setPageHref(window.location.href);
    setIsZaloWebView(/Zalo/i.test(navigator.userAgent));
  }, []);

  async function handleCopyPageLink() {
    const targetUrl = pageHref || window.location.href;
    try {
      await navigator.clipboard.writeText(targetUrl);
      setCopiedPageLink(true);
      setTimeout(() => setCopiedPageLink(false), 2000);
    } catch {
      // Fallback: ignore clipboard denial on restricted webviews
    }
  }

  const isImage = isImageSheetUrl(examPdfUrl);
  const iframeSrc =
    examPdfUrl && !isImage
      ? examPdfUrl.includes("#")
        ? examPdfUrl
        : `${examPdfUrl}#toolbar=0&navpanes=0`
      : null;

  function handleBlockClipboard(
    event: React.ClipboardEvent<HTMLElement> | React.MouseEvent<HTMLElement>
  ) {
    event.preventDefault();
  }

  return (
    <section
      aria-label="Nội dung đề thi"
      onContextMenu={handleBlockClipboard}
      onCopy={handleBlockClipboard}
      onCut={handleBlockClipboard}
      className="select-none overflow-hidden rounded-xl border border-[#E4E3DD] bg-white"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E4E3DD] bg-[#F2F0EA] px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <FileText className="h-4 w-4 shrink-0 text-[#1D4ED8]" />
          <h2 className="truncate text-sm font-semibold text-[#18181B]">
            Đề bài
          </h2>
          <span className="hidden items-center gap-1 rounded border border-[#E4E3DD] bg-white px-2 py-0.5 text-xs font-medium text-[#52525B] sm:inline-flex">
            <ShieldCheck className="h-3.5 w-3.5 text-[#047857]" />
            <span>Chỉ xem trực tuyến</span>
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {examPdfUrl && isImage ? (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                aria-label="Thu nhỏ ảnh đề thi"
                onClick={() =>
                  setZoomPct((prev) => Math.max(MIN_ZOOM_PCT, prev - ZOOM_STEP_PCT))
                }
                disabled={zoomPct <= MIN_ZOOM_PCT}
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-[#E4E3DD] bg-white px-2 text-[#18181B] transition-colors hover:bg-[#F8F7F4] disabled:opacity-40 lg:min-h-[34px] lg:min-w-[34px]"
              >
                <ZoomOut className="h-4 w-4" />
              </button>
              <span className="tabular-nums font-mono min-w-[3.25rem] text-center text-xs font-medium text-[#18181B]">
                {zoomPct}%
              </span>
              <button
                type="button"
                aria-label="Phóng to ảnh đề thi"
                onClick={() =>
                  setZoomPct((prev) => Math.min(MAX_ZOOM_PCT, prev + ZOOM_STEP_PCT))
                }
                disabled={zoomPct >= MAX_ZOOM_PCT}
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-[#E4E3DD] bg-white px-2 text-[#18181B] transition-colors hover:bg-[#F8F7F4] disabled:opacity-40 lg:min-h-[34px] lg:min-w-[34px]"
              >
                <ZoomIn className="h-4 w-4" />
              </button>
              {zoomPct !== 100 && (
                <button
                  type="button"
                  aria-label="Đặt lại tỷ lệ 100%"
                  onClick={() => setZoomPct(100)}
                  className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-[#E4E3DD] bg-white px-2 text-[#52525B] transition-colors hover:bg-[#F8F7F4] lg:min-h-[34px] lg:min-w-[34px]"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          ) : null}

          {examPdfUrl ? (
            <button
              type="button"
              onClick={() => setMobileExpanded((prev) => !prev)}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[#E4E3DD] bg-white px-3 py-1.5 text-xs font-medium text-[#18181B] transition-colors hover:bg-[#F8F7F4] lg:hidden"
            >
              {mobileExpanded ? (
                <>
                  <Minimize2 className="h-3.5 w-3.5" />
                  <span>Thu gọn đề</span>
                </>
              ) : (
                <>
                  <Maximize2 className="h-3.5 w-3.5" />
                  <span>Mở rộng đề</span>
                </>
              )}
            </button>
          ) : null}
        </div>
      </div>

      {!examPdfUrl ? (
        <div className="flex min-h-[320px] flex-col items-center justify-center bg-[#F8F7F4] px-6 py-12 text-center lg:h-[calc(100vh-13.5rem)] lg:min-h-[540px]">
          <div className="flex h-11 w-11 items-center justify-center rounded-lg border border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]">
            <Lock className="h-5 w-5" />
          </div>
          <p className="mt-3 text-base font-semibold text-[#18181B]">
            {availability === "BEFORE_OPEN"
              ? "Đề thi chưa tới giờ mở"
              : "Không thể hiển thị đề thi lúc này"}
          </p>
          <p className="mt-1 max-w-[46ch] text-sm text-[#52525B]">
            {availability === "BEFORE_OPEN"
              ? openAt
                ? `Nội dung đề sẽ mở vào lúc ${formatViDateTime(openAt)}.`
                : "Nội dung đề sẽ hiển thị khi giáo viên mở ca thi."
              : "Vui lòng tải lại trang hoặc liên hệ giáo viên nếu sự cố tiếp diễn."}
          </p>
        </div>
      ) : isImage ? (
        <div
          className={`overflow-auto overscroll-contain bg-[#F8F7F4] p-3 transition-[height] duration-150 lg:h-[calc(100vh-13.5rem)] lg:min-h-[540px] ${
            mobileExpanded ? "h-[74vh]" : "h-[46vh]"
          }`}
        >
          <div className="mx-auto flex justify-center">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={examPdfUrl}
              alt={`Đề thi: ${title}`}
              draggable={false}
              onContextMenu={handleBlockClipboard}
              style={{ width: `${zoomPct}%`, maxWidth: "none" }}
              className="rounded-lg border border-[#E4E3DD] bg-white object-contain"
            />
          </div>
        </div>
      ) : (
        <div
          className={`relative flex flex-col bg-[#F8F7F4] transition-[height] duration-150 lg:h-[calc(100vh-13.5rem)] lg:min-h-[540px] ${
            mobileExpanded ? "h-[74vh]" : "h-[46vh]"
          }`}
        >
          <div
            className={`flex flex-wrap items-center justify-between gap-2 border-b border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-xs font-medium text-[#92400E] ${
              isZaloWebView ? "" : "lg:hidden"
            }`}
          >
            <span>
              Đang xem trong Zalo? Mở bằng Safari / Chrome để hiển thị rõ đề PDF.
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <a
                href={pageHref || "#"}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[#F59E0B]/40 bg-white px-3 py-1.5 text-xs font-semibold text-[#92400E] transition-colors hover:bg-[#FEF3C7] lg:min-h-[34px]"
              >
                <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                <span>Mở bằng Safari / Chrome</span>
              </a>
              <button
                type="button"
                onClick={() => void handleCopyPageLink()}
                className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#F59E0B]/40 bg-white px-3 py-1.5 text-xs font-semibold text-[#92400E] transition-colors hover:bg-[#FEF3C7] lg:min-h-[34px]"
              >
                {copiedPageLink ? (
                  <>
                    <Check className="h-3.5 w-3.5 shrink-0 text-[#047857]" />
                    <span>Đã sao chép</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5 shrink-0" />
                    <span>Sao chép link</span>
                  </>
                )}
              </button>
            </div>
          </div>
          <iframe
            src={iframeSrc ?? undefined}
            title={`Đề thi: ${title}`}
            data-exam-pdf-frame="true"
            className={`min-h-0 flex-1 w-full bg-white ${
              isResizing ? "pointer-events-none" : ""
            }`}
          />
        </div>
      )}
    </section>
  );
}
