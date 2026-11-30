"use client";

import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Camera,
  ChevronLeft,
  ChevronRight,
  Clock,
  ImagePlus,
  Loader2,
  Send,
  Trash2,
  X,
  ZoomIn,
} from "lucide-react";
import { compressEssayImageToWebP } from "@/lib/image-compress";
import {
  type EssayPhotoUrlClientDto,
  extractExamApiError,
  formatCountdownMs,
} from "@/app/(student)/student/exams/[examId]/_components/types";

export const MAX_ESSAY_PHOTOS = 10;

const CAMERA_EXEMPTION_MS = 90_000;
const FOCUS_CANCEL_GRACE_MS = 600;

interface EssayPhotoLightboxProps {
  photos: EssayPhotoUrlClientDto[];
  activeIndex: number | null;
  onChangeIndex: (nextIndex: number) => void;
  onClose: () => void;
  titlePrefix?: string;
}

export function EssayPhotoLightbox({
  photos,
  activeIndex,
  onChangeIndex,
  onClose,
  titlePrefix = "Ảnh bài làm",
}: EssayPhotoLightboxProps) {
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const currentPhoto =
    activeIndex !== null && activeIndex >= 0 && activeIndex < photos.length
      ? photos[activeIndex]
      : null;
  const isOpen = currentPhoto !== null;

  useEffect(() => {
    if (isOpen) {
      closeButtonRef.current?.focus();
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || activeIndex === null) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      } else if (event.key === "ArrowLeft" && activeIndex > 0) {
        event.preventDefault();
        onChangeIndex(activeIndex - 1);
      } else if (
        event.key === "ArrowRight" &&
        activeIndex < photos.length - 1
      ) {
        event.preventDefault();
        onChangeIndex(activeIndex + 1);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, activeIndex, onChangeIndex, onClose, photos.length]);

  if (!currentPhoto || activeIndex === null) {
    return null;
  }

  const hasPrev = activeIndex > 0;
  const hasNext = activeIndex < photos.length - 1;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`${titlePrefix} ${activeIndex + 1} trên ${photos.length}`}
      onClick={onClose}
      className="fixed inset-0 z-50 flex flex-col bg-[#18181B]/90 p-3 sm:p-5"
    >
      <div
        onClick={(event) => event.stopPropagation()}
        className="mx-auto flex w-full max-w-4xl items-center justify-between gap-3 pb-3"
      >
        <p className="tabular-nums text-sm font-semibold text-white">
          {titlePrefix} {activeIndex + 1}/{photos.length}
        </p>

        <div className="flex items-center gap-2">
          {photos.length > 1 ? (
            <>
              <button
                type="button"
                disabled={!hasPrev}
                onClick={() => onChangeIndex(activeIndex - 1)}
                aria-label="Xem ảnh trước"
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-white/20 bg-white/10 text-white transition-colors hover:bg-white/20 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <ChevronLeft className="h-5 w-5" />
              </button>
              <button
                type="button"
                disabled={!hasNext}
                onClick={() => onChangeIndex(activeIndex + 1)}
                aria-label="Xem ảnh tiếp theo"
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-white/20 bg-white/10 text-white transition-colors hover:bg-white/20 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <ChevronRight className="h-5 w-5" />
              </button>
            </>
          ) : null}

          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            aria-label="Đóng xem ảnh"
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-white/20 bg-white/10 text-white transition-colors hover:bg-white/20"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </div>

      <div
        onClick={(event) => event.stopPropagation()}
        className="mx-auto flex min-h-0 w-full max-w-4xl flex-1 items-center justify-center"
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={currentPhoto.url}
          alt={`${titlePrefix} ${activeIndex + 1}`}
          className="max-h-[82vh] max-w-full rounded-lg border border-white/15 bg-[#18181B] object-contain"
        />
      </div>
    </div>
  );
}

export interface EssayPhotoUploaderProps {
  attemptId: string;
  status: "IN_PROGRESS" | "MCQ_LOCKED_UPLOADING_ESSAY";
  photos: EssayPhotoUrlClientDto[];
  isSubmitting: boolean;
  isAutoTransitioning: boolean;
  remainingMs: number | null;
  onPhotosChange: (nextPhotos: EssayPhotoUrlClientDto[]) => void;
  onBeginCameraExemption: (durationMs?: number) => void;
  onEndCameraExemption: () => void;
  onUploadingStateChange: (isUploading: boolean) => void;
  onRequestSubmit: () => void;
}

interface UploadProgressState {
  current: number;
  total: number;
  label: string;
}

interface PresignResponseDto {
  uploadUrl: string;
  key: string;
  expiresIn: number;
}

interface SaveEssayPhotosResponseDto {
  attemptId: string;
  essayPhotoKeys: string[];
  photoUrls: EssayPhotoUrlClientDto[];
}

function normalizeUploadMimeType(rawMime: string): string {
  const normalized = rawMime.split(";")[0]?.trim().toLowerCase() ?? "";
  if (
    normalized === "image/webp" ||
    normalized === "image/jpeg" ||
    normalized === "image/png"
  ) {
    return normalized;
  }
  return "image/webp";
}

function isSupportedClientImageCandidate(file: File): boolean {
  if (!file.type) {
    return true;
  }
  return file.type.toLowerCase().startsWith("image/");
}

export function EssayPhotoUploader({
  attemptId,
  status,
  photos,
  isSubmitting,
  isAutoTransitioning,
  remainingMs,
  onPhotosChange,
  onBeginCameraExemption,
  onEndCameraExemption,
  onUploadingStateChange,
  onRequestSubmit,
}: EssayPhotoUploaderProps) {
  const [isUploading, setIsUploading] = useState(false);
  const [uploadProgress, setUploadProgress] =
    useState<UploadProgressState | null>(null);
  const [deletingKey, setDeletingKey] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadNotice, setUploadNotice] = useState<string | null>(null);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);

  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);

  const awaitingFilePickerRef = useRef(false);
  const focusCancelTimerRef = useRef<number | null>(null);
  const activeMutationCountRef = useRef(0);
  const mutationQueueRef = useRef<Promise<void>>(Promise.resolve());
  const mountedRef = useRef(true);

  const attemptIdRef = useRef(attemptId);
  attemptIdRef.current = attemptId;

  const photosRef = useRef(photos);
  photosRef.current = photos;

  const onPhotosChangeRef = useRef(onPhotosChange);
  onPhotosChangeRef.current = onPhotosChange;

  const onEndCameraExemptionRef = useRef(onEndCameraExemption);
  onEndCameraExemptionRef.current = onEndCameraExemption;

  const onUploadingStateChangeRef = useRef(onUploadingStateChange);
  onUploadingStateChangeRef.current = onUploadingStateChange;

  const beginMutation = () => {
    activeMutationCountRef.current += 1;
    if (activeMutationCountRef.current === 1) {
      onUploadingStateChangeRef.current(true);
    }
  };

  const endMutation = () => {
    activeMutationCountRef.current = Math.max(
      0,
      activeMutationCountRef.current - 1
    );
    if (activeMutationCountRef.current === 0) {
      onUploadingStateChangeRef.current(false);
      if (mountedRef.current) {
        setIsUploading(false);
        setUploadProgress(null);
        setDeletingKey(null);
      }
    }
  };

  const clearFocusCancelTimer = () => {
    if (focusCancelTimerRef.current !== null) {
      window.clearTimeout(focusCancelTimerRef.current);
      focusCancelTimerRef.current = null;
    }
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      activeMutationCountRef.current = 0;
      onUploadingStateChangeRef.current(false);
    };
  }, []);

  useEffect(() => {
    setLightboxIndex((prev) => {
      if (prev === null) return null;
      if (photos.length === 0) return null;
      return prev >= photos.length ? photos.length - 1 : prev;
    });
  }, [photos.length]);

  // Attach native DOM "cancel" listeners and fallback focus/visibility checks
  // for browsers (older iOS Safari / Zalo WebView) that omit input cancel events.
  useEffect(() => {
    const cameraInput = cameraInputRef.current;
    const galleryInput = galleryInputRef.current;

    const handleNativeCancel = () => {
      if (!awaitingFilePickerRef.current) {
        return;
      }
      awaitingFilePickerRef.current = false;
      clearFocusCancelTimer();
      onEndCameraExemptionRef.current();
    };

    const scheduleFocusCancelCheck = () => {
      if (!awaitingFilePickerRef.current) {
        return;
      }
      if (document.visibilityState !== "visible") {
        return;
      }
      clearFocusCancelTimer();
      focusCancelTimerRef.current = window.setTimeout(() => {
        focusCancelTimerRef.current = null;
        if (!awaitingFilePickerRef.current) {
          return;
        }
        awaitingFilePickerRef.current = false;
        onEndCameraExemptionRef.current();
      }, FOCUS_CANCEL_GRACE_MS);
    };

    cameraInput?.addEventListener("cancel", handleNativeCancel);
    galleryInput?.addEventListener("cancel", handleNativeCancel);
    window.addEventListener("focus", scheduleFocusCancelCheck);
    document.addEventListener("visibilitychange", scheduleFocusCancelCheck);

    return () => {
      clearFocusCancelTimer();
      cameraInput?.removeEventListener("cancel", handleNativeCancel);
      galleryInput?.removeEventListener("cancel", handleNativeCancel);
      window.removeEventListener("focus", scheduleFocusCancelCheck);
      document.removeEventListener("visibilitychange", scheduleFocusCancelCheck);
      if (awaitingFilePickerRef.current) {
        awaitingFilePickerRef.current = false;
        onEndCameraExemptionRef.current();
      }
    };
  }, []);

  const isPhase2 = status === "MCQ_LOCKED_UPLOADING_ESSAY";
  const isBusy = isUploading || deletingKey !== null;
  const isAtMaxPhotos = photos.length >= MAX_ESSAY_PHOTOS;
  const triggersDisabled =
    isSubmitting || isAutoTransitioning || isBusy || isAtMaxPhotos;

  function enqueuePhotoMutation(task: () => Promise<void>) {
    mutationQueueRef.current = mutationQueueRef.current
      .catch(() => undefined)
      .then(task);
  }

  function handleOpenPicker(inputEl: HTMLInputElement | null) {
    if (
      !inputEl ||
      triggersDisabled ||
      activeMutationCountRef.current > 0
    ) {
      return;
    }
    setUploadError(null);
    setUploadNotice(null);
    clearFocusCancelTimer();
    awaitingFilePickerRef.current = true;
    onBeginCameraExemption(CAMERA_EXEMPTION_MS);
    inputEl.click();
  }

  function handleFilesSelected(event: React.ChangeEvent<HTMLInputElement>) {
    awaitingFilePickerRef.current = false;
    clearFocusCancelTimer();

    const rawFiles = event.target.files ? Array.from(event.target.files) : [];
    event.target.value = "";
    onEndCameraExemptionRef.current();

    if (rawFiles.length === 0) {
      return;
    }

    if (activeMutationCountRef.current > 0) {
      setUploadError(
        "Đang có thao tác xử lý ảnh khác, vui lòng đợi xong rồi thử lại."
      );
      return;
    }

    const validImages = rawFiles.filter(isSupportedClientImageCandidate);
    if (validImages.length === 0) {
      setUploadError(
        "Chỉ chấp nhận tệp hình ảnh (JPG, PNG, WebP, HEIC). Vui lòng chọn ảnh bài làm."
      );
      return;
    }

    const availableSlots = MAX_ESSAY_PHOTOS - photosRef.current.length;
    if (availableSlots <= 0) {
      setUploadError(
        `Đã đủ tối đa ${MAX_ESSAY_PHOTOS} ảnh tự luận. Vui lòng xóa bớt ảnh cũ nếu muốn thay thế.`
      );
      return;
    }

    const filesToUpload = validImages.slice(0, availableSlots);
    const warnings: string[] = [];
    if (validImages.length < rawFiles.length) {
      warnings.push("Một số tệp không phải hình ảnh đã được bỏ qua.");
    }
    if (validImages.length > availableSlots) {
      warnings.push(
        `Chỉ đính kèm tối đa ${MAX_ESSAY_PHOTOS} ảnh. Hệ thống đang tải ${availableSlots} ảnh đầu tiên.`
      );
    }

    setUploadError(null);
    setUploadNotice(warnings.length > 0 ? warnings.join(" ") : null);

    const targetAttemptId = attemptId;
    beginMutation();
    setIsUploading(true);
    setUploadProgress({
      current: 1,
      total: filesToUpload.length,
      label: "Đang chuẩn bị ảnh",
    });

    enqueuePhotoMutation(async () => {
      let uploadedCount = 0;
      try {
        for (let idx = 0; idx < filesToUpload.length; idx += 1) {
          if (!mountedRef.current || attemptIdRef.current !== targetAttemptId) {
            return;
          }

          if (photosRef.current.length >= MAX_ESSAY_PHOTOS) {
            setUploadNotice(
              `Đã đạt giới hạn tối đa ${MAX_ESSAY_PHOTOS} ảnh bài tự luận.`
            );
            break;
          }

          const file = filesToUpload[idx]!;
          const stepNumber = idx + 1;
          const totalSteps = filesToUpload.length;

          try {
            setUploadProgress({
              current: stepNumber,
              total: totalSteps,
              label: "Đang nén ảnh",
            });
            const compressedBlob = await compressEssayImageToWebP(file);
            if (
              !mountedRef.current ||
              attemptIdRef.current !== targetAttemptId
            ) {
              return;
            }

            const contentType = normalizeUploadMimeType(compressedBlob.type);

            setUploadProgress({
              current: stepNumber,
              total: totalSteps,
              label: "Đang tải lên",
            });
            const presignResponse = await fetch("/api/storage/presign", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              cache: "no-store",
              body: JSON.stringify({
                purpose: "ESSAY_PHOTO",
                contentType,
                contentLength: compressedBlob.size,
              }),
            });

            if (!presignResponse.ok) {
              const err = await extractExamApiError(
                presignResponse,
                "Không thể tạo liên kết tải ảnh lên máy chủ."
              );
              throw new Error(err.message);
            }

            const presignData =
              (await presignResponse.json()) as PresignResponseDto;

            const putResponse = await fetch(presignData.uploadUrl, {
              method: "PUT",
              headers: {
                "Content-Type": contentType,
              },
              body: compressedBlob,
            });

            if (!putResponse.ok) {
              throw new Error(
                "Tải ảnh lên kho lưu trữ không thành công. Vui lòng kiểm tra kết nối mạng."
              );
            }

            if (
              !mountedRef.current ||
              attemptIdRef.current !== targetAttemptId
            ) {
              return;
            }

            setUploadProgress({
              current: stepNumber,
              total: totalSteps,
              label: "Đang lưu vào bài làm",
            });
            const currentKeys = photosRef.current.map((item) => item.key);
            if (currentKeys.length >= MAX_ESSAY_PHOTOS) {
              throw new Error(
                `Chỉ được đính kèm tối đa ${MAX_ESSAY_PHOTOS} ảnh bài làm tự luận.`
              );
            }

            const nextKeys = currentKeys.includes(presignData.key)
              ? currentKeys
              : [...currentKeys, presignData.key];

            const saveResponse = await fetch(
              `/api/student/attempts/${targetAttemptId}/essays`,
              {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                cache: "no-store",
                body: JSON.stringify({ photoKeys: nextKeys }),
              }
            );

            if (!saveResponse.ok) {
              const err = await extractExamApiError(
                saveResponse,
                "Không thể lưu ảnh vào bài làm. Vui lòng thử lại."
              );
              throw new Error(err.message);
            }

            const savedData =
              (await saveResponse.json()) as SaveEssayPhotosResponseDto;
            if (
              !mountedRef.current ||
              attemptIdRef.current !== targetAttemptId
            ) {
              return;
            }

            photosRef.current = savedData.photoUrls;
            onPhotosChangeRef.current(savedData.photoUrls);
            uploadedCount += 1;
          } catch (error) {
            if (
              !mountedRef.current ||
              attemptIdRef.current !== targetAttemptId
            ) {
              return;
            }
            const message =
              error instanceof Error && error.message
                ? error.message
                : "Không thể tải ảnh lên. Vui lòng thử lại.";
            if (uploadedCount > 0) {
              setUploadError(
                `Đã lưu ${uploadedCount} ảnh trước đó. Ảnh thứ ${stepNumber} chưa tải được: ${message}`
              );
            } else {
              setUploadError(message);
            }
            break;
          }
        }
      } finally {
        endMutation();
      }
    });
  }

  function handleDeletePhoto(photoKey: string) {
    if (
      isSubmitting ||
      isAutoTransitioning ||
      isBusy ||
      activeMutationCountRef.current > 0
    ) {
      return;
    }

    const targetAttemptId = attemptId;
    setUploadError(null);
    setUploadNotice(null);
    beginMutation();
    setDeletingKey(photoKey);

    enqueuePhotoMutation(async () => {
      try {
        if (!mountedRef.current || attemptIdRef.current !== targetAttemptId) {
          return;
        }

        const nextKeys = photosRef.current
          .filter((item) => item.key !== photoKey)
          .map((item) => item.key);

        const response = await fetch(
          `/api/student/attempts/${targetAttemptId}/essays`,
          {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            cache: "no-store",
            body: JSON.stringify({ photoKeys: nextKeys }),
          }
        );

        if (!response.ok) {
          const err = await extractExamApiError(
            response,
            "Không thể xóa ảnh tự luận lúc này. Vui lòng thử lại."
          );
          if (mountedRef.current && attemptIdRef.current === targetAttemptId) {
            setUploadError(err.message);
          }
          return;
        }

        const savedData =
          (await response.json()) as SaveEssayPhotosResponseDto;
        if (!mountedRef.current || attemptIdRef.current !== targetAttemptId) {
          return;
        }

        photosRef.current = savedData.photoUrls;
        onPhotosChangeRef.current(savedData.photoUrls);
      } catch {
        if (mountedRef.current && attemptIdRef.current === targetAttemptId) {
          setUploadError(
            "Không thể kết nối máy chủ để xóa ảnh. Vui lòng thử lại."
          );
        }
      } finally {
        endMutation();
      }
    });
  }

  return (
    <div className="space-y-4 pt-1">
      {isPhase2 ? (
        <div
          role="status"
          className="rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-3.5 py-3 text-[#B45309]"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <Clock className="h-4 w-4 shrink-0" />
              <span>Thời gian bù giờ chụp &amp; nộp Tự luận</span>
            </div>
            {remainingMs !== null ? (
              <span className="tabular-nums font-mono text-base font-bold text-[#92400E]">
                {formatCountdownMs(remainingMs)}
              </span>
            ) : null}
          </div>
          <p className="mt-1 text-xs leading-relaxed text-[#92400E]">
            Phần Trắc nghiệm đã được khóa. Chụp rõ từng trang bài làm trên giấy rồi bấm Hoàn tất nộp bài trước khi hết giờ.
          </p>
        </div>
      ) : (
        <div className="rounded-lg border border-[#E4E3DD] bg-[#F8F7F4] px-3.5 py-2.5 text-xs leading-relaxed text-[#52525B]">
          Bạn có thể chụp và tải ảnh bài làm Tự luận ngay khi làm xong, hoặc tải bổ sung ở pha bù giờ sau khi khóa Trắc nghiệm.
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-sm font-semibold text-[#18181B]">
          Ảnh bài làm Tự luận
        </h4>
        <span
          className={`tabular-nums rounded-md border px-2.5 py-0.5 text-xs font-semibold ${
            isAtMaxPhotos
              ? "border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8]"
              : "border-[#E4E3DD] bg-[#F8F7F4] text-[#52525B]"
          }`}
        >
          {photos.length}/{MAX_ESSAY_PHOTOS} ảnh
        </span>
      </div>

      {/* Hidden inputs kept outside buttons for reliable mobile camera/gallery launch */}
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={handleFilesSelected}
        className="hidden"
        tabIndex={-1}
        aria-hidden="true"
      />
      <input
        ref={galleryInputRef}
        type="file"
        accept="image/*"
        multiple
        onChange={handleFilesSelected}
        className="hidden"
        tabIndex={-1}
        aria-hidden="true"
      />

      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <button
          type="button"
          disabled={triggersDisabled}
          onClick={() => handleOpenPicker(cameraInputRef.current)}
          className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-lg border border-[#1D4ED8] bg-[#EFF6FF] px-4 py-2.5 text-sm font-semibold text-[#1D4ED8] transition-colors duration-150 hover:bg-[#DBEAFE] disabled:cursor-not-allowed disabled:border-[#E4E3DD] disabled:bg-[#F4F4F0] disabled:text-[#52525B]"
        >
          <Camera className="h-4 w-4 shrink-0" />
          <span>Chụp ảnh bài làm</span>
        </button>

        <button
          type="button"
          disabled={triggersDisabled}
          onClick={() => handleOpenPicker(galleryInputRef.current)}
          className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-lg border border-[#E4E3DD] bg-white px-4 py-2.5 text-sm font-semibold text-[#18181B] transition-colors duration-150 hover:bg-[#F2F0EA] disabled:cursor-not-allowed disabled:bg-[#F4F4F0] disabled:text-[#52525B]"
        >
          <ImagePlus className="h-4 w-4 shrink-0" />
          <span>Chọn ảnh từ máy</span>
        </button>
      </div>

      {isUploading && uploadProgress ? (
        <div
          role="status"
          className="flex items-center gap-2.5 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] px-3.5 py-2.5 text-xs font-medium text-[#1D4ED8]"
        >
          <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
          <span className="tabular-nums">
            {uploadProgress.label} ({uploadProgress.current}/{uploadProgress.total})...
          </span>
        </div>
      ) : null}

      {uploadNotice ? (
        <div
          role="status"
          className="rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-3.5 py-2.5 text-xs font-medium text-[#B45309]"
        >
          {uploadNotice}
        </div>
      ) : null}

      {uploadError ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-xs font-medium text-[#B91C1C]"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{uploadError}</span>
        </div>
      ) : null}

      {photos.length === 0 ? (
        <div className="rounded-lg border border-dashed border-[#E4E3DD] bg-[#F8F7F4] px-4 py-4 text-center text-xs leading-relaxed text-[#52525B]">
          Chưa có ảnh bài tự luận nào. Hãy đặt giấy nơi đủ sáng, chụp thẳng trang bài và kiểm tra ảnh rõ chữ trước khi nộp.
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {photos.map((photo, index) => {
            const isDeletingThis = deletingKey === photo.key;
            const deleteDisabled =
              isSubmitting || isAutoTransitioning || isBusy;

            return (
              <div
                key={photo.key}
                className="overflow-hidden rounded-lg border border-[#E4E3DD] bg-[#F8F7F4]"
              >
                <button
                  type="button"
                  onClick={() => setLightboxIndex(index)}
                  aria-label={`Xem phóng to ảnh bài làm ${index + 1}`}
                  className="group relative block aspect-[4/3] w-full overflow-hidden bg-white focus-visible:outline-2 focus-visible:outline-[#1D4ED8]"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={photo.url}
                    alt={`Ảnh bài tự luận ${index + 1}`}
                    loading="lazy"
                    className="h-full w-full object-cover transition-transform duration-150 group-hover:scale-[1.02]"
                  />
                  <span className="pointer-events-none absolute right-2 bottom-2 inline-flex h-7 w-7 items-center justify-center rounded-md bg-[#18181B]/70 text-white opacity-90">
                    <ZoomIn className="h-3.5 w-3.5" />
                  </span>
                </button>

                <div className="flex items-center justify-between gap-2 border-t border-[#E4E3DD] bg-white px-2.5 py-1.5">
                  <span className="tabular-nums text-xs font-medium text-[#52525B]">
                    Ảnh {index + 1}
                  </span>

                  <button
                    type="button"
                    disabled={deleteDisabled}
                    onClick={() => handleDeletePhoto(photo.key)}
                    aria-label={`Xóa ảnh bài làm ${index + 1}`}
                    className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1 rounded-md px-2 text-xs font-medium text-[#B91C1C] transition-colors hover:bg-[#FEF2F2] disabled:cursor-not-allowed disabled:opacity-45 sm:min-h-[36px] sm:min-w-[36px]"
                  >
                    {isDeletingThis ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Trash2 className="h-3.5 w-3.5" />
                    )}
                    <span>{isDeletingThis ? "Đang xóa" : "Xóa"}</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {isPhase2 ? (
        <div className="space-y-2 border-t border-[#E4E3DD] pt-3">
          {photos.length === 0 && !isUploading ? (
            <p className="text-xs text-[#52525B]">
              Lưu ý: Bạn chưa đính kèm ảnh nào cho phần Tự luận.
            </p>
          ) : null}

          <button
            type="button"
            disabled={isBusy || isSubmitting || isAutoTransitioning}
            onClick={onRequestSubmit}
            className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-lg bg-[#1D4ED8] px-4 py-2.5 text-sm font-semibold text-white transition-colors duration-150 hover:bg-[#1E40AF] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isBusy || isSubmitting || isAutoTransitioning ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Send className="h-4 w-4" />
            )}
            <span>
              {isUploading
                ? "Đang tải ảnh lên, vui lòng đợi..."
                : deletingKey !== null
                  ? "Đang xóa ảnh, vui lòng đợi..."
                  : isAutoTransitioning
                    ? "Đang chuyển pha..."
                    : isSubmitting
                      ? "Đang hoàn tất nộp bài..."
                      : "Hoàn tất nộp bài"}
            </span>
          </button>
        </div>
      ) : null}

      <EssayPhotoLightbox
        photos={photos}
        activeIndex={lightboxIndex}
        onChangeIndex={setLightboxIndex}
        onClose={() => setLightboxIndex(null)}
        titlePrefix="Ảnh bài tự luận"
      />
    </div>
  );
}
