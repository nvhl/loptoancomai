"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  ImageOff,
  Loader2,
  Maximize2,
  RotateCcw,
  RotateCw,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  type EssayPhotoUrlClientDto,
  shouldIgnoreViewerShortcut,
} from "@/app/(admin)/admin/exams/[examId]/grading/_components/types";

interface EssayImageCanvasProps {
  attemptId: string | null;
  studentName: string;
  photos: EssayPhotoUrlClientDto[];
  hasPart4: boolean;
  loading?: boolean;
  loadError?: string | null;
}

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 3;
const ZOOM_STEP = 0.25;

export function EssayImageCanvas({
  attemptId,
  studentName,
  photos,
  hasPart4,
  loading = false,
  loadError = null,
}: EssayImageCanvasProps) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [rotationsByKey, setRotationsByKey] = useState<Record<string, number>>(
    {}
  );
  const [loadedKeys, setLoadedKeys] = useState<Record<string, boolean>>({});
  const [erroredKeys, setErroredKeys] = useState<Record<string, boolean>>({});
  const [retryCounts, setRetryCounts] = useState<Record<string, number>>({});

  const panStartRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  } | null>(null);

  const safeIndex =
    photos.length > 0 ? Math.min(activeIndex, photos.length - 1) : 0;
  const activePhoto = photos[safeIndex] ?? null;
  const activePhotoKey = activePhoto?.key ?? null;
  const activeRotation = activePhotoKey
    ? rotationsByKey[activePhotoKey] ?? 0
    : 0;
  const activeRetryCount = activePhotoKey
    ? retryCounts[activePhotoKey] ?? 0
    : 0;
  const activeRenderKey = activePhotoKey
    ? `${activePhotoKey}:${activeRetryCount}`
    : null;
  const isImageErrored = activeRenderKey
    ? Boolean(erroredKeys[activeRenderKey])
    : false;
  const isImageLoaded = activeRenderKey
    ? Boolean(loadedKeys[activeRenderKey])
    : false;

  // Reset active photo index and viewport transform when switching attempts.
  useEffect(() => {
    setActiveIndex(0);
    setZoom(1);
    setPan({ x: 0, y: 0 });
    panStartRef.current = null;
    setIsDragging(false);
  }, [attemptId]);

  const selectPhotoIndex = useCallback(
    (nextIndex: number) => {
      if (photos.length === 0) return;
      const clamped = Math.max(0, Math.min(photos.length - 1, nextIndex));
      setActiveIndex(clamped);
      setZoom(1);
      setPan({ x: 0, y: 0 });
      panStartRef.current = null;
      setIsDragging(false);
    },
    [photos.length]
  );

  const handleResetView = useCallback(() => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, []);

  const handleZoomIn = useCallback(() => {
    setZoom((prev) =>
      Math.min(MAX_ZOOM, Math.round((prev + ZOOM_STEP) * 100) / 100)
    );
  }, []);

  const handleZoomOut = useCallback(() => {
    setZoom((prev) =>
      Math.max(MIN_ZOOM, Math.round((prev - ZOOM_STEP) * 100) / 100)
    );
  }, []);

  const handleRotate = useCallback(
    (deltaDegrees: number) => {
      if (!activePhotoKey) return;
      setRotationsByKey((prev) => ({
        ...prev,
        [activePhotoKey]: (prev[activePhotoKey] ?? 0) + deltaDegrees,
      }));
    },
    [activePhotoKey]
  );

  const handleRetryImage = useCallback(() => {
    if (!activePhotoKey) return;
    setRetryCounts((prev) => ({
      ...prev,
      [activePhotoKey]: (prev[activePhotoKey] ?? 0) + 1,
    }));
  }, [activePhotoKey]);

  // Keyboard shortcuts for fast multi-page grading without hijacking score/comment typing.
  useEffect(() => {
    if (loading || Boolean(loadError) || photos.length === 0) return;

    function onKeyDown(event: KeyboardEvent) {
      if (loading || Boolean(loadError) || photos.length === 0) {
        return;
      }
      if (event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }
      if (
        shouldIgnoreViewerShortcut(
          document.activeElement as {
            tagName?: string | null;
            isContentEditable?: boolean | null;
          } | null
        ) ||
        shouldIgnoreViewerShortcut(
          event.target as {
            tagName?: string | null;
            isContentEditable?: boolean | null;
          } | null
        )
      ) {
        return;
      }

      if (event.key === "ArrowLeft") {
        if (safeIndex > 0) {
          event.preventDefault();
          selectPhotoIndex(safeIndex - 1);
        }
      } else if (event.key === "ArrowRight") {
        if (safeIndex < photos.length - 1) {
          event.preventDefault();
          selectPhotoIndex(safeIndex + 1);
        }
      } else if (event.key === "r" || event.key === "R") {
        event.preventDefault();
        handleRotate(90);
      } else if (event.key === "+" || event.key === "=") {
        event.preventDefault();
        handleZoomIn();
      } else if (event.key === "-" || event.key === "_") {
        event.preventDefault();
        handleZoomOut();
      } else if (event.key === "0") {
        event.preventDefault();
        handleResetView();
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    loading,
    loadError,
    photos.length,
    safeIndex,
    selectPhotoIndex,
    handleRotate,
    handleZoomIn,
    handleZoomOut,
    handleResetView,
  ]);

  function handlePointerDown(event: React.PointerEvent<HTMLDivElement>) {
    if (!activePhoto || isImageErrored || event.button !== 0) {
      return;
    }
    event.currentTarget.setPointerCapture(event.pointerId);
    panStartRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: pan.x,
      originY: pan.y,
    };
    setIsDragging(true);
  }

  function handlePointerMove(event: React.PointerEvent<HTMLDivElement>) {
    const start = panStartRef.current;
    if (!start || start.pointerId !== event.pointerId) {
      return;
    }
    setPan({
      x: start.originX + (event.clientX - start.startX),
      y: start.originY + (event.clientY - start.startY),
    });
  }

  function endPointerDrag(event: React.PointerEvent<HTMLDivElement>) {
    const start = panStartRef.current;
    if (!start || start.pointerId !== event.pointerId) {
      return;
    }
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    panStartRef.current = null;
    setIsDragging(false);
  }

  const normalizedDisplayAngle = ((activeRotation % 360) + 360) % 360;
  const zoomPct = Math.round(zoom * 100);

  return (
    <section
      aria-label="Khung xem ảnh bài làm tự luận"
      className="wdh-card flex h-[65vh] min-h-[440px] flex-col overflow-hidden lg:h-[calc(100vh-11.25rem)] lg:min-h-[520px]"
    >
      {/* Top Toolbar */}
      <div className="flex flex-col gap-1.5 border-b border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        <div className="flex w-full items-center justify-between gap-2 sm:w-auto sm:justify-start">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => selectPhotoIndex(safeIndex - 1)}
              disabled={photos.length === 0 || safeIndex <= 0}
              aria-label="Ảnh trang trước"
              title="Trang trước (←)"
              className="inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-lg border border-[#D5DDE8] bg-white text-[#18181B] transition-colors hover:bg-[#F8FAFC] disabled:cursor-not-allowed disabled:opacity-40 lg:min-h-[34px] lg:min-w-[34px]"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>

            <span className="font-sans tabular-nums min-w-[4.5rem] text-center text-xs font-medium text-[#18181B]">
              {photos.length > 0
                ? `Trang ${safeIndex + 1}/${photos.length}`
                : "0 ảnh"}
            </span>

            <button
              type="button"
              onClick={() => selectPhotoIndex(safeIndex + 1)}
              disabled={photos.length === 0 || safeIndex >= photos.length - 1}
              aria-label="Ảnh trang tiếp theo"
              title="Trang tiếp theo (→)"
              className="inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-lg border border-[#D5DDE8] bg-white text-[#18181B] transition-colors hover:bg-[#F8FAFC] disabled:cursor-not-allowed disabled:opacity-40 lg:min-h-[34px] lg:min-w-[34px]"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          <button
            type="button"
            onClick={handleResetView}
            disabled={!activePhoto || (zoom === 1 && pan.x === 0 && pan.y === 0)}
            title="Đặt lại vừa khung (0)"
            className="inline-flex min-h-[44px] min-w-[44px] shrink-0 cursor-pointer items-center justify-center gap-1 whitespace-nowrap rounded-lg border border-[#D5DDE8] bg-white px-2.5 text-xs font-medium text-[#18181B] transition-colors hover:bg-[#F8FAFC] disabled:cursor-not-allowed disabled:opacity-40 lg:min-h-[34px]"
          >
            <Maximize2 className="h-3.5 w-3.5 shrink-0 text-[#52525B]" />
            <span>Vừa khung</span>
          </button>
        </div>

        <div className="flex w-full items-center justify-between gap-1 sm:w-auto sm:justify-end">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={handleZoomOut}
              disabled={!activePhoto || zoom <= MIN_ZOOM}
              aria-label="Thu nhỏ ảnh"
              title="Thu nhỏ (-)"
              className="inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-lg border border-[#D5DDE8] bg-white text-[#18181B] transition-colors hover:bg-[#F8FAFC] disabled:cursor-not-allowed disabled:opacity-40 lg:min-h-[34px] lg:min-w-[34px]"
            >
              <ZoomOut className="h-4 w-4" />
            </button>

            <span className="font-sans tabular-nums min-w-[2.5rem] text-center text-xs font-medium text-[#18181B]">
              {zoomPct}%
            </span>

            <button
              type="button"
              onClick={handleZoomIn}
              disabled={!activePhoto || zoom >= MAX_ZOOM}
              aria-label="Phóng to ảnh"
              title="Phóng to (+)"
              className="inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-lg border border-[#D5DDE8] bg-white text-[#18181B] transition-colors hover:bg-[#F8FAFC] disabled:cursor-not-allowed disabled:opacity-40 lg:min-h-[34px] lg:min-w-[34px]"
            >
              <ZoomIn className="h-4 w-4" />
            </button>
          </div>

          <div
            aria-hidden="true"
            className="mx-0.5 hidden h-5 w-px bg-[#D5DDE8] xl:block"
          />

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => handleRotate(-90)}
              disabled={!activePhoto}
              aria-label="Xoay trái 90 độ"
              title="Xoay trái 90°"
              className="inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-lg border border-[#D5DDE8] bg-white text-[#18181B] transition-colors hover:bg-[#F8FAFC] disabled:cursor-not-allowed disabled:opacity-40 lg:min-h-[34px] lg:min-w-[34px]"
            >
              <RotateCcw className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={() => handleRotate(90)}
              disabled={!activePhoto}
              aria-label={`Xoay phải 90 độ (hiện tại ${normalizedDisplayAngle} độ)`}
              title="Xoay phải 90° (R)"
              className="inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center gap-1 whitespace-nowrap rounded-lg border border-[#D5DDE8] bg-white px-2 text-xs font-medium text-[#18181B] transition-colors hover:bg-[#F8FAFC] disabled:cursor-not-allowed disabled:opacity-40 lg:min-h-[34px] lg:min-w-[34px]"
            >
              <RotateCw className="h-3.5 w-3.5 shrink-0" />
              <span className="font-sans tabular-nums hidden sm:inline">
                {normalizedDisplayAngle}°
              </span>
            </button>

            {activePhoto && (
              <a
                href={activePhoto.url}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Mở ảnh gốc trong tab mới"
                title="Mở ảnh gốc trong tab mới"
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-[#D5DDE8] bg-white text-[#1D4ED8] transition-colors hover:bg-[#EFF6FF] lg:min-h-[34px] lg:min-w-[34px]"
              >
                <ExternalLink className="h-4 w-4" />
              </a>
            )}
          </div>
        </div>
      </div>

      {/* Pan & Zoom Viewport (Cool studio stage so scanned paper pops crisply) */}
      <div className="relative min-h-[240px] flex-1 overflow-hidden bg-[#DCE3EE]">
        {loading ? (
          <div className="flex h-full min-h-[240px] flex-col items-center justify-center gap-2 px-6 text-center">
            <Loader2 className="h-6 w-6 animate-spin text-[#1D4ED8]" />
            <p className="text-sm font-medium text-[#52525B]">
              Đang tải ảnh bài làm...
            </p>
          </div>
        ) : loadError ? (
          <div className="flex h-full min-h-[240px] flex-col items-center justify-center gap-2 px-6 text-center">
            <ImageOff className="h-7 w-7 text-[#B91C1C]" />
            <p className="text-sm font-medium text-[#18181B]">
              Không thể tải dữ liệu ảnh bài làm
            </p>
            <p className="max-w-[46ch] text-xs text-[#52525B]">{loadError}</p>
          </div>
        ) : !activePhoto ? (
          <div className="flex h-full min-h-[240px] flex-col items-center justify-center gap-2 px-6 text-center">
            <ImageOff className="h-8 w-8 text-[#52525B]" />
            <p className="text-sm font-semibold text-[#18181B]">
              {hasPart4
                ? "Học sinh chưa tải ảnh bài làm Tự luận"
                : "Đề thi không có Phần IV Tự luận"}
            </p>
            <p className="max-w-[46ch] text-xs text-[#52525B]">
              {hasPart4
                ? "Học sinh nộp bài khi chưa đính kèm ảnh. Cô vẫn có thể nhập điểm 0 hoặc ghi nhận xét ở cột bên phải."
                : "Bài thi này được chấm tự động 100% từ Phần I–III."}
            </p>
          </div>
        ) : isImageErrored ? (
          <div className="flex h-full min-h-[240px] flex-col items-center justify-center gap-3 px-6 text-center">
            <ImageOff className="h-8 w-8 text-[#B91C1C]" />
            <div>
              <p className="text-sm font-semibold text-[#18181B]">
                Không thể hiển thị trang ảnh {safeIndex + 1}
              </p>
              <p className="mt-1 text-xs text-[#52525B]">
                Liên kết ảnh có thể đã hết hạn hoặc bị gián đoạn kết nối.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={handleRetryImage}
                className="inline-flex min-h-[44px] cursor-pointer items-center rounded-lg border border-[#D5DDE8] bg-white px-3.5 py-2 text-xs font-medium text-[#18181B] hover:bg-[#F1F5F9]"
              >
                Thử tải lại ảnh
              </button>
              <a
                href={activePhoto.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-3.5 py-2 text-xs font-medium text-[#1D4ED8] hover:bg-[#DBEAFE]"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                <span>Mở ảnh gốc</span>
              </a>
            </div>
          </div>
        ) : (
          <div
            role="region"
            aria-label={`Ảnh bài làm trang ${safeIndex + 1} của ${studentName}`}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={endPointerDrag}
            onPointerCancel={endPointerDrag}
            className={`relative flex h-full w-full touch-none select-none items-center justify-center overflow-hidden p-3 ${
              isDragging ? "cursor-grabbing" : "cursor-grab"
            }`}
          >
            {!isImageLoaded && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <Loader2 className="h-6 w-6 animate-spin text-[#1D4ED8]" />
              </div>
            )}

            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              key={activeRenderKey ?? activePhoto.url}
              src={activePhoto.url}
              alt={`Bài làm tự luận trang ${safeIndex + 1} - ${studentName}`}
              draggable={false}
              onLoad={() => {
                if (!activeRenderKey) return;
                setLoadedKeys((prev) => ({ ...prev, [activeRenderKey]: true }));
                setErroredKeys((prev) => {
                  if (!prev[activeRenderKey]) return prev;
                  const next = { ...prev };
                  delete next[activeRenderKey];
                  return next;
                });
              }}
              onError={() => {
                if (!activeRenderKey) return;
                setErroredKeys((prev) => ({ ...prev, [activeRenderKey]: true }));
              }}
              style={{
                transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom}) rotate(${activeRotation}deg)`,
                transformOrigin: "center center",
              }}
              className={`max-h-full max-w-full rounded border border-[#D5DDE8] bg-white object-contain shadow-sm ${
                isDragging ? "" : "transition-transform duration-150 ease-out"
              }`}
            />
          </div>
        )}
      </div>

      {/* Filmstrip 1..N + Keyboard Hint */}
      {photos.length > 0 && (
        <div className="border-t border-[#E2E8F0] bg-[#F8FAFC] px-3 py-2">
          <div
            role="list"
            aria-label="Danh sách trang ảnh bài làm"
            className="flex flex-wrap items-center gap-2"
          >
            {photos.map((photo, index) => {
              const isCurrent = index === safeIndex;
              const pageRotation = rotationsByKey[photo.key] ?? 0;
              return (
                <button
                  key={photo.key}
                  type="button"
                  onClick={() => selectPhotoIndex(index)}
                  aria-current={isCurrent ? "true" : undefined}
                  aria-label={`Chọn ảnh trang ${index + 1} trên ${photos.length}`}
                  className={`relative h-12 w-12 shrink-0 cursor-pointer overflow-hidden rounded-lg border bg-white transition-colors ${
                    isCurrent
                      ? "border-[#1D4ED8] ring-2 ring-[#1D4ED8]/30"
                      : "border-[#D5DDE8] hover:border-[#52525B]"
                  }`}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={photo.url}
                    alt={`Trang ${index + 1}`}
                    draggable={false}
                    style={{
                      transform: `rotate(${pageRotation}deg)`,
                    }}
                    className="h-full w-full object-cover"
                  />
                  <span
                    className={`font-sans tabular-nums absolute bottom-0.5 right-0.5 rounded px-1 py-0.5 text-xs font-semibold leading-none ${
                      isCurrent
                        ? "bg-[#1D4ED8] text-white"
                        : "bg-[#1E293B] text-white"
                    }`}
                  >
                    {index + 1}
                  </span>
                </button>
              );
            })}
          </div>

          <p className="mt-1 hidden text-xs text-[#52525B] sm:block">
            Kéo ảnh để di chuyển · Phím tắt: ←/→ đổi trang · R xoay · +/- thu phóng · 0 vừa khung
          </p>
        </div>
      )}
    </section>
  );
}
