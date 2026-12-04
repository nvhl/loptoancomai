import { sanitizeJoinCode } from "@/modules/auth/guards";

export interface ParsedScheduleSlots {
  session1: string | null;
  session2: string | null;
  extra: string[];
}

export interface ScheduleTableClassItem {
  id: string;
  name: string;
  courseTitle: string;
  gradeLevel: string | null;
  scheduleText: string | null;
  joinCode: string | null;
  isEnrolling?: boolean;
}

/**
 * Build class CTA href propagating `?joinCode=` ONLY when `isEnrolling === true`
 * and `joinCode` is valid. Preserves `?next=/student?joinCode=...` if `baseHref`
 * points to an onboarding step (`/complete-profile`, `/change-password`, `/login`).
 */
export function buildScheduleClassCtaHref(
  baseHref: string,
  item: Pick<ScheduleTableClassItem, "isEnrolling" | "joinCode">
): string {
  if (!item.isEnrolling) {
    return baseHref;
  }
  const safeCode = sanitizeJoinCode(item.joinCode);
  if (!safeCode) {
    return baseHref;
  }

  let parsed: URL;
  try {
    parsed = new URL(baseHref, "http://placeholder.local");
  } catch {
    return baseHref;
  }

  if (parsed.origin !== "http://placeholder.local") {
    return baseHref;
  }

  if (
    parsed.pathname === "/complete-profile" ||
    parsed.pathname === "/change-password" ||
    parsed.pathname === "/login"
  ) {
    parsed.searchParams.set("next", `/student?joinCode=${safeCode}`);
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  }

  if (parsed.pathname === "/register" || parsed.pathname === "/student") {
    parsed.searchParams.set("joinCode", safeCode);
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  }

  return baseHref;
}

export interface GroupedScheduleSection {
  groupLabel: string;
  items: Array<ScheduleTableClassItem & { slots: ParsedScheduleSlots }>;
}

const SHARED_DAY_TIME_REGEX =
  /^(Thứ\s*\d+|Chủ\s*nhật|CN)\s*&\s*(Thứ\s*\d+|Chủ\s*nhật|CN)\s*(.+)$/i;

/**
 * Split a flat `ClassGroup.scheduleText` into crisp `Buổi 1`, `Buổi 2` (and any
 * extra sessions) supporting `"|"`, `";"`, newlines, and `"Thứ 2 & Thứ 5 · 18:00"`.
 */
export function parseClassScheduleSlots(
  scheduleText: string | null | undefined
): ParsedScheduleSlots {
  const raw = typeof scheduleText === "string" ? scheduleText.trim() : "";
  if (!raw) {
    return { session1: null, session2: null, extra: [] };
  }

  const primaryParts = raw
    .split(/\s*[|;\n]+\s*/)
    .map((p) => p.trim())
    .filter(Boolean);

  let expanded: string[] = [];
  for (const part of primaryParts) {
    const sharedMatch = SHARED_DAY_TIME_REGEX.exec(part);
    if (sharedMatch) {
      const day1 = sharedMatch[1].trim();
      const day2 = sharedMatch[2].trim();
      const rest = sharedMatch[3].trim();
      const formattedSuffix = rest.startsWith("·") || rest.startsWith("-") ? rest : `· ${rest}`;
      expanded.push(`${day1} ${formattedSuffix}`.trim(), `${day2} ${formattedSuffix}`.trim());
      continue;
    }

    if (part.includes("&")) {
      const ampParts = part
        .split(/\s*&\s*/)
        .map((s) => s.trim())
        .filter(Boolean);
      expanded.push(...ampParts);
    } else {
      expanded.push(part);
    }
  }

  expanded = expanded.filter(Boolean);
  if (expanded.length === 0) {
    return { session1: null, session2: null, extra: [] };
  }

  return {
    session1: expanded[0] ?? null,
    session2: expanded[1] ?? null,
    extra: expanded.slice(2),
  };
}

function extractLeadingGradeNumber(label: string): number {
  const match = /\d+/.exec(label);
  return match ? Number.parseInt(match[0], 10) : Number.MAX_SAFE_INTEGER;
}

/**
 * Group classes by `gradeLevel` (falling back to `courseTitle`) in natural
 * Vietnamese grade order for the Math House style `LỚP | BUỔI 1 | BUỔI 2` table.
 */
export function groupClassesForScheduleTable(
  classes: ReadonlyArray<ScheduleTableClassItem>
): GroupedScheduleSection[] {
  const map = new Map<
    string,
    Array<ScheduleTableClassItem & { slots: ParsedScheduleSlots }>
  >();

  for (const item of classes) {
    const label =
      item.gradeLevel?.trim() || item.courseTitle?.trim() || "Các lớp học";
    const bucket = map.get(label) ?? [];
    bucket.push({
      ...item,
      slots: parseClassScheduleSlots(item.scheduleText),
    });
    map.set(label, bucket);
  }

  return Array.from(map.entries())
    .sort(([a], [b]) => {
      const numA = extractLeadingGradeNumber(a);
      const numB = extractLeadingGradeNumber(b);
      if (numA !== numB) return numA - numB;
      return a.localeCompare(b, "vi");
    })
    .map(([groupLabel, items]) => ({ groupLabel, items }));
}
