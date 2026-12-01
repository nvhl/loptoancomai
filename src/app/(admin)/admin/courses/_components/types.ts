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
  active: "border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]",
  pending: "border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]",
  suspended: "border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]",
  draft: "border-[#E4E3DD] bg-[#F4F4F0] text-[#52525B]",
  accent: "border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8]",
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
