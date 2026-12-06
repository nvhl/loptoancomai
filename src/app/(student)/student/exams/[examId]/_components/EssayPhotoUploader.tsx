"use client";

import { useEffect, useRef, useState } from "react";
import type { ExamMode } from "@prisma/client";
import {
  AlertTriangle,
  Camera,
  ChevronLeft,
  ChevronRight,
  Clock,
  ImagePlus,
  Loader2,
  Lock,
  RotateCcw,
  Send,
  Trash2,
  X,
  ZoomIn,
} from "lucide-react";
import { compressEssayImageToWebP } from "@/lib/image-compress";
import {
  type AutoTransitionKind,
  type EssayPhotoUrlClientDto,
  extractExamApiError,
  formatCountdownMs,
  formatEssayUploadErrorMessage,
  getEssayPhase1HelperCopy,
  resolveExamSubmitButtonLabel,
  shouldRetryAssetOnError,
} from "@/app/(student)/student/exams/[examId]/_components/types";

export const MAX_ESSAY_PHOTOS = 10;

const CAMERA_EXEMPTION_MS = 90_000;
export const FOCUS_CANCEL_GRACE_MS = 3_000;

interface EssayPhotoLightboxProps {
  photos: EssayPhotoUrlClientDto[];
  activeIndex: number | null;
  onChangeIndex: (nextIndex: number) => void;
  onClose: () => void;
  onImageError?: () => void;
  titlePrefix?: string;
}

export function EssayPhotoLightbox({
  photos,
  activeIndex,
  onChangeIndex,
  onClose,
  onImageError,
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
      className="fixed inset-0 z-50 flex flex-col bg-[#0F172A]/95 backdrop-blur-sm"
    >
      {/* Solid opaque dark top bar so underlying page never bleeds through */}
      <div
        onClick={(event) => event.stopPropagation()}
        className="w-full shrink-0 border-b border-white/10 bg-[#0F172A] px-4 py-3 sm:px-6"
      >
        <div className="mx-auto flex w-full max-w-5xl items-center justify-between gap-3">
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
                  className="inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-lg border border-white/20 bg-white/10 text-white transition-colors hover:bg-white/20 disabled:cursor-not-allowed disabled:opacity-40 sm:min-h-[38px] sm:min-w-[38px]"
                >
                  <ChevronLeft className="h-5 w-5" />
                </button>
                <button
                  type="button"
                  disabled={!hasNext}
                  onClick={() => onChangeIndex(activeIndex + 1)}
                  aria-label="Xem ảnh tiếp theo"
                  className="inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-lg border border-white/20 bg-white/10 text-white transition-colors hover:bg-white/20 disabled:cursor-not-allowed disabled:opacity-40 sm:min-h-[38px] sm:min-w-[38px]"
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
              className="inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-lg border border-white/20 bg-white/10 text-white transition-colors hover:bg-white/20 sm:min-h-[38px] sm:min-w-[38px]"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>
      </div>

      <div
        onClick={(event) => event.stopPropagation()}
        className="mx-auto flex min-h-0 w-full max-w-5xl flex-1 items-center justify-center p-4 sm:p-6"
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={currentPhoto.url}
          alt={`${titlePrefix} ${activeIndex + 1}`}
          onError={() => onImageError?.()}
          className="max-h-[82vh] max-w-full rounded-xl border border-white/15 bg-black/50 object-contain shadow-2xl"
        />
      </div>
    </div>
  );
}

export interface EssayPhotoUploaderProps {
  attemptId: string;
  status: "IN_PROGRESS" | "MCQ_LOCKED_UPLOADING_ESSAY";
  mode?: ExamMode;
  hasPhase2Grace?: boolean;
  photos: EssayPhotoUrlClientDto[];
  isSubmitting: boolean;
  isAutoTransitioning: boolean;
  autoTransitionKind?: AutoTransitionKind;
  remainingMs: number | null;
  canManualLockMcq?: boolean;
  onRequestManualLockMcq?: () => void;
  onPhotosChange: (nextPhotos: EssayPhotoUrlClientDto[]) => void;
  onRefreshPhotoUrls?: () => Promise<boolean | void> | void;
  onBeginCameraExemption: (durationMs?: number) => void;
  onEndCameraExemption: () => void;
  onUploadingStateChange: (isUploading: boolean) => void;
  onRequestSubmit: () => void;
}

interface FailedEssayUploadItem {
  id: string;
  file: File;
  fileName: string;
  errorMessage: string;
  previewUrl: string | null;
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
  mode = "TIMED_EXAM",
  hasPhase2Grace = true,
  photos,
  isSubmitting,
  isAutoTransitioning,
  autoTransitionKind = null,
  remainingMs,
  canManualLockMcq = false,
  onRequestManualLockMcq,
  onPhotosChange,
  onRefreshPhotoUrls,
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
  const [failedUploads, setFailedUploads] = useState<FailedEssayUploadItem[]>(
    []
  );
  const [retryingFailedId, setRetryingFailedId] = useState<string | null>(null);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [photoLoadError, setPhotoLoadError] = useState(false);
  const [isRefreshingPhotos, setIsRefreshingPhotos] = useState(false);
  const lastPhotoErrorRetryAtRef = useRef<number | null>(null);

  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);

  const awaitingFilePickerRef = useRef(false);
  const focusCancelTimerRef = useRef<number | null>(null);
  const activeMutationCountRef = useRef(0);
  const mutationQueueRef = useRef<Promise<void>>(Promise.resolve());
  const mountedRef = useRef(true);
  const failedUploadsRef = useRef<FailedEssayUploadItem[]>([]);
  failedUploadsRef.current = failedUploads;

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
        setRetryingFailedId(null);
      }
    }
  };

  const revokePreviewUrl = (url: string | null) => {
    if (!url || typeof URL === "undefined" || typeof URL.revokeObjectURL !== "function") {
      return;
    }
    try {
      URL.revokeObjectURL(url);
    } catch {
      // Ignore revoke errors
    }
  };

  const createSafePreviewUrl = (file: File): string | null => {
    if (typeof URL === "undefined" || typeof URL.createObjectURL !== "function") {
      return null;
    }
    try {
      return URL.createObjectURL(file);
    } catch {
      return null;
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
      for (const item of failedUploadsRef.current) {
        revokePreviewUrl(item.previewUrl);
      }
    };
  }, []);

  useEffect(() => {
    setFailedUploads((prev) => {
      for (const item of prev) {
        revokePreviewUrl(item.previewUrl);
      }
      return [];
    });
    setUploadError(null);
    setUploadNotice(null);
    setRetryingFailedId(null);
  }, [attemptId]);

  useEffect(() => {
    setPhotoLoadError(false);
  }, [photos, attemptId]);

  const handleRefreshPhotos = async () => {
    if (!onRefreshPhotoUrls || isRefreshingPhotos) {
      return;
    }
    setIsRefreshingPhotos(true);
    try {
      await onRefreshPhotoUrls();
      if (mountedRef.current) {
        setPhotoLoadError(false);
      }
    } finally {
      if (mountedRef.current) {
        setIsRefreshingPhotos(false);
      }
    }
  };

  const handlePhotoThumbnailError = () => {
    if (!mountedRef.current) {
      return;
    }
    setPhotoLoadError(true);
    const nowMs = Date.now();
    if (
      onRefreshPhotoUrls &&
      shouldRetryAssetOnError({
        lastErrorRetryAtMs: lastPhotoErrorRetryAtRef.current,
        nowMs,
      })
    ) {
      lastPhotoErrorRetryAtRef.current = nowMs;
      void handleRefreshPhotos();
    }
  };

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
        clearFocusCancelTimer();
        return;
      }
      clearFocusCancelTimer();
      focusCancelTimerRef.current = window.setTimeout(() => {
        focusCancelTimerRef.current = null;
        if (
          !awaitingFilePickerRef.current ||
          document.visibilityState !== "visible"
        ) {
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
  const isBusy = isUploading || deletingKey !== null || retryingFailedId !== null;
  const isAtMaxPhotos = photos.length >= MAX_ESSAY_PHOTOS;
  const triggersDisabled =
    isSubmitting || isAutoTransitioning || isBusy || isAtMaxPhotos;

  function enqueuePhotoMutation(task: () => Promise<void>) {
    mutationQueueRef.current = mutationQueueRef.current
      .catch(() => undefined)
      .then(task);
  }

  async function uploadSingleEssayFile(
    file: File,
    targetAttemptId: string,
    stepNumber: number,
    totalSteps: number
  ): Promise<boolean> {
    setUploadProgress({
      current: stepNumber,
      total: totalSteps,
      label: "Đang nén ảnh",
    });
    const compressedBlob = await compressEssayImageToWebP(file);
    if (!mountedRef.current || attemptIdRef.current !== targetAttemptId) {
      return false;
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

    const presignData = (await presignResponse.json()) as PresignResponseDto;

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

    if (!mountedRef.current || attemptIdRef.current !== targetAttemptId) {
      return false;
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

    const savedData = (await saveResponse.json()) as SaveEssayPhotosResponseDto;
    if (!mountedRef.current || attemptIdRef.current !== targetAttemptId) {
      return false;
    }

    photosRef.current = savedData.photoUrls;
    onPhotosChangeRef.current(savedData.photoUrls);
    return true;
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
        "Chỉ chấp nhận tệp hình ảnh (JPG, PNG, WebP). Nếu dùng iPhone, vui lòng chụp trực tiếp hoặc chọn ảnh định dạng JPG."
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
      const failedItemsBatch: FailedEssayUploadItem[] = [];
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
            const ok = await uploadSingleEssayFile(
              file,
              targetAttemptId,
              stepNumber,
              totalSteps
            );
            if (!ok) {
              return;
            }
            uploadedCount += 1;
          } catch (error) {
            if (
              !mountedRef.current ||
              attemptIdRef.current !== targetAttemptId
            ) {
              return;
            }
            const errorMessage = formatEssayUploadErrorMessage(file, error);
            failedItemsBatch.push({
              id: `${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 7)}`,
              file,
              fileName: file.name?.trim() || `Ảnh ${stepNumber}`,
              errorMessage,
              previewUrl: createSafePreviewUrl(file),
            });
          }
        }

        if (
          mountedRef.current &&
          attemptIdRef.current === targetAttemptId &&
          failedItemsBatch.length > 0
        ) {
          setFailedUploads((prev) => [...prev, ...failedItemsBatch]);
          if (failedItemsBatch.length === 1 && uploadedCount === 0) {
            setUploadError(failedItemsBatch[0]!.errorMessage);
          } else {
            setUploadError(
              `Đã lưu ${uploadedCount} ảnh. Có ${failedItemsBatch.length} ảnh chưa tải lên được, bạn có thể bấm Thử lại từng ảnh bên dưới.`
            );
          }
        }
      } finally {
        endMutation();
      }
    });
  }

  function handleRetryFailedUpload(failedId: string) {
    if (
      isSubmitting ||
      isAutoTransitioning ||
      isBusy ||
      isAtMaxPhotos ||
      activeMutationCountRef.current > 0
    ) {
      return;
    }

    const item = failedUploads.find((entry) => entry.id === failedId);
    if (!item) {
      return;
    }

    const targetAttemptId = attemptId;
    setUploadError(null);
    setUploadNotice(null);
    beginMutation();
    setIsUploading(true);
    setRetryingFailedId(failedId);
    setUploadProgress({
      current: 1,
      total: 1,
      label: "Đang thử tải lại",
    });

    enqueuePhotoMutation(async () => {
      try {
        if (!mountedRef.current || attemptIdRef.current !== targetAttemptId) {
          return;
        }
        const ok = await uploadSingleEssayFile(
          item.file,
          targetAttemptId,
          1,
          1
        );
        if (!ok || !mountedRef.current || attemptIdRef.current !== targetAttemptId) {
          return;
        }
        revokePreviewUrl(item.previewUrl);
        setFailedUploads((prev) => prev.filter((entry) => entry.id !== failedId));
      } catch (error) {
        if (!mountedRef.current || attemptIdRef.current !== targetAttemptId) {
          return;
        }
        const errorMessage = formatEssayUploadErrorMessage(item.file, error);
        setFailedUploads((prev) =>
          prev.map((entry) =>
            entry.id === failedId ? { ...entry, errorMessage } : entry
          )
        );
        setUploadError(errorMessage);
      } finally {
        endMutation();
      }
    });
  }

  function handleDismissFailedUpload(failedId: string) {
    setFailedUploads((prev) => {
      const target = prev.find((entry) => entry.id === failedId);
      if (target) {
        revokePreviewUrl(target.previewUrl);
      }
      return prev.filter((entry) => entry.id !== failedId);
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
              <span className="tabular-nums font-sans text-base font-bold text-[#92400E]">
                {formatCountdownMs(remainingMs)}
              </span>
            ) : null}
          </div>
          <p className="mt-1 text-xs leading-relaxed text-[#92400E]">
            Phần Trắc nghiệm đã được khóa. Chụp rõ từng trang bài làm trên giấy rồi bấm Hoàn tất nộp bài trước khi hết giờ.
          </p>
        </div>
      ) : (
        <div className="space-y-2.5 rounded-lg border border-[#D5DDE8] bg-[#F8FAFC] px-3.5 py-2.5 text-xs leading-relaxed text-[#52525B]">
          <p>{getEssayPhase1HelperCopy({ mode, hasPhase2Grace })}</p>
          {canManualLockMcq && onRequestManualLockMcq ? (
            <button
              type="button"
              disabled={isSubmitting || isAutoTransitioning || isBusy}
              onClick={onRequestManualLockMcq}
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg border border-[#F59E0B] bg-[#FFFBEB] px-3.5 py-2 text-xs font-semibold text-[#92400E] transition-colors duration-150 hover:bg-[#FEF3C7] disabled:cursor-not-allowed disabled:opacity-60 sm:min-h-[36px] sm:w-auto"
            >
              <Lock className="h-3.5 w-3.5 shrink-0" />
              <span>Khóa Trắc nghiệm &amp; Chuyển sang chụp Tự luận</span>
            </button>
          ) : null}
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
              : "border-[#D5DDE8] bg-[#F8FAFC] text-[#52525B]"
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
          className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-lg border border-[#1D4ED8] bg-[#EFF6FF] px-4 py-2.5 text-sm font-semibold text-[#1D4ED8] transition-colors duration-150 hover:bg-[#DBEAFE] disabled:cursor-not-allowed disabled:border-[#D5DDE8] disabled:bg-[#F4F4F0] disabled:text-[#52525B]"
        >
          <Camera className="h-4 w-4 shrink-0" />
          <span>Chụp ảnh bài làm</span>
        </button>

        <button
          type="button"
          disabled={triggersDisabled}
          onClick={() => handleOpenPicker(galleryInputRef.current)}
          className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-lg border border-[#D5DDE8] bg-white px-4 py-2.5 text-sm font-semibold text-[#18181B] transition-colors duration-150 hover:bg-[#F1F5F9] disabled:cursor-not-allowed disabled:bg-[#F4F4F0] disabled:text-[#52525B]"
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

      {failedUploads.length > 0 ? (
        <div className="space-y-2 rounded-lg border border-[#FECACA] bg-[#FEF2F2]/60 p-3">
          <p className="text-xs font-semibold text-[#B91C1C]">
            Ảnh tải lên chưa thành công ({failedUploads.length})
          </p>
          <div className="space-y-2">
            {failedUploads.map((item) => {
              const isRetryingThis = retryingFailedId === item.id;
              const retryDisabled =
                isSubmitting || isAutoTransitioning || isBusy || isAtMaxPhotos;
              return (
                <div
                  key={item.id}
                  className="flex flex-col gap-2 rounded-lg border border-[#FECACA] bg-white p-2.5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    {item.previewUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={item.previewUrl}
                        alt={item.fileName}
                        className="h-11 w-11 shrink-0 rounded-md border border-[#D5DDE8] object-cover"
                      />
                    ) : (
                      <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md border border-[#D5DDE8] bg-[#F8FAFC] text-[#52525B]">
                        <ImagePlus className="h-4 w-4" />
                      </div>
                    )}
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold text-[#18181B]">
                        {item.fileName}
                      </p>
                      <p className="text-xs text-[#B91C1C]">
                        {item.errorMessage}
                      </p>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      disabled={retryDisabled}
                      onClick={() => handleRetryFailedUpload(item.id)}
                      className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg bg-[#1D4ED8] px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#1E40AF] disabled:cursor-not-allowed disabled:opacity-55 sm:min-h-[36px]"
                    >
                      {isRetryingThis ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <RotateCcw className="h-3.5 w-3.5" />
                      )}
                      <span>{isRetryingThis ? "Đang thử lại..." : "Thử lại"}</span>
                    </button>

                    <button
                      type="button"
                      disabled={isRetryingThis}
                      onClick={() => handleDismissFailedUpload(item.id)}
                      aria-label={`Bỏ qua ảnh lỗi ${item.fileName}`}
                      className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-[#D5DDE8] bg-white px-2.5 py-1.5 text-xs font-medium text-[#52525B] transition-colors hover:bg-[#F1F5F9] disabled:opacity-50 sm:min-h-[36px]"
                    >
                      Bỏ qua
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}

      {photoLoadError && photos.length > 0 ? (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-3.5 py-2.5 text-xs font-medium text-[#92400E]"
        >
          <span>
            Liên kết xem ảnh bài làm có thể đã hết hạn hoặc gián đoạn mạng.
          </span>
          {onRefreshPhotoUrls ? (
            <button
              type="button"
              disabled={isRefreshingPhotos}
              onClick={() => void handleRefreshPhotos()}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[#F59E0B]/40 bg-white px-3 py-1.5 text-xs font-semibold text-[#92400E] transition-colors hover:bg-[#FEF3C7] disabled:opacity-60 sm:min-h-[34px]"
            >
              {isRefreshingPhotos ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RotateCcw className="h-3.5 w-3.5" />
              )}
              <span>{isRefreshingPhotos ? "Đang làm mới..." : "Làm mới ảnh"}</span>
            </button>
          ) : null}
        </div>
      ) : null}

      {photos.length === 0 ? (
        <div className="rounded-lg border border-dashed border-[#D5DDE8] bg-[#F8FAFC] px-4 py-4 text-center text-xs leading-relaxed text-[#52525B]">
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
                className="overflow-hidden rounded-lg border border-[#D5DDE8] bg-[#F8FAFC]"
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
                    onError={handlePhotoThumbnailError}
                    className="h-full w-full object-cover transition-transform duration-150 group-hover:scale-[1.02]"
                  />
                  <span className="pointer-events-none absolute right-2 bottom-2 inline-flex h-7 w-7 items-center justify-center rounded-md bg-[#18181B]/70 text-white opacity-90">
                    <ZoomIn className="h-3.5 w-3.5" />
                  </span>
                </button>

                <div className="flex items-center justify-between gap-2 border-t border-[#D5DDE8] bg-white px-2.5 py-1.5">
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
        <div className="space-y-2 border-t border-[#D5DDE8] pt-3">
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
              {deletingKey !== null
                ? "Đang xóa ảnh, vui lòng đợi..."
                : resolveExamSubmitButtonLabel({
                    isAutoTransitioning,
                    autoTransitionKind,
                    isSubmitting,
                    isPhase2Essay: true,
                    isUploadingEssay: isUploading,
                    variant: "phase2_footer",
                  })}
            </span>
          </button>
        </div>
      ) : null}

      <EssayPhotoLightbox
        photos={photos}
        activeIndex={lightboxIndex}
        onChangeIndex={setLightboxIndex}
        onClose={() => setLightboxIndex(null)}
        onImageError={handlePhotoThumbnailError}
        titlePrefix="Ảnh bài tự luận"
      />
    </div>
  );
}
