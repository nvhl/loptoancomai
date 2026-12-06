import type {
  BankRoutingMode,
  BillingMode,
  EnrollmentStatus,
  ExamMode,
} from "@prisma/client";

export interface ClassGroupSummaryDto {
  id: string;
  name: string;
  joinCode: string;
  scheduleText: string | null;
  zaloGroupUrl?: string | null;
  autoApproveJoin: boolean;
  isActive: boolean;
  billingMode: BillingMode;
  activeCount: number;
  pendingCount: number;
}

export interface CourseSummaryDto {
  id: string;
  title: string;
  slug: string;
  description: string | null;
  gradeLevel: string | null;
  isPublished: boolean;
  sortOrder: number;
  classGroups: ClassGroupSummaryDto[];
  classGroupCount: number;
  activeEnrollmentCount: number;
  pendingEnrollmentCount: number;
  lessonCount: number;
}

export interface ClassGroupDetailDto {
  id: string;
  courseId: string;
  name: string;
  joinCode: string;
  scheduleText: string | null;
  zaloGroupUrl: string | null;
  autoApproveJoin: boolean;
  billingMode: BillingMode;
  tuitionAmount: number;
  bankRoutingMode: BankRoutingMode;
  fixedBankAccountId: string | null;
  isActive: boolean;
  activeCount: number;
  pendingCount: number;
  suspendedCount: number;
}

export interface LessonDocumentDto {
  id: string;
  lessonId: string;
  title: string;
  r2Key: string;
  allowDownload: boolean;
  sortOrder: number;
}

export interface LessonVideoDto {
  id: string;
  lessonId: string;
  title: string;
  youtubeUrl: string;
  sortOrder: number;
}

export interface LessonExamSummaryDto {
  id: string;
  title: string;
  mode: ExamMode;
  isPublished: boolean;
  isPublicTrial: boolean;
  totalMaxScore: number;
  durationMinutes: number;
}

export interface LessonDto {
  id: string;
  chapterId: string;
  title: string;
  contentNote: string | null;
  isFreePreview: boolean;
  isPublished: boolean;
  sortOrder: number;
  documents: LessonDocumentDto[];
  videos: LessonVideoDto[];
  exams: LessonExamSummaryDto[];
}

export interface ChapterDto {
  id: string;
  termId: string;
  title: string;
  sortOrder: number;
  unlockLocked: boolean;
  isFreePreview: boolean;
  isPublished: boolean;
  lessons: LessonDto[];
}

export interface TermDto {
  id: string;
  courseId: string;
  title: string;
  sortOrder: number;
  isPublished: boolean;
  chapters: ChapterDto[];
}

export interface CourseDetailDto {
  id: string;
  title: string;
  slug: string;
  description: string | null;
  gradeLevel: string | null;
  isPublished: boolean;
  sortOrder: number;
  classGroups: ClassGroupDetailDto[];
  terms: TermDto[];
}

export interface EnrollmentItemDto {
  id: string;
  userId: string;
  classGroupId: string;
  status: EnrollmentStatus;
  manualAccessUntil: string | null;
  customTuitionAmount?: number | null;
  customTuitionNote?: string | null;
  joinedAt: string;
  student: {
    id: string;
    fullName: string;
    phone: string | null;
    parentPhone: string | null;
    schoolGrade: string | null;
    mustChangePassword: boolean;
    isActive: boolean;
  };
}

export interface ExcelImportResultDto {
  totalRows: number;
  createdCount: number;
  enrolledExistingCount: number;
  skippedDuplicateInFileCount: number;
  errors: Array<{
    row: number;
    phone?: string;
    reason: string;
  }>;
}

export const BADGE_CLASSES = {
  active: "border-transparent bg-[#ECFDF5] text-[#047857] ring-1 ring-inset ring-[#A7F3D0]",
  pending: "border-transparent bg-[#FEF3C7] text-[#B45309] ring-1 ring-inset ring-[#FDE68A]",
  suspended: "border-transparent bg-[#FEE2E2] text-[#B91C1C] ring-1 ring-inset ring-[#FECACA]",
  draft: "border-transparent bg-[#F1F5F9] text-[#475569] ring-1 ring-inset ring-[#CBD5E1]",
  accent: "border-transparent bg-[#EFF6FF] text-[#1D4ED8] ring-1 ring-inset ring-[#BFDBFE]",
} as const;

export async function extractApiError(
  response: Response,
  fallback: string
): Promise<string> {
  try {
    const data = (await response.json()) as { error?: unknown };
    if (typeof data?.error === "string" && data.error.trim()) {
      return data.error;
    }
  } catch {
    // Ignore malformed JSON body
  }
  return fallback;
}

export const ROSTER_PAGE_SIZE = 20;
const VN_UTC_OFFSET_MS = 7 * 60 * 60 * 1000;
const ISO_DATE_INPUT_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;

export function formatShortViDate(isoDate: string): string {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  return date.toLocaleDateString("vi-VN", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

/**
 * Return `YYYY-MM-DD` in `Asia/Ho_Chi_Minh` (`UTC+7`) shifted by `offsetDays`.
 */
export function getVnDateInputValue(
  offsetDays = 0,
  baseDate: Date = new Date()
): string {
  const shiftedMs = baseDate.getTime() + VN_UTC_OFFSET_MS + offsetDays * 86_400_000;
  const vnDate = new Date(shiftedMs);
  const year = vnDate.getUTCFullYear();
  const month = String(vnDate.getUTCMonth() + 1).padStart(2, "0");
  const day = String(vnDate.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/**
 * Format an ISO timestamp into `YYYY-MM-DD` in `Asia/Ho_Chi_Minh` (`UTC+7`),
 * falling back to `getVnDateInputValue(fallbackOffsetDays)` if missing/invalid.
 */
export function formatIsoToVnDateInput(
  isoString: string | null | undefined,
  fallbackOffsetDays = 7
): string {
  if (!isoString) {
    return getVnDateInputValue(fallbackOffsetDays);
  }
  const parsed = new Date(isoString);
  if (Number.isNaN(parsed.getTime())) {
    return getVnDateInputValue(fallbackOffsetDays);
  }
  return getVnDateInputValue(0, parsed);
}

/**
 * Validate a `YYYY-MM-DD` date input (including calendar round-trip check) and
 * convert to end-of-day `Asia/Ho_Chi_Minh` (`23:59:59+07:00`) UTC ISO string.
 */
export function parseVnDateInputToEndOfDayIso(dateStr: string): string | null {
  const trimmed = dateStr.trim();
  const match = ISO_DATE_INPUT_REGEX.exec(trimmed);
  if (!match) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const checkUtc = new Date(Date.UTC(year, month - 1, day));
  if (
    Number.isNaN(checkUtc.getTime()) ||
    checkUtc.getUTCFullYear() !== year ||
    checkUtc.getUTCMonth() + 1 !== month ||
    checkUtc.getUTCDate() !== day
  ) {
    return null;
  }
  const dt = new Date(`${trimmed}T23:59:59+07:00`);
  if (Number.isNaN(dt.getTime())) {
    return null;
  }
  return dt.toISOString();
}

export interface PaginatedResult<T> {
  items: T[];
  totalItems: number;
  totalPages: number;
  currentPage: number;
  startIndex: number;
  endIndex: number;
}

export function paginateItems<T>(
  allItems: ReadonlyArray<T>,
  requestedPage: number,
  pageSize = ROSTER_PAGE_SIZE
): PaginatedResult<T> {
  const safePageSize = Math.max(1, pageSize);
  const totalItems = allItems.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / safePageSize));
  const currentPage = Math.min(Math.max(1, requestedPage), totalPages);
  const startIndex = (currentPage - 1) * safePageSize;
  const items = allItems.slice(startIndex, startIndex + safePageSize);
  const endIndex = startIndex + items.length;
  return {
    items,
    totalItems,
    totalPages,
    currentPage,
    startIndex,
    endIndex,
  };
}
