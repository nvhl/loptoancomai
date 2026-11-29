import { CourseValidationError } from "@/modules/courses/errors";

const YOUTUBE_VIDEO_ID_REGEX = /^[A-Za-z0-9_-]{11}$/;
const ASCII_CONTROL_CHAR_REGEX = /[\u0000-\u001F\u007F]/;

const YOUTUBE_SHORT_HOSTS = new Set(["youtu.be", "www.youtu.be"]);

const YOUTUBE_STANDARD_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com",
  "youtube-nocookie.com",
  "www.youtube-nocookie.com",
]);

function throwInvalidYoutubeError(): never {
  throw new CourseValidationError(
    "Liên kết YouTube không hợp lệ. Vui lòng nhập URL youtube.com hoặc youtu.be hợp lệ.",
    "INVALID_YOUTUBE_URL",
    400
  );
}

/**
 * Extract and validate an 11-character YouTube video ID from a watch, youtu.be,
 * embed, or shorts URL while rejecting non-HTTP(S) schemes and lookalike domains.
 */
export function extractYoutubeVideoId(rawUrl: string): string {
  if (typeof rawUrl !== "string") {
    throwInvalidYoutubeError();
  }

  const trimmed = rawUrl.trim();
  if (!trimmed || ASCII_CONTROL_CHAR_REGEX.test(trimmed)) {
    throwInvalidYoutubeError();
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throwInvalidYoutubeError();
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throwInvalidYoutubeError();
  }

  if (parsed.username || parsed.password || parsed.port !== "") {
    throwInvalidYoutubeError();
  }

  const hostname = parsed.hostname.toLowerCase();
  const normalizedPathname = parsed.pathname.replace(/\/$/, "");
  const segments =
    normalizedPathname === "" ? [] : normalizedPathname.slice(1).split("/");
  if (segments.some((seg) => seg === "")) {
    throwInvalidYoutubeError();
  }
  let candidate: string | null = null;

  if (YOUTUBE_SHORT_HOSTS.has(hostname)) {
    if (segments.length === 1) {
      candidate = segments[0] ?? null;
    }
  } else if (YOUTUBE_STANDARD_HOSTS.has(hostname)) {
    if (segments.length === 1 && segments[0] === "watch") {
      const vValues = parsed.searchParams.getAll("v");
      if (vValues.length === 1) {
        candidate = vValues[0] ?? null;
      }
    } else if (
      segments.length === 2 &&
      (segments[0] === "embed" || segments[0] === "shorts")
    ) {
      candidate = segments[1] ?? null;
    }
  } else {
    throwInvalidYoutubeError();
  }

  if (!candidate || !YOUTUBE_VIDEO_ID_REGEX.test(candidate)) {
    throwInvalidYoutubeError();
  }

  return candidate;
}

/**
 * Build a privacy-enhanced youtube-nocookie embed URL from a YouTube video ID or URL.
 */
export function buildYoutubeEmbedUrl(videoIdOrUrl: string): string {
  if (typeof videoIdOrUrl !== "string") {
    throwInvalidYoutubeError();
  }

  const trimmed = videoIdOrUrl.trim();
  const videoId = YOUTUBE_VIDEO_ID_REGEX.test(trimmed)
    ? trimmed
    : extractYoutubeVideoId(trimmed);

  return `https://www.youtube-nocookie.com/embed/${videoId}?rel=0`;
}
