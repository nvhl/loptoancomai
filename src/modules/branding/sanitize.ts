import { BrandingValidationError } from "./domain-errors";

const HEX_COLOR_REGEX = /^#[0-9A-Fa-f]{6}$/;
const ALLOWED_GOOGLE_MAP_HOSTS = new Set([
  "www.google.com",
  "maps.google.com",
  "google.com",
]);

/**
 * Mask a Vietnamese student name for public honor rolls to protect minor privacy:
 * e.g. "Nguyễn Văn Anh" -> "Nguyễn V. A.", "Trần Bình" -> "Trần B."
 */
export function maskStudentName(rawName: string): string {
  const parts = rawName
    .trim()
    .split(/\s+/)
    .filter((p) => p.length > 0);
  if (parts.length === 0) return "Học sinh";
  if (parts.length === 1) {
    const firstChar = Array.from(parts[0])[0] ?? "H";
    return `${firstChar.toUpperCase()}.`;
  }
  const surname = parts[0];
  const restMasked = parts
    .slice(1)
    .map((word) => {
      const ch = Array.from(word)[0] ?? "";
      return ch ? `${ch.toUpperCase()}.` : "";
    })
    .filter(Boolean);
  return `${surname} ${restMasked.join(" ")}`.trim();
}

/**
 * Strip HTML angle brackets & control characters to keep user-authored text
 * strictly plain text (defense-in-depth against XSS).
 */
export function sanitizePlainText(
  raw: string | null | undefined,
  maxLength: number
): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "string") return null;
  const cleaned = raw
    .replace(/<[^>]*>/g, "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .trim();
  if (!cleaned) return null;
  return cleaned.slice(0, maxLength);
}

/**
 * Strictly validate an external link (`https://` only, rejecting `javascript:`/`data:`).
 */
export function validateSafeHttpsUrl(
  raw: string | null | undefined,
  fieldLabel: string
): string | null {
  if (raw === undefined || raw === null) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new BrandingValidationError(
      `${fieldLabel} không phải đường dẫn hợp lệ.`,
      "INVALID_URL"
    );
  }

  if (parsed.protocol !== "https:") {
    throw new BrandingValidationError(
      `${fieldLabel} phải sử dụng giao thức https:// an toàn.`,
      "UNSAFE_URL_PROTOCOL"
    );
  }

  return parsed.toString();
}

/**
 * Validate a Google Maps embed URL (also safely extracting `src="..."` if the
 * teacher pastes the full `<iframe>` snippet from Google Maps).
 */
export function validateGoogleMapEmbedUrl(
  raw: string | null | undefined
): string | null {
  if (raw === undefined || raw === null) return null;
  let candidate = raw.trim();
  if (!candidate) return null;

  if (candidate.toLowerCase().includes("<iframe")) {
    const srcMatch = /src\s*=\s*["']([^"']+)["']/i.exec(candidate);
    if (!srcMatch?.[1]) {
      throw new BrandingValidationError(
        "Không tìm thấy đường dẫn src hợp lệ trong mã nhúng Google Maps.",
        "INVALID_GOOGLE_MAP_URL"
      );
    }
    candidate = srcMatch[1].trim();
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new BrandingValidationError(
      "Đường dẫn nhúng Google Maps không hợp lệ.",
      "INVALID_GOOGLE_MAP_URL"
    );
  }

  const host = parsed.hostname.toLowerCase();
  const isEmbedPath =
    parsed.pathname.startsWith("/maps/embed") ||
    (parsed.pathname.startsWith("/maps") &&
      parsed.searchParams.get("output") === "embed");

  if (
    parsed.protocol !== "https:" ||
    !ALLOWED_GOOGLE_MAP_HOSTS.has(host) ||
    !isEmbedPath
  ) {
    throw new BrandingValidationError(
      "Chỉ chấp nhận đường dẫn nhúng chính thức từ Google Maps (https://www.google.com/maps/embed...).",
      "INVALID_GOOGLE_MAP_URL"
    );
  }

  return parsed.toString();
}

export const MIN_PRIMARY_COLOR_CONTRAST_RATIO = 4.5;

function srgbChannelToLinear(channel8Bit: number): number {
  const srgb = channel8Bit / 255;
  return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
}

/**
 * Compute WCAG 2.1 relative luminance in `[0, 1]` for a `#RRGGBB` hex color.
 */
export function getHexRelativeLuminance(hex: string): number {
  const trimmed = hex.trim();
  if (!HEX_COLOR_REGEX.test(trimmed)) {
    throw new BrandingValidationError(
      "Màu thương hiệu phải có dạng mã Hex hợp lệ (VD: #1D4ED8).",
      "INVALID_PRIMARY_COLOR"
    );
  }
  const r = Number.parseInt(trimmed.slice(1, 3), 16);
  const g = Number.parseInt(trimmed.slice(3, 5), 16);
  const b = Number.parseInt(trimmed.slice(5, 7), 16);
  return (
    0.2126 * srgbChannelToLinear(r) +
    0.7152 * srgbChannelToLinear(g) +
    0.0722 * srgbChannelToLinear(b)
  );
}

/**
 * Compute WCAG 2.1 contrast ratio (`1` to `21`) between two `#RRGGBB` hex colors.
 */
export function getHexContrastRatio(hexA: string, hexB = "#ffffff"): number {
  const lumA = getHexRelativeLuminance(hexA);
  const lumB = getHexRelativeLuminance(hexB);
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return (lighter + 0.05) / (darker + 0.05);
}

/**
 * Pick an accessible foreground color (`#FFFFFF` or `#18181B`) against a hex background.
 */
export function getAccessibleForegroundColor(
  hexBackground: string
): "#FFFFFF" | "#18181B" {
  try {
    const whiteRatio = getHexContrastRatio(hexBackground, "#ffffff");
    if (whiteRatio >= MIN_PRIMARY_COLOR_CONTRAST_RATIO) {
      return "#FFFFFF";
    }
    const darkRatio = getHexContrastRatio(hexBackground, "#18181B");
    return darkRatio > whiteRatio ? "#18181B" : "#FFFFFF";
  } catch {
    return "#FFFFFF";
  }
}

export function validatePrimaryHexColor(
  raw: string | undefined,
  fallback = "#1d4ed8"
): string {
  if (raw === undefined) return fallback;
  const trimmed = raw.trim();
  if (!HEX_COLOR_REGEX.test(trimmed)) {
    throw new BrandingValidationError(
      "Màu thương hiệu phải có dạng mã Hex hợp lệ (VD: #1D4ED8).",
      "INVALID_PRIMARY_COLOR"
    );
  }
  if (
    getHexContrastRatio(trimmed, "#ffffff") < MIN_PRIMARY_COLOR_CONTRAST_RATIO
  ) {
    throw new BrandingValidationError(
      "Màu thương hiệu quá sáng, không đủ độ tương phản tối thiểu (4.5:1) với chữ trắng.",
      "LOW_CONTRAST_PRIMARY_COLOR"
    );
  }
  return trimmed;
}
