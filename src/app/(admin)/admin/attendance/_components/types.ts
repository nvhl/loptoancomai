import { AttendanceStatus } from "@prisma/client";
import type { MonthlyAttendanceCounts } from "@/modules/attendance/helpers";

export interface AttendanceClassOptionDto {
  id: string;
  name: string;
  courseId: string;
  courseTitle: string;
  scheduleText: string | null;
  activeCount: number;
}

export interface CourseLessonOptionDto {
  id: string;
  title: string;
  chapterTitle: string;
  termTitle: string;
  isPublished: boolean;
}

export interface SessionRecordDto {
  id: string;
  studentId: string;
  studentName: string;
  studentPhone: string | null;
  studentParentPhone?: string | null;
  schoolGrade: string | null;
  status: AttendanceStatus;
  note: string | null;
  markedAt: string;
  updatedAt: string;
  consecutiveUnexcusedAbsences: number;
  hasConsecutiveAbsenceWarning: boolean;
}

export interface SessionDetailDto {
  id: string;
  classGroupId: string;
  classGroupName: string;
  courseId: string;
  courseTitle: string;
  scheduleText: string | null;
  zaloGroupUrl?: string | null;
  sessionDate: string;
  lesson: {
    id: string;
    title: string;
    chapterTitle: string;
  } | null;
  note: string | null;
  counts: MonthlyAttendanceCounts;
  records: SessionRecordDto[];
  availableLessons: CourseLessonOptionDto[];
}

export interface SessionSummaryDto {
  id: string;
  classGroupId: string;
  sessionDate: string;
  note: string | null;
  lesson: {
    id: string;
    title: string;
  } | null;
  counts: MonthlyAttendanceCounts;
}

export interface MonthlySummaryStudentRowDto extends MonthlyAttendanceCounts {
  student: {
    id: string;
    fullName: string;
    phone: string | null;
    schoolGrade: string | null;
  };
  currentUnexcusedStreak: number;
  maxUnexcusedStreak: number;
  hasConsecutiveAbsenceWarning: boolean;
}

export interface ClassMonthlySummaryDto {
  classGroup: {
    id: string;
    name: string;
    courseId: string;
    courseTitle: string;
    scheduleText: string | null;
  };
  month: string;
  totalSessionsInMonth: number;
  students: MonthlySummaryStudentRowDto[];
}

export const ATTENDANCE_STATUS_META: Record<
  AttendanceStatus,
  {
    label: string;
    shortLabel: string;
    activeClass: string;
    badgeClass: string;
  }
> = {
  PRESENT: {
    label: "Có mặt",
    shortLabel: "Có mặt",
    activeClass: "border-[#047857] bg-[#047857] text-white",
    badgeClass: "border-[#A7F3D0] bg-[#ECFDF5] text-[#047857]",
  },
  ABSENT: {
    label: "Vắng không phép",
    shortLabel: "Vắng KP",
    activeClass: "border-[#B91C1C] bg-[#B91C1C] text-white",
    badgeClass: "border-[#FECACA] bg-[#FEF2F2] text-[#B91C1C]",
  },
  EXCUSED: {
    label: "Vắng có phép",
    shortLabel: "Vắng CP",
    activeClass: "border-[#B45309] bg-[#B45309] text-white",
    badgeClass: "border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]",
  },
  LATE: {
    label: "Đi muộn",
    shortLabel: "Đi muộn",
    activeClass: "border-[#D97706] bg-[#D97706] text-white",
    badgeClass: "border-[#FDE68A] bg-[#FFFBEB] text-[#B45309]",
  },
  MAKEUP: {
    label: "Học bù ca khác",
    shortLabel: "Học bù",
    activeClass: "border-[#1D4ED8] bg-[#1D4ED8] text-white",
    badgeClass: "border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8]",
  },
};

export const ATTENDANCE_STATUS_ORDER: ReadonlyArray<AttendanceStatus> = [
  AttendanceStatus.PRESENT,
  AttendanceStatus.ABSENT,
  AttendanceStatus.EXCUSED,
  AttendanceStatus.LATE,
  AttendanceStatus.MAKEUP,
];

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
    // Ignore invalid JSON
  }
  return fallback;
}
