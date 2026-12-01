export type MatrixScoreTier =
  | "HIGH"
  | "MEDIUM"
  | "LOW"
  | "WAITING_ESSAY"
  | "EMPTY";

const VN_TIMEZONE = "Asia/Ho_Chi_Minh";

const SHORT_PREFIX_REGEX =
  /^(?:([A-Za-zÀ-ỹ])\s*0*(\d{1,3}))(?:\s*[:.\-–—]|\s|$)/u;
const DE_BAI_PREFIX_REGEX =
  /^(?:đề(?:\s*số)?|bài(?:\s*số)?|kt|kiểm\s*tra(?:\s*số)?)\s*0*(\d{1,3})(?:\s*[:.\-–—]|\s|$)/iu;

/**
 * Derive a compact column header label (e.g. `T1`, `V12`, `Đ5`) from an exam title,
 * falling back to `Đ<index + 1>` when no leading code/number is found.
 */
export function extractShortExamLabel(title: string, index: number): string {
  const trimmed = typeof title === "string" ? title.trim() : "";
  if (trimmed) {
    const deBaiMatch = DE_BAI_PREFIX_REGEX.exec(trimmed);
    if (deBaiMatch) {
      const lower = trimmed.toLowerCase();
      const prefix = lower.startsWith("bài") ? "B" : "Đ";
      return `${prefix}${Number.parseInt(deBaiMatch[1], 10)}`;
    }

    const shortMatch = SHORT_PREFIX_REGEX.exec(trimmed);
    if (shortMatch) {
      const letter = shortMatch[1].toLocaleUpperCase("vi-VN");
      const num = Number.parseInt(shortMatch[2], 10);
      return `${letter}${num}`;
    }
  }
  return `Đ${index + 1}`;
}

/**
 * Map a 10-point normalized score (and Part IV waiting status) into the heatmap tier:
 * - HIGH: 9.0 – 10 (green)
 * - MEDIUM: 5.0 – < 9.0 (yellow)
 * - LOW: < 5.0 (orange)
 * - WAITING_ESSAY: awaiting teacher grading for Part IV (light blue)
 * - EMPTY: not attempted yet
 */
export function getScoreHeatmapTier(
  normalizedScore10: number | null | undefined,
  isWaitingEssay: boolean
): MatrixScoreTier {
  if (isWaitingEssay) {
    return "WAITING_ESSAY";
  }
  if (
    typeof normalizedScore10 !== "number" ||
    !Number.isFinite(normalizedScore10)
  ) {
    return "EMPTY";
  }
  if (normalizedScore10 >= 9) {
    return "HIGH";
  }
  if (normalizedScore10 >= 5) {
    return "MEDIUM";
  }
  return "LOW";
}

/**
 * Format numeric score using Vietnamese comma decimal separator (`9,5`, `10`, or `6,0`).
 */
export function formatMatrixScoreVi(
  score: number | null | undefined,
  options?: { fixedOneDecimal?: boolean }
): string {
  if (typeof score !== "number" || !Number.isFinite(score)) {
    return "–";
  }
  if (options?.fixedOneDecimal) {
    return (Math.round(score * 10) / 10).toFixed(1).replace(".", ",");
  }
  const rounded = Math.round(score * 100) / 100;
  return String(rounded).replace(".", ",");
}

/**
 * Format an ISO date string or Date as `dd/MM` in `Asia/Ho_Chi_Minh`.
 */
export function formatShortDayMonthVn(
  value: string | Date | null | undefined
): string {
  if (!value) return "–";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "–";
  const parts = new Intl.DateTimeFormat("vi-VN", {
    day: "2-digit",
    month: "2-digit",
    timeZone: VN_TIMEZONE,
  }).formatToParts(date);
  const day = parts.find((p) => p.type === "day")?.value ?? "";
  const month = parts.find((p) => p.type === "month")?.value ?? "";
  return day && month ? `${day}/${month}` : "–";
}

/**
 * Format an ISO date string or Date as `HH:mm · dd/MM/yyyy` in `Asia/Ho_Chi_Minh`.
 */
export function formatUpdatedAtVn(value: string | Date): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const timePart = new Intl.DateTimeFormat("vi-VN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: VN_TIMEZONE,
  }).format(date);
  const datePart = new Intl.DateTimeFormat("vi-VN", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    timeZone: VN_TIMEZONE,
  }).format(date);
  return `${timePart} · ${datePart}`;
}

/**
 * Build a 2-character uppercase monogram for fallback brand badges when no logo is uploaded.
 */
export function buildBrandMonogram(brandName: string): string {
  const words = (typeof brandName === "string" ? brandName : "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return "LT";
  if (words.length === 1) {
    return words[0].slice(0, 2).toLocaleUpperCase("vi-VN");
  }
  return `${words[0][0] ?? ""}${words[words.length - 1][0] ?? ""}`.toLocaleUpperCase(
    "vi-VN"
  );
}

/**
 * Format a concise Vietnamese Zalo reminder message listing students who have not
 * completed any exam in the selected matrix scope.
 */
export function formatZeroAttemptZaloReminder(input: {
  headerTitle: string;
  brandName: string;
  zeroStudents: ReadonlyArray<{ fullName: string; classGroupName: string }>;
}): string {
  if (input.zeroStudents.length === 0) {
    return `[${input.brandName}] ${input.headerTitle}: Tất cả học sinh trong lớp đều đã tham gia làm bài!`;
  }

  const byGroup = new Map<string, string[]>();
  for (const s of input.zeroStudents) {
    const list = byGroup.get(s.classGroupName) ?? [];
    list.push(s.fullName);
    byGroup.set(s.classGroupName, list);
  }

  const lines: string[] = [
    `[${input.brandName}] NHẮC LÀM BÀI — ${input.headerTitle}`,
    `Hiện còn ${input.zeroStudents.length} bạn chưa hoàn thành đề nào:`,
  ];

  for (const [groupName, names] of byGroup.entries()) {
    lines.push("", `• ${groupName} (${names.length} bạn):`);
    names.forEach((name, idx) => {
      lines.push(`  ${idx + 1}. ${name}`);
    });
  }

  lines.push(
    "",
    "Phụ huynh nhắc các con đăng nhập website để hoàn thành bài đúng tiến độ giúp cô nhé ạ!"
  );

  return lines.join("\n");
}
