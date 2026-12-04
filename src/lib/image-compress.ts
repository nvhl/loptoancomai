export const DEFAULT_ESSAY_MAX_DIMENSION = 1800;
export const DEFAULT_ESSAY_MAX_BYTES = 2 * 1024 * 1024;

const WEBP_QUALITY_STEPS = [0.82, 0.76, 0.7, 0.65] as const;
const JPEG_FALLBACK_QUALITY_STEPS = [0.82, 0.72, 0.65] as const;
const RETRY_SCALE_FACTOR = 0.75;

export interface CompressEssayImageOptions {
  maxDimension?: number;
  maxBytes?: number;
}

interface DecodedImageSource {
  source: CanvasImageSource;
  width: number;
  height: number;
  cleanup: () => void;
}

interface CanvasEncodeResult {
  blob: Blob | null;
  webpUnsupported: boolean;
}

/**
 * Compute target dimensions that preserve aspect ratio, fit within `maxDimension`,
 * and never upscale smaller images.
 */
export function computeScaledDimensions(
  width: number,
  height: number,
  maxDimension: number
): { width: number; height: number } {
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    throw new Error("Kích thước ảnh không hợp lệ để nén.");
  }
  if (!Number.isFinite(maxDimension) || maxDimension <= 0) {
    throw new Error("Giới hạn kích thước ảnh không hợp lệ.");
  }

  const longestSide = Math.max(width, height);
  if (longestSide <= maxDimension) {
    return {
      width: Math.max(1, Math.round(width)),
      height: Math.max(1, Math.round(height)),
    };
  }

  const scale = maxDimension / longestSide;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

function loadImageViaElement(file: File): Promise<DecodedImageSource> {
  if (
    typeof URL === "undefined" ||
    typeof URL.createObjectURL !== "function" ||
    typeof URL.revokeObjectURL !== "function"
  ) {
    return Promise.reject(
      new Error("Trình duyệt không hỗ trợ đọc tệp ảnh trực tiếp.")
    );
  }

  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = document.createElement("img");
    img.decoding = "async";

    const cleanupUrl = () => {
      try {
        URL.revokeObjectURL(objectUrl);
      } catch {
        // Ignore cleanup errors on detached contexts
      }
    };

    img.onload = () => {
      img.onload = null;
      img.onerror = null;
      const width = img.naturalWidth || img.width;
      const height = img.naturalHeight || img.height;
      if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
        cleanupUrl();
        reject(
          new Error(
            "Không thể đọc kích thước ảnh. Vui lòng chụp hoặc chọn ảnh khác."
          )
        );
        return;
      }

      resolve({
        source: img,
        width,
        height,
        cleanup: cleanupUrl,
      });
    };

    img.onerror = () => {
      img.onload = null;
      img.onerror = null;
      cleanupUrl();
      reject(
        new Error(
          "Không thể mở tệp ảnh này. Vui lòng chọn ảnh định dạng JPG, PNG hoặc WebP (nếu dùng iPhone hãy chụp trực tiếp hoặc đổi ảnh sang JPG)."
        )
      );
    };

    img.src = objectUrl;
  });
}

async function decodeImageWithExif(file: File): Promise<DecodedImageSource> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file, {
        imageOrientation: "from-image",
      });
      if (bitmap.width > 0 && bitmap.height > 0) {
        return {
          source: bitmap,
          width: bitmap.width,
          height: bitmap.height,
          cleanup: () => {
            try {
              bitmap.close?.();
            } catch {
              // Ignore already-closed bitmap errors
            }
          },
        };
      }
      bitmap.close?.();
    } catch {
      // Fall back to <img> decoding on browsers that reject imageOrientation or bitmap decode
    }
  }

  return loadImageViaElement(file);
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality: number
): Promise<Blob | null> {
  return new Promise((resolve) => {
    if (typeof canvas.toBlob !== "function") {
      resolve(null);
      return;
    }
    try {
      canvas.toBlob((blob) => resolve(blob), mimeType, quality);
    } catch {
      resolve(null);
    }
  });
}

async function encodeCanvasWithSteps(
  canvas: HTMLCanvasElement,
  mimeType: "image/webp" | "image/jpeg",
  qualitySteps: readonly number[],
  maxBytes: number
): Promise<{
  bestBlob: Blob | null;
  matchedBudget: boolean;
  unsupportedMime: boolean;
}> {
  let bestBlob: Blob | null = null;

  for (const quality of qualitySteps) {
    const blob = await canvasToBlob(canvas, mimeType, quality);
    if (!blob || blob.size <= 0) {
      if (mimeType === "image/webp") {
        return { bestBlob, matchedBudget: false, unsupportedMime: true };
      }
      continue;
    }

    if (mimeType === "image/webp" && blob.type !== "image/webp") {
      return { bestBlob: null, matchedBudget: false, unsupportedMime: true };
    }

    bestBlob = blob;
    if (blob.size <= maxBytes) {
      return { bestBlob: blob, matchedBudget: true, unsupportedMime: false };
    }
  }

  return { bestBlob, matchedBudget: false, unsupportedMime: false };
}

async function renderAndCompressAtDimensions(
  source: CanvasImageSource,
  width: number,
  height: number,
  maxBytes: number,
  preferJpeg: boolean
): Promise<CanvasEncodeResult> {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;

  try {
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Trình duyệt không hỗ trợ bộ xử lý ảnh Canvas 2D.");
    }

    // Fill solid white so transparent PNG/screenshots encode cleanly on JPEG fallback.
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(source, 0, 0, width, height);

    let webpUnsupported = preferJpeg;
    if (!preferJpeg) {
      const webpAttempt = await encodeCanvasWithSteps(
        canvas,
        "image/webp",
        WEBP_QUALITY_STEPS,
        maxBytes
      );
      if (webpAttempt.matchedBudget && webpAttempt.bestBlob) {
        return { blob: webpAttempt.bestBlob, webpUnsupported: false };
      }
      if (!webpAttempt.unsupportedMime && webpAttempt.bestBlob) {
        return { blob: webpAttempt.bestBlob, webpUnsupported: false };
      }
      webpUnsupported = true;
    }

    const jpegAttempt = await encodeCanvasWithSteps(
      canvas,
      "image/jpeg",
      JPEG_FALLBACK_QUALITY_STEPS,
      maxBytes
    );
    return {
      blob: jpegAttempt.bestBlob,
      webpUnsupported,
    };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

/**
 * Decode an essay photo with EXIF orientation, resize within `maxDimension`,
 * and compress as `image/webp` (falling back to `image/jpeg` on unsupported browsers)
 * to stay under `maxBytes`.
 */
export async function compressEssayImageToWebP(
  file: File,
  options?: CompressEssayImageOptions
): Promise<Blob> {
  if (!file || file.size <= 0) {
    throw new Error("Tệp ảnh trống hoặc bị lỗi, vui lòng chọn hoặc chụp lại.");
  }
  if (typeof document === "undefined") {
    throw new Error("Trình duyệt không hỗ trợ xử lý ảnh trực tiếp.");
  }

  const maxDimension = options?.maxDimension ?? DEFAULT_ESSAY_MAX_DIMENSION;
  const maxBytes = options?.maxBytes ?? DEFAULT_ESSAY_MAX_BYTES;

  if (!Number.isFinite(maxBytes) || maxBytes <= 0) {
    throw new Error("Giới hạn dung lượng ảnh không hợp lệ.");
  }

  const decoded = await decodeImageWithExif(file);

  try {
    const primarySize = computeScaledDimensions(
      decoded.width,
      decoded.height,
      maxDimension
    );

    const firstPass = await renderAndCompressAtDimensions(
      decoded.source,
      primarySize.width,
      primarySize.height,
      maxBytes,
      false
    );

    if (
      firstPass.blob &&
      firstPass.blob.size > 0 &&
      firstPass.blob.size <= maxBytes
    ) {
      return firstPass.blob;
    }

    let hasNonEmptyBlob = Boolean(firstPass.blob && firstPass.blob.size > 0);

    const retryWidth = Math.max(
      1,
      Math.round(primarySize.width * RETRY_SCALE_FACTOR)
    );
    const retryHeight = Math.max(
      1,
      Math.round(primarySize.height * RETRY_SCALE_FACTOR)
    );

    if (retryWidth < primarySize.width || retryHeight < primarySize.height) {
      const secondPass = await renderAndCompressAtDimensions(
        decoded.source,
        retryWidth,
        retryHeight,
        maxBytes,
        firstPass.webpUnsupported
      );

      if (
        secondPass.blob &&
        secondPass.blob.size > 0 &&
        secondPass.blob.size <= maxBytes
      ) {
        return secondPass.blob;
      }

      hasNonEmptyBlob =
        hasNonEmptyBlob || Boolean(secondPass.blob && secondPass.blob.size > 0);
    }

    if (!hasNonEmptyBlob) {
      throw new Error(
        "Không thể nén tệp ảnh thành định dạng hợp lệ. Vui lòng chụp hoặc chọn ảnh khác."
      );
    }

    const maxMbLabel = (maxBytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, "");
    throw new Error(
      `Ảnh vẫn vượt quá dung lượng tối đa ${maxMbLabel}MB sau khi nén. Vui lòng chụp lại gọn khung giấy hơn.`
    );
  } finally {
    decoded.cleanup();
  }
}
