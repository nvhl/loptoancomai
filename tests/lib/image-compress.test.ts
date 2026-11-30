import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_ESSAY_MAX_BYTES,
  DEFAULT_ESSAY_MAX_DIMENSION,
  compressEssayImageToWebP,
  computeScaledDimensions,
} from "@/lib/image-compress";

interface MockCanvasState {
  width: number;
  height: number;
  fillStyle: string;
  fillRectCalls: Array<[number, number, number, number]>;
  drawImageCalls: Array<[unknown, number, number, number, number]>;
  toBlobCalls: Array<{ mimeType: string; quality: number | undefined }>;
}

function createFakeImageFile(sizeBytes = 1024, type = "image/jpeg"): File {
  const bytes = new Uint8Array(sizeBytes);
  return new File([bytes], "bai-lam.jpg", { type });
}

function makeBlobWithExactSize(sizeBytes: number, mimeType: string): Blob {
  return new Blob([new Uint8Array(sizeBytes)], { type: mimeType });
}

function installMockCanvasDocument(options: {
  onToBlob: (
    mimeType: string,
    quality: number | undefined,
    canvas: MockCanvasState
  ) => Blob | null;
  imgNaturalWidth?: number;
  imgNaturalHeight?: number;
  imgFail?: boolean;
}) {
  const canvases: MockCanvasState[] = [];
  const createdImages: Array<{
    src: string;
    naturalWidth: number;
    naturalHeight: number;
  }> = [];

  const documentMock = {
    createElement: vi.fn((tagName: string) => {
      if (tagName === "canvas") {
        const state: MockCanvasState = {
          width: 0,
          height: 0,
          fillStyle: "",
          fillRectCalls: [],
          drawImageCalls: [],
          toBlobCalls: [],
        };
        canvases.push(state);

        const ctx = {
          get fillStyle() {
            return state.fillStyle;
          },
          set fillStyle(val: string) {
            state.fillStyle = val;
          },
          fillRect: (x: number, y: number, w: number, h: number) => {
            state.fillRectCalls.push([x, y, w, h]);
          },
          drawImage: (
            source: unknown,
            x: number,
            y: number,
            w: number,
            h: number
          ) => {
            state.drawImageCalls.push([source, x, y, w, h]);
          },
        };

        return {
          get width() {
            return state.width;
          },
          set width(val: number) {
            state.width = val;
          },
          get height() {
            return state.height;
          },
          set height(val: number) {
            state.height = val;
          },
          getContext: vi.fn((contextId: string) =>
            contextId === "2d" ? ctx : null
          ),
          toBlob: vi.fn(
            (
              callback: (blob: Blob | null) => void,
              mimeType = "image/png",
              quality?: number
            ) => {
              state.toBlobCalls.push({ mimeType, quality });
              const result = options.onToBlob(mimeType, quality, state);
              callback(result);
            }
          ),
        };
      }

      if (tagName === "img") {
        const imgState = {
          src: "",
          naturalWidth: options.imgNaturalWidth ?? 2400,
          naturalHeight: options.imgNaturalHeight ?? 1800,
          decoding: "",
          onload: null as null | (() => void),
          onerror: null as null | (() => void),
        };
        createdImages.push(imgState);

        return {
          get decoding() {
            return imgState.decoding;
          },
          set decoding(val: string) {
            imgState.decoding = val;
          },
          get naturalWidth() {
            return imgState.naturalWidth;
          },
          get naturalHeight() {
            return imgState.naturalHeight;
          },
          get width() {
            return imgState.naturalWidth;
          },
          get height() {
            return imgState.naturalHeight;
          },
          get onload() {
            return imgState.onload;
          },
          set onload(fn: null | (() => void)) {
            imgState.onload = fn;
          },
          get onerror() {
            return imgState.onerror;
          },
          set onerror(fn: null | (() => void)) {
            imgState.onerror = fn;
          },
          get src() {
            return imgState.src;
          },
          set src(val: string) {
            imgState.src = val;
            queueMicrotask(() => {
              if (options.imgFail) {
                imgState.onerror?.();
              } else {
                imgState.onload?.();
              }
            });
          },
        };
      }

      throw new Error(`Unexpected tag: ${tagName}`);
    }),
  };

  vi.stubGlobal("document", documentMock);
  return { canvases, createdImages, documentMock };
}

describe("image-compress helpers & WebP pipeline", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("exports expected default compression constants", () => {
    expect(DEFAULT_ESSAY_MAX_DIMENSION).toBe(1800);
    expect(DEFAULT_ESSAY_MAX_BYTES).toBe(2 * 1024 * 1024);
  });

  it("scales landscape, portrait, and square images while preserving aspect ratio and never upscaling", () => {
    expect(computeScaledDimensions(4000, 3000, 1800)).toEqual({
      width: 1800,
      height: 1350,
    });
    expect(computeScaledDimensions(3000, 4000, 1800)).toEqual({
      width: 1350,
      height: 1800,
    });
    expect(computeScaledDimensions(2400, 2400, 1800)).toEqual({
      width: 1800,
      height: 1800,
    });
    expect(computeScaledDimensions(1200, 900, 1800)).toEqual({
      width: 1200,
      height: 900,
    });
    expect(computeScaledDimensions(1800, 1000, 1800)).toEqual({
      width: 1800,
      height: 1000,
    });
    expect(computeScaledDimensions(10000, 1, 100)).toEqual({
      width: 100,
      height: 1,
    });
  });

  it("rejects invalid or non-positive dimensions in computeScaledDimensions", () => {
    expect(() => computeScaledDimensions(0, 100, 1800)).toThrow();
    expect(() => computeScaledDimensions(100, -10, 1800)).toThrow();
    expect(() => computeScaledDimensions(Number.NaN, 100, 1800)).toThrow();
    expect(() => computeScaledDimensions(100, 100, 0)).toThrow();
    expect(() => computeScaledDimensions(100, 100, Number.POSITIVE_INFINITY)).toThrow();
  });

  it("decodes via createImageBitmap with EXIF orientation, fills white canvas, encodes WebP, and cleans up resources", async () => {
    const closeSpy = vi.fn();
    const createImageBitmapMock = vi.fn().mockResolvedValue({
      width: 3600,
      height: 2400,
      close: closeSpy,
    });
    vi.stubGlobal("createImageBitmap", createImageBitmapMock);

    const { canvases } = installMockCanvasDocument({
      onToBlob: (mimeType) => makeBlobWithExactSize(450_000, mimeType),
    });

    const inputFile = createFakeImageFile(3_500_000);
    const result = await compressEssayImageToWebP(inputFile);

    expect(createImageBitmapMock).toHaveBeenCalledWith(inputFile, {
      imageOrientation: "from-image",
    });
    expect(result.type).toBe("image/webp");
    expect(result.size).toBe(450_000);
    expect(canvases).toHaveLength(1);
    expect(canvases[0]!.fillStyle).toBe("#FFFFFF");
    expect(canvases[0]!.fillRectCalls).toEqual([[0, 0, 1800, 1200]]);
    expect(canvases[0]!.drawImageCalls[0]?.slice(1)).toEqual([0, 0, 1800, 1200]);
    expect(canvases[0]!.toBlobCalls).toEqual([
      { mimeType: "image/webp", quality: 0.82 },
    ]);
    expect(canvases[0]!.width).toBe(0);
    expect(canvases[0]!.height).toBe(0);
    expect(closeSpy).toHaveBeenCalledTimes(1);
  });

  it("steps down WebP quality until compressed size fits under maxBytes", async () => {
    const closeSpy = vi.fn();
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn().mockResolvedValue({
        width: 1800,
        height: 1200,
        close: closeSpy,
      })
    );

    const { canvases } = installMockCanvasDocument({
      onToBlob: (mimeType, quality) => {
        if (quality === 0.82) return makeBlobWithExactSize(2_500_000, mimeType);
        if (quality === 0.76) return makeBlobWithExactSize(2_150_000, mimeType);
        return makeBlobWithExactSize(1_600_000, mimeType);
      },
    });

    const result = await compressEssayImageToWebP(createFakeImageFile(4_000_000));

    expect(result.type).toBe("image/webp");
    expect(result.size).toBe(1_600_000);
    expect(canvases[0]!.toBlobCalls).toEqual([
      { mimeType: "image/webp", quality: 0.82 },
      { mimeType: "image/webp", quality: 0.76 },
      { mimeType: "image/webp", quality: 0.7 },
    ]);
    expect(closeSpy).toHaveBeenCalledTimes(1);
  });

  it("falls back to image/jpeg quality stepping when browser returns non-WebP (e.g. older iOS Safari / Zalo WebView)", async () => {
    const closeSpy = vi.fn();
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn().mockResolvedValue({
        width: 1600,
        height: 1200,
        close: closeSpy,
      })
    );

    const { canvases } = installMockCanvasDocument({
      onToBlob: (mimeType, quality) => {
        if (mimeType === "image/webp") {
          return makeBlobWithExactSize(3_000_000, "image/png");
        }
        if (mimeType === "image/jpeg" && quality === 0.82) {
          return makeBlobWithExactSize(2_300_000, "image/jpeg");
        }
        return makeBlobWithExactSize(1_400_000, "image/jpeg");
      },
    });

    const result = await compressEssayImageToWebP(createFakeImageFile(3_000_000));

    expect(result.type).toBe("image/jpeg");
    expect(result.size).toBe(1_400_000);
    expect(canvases[0]!.toBlobCalls).toEqual([
      { mimeType: "image/webp", quality: 0.82 },
      { mimeType: "image/jpeg", quality: 0.82 },
      { mimeType: "image/jpeg", quality: 0.72 },
    ]);
  });

  it("falls back to <img> + URL.createObjectURL when createImageBitmap throws and always revokes object URL", async () => {
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn().mockRejectedValue(new TypeError("Unsupported option"))
    );

    const createObjectUrlSpy = vi.fn(() => "blob:mock-essay-1");
    const revokeObjectUrlSpy = vi.fn();
    vi.stubGlobal("URL", {
      createObjectURL: createObjectUrlSpy,
      revokeObjectURL: revokeObjectUrlSpy,
    });

    const { canvases } = installMockCanvasDocument({
      imgNaturalWidth: 3000,
      imgNaturalHeight: 2000,
      onToBlob: (mimeType) => makeBlobWithExactSize(350_000, mimeType),
    });

    const result = await compressEssayImageToWebP(createFakeImageFile(1_500_000));

    expect(createObjectUrlSpy).toHaveBeenCalledTimes(1);
    expect(revokeObjectUrlSpy).toHaveBeenCalledWith("blob:mock-essay-1");
    expect(result.type).toBe("image/webp");
    expect(canvases[0]!.fillRectCalls).toEqual([[0, 0, 1800, 1200]]);
    expect(canvases[0]!.width).toBe(0);
    expect(canvases[0]!.height).toBe(0);
  });

  it("retries once at 0.75x dimensions when lowest quality still exceeds maxBytes, and throws if still too large", async () => {
    const closeSpy = vi.fn();
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn().mockResolvedValue({
        width: 2000,
        height: 1600,
        close: closeSpy,
      })
    );

    const { canvases } = installMockCanvasDocument({
      onToBlob: (mimeType, _quality, state) => {
        if (state.fillRectCalls[0]?.[2] === 1800) {
          return makeBlobWithExactSize(2_400_000, mimeType);
        }
        return makeBlobWithExactSize(1_500_000, mimeType);
      },
    });

    const okResult = await compressEssayImageToWebP(createFakeImageFile(5_000_000));
    expect(okResult.size).toBe(1_500_000);
    expect(canvases).toHaveLength(2);
    expect(canvases[0]!.fillRectCalls).toEqual([[0, 0, 1800, 1440]]);
    expect(canvases[1]!.fillRectCalls).toEqual([[0, 0, 1350, 1080]]);
    expect(canvases[0]!.width).toBe(0);
    expect(canvases[1]!.width).toBe(0);

    // Now test failure even after 0.75x retry
    installMockCanvasDocument({
      onToBlob: (mimeType) => makeBlobWithExactSize(2_500_000, mimeType),
    });

    await expect(
      compressEssayImageToWebP(createFakeImageFile(5_000_000))
    ).rejects.toThrow(/dung lượng tối đa/i);
  });

  it("rejects empty files with a clear Vietnamese error message", async () => {
    await expect(
      compressEssayImageToWebP(createFakeImageFile(0))
    ).rejects.toThrow(/trống/i);
  });

  it("closes bitmap and cleans up object URLs on decode or canvas context errors", async () => {
    const closeSpy = vi.fn();
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn().mockResolvedValue({
        width: 0,
        height: 0,
        close: closeSpy,
      })
    );

    const revokeObjectUrlSpy = vi.fn();
    vi.stubGlobal("URL", {
      createObjectURL: vi.fn(() => "blob:broken-img"),
      revokeObjectURL: revokeObjectUrlSpy,
    });

    installMockCanvasDocument({
      imgFail: true,
      onToBlob: () => null,
    });

    await expect(
      compressEssayImageToWebP(createFakeImageFile(2048))
    ).rejects.toThrow(/Không thể mở tệp ảnh/i);

    expect(closeSpy).toHaveBeenCalledTimes(1);
    expect(revokeObjectUrlSpy).toHaveBeenCalledWith("blob:broken-img");
  });

  it("treats 0-byte WebP toBlob output as unsupported, falls back to JPEG, and throws a distinct error if JPEG also produces 0 bytes", async () => {
    const closeSpy = vi.fn();
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn().mockResolvedValue({
        width: 1600,
        height: 1200,
        close: closeSpy,
      })
    );

    const { canvases } = installMockCanvasDocument({
      onToBlob: (mimeType, quality) => {
        if (mimeType === "image/webp") {
          return makeBlobWithExactSize(0, "image/webp");
        }
        if (mimeType === "image/jpeg" && quality === 0.82) {
          return makeBlobWithExactSize(0, "image/jpeg");
        }
        return makeBlobWithExactSize(650_000, "image/jpeg");
      },
    });

    const fallbackResult = await compressEssayImageToWebP(
      createFakeImageFile(2_500_000)
    );
    expect(fallbackResult.type).toBe("image/jpeg");
    expect(fallbackResult.size).toBe(650_000);
    expect(canvases[0]!.toBlobCalls).toEqual([
      { mimeType: "image/webp", quality: 0.82 },
      { mimeType: "image/jpeg", quality: 0.82 },
      { mimeType: "image/jpeg", quality: 0.72 },
    ]);

    installMockCanvasDocument({
      onToBlob: (mimeType) => makeBlobWithExactSize(0, mimeType),
    });

    let zeroByteError: unknown = null;
    try {
      await compressEssayImageToWebP(createFakeImageFile(2_500_000));
    } catch (err) {
      zeroByteError = err;
    }
    expect(zeroByteError).toBeInstanceOf(Error);
    expect((zeroByteError as Error).message).toMatch(/Không thể nén tệp ảnh/i);
    expect((zeroByteError as Error).message).not.toMatch(/dung lượng tối đa/i);
    expect(closeSpy).toHaveBeenCalledTimes(2);
  });
});
