"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  Copy,
  ExternalLink,
  FileText,
  Loader2,
  Lock,
  Maximize2,
  Minimize2,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { buildZaloExternalHandoffUrl } from "@/modules/tenant/handoff-url";
import {
  formatViDateTime,
  getExamPdfZaloBannerMode,
  isImageSheetUrl,
  shouldRetryAssetOnError,
} from "@/app/(student)/student/exams/[examId]/_components/types";

interface ExamPdfViewerPaneProps {
  title: string;
  examPdfUrl: string | null;
  availability: "BEFORE_OPEN" | "OPEN" | "CLOSED";
  openAt: string | null;
  isResizing?: boolean;
  tenantSlug?: string | null;
  isCookieTenant?: boolean;
  isActiveTimedExam?: boolean;
  isRefreshingAsset?: boolean;
  onRefreshExamAsset?: () => Promise<boolean | void> | void;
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
  tenantSlug = null,
  isCookieTenant = false,
  isActiveTimedExam = false,
  isRefreshingAsset = false,
  onRefreshExamAsset,
}: ExamPdfViewerPaneProps) {
  const [mobileExpanded, setMobileExpanded] = useState(false);
  const [zoomPct, setZoomPct] = useState(100);
  const [pageHref, setPageHref] = useState<string>("");
  const [isZaloWebView, setIsZaloWebView] = useState(false);
  const [copiedPageLink, setCopiedPageLink] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);
  const [assetLoadError, setAssetLoadError] = useState(false);
  const lastErrorRetryAtRef = useRef<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setPageHref(window.location.href);
    setIsZaloWebView(/Zalo/i.test(navigator.userAgent));
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    setAssetLoadError(false);
  }, [examPdfUrl]);

  const externalHandoffUrl = useMemo(() => {
    if (!pageHref) {
      return "";
    }
    return buildZaloExternalHandoffUrl(pageHref, {
      tenantSlug,
      isCookieTenant,
    });
  }, [pageHref, tenantSlug, isCookieTenant]);

  async function handleCopyPageLink() {
    const rawTarget = pageHref || window.location.href;
    const targetUrl = buildZaloExternalHandoffUrl(rawTarget, {
      tenantSlug,
      isCookieTenant,
    });
    try {
      if (!navigator.clipboard || typeof navigator.clipboard.writeText !== "function") {
        throw new Error("Clipboard unavailable");
      }
      await navigator.clipboard.writeText(targetUrl);
      setCopyError(null);
      setCopiedPageLink(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => setCopiedPageLink(false), 2000);
    } catch {
      setCopiedPageLink(false);
      setCopyError(
        "Trình duyệt không hỗ trợ sao chép tự động. Vui lòng chọn và sao chép đường dẫn bên dưới:"
      );
    }
  }

  function handleAssetLoadError() {
    setAssetLoadError(true);
    if (!onRefreshExamAsset) {
      return;
    }
    const nowMs = Date.now();
    if (
      shouldRetryAssetOnError({
        lastErrorRetryAtMs: lastErrorRetryAtRef.current,
        nowMs,
      })
    ) {
      lastErrorRetryAtRef.current = nowMs;
      void onRefreshExamAsset();
    }
  }

  const isImage = isImageSheetUrl(examPdfUrl);
  const zaloBannerMode = getExamPdfZaloBannerMode({
    isActiveTimedExam,
    isImageSheet: isImage,
  });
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
      className="relative z-0 isolate select-none overflow-hidden rounded-xl border border-[#D5DDE8] bg-white"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#D5DDE8] bg-[#F1F5F9] px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <FileText className="h-4 w-4 shrink-0 text-[#1D4ED8]" />
          <h2 className="truncate text-sm font-semibold text-[#18181B]">
            Đề bài
          </h2>
          <span className="hidden items-center gap-1 rounded border border-[#D5DDE8] bg-white px-2 py-0.5 text-xs font-medium text-[#52525B] sm:inline-flex">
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
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-[#D5DDE8] bg-white px-2 text-[#18181B] transition-colors hover:bg-[#F8FAFC] disabled:opacity-40 lg:min-h-[34px] lg:min-w-[34px]"
              >
                <ZoomOut className="h-4 w-4" />
              </button>
              <span className="tabular-nums font-sans min-w-[3.25rem] text-center text-xs font-medium text-[#18181B]">
                {zoomPct}%
              </span>
              <button
                type="button"
                aria-label="Phóng to ảnh đề thi"
                onClick={() =>
                  setZoomPct((prev) => Math.min(MAX_ZOOM_PCT, prev + ZOOM_STEP_PCT))
                }
                disabled={zoomPct >= MAX_ZOOM_PCT}
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-[#D5DDE8] bg-white px-2 text-[#18181B] transition-colors hover:bg-[#F8FAFC] disabled:opacity-40 lg:min-h-[34px] lg:min-w-[34px]"
              >
                <ZoomIn className="h-4 w-4" />
              </button>
              {zoomPct !== 100 && (
                <button
                  type="button"
                  aria-label="Đặt lại tỷ lệ 100%"
                  onClick={() => setZoomPct(100)}
                  className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-[#D5DDE8] bg-white px-2 text-[#52525B] transition-colors hover:bg-[#F8FAFC] lg:min-h-[34px] lg:min-w-[34px]"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          ) : null}

          {examPdfUrl && onRefreshExamAsset ? (
            <button
              type="button"
              disabled={isRefreshingAsset}
              onClick={() => void onRefreshExamAsset()}
              aria-label="Làm mới liên kết đề thi"
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-lg border border-[#D5DDE8] bg-white px-2.5 py-1.5 text-xs font-medium text-[#18181B] transition-colors hover:bg-[#F8FAFC] disabled:opacity-60 sm:min-w-0 lg:min-h-[34px]"
            >
              {isRefreshingAsset ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              <span className="hidden sm:inline">
                {isRefreshingAsset ? "Đang làm mới..." : "Làm mới đề"}
              </span>
            </button>
          ) : null}

          {examPdfUrl ? (
            <button
              type="button"
              onClick={() => setMobileExpanded((prev) => !prev)}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[#D5DDE8] bg-white px-3 py-1.5 text-xs font-medium text-[#18181B] transition-colors hover:bg-[#F8FAFC] lg:hidden"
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
        <div className="flex min-h-[320px] flex-col items-center justify-center bg-[#F8FAFC] px-6 py-12 text-center lg:h-[calc(100vh-13.5rem)] lg:min-h-[540px]">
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
          className={`overflow-auto overscroll-contain bg-[#F8FAFC] p-3 transition-[height] duration-150 lg:h-[calc(100vh-13.5rem)] lg:min-h-[540px] ${
            mobileExpanded ? "h-[74vh]" : "h-[46vh]"
          }`}
        >
          {assetLoadError ? (
            <div
              role="alert"
              className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs font-medium text-[#B91C1C]"
            >
              <span>
                Không thể tải ảnh đề thi (liên kết có thể đã hết hạn).
              </span>
              {onRefreshExamAsset ? (
                <button
                  type="button"
                  disabled={isRefreshingAsset}
                  onClick={() => void onRefreshExamAsset()}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-[#B91C1C] px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#991B1B] disabled:opacity-60 sm:min-h-[34px]"
                >
                  {isRefreshingAsset ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="h-3.5 w-3.5" />
                  )}
                  <span>Tải lại đề thi</span>
                </button>
              ) : null}
            </div>
          ) : null}
          <div className="mx-auto flex justify-center">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={examPdfUrl}
              alt={`Đề thi: ${title}`}
              draggable={false}
              onContextMenu={handleBlockClipboard}
              onLoad={() => setAssetLoadError(false)}
              onError={handleAssetLoadError}
              style={{ width: `${zoomPct}%`, maxWidth: "none" }}
              className="rounded-lg border border-[#D5DDE8] bg-white object-contain"
            />
          </div>
        </div>
      ) : (
        <div
          className={`relative flex flex-col bg-[#F8FAFC] transition-[height] duration-150 lg:h-[calc(100vh-13.5rem)] lg:min-h-[540px] ${
            mobileExpanded ? "h-[74vh]" : "h-[46vh]"
          }`}
        >
          {zaloBannerMode === "timed_exam_warning" ? (
            <div
              role="status"
              className={`flex items-start gap-2 border-b border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-xs font-medium text-[#92400E] ${
                isZaloWebView ? "" : "lg:hidden"
              }`}
            >
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#B45309]" />
              <span>
                Đang trong ca thi tính giờ — Không mở trình duyệt ngoài hoặc rời màn hình thi để tránh bị ghi nhận chuyển tab và mất phiên làm bài.
              </span>
            </div>
          ) : zaloBannerMode === "external_handoff" ? (
            <div
              className={`space-y-2 border-b border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-xs font-medium text-[#92400E] ${
                isZaloWebView ? "" : "lg:hidden"
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  Đang xem trong Zalo? Mở bằng Safari / Chrome để hiển thị rõ đề PDF.
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <a
                    href={externalHandoffUrl || "#"}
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
              {copyError ? (
                <div
                  role="status"
                  onCopy={(event) => event.stopPropagation()}
                  onCut={(event) => event.stopPropagation()}
                  onContextMenu={(event) => event.stopPropagation()}
                  className="select-text space-y-1.5 rounded-lg border border-[#F59E0B]/30 bg-white p-2.5 text-xs text-[#92400E]"
                >
                  <p>{copyError}</p>
                  <input
                    type="text"
                    readOnly
                    value={externalHandoffUrl || pageHref}
                    aria-label="Đường dẫn trang thi để sao chép thủ công"
                    onFocus={(event) => event.currentTarget.select()}
                    onClick={(event) => event.currentTarget.select()}
                    className="w-full select-all rounded-md border border-[#D5DDE8] bg-[#F8FAFC] px-2.5 py-1.5 font-mono text-xs text-[#18181B]"
                  />
                </div>
              ) : null}
            </div>
          ) : null}

          {assetLoadError ? (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2 border-b border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs font-medium text-[#B91C1C]"
            >
              <span>
                Không thể hiển thị tài liệu PDF (liên kết có thể đã hết hạn).
              </span>
              {onRefreshExamAsset ? (
                <button
                  type="button"
                  disabled={isRefreshingAsset}
                  onClick={() => void onRefreshExamAsset()}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-[#B91C1C] px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#991B1B] disabled:opacity-60 sm:min-h-[34px]"
                >
                  {isRefreshingAsset ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="h-3.5 w-3.5" />
                  )}
                  <span>Tải lại đề thi</span>
                </button>
              ) : null}
            </div>
          ) : null}

          <iframe
            src={iframeSrc ?? undefined}
            title={`Đề thi: ${title}`}
            data-exam-pdf-frame="true"
            onLoad={() => setAssetLoadError(false)}
            onError={handleAssetLoadError}
            className={`min-h-0 flex-1 w-full bg-white ${
              isResizing ? "pointer-events-none" : ""
            }`}
          />
        </div>
      )}
    </section>
  );
}
