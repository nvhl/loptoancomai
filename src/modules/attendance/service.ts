import {
  AttendanceStatus,
  EnrollmentStatus,
  Prisma,
  type PrismaClient,
  UserRole,
} from "@prisma/client";
import {
  formatDbDateToVnString,
  getCurrentVnMonthString,
  getMonthDateBounds,
  getTodayVnDateString,
  parseVnDateStringToDbDate,
} from "./dates";
import {
  AttendanceAccessError,
  AttendanceNotFoundError,
  AttendanceValidationError,
} from "./errors";
import {
  MAX_ATTENDANCE_NOTE_LENGTH,
  MAX_SESSION_NOTE_LENGTH,
  type MonthlyAttendanceCounts,
  computeConsecutiveAbsences,
  summarizeMonthlyAttendance,
} from "./helpers";

const TENANT_ID_PATTERN = /^[A-Za-z0-9_-]+$/;
const MAX_BATCH_UPDATE_RECORDS = 500;

export type AttendanceDbClient = PrismaClient | Prisma.TransactionClient;

export interface CourseLessonOptionDto {
  id: string;
  title: string;
  chapterTitle: string;
  termTitle: string;
  isPublished: boolean;
}

export interface ClassSessionRecordItemDto {
  id: string;
  studentId: string;
  studentName: string;
  studentPhone: string | null;
  schoolGrade: string | null;
  status: AttendanceStatus;
  note: string | null;
  markedAt: Date;
  updatedAt: Date;
  consecutiveUnexcusedAbsences: number;
  hasConsecutiveAbsenceWarning: boolean;
}

export interface ClassSessionDetailDto {
  id: string;
  tenantId: string;
  classGroupId: string;
  classGroupName: string;
  courseId: string;
  courseTitle: string;
  scheduleText: string | null;
  sessionDate: string;
  lesson: {
    id: string;
    title: string;
    chapterTitle: string;
  } | null;
  note: string | null;
  createdAt: Date;
  updatedAt: Date;
  counts: MonthlyAttendanceCounts;
  records: ClassSessionRecordItemDto[];
  availableLessons: CourseLessonOptionDto[];
}

export interface ClassSessionSummaryItemDto {
  id: string;
  classGroupId: string;
  sessionDate: string;
  note: string | null;
  lesson: {
    id: string;
    title: string;
  } | null;
  counts: MonthlyAttendanceCounts;
  createdAt: Date;
}

export interface StudentMonthlySummaryRowDto extends MonthlyAttendanceCounts {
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

export interface ClassMonthlyAttendanceSummaryDto {
  classGroup: {
    id: string;
    name: string;
    courseId: string;
    courseTitle: string;
    scheduleText: string | null;
  };
  month: string;
  totalSessionsInMonth: number;
  students: StudentMonthlySummaryRowDto[];
}

export interface StudentMakeupLessonDto {
  lessonId: string;
  lessonTitle: string;
  chapterTitle: string;
  classGroupId: string;
  classGroupName: string;
  courseTitle: string;
  sessionDate: string;
  status: AttendanceStatus;
  href: string;
}

export interface StudentAttendanceHistoryItemDto {
  id: string;
  sessionId: string;
  sessionDate: string;
  classGroupId: string;
  classGroupName: string;
  courseTitle: string;
  status: AttendanceStatus;
  note: string | null;
  makeupLesson: {
    lessonId: string;
    lessonTitle: string;
    chapterTitle: string;
    href: string;
  } | null;
}

export interface StudentAttendanceHistoryDto {
  month: string;
  enrolledClasses: Array<{
    classGroupId: string;
    classGroupName: string;
    courseId: string;
    courseTitle: string;
    scheduleText: string | null;
  }>;
  summary: MonthlyAttendanceCounts;
  records: StudentAttendanceHistoryItemDto[];
  pendingMakeupLessons: StudentMakeupLessonDto[];
}

function requireTenantId(rawTenantId: string): string {
  if (typeof rawTenantId !== "string" || !rawTenantId.trim()) {
    throw new AttendanceValidationError(
      "Không xác định được không gian giáo viên.",
      "INVALID_TENANT"
    );
  }
  const trimmed = rawTenantId.trim();
  if (!TENANT_ID_PATTERN.test(trimmed)) {
    throw new AttendanceValidationError(
      "Không xác định được không gian giáo viên.",
      "INVALID_TENANT"
    );
  }
  return trimmed;
}

function requireEntityId(rawId: string, notFoundMessage: string): string {
  if (typeof rawId !== "string" || !rawId.trim()) {
    throw new AttendanceNotFoundError(notFoundMessage);
  }
  return rawId.trim();
}

function normalizeOptionalNote(
  raw: string | null | undefined,
  maxLength: number,
  label: string
): string | null {
  if (raw === undefined || raw === null) {
    return null;
  }
  if (typeof raw !== "string") {
    throw new AttendanceValidationError(`${label} không hợp lệ.`);
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return null;
  }
  if (trimmed.length > maxLength) {
    throw new AttendanceValidationError(
      `${label} không được vượt quá ${maxLength} ký tự.`,
      "NOTE_TOO_LONG"
    );
  }
  return trimmed;
}

async function verifyLessonInTenantAndCourse(
  database: AttendanceDbClient,
  input: { tenantId: string; courseId: string; lessonId: string }
): Promise<{ id: string }> {
  const lessonId = input.lessonId.trim();
  if (!lessonId) {
    throw new AttendanceValidationError(
      "Mã bài học bù không hợp lệ.",
      "INVALID_LESSON_ID"
    );
  }

  const lesson = await database.lesson.findFirst({
    where: {
      id: lessonId,
      chapter: {
        term: {
          course: {
            id: input.courseId,
            tenantId: input.tenantId,
          },
        },
      },
    },
    select: { id: true },
  });

  if (!lesson) {
    throw new AttendanceValidationError(
      "Bài học bù không tồn tại hoặc không thuộc khóa học của lớp này.",
      "INVALID_MAKEUP_LESSON"
    );
  }

  return lesson;
}

async function computeClassStudentStreaks(
  database: AttendanceDbClient,
  input: {
    tenantId: string;
    classGroupId: string;
    studentIds: string[];
    upToDate?: Date;
  }
): Promise<Map<string, ReturnType<typeof computeConsecutiveAbsences>>> {
  const result = new Map<
    string,
    ReturnType<typeof computeConsecutiveAbsences>
  >();
  if (input.studentIds.length === 0) {
    return result;
  }

  const rows = await database.attendanceRecord.findMany({
    where: {
      tenantId: input.tenantId,
      studentId: { in: input.studentIds },
      session: {
        tenantId: input.tenantId,
        classGroupId: input.classGroupId,
        ...(input.upToDate ? { sessionDate: { lte: input.upToDate } } : {}),
      },
    },
    select: {
      studentId: true,
      status: true,
      session: {
        select: { sessionDate: true },
      },
    },
  });

  const grouped = new Map<
    string,
    Array<{ sessionDate: string; status: AttendanceStatus }>
  >();
  for (const row of rows) {
    const list = grouped.get(row.studentId) ?? [];
    list.push({
      sessionDate: formatDbDateToVnString(row.session.sessionDate),
      status: row.status,
    });
    grouped.set(row.studentId, list);
  }

  for (const studentId of input.studentIds) {
    const history = grouped.get(studentId) ?? [];
    result.set(studentId, computeConsecutiveAbsences(history));
  }

  return result;
}

async function loadCourseLessonOptions(
  database: AttendanceDbClient,
  input: { tenantId: string; courseId: string }
): Promise<CourseLessonOptionDto[]> {
  const lessons = await database.lesson.findMany({
    where: {
      chapter: {
        term: {
          course: {
            id: input.courseId,
            tenantId: input.tenantId,
          },
        },
      },
    },
    orderBy: [
      { chapter: { term: { sortOrder: "asc" } } },
      { chapter: { sortOrder: "asc" } },
      { sortOrder: "asc" },
      { createdAt: "asc" },
    ],
    select: {
      id: true,
      title: true,
      isPublished: true,
      chapter: {
        select: {
          title: true,
          term: {
            select: { title: true },
          },
        },
      },
    },
  });

  return lessons.map((lesson) => ({
    id: lesson.id,
    title: lesson.title,
    chapterTitle: lesson.chapter.title,
    termTitle: lesson.chapter.term.title,
    isPublished: lesson.isPublished,
  }));
}

async function buildSessionDetailDto(
  database: AttendanceDbClient,
  input: { tenantId: string; sessionId: string }
): Promise<ClassSessionDetailDto> {
  const session = await database.classSession.findFirst({
    where: { id: input.sessionId, tenantId: input.tenantId },
    select: {
      id: true,
      tenantId: true,
      classGroupId: true,
      sessionDate: true,
      note: true,
      createdAt: true,
      updatedAt: true,
      classGroup: {
        select: {
          id: true,
          name: true,
          courseId: true,
          scheduleText: true,
          course: { select: { title: true } },
        },
      },
      lesson: {
        select: {
          id: true,
          title: true,
          chapter: { select: { title: true } },
        },
      },
      records: {
        where: { tenantId: input.tenantId },
        orderBy: [{ student: { fullName: "asc" } }, { studentId: "asc" }],
        select: {
          id: true,
          studentId: true,
          status: true,
          note: true,
          markedAt: true,
          updatedAt: true,
          student: {
            select: {
              fullName: true,
              phone: true,
              schoolGrade: true,
            },
          },
        },
      },
    },
  });

  if (!session) {
    throw new AttendanceNotFoundError(
      "Không tìm thấy buổi điểm danh trong không gian của bạn."
    );
  }

  const studentIds = session.records.map((r) => r.studentId);
  const [streaks, availableLessons] = await Promise.all([
    computeClassStudentStreaks(database, {
      tenantId: input.tenantId,
      classGroupId: session.classGroupId,
      studentIds,
      upToDate: session.sessionDate,
    }),
    loadCourseLessonOptions(database, {
      tenantId: input.tenantId,
      courseId: session.classGroup.courseId,
    }),
  ]);

  const records: ClassSessionRecordItemDto[] = session.records.map((row) => {
    const streak = streaks.get(row.studentId) ?? {
      currentStreak: 0,
      maxStreak: 0,
      hasWarning: false,
    };
    return {
      id: row.id,
      studentId: row.studentId,
      studentName: row.student.fullName,
      studentPhone: row.student.phone,
      schoolGrade: row.student.schoolGrade,
      status: row.status,
      note: row.note,
      markedAt: row.markedAt,
      updatedAt: row.updatedAt,
      consecutiveUnexcusedAbsences: streak.currentStreak,
      hasConsecutiveAbsenceWarning: streak.hasWarning,
    };
  });

  return {
    id: session.id,
    tenantId: session.tenantId,
    classGroupId: session.classGroupId,
    classGroupName: session.classGroup.name,
    courseId: session.classGroup.courseId,
    courseTitle: session.classGroup.course.title,
    scheduleText: session.classGroup.scheduleText,
    sessionDate: formatDbDateToVnString(session.sessionDate),
    lesson: session.lesson
      ? {
          id: session.lesson.id,
          title: session.lesson.title,
          chapterTitle: session.lesson.chapter.title,
        }
      : null,
    note: session.note,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    counts: summarizeMonthlyAttendance(records),
    records,
    availableLessons,
  };
}

/**
 * Open a new ClassSession for `(classGroupId, sessionDate)` or reopen an existing one
 * idempotently inside a transaction.
 * - Creates `PRESENT` AttendanceRecords for all `ACTIVE` students in the class.
 * - When reopening, preserves all existing edited statuses and adds `PRESENT` only
 *   for newly approved `ACTIVE` students who don't yet have a record in that session.
 */
export async function openOrGetClassSession(
  database: PrismaClient,
  input: {
    tenantId: string;
    teacherId: string;
    classGroupId: string;
    sessionDate?: string;
    lessonId?: string | null;
    note?: string | null;
    now?: Date;
  }
): Promise<ClassSessionDetailDto> {
  const tenantId = requireTenantId(input.tenantId);
  const classGroupId = requireEntityId(
    input.classGroupId,
    "Không tìm thấy lớp học trong không gian của bạn."
  );
  const dateStr = input.sessionDate?.trim() || getTodayVnDateString(input.now);
  const dbDate = parseVnDateStringToDbDate(dateStr);
  const sessionNote =
    input.note !== undefined
      ? normalizeOptionalNote(input.note, MAX_SESSION_NOTE_LENGTH, "Ghi chú buổi học")
      : undefined;

  const lockKey = `attendance-session:${tenantId}:${classGroupId}:${dateStr}`;

  const sessionId = await database.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey})::bigint)`;

    const classGroup = await tx.classGroup.findFirst({
      where: { id: classGroupId, tenantId },
      select: { id: true, tenantId: true, courseId: true },
    });

    if (!classGroup) {
      throw new AttendanceNotFoundError(
        "Không tìm thấy lớp học trong không gian của bạn."
      );
    }

    let validatedLessonId: string | null | undefined;
    if (input.lessonId !== undefined) {
      if (input.lessonId === null || input.lessonId.trim() === "") {
        validatedLessonId = null;
      } else {
        const lesson = await verifyLessonInTenantAndCourse(tx, {
          tenantId,
          courseId: classGroup.courseId,
          lessonId: input.lessonId,
        });
        validatedLessonId = lesson.id;
      }
    }

    let session = await tx.classSession.findFirst({
      where: {
        tenantId,
        classGroupId: classGroup.id,
        sessionDate: dbDate,
      },
      select: { id: true, tenantId: true },
    });

    if (!session) {
      session = await tx.classSession.create({
        data: {
          tenantId,
          classGroupId: classGroup.id,
          sessionDate: dbDate,
          lessonId: validatedLessonId ?? null,
          note: sessionNote ?? null,
          createdById: input.teacherId,
        },
        select: { id: true, tenantId: true },
      });
    } else if (
      validatedLessonId !== undefined ||
      sessionNote !== undefined
    ) {
      await tx.classSession.updateMany({
        where: { id: session.id, tenantId },
        data: {
          ...(validatedLessonId !== undefined
            ? { lessonId: validatedLessonId }
            : {}),
          ...(sessionNote !== undefined ? { note: sessionNote } : {}),
        },
      });
    }

    // Fetch all ACTIVE students enrolled in this exact classGroup & tenant
    const activeEnrollments = await tx.enrollment.findMany({
      where: {
        classGroupId: classGroup.id,
        status: EnrollmentStatus.ACTIVE,
        classGroup: { tenantId },
        user: {
          tenantId,
          role: UserRole.STUDENT,
          isActive: true,
        },
      },
      select: { userId: true },
    });

    if (activeEnrollments.length > 0) {
      await tx.attendanceRecord.createMany({
        data: activeEnrollments.map((enrollment) => ({
          tenantId: session.tenantId,
          sessionId: session.id,
          studentId: enrollment.userId,
          status: AttendanceStatus.PRESENT,
          markedById: input.teacherId,
        })),
        skipDuplicates: true,
      });
    }

    return session.id;
  });

  return buildSessionDetailDto(database, { tenantId, sessionId });
}

/**
 * List sessions of a ClassGroup (optionally filtered by `month: YYYY-MM`) in `tenantId`.
 */
export async function listClassSessions(
  database: PrismaClient,
  input: {
    tenantId: string;
    classGroupId: string;
    month?: string;
  }
): Promise<ClassSessionSummaryItemDto[]> {
  const tenantId = requireTenantId(input.tenantId);
  const classGroupId = requireEntityId(
    input.classGroupId,
    "Không tìm thấy lớp học trong không gian của bạn."
  );

  const classGroup = await database.classGroup.findFirst({
    where: { id: classGroupId, tenantId },
    select: { id: true },
  });
  if (!classGroup) {
    throw new AttendanceNotFoundError(
      "Không tìm thấy lớp học trong không gian của bạn."
    );
  }

  let dateFilter: Prisma.DateTimeFilter | undefined;
  if (input.month?.trim()) {
    const { startDate, endDate } = getMonthDateBounds(input.month);
    dateFilter = { gte: startDate, lt: endDate };
  }

  const sessions = await database.classSession.findMany({
    where: {
      tenantId,
      classGroupId: classGroup.id,
      ...(dateFilter ? { sessionDate: dateFilter } : {}),
    },
    orderBy: [{ sessionDate: "desc" }, { createdAt: "desc" }],
    select: {
      id: true,
      classGroupId: true,
      sessionDate: true,
      note: true,
      createdAt: true,
      lesson: {
        select: { id: true, title: true },
      },
      records: {
        where: { tenantId },
        select: { status: true },
      },
    },
  });

  return sessions.map((session) => ({
    id: session.id,
    classGroupId: session.classGroupId,
    sessionDate: formatDbDateToVnString(session.sessionDate),
    note: session.note,
    lesson: session.lesson,
    counts: summarizeMonthlyAttendance(session.records),
    createdAt: session.createdAt,
  }));
}

/**
 * Fetch detailed roll-call state for a single ClassSession owned by `tenantId`.
 */
export async function getClassSessionDetail(
  database: PrismaClient,
  input: { tenantId: string; sessionId: string }
): Promise<ClassSessionDetailDto> {
  const tenantId = requireTenantId(input.tenantId);
  const sessionId = requireEntityId(
    input.sessionId,
    "Không tìm thấy buổi điểm danh trong không gian của bạn."
  );

  return buildSessionDetailDto(database, { tenantId, sessionId });
}

/**
 * Atomically update one or multiple attendance records in a session.
 * Enforces:
 * - Session belongs to `tenantId`.
 * - Every `studentId` is an ACTIVE `STUDENT` enrolled in `session.classGroupId` within `tenantId`.
 * - Record `tenantId` strictly equals `session.tenantId`.
 * - Note length <= 200 chars.
 */
export async function updateAttendanceRecords(
  database: PrismaClient,
  input: {
    tenantId: string;
    teacherId: string;
    sessionId: string;
    updates: ReadonlyArray<{
      studentId: string;
      status: AttendanceStatus;
      note?: string | null;
    }>;
    now?: Date;
  }
): Promise<ClassSessionDetailDto> {
  const tenantId = requireTenantId(input.tenantId);
  const sessionId = requireEntityId(
    input.sessionId,
    "Không tìm thấy buổi điểm danh trong không gian của bạn."
  );
  const now = input.now ?? new Date();

  if (!Array.isArray(input.updates) || input.updates.length === 0) {
    throw new AttendanceValidationError(
      "Danh sách cập nhật điểm danh không được để trống.",
      "EMPTY_ATTENDANCE_UPDATES"
    );
  }

  if (input.updates.length > MAX_BATCH_UPDATE_RECORDS) {
    throw new AttendanceValidationError(
      `Chỉ có thể cập nhật tối đa ${MAX_BATCH_UPDATE_RECORDS} học sinh trong một lần.`,
      "TOO_MANY_UPDATES"
    );
  }

  // Deduplicate by studentId (last entry wins) while validating status & note
  const deduped = new Map<
    string,
    { studentId: string; status: AttendanceStatus; note: string | null | undefined }
  >();

  for (const item of input.updates) {
    const studentId =
      typeof item.studentId === "string" ? item.studentId.trim() : "";
    if (!studentId) {
      throw new AttendanceValidationError(
        "Thiếu mã học sinh khi cập nhật điểm danh.",
        "INVALID_STUDENT_ID"
      );
    }
    if (!Object.values(AttendanceStatus).includes(item.status)) {
      throw new AttendanceValidationError(
        "Trạng thái điểm danh không hợp lệ.",
        "INVALID_ATTENDANCE_STATUS"
      );
    }
    const normalizedNote =
      item.note !== undefined
        ? normalizeOptionalNote(
            item.note,
            MAX_ATTENDANCE_NOTE_LENGTH,
            "Ghi chú điểm danh"
          )
        : undefined;

    deduped.set(studentId, {
      studentId,
      status: item.status,
      note: normalizedNote,
    });
  }

  const targetStudentIds = Array.from(deduped.keys());

  await database.$transaction(async (tx) => {
    const session = await tx.classSession.findFirst({
      where: { id: sessionId, tenantId },
      select: {
        id: true,
        tenantId: true,
        classGroupId: true,
      },
    });

    if (!session || session.tenantId !== tenantId) {
      throw new AttendanceNotFoundError(
        "Không tìm thấy buổi điểm danh trong không gian của bạn."
      );
    }

    // Verify EVERY studentId is an ACTIVE STUDENT in this exact classGroup & tenant
    const validEnrollments = await tx.enrollment.findMany({
      where: {
        classGroupId: session.classGroupId,
        userId: { in: targetStudentIds },
        status: EnrollmentStatus.ACTIVE,
        classGroup: { tenantId: session.tenantId },
        user: {
          tenantId: session.tenantId,
          role: UserRole.STUDENT,
          isActive: true,
        },
      },
      select: { userId: true },
    });

    const validStudentIdSet = new Set(validEnrollments.map((e) => e.userId));
    for (const studentId of targetStudentIds) {
      if (!validStudentIdSet.has(studentId)) {
        throw new AttendanceValidationError(
          "Không thể điểm danh học sinh không thuộc danh sách đang học (ACTIVE) của lớp này.",
          "STUDENT_NOT_ACTIVE_IN_CLASS"
        );
      }
    }

    // Verify existing records (if any) belong to session.tenantId
    const existingRecords = await tx.attendanceRecord.findMany({
      where: {
        sessionId: session.id,
        studentId: { in: targetStudentIds },
      },
      select: { id: true, tenantId: true, studentId: true },
    });

    const existingByStudent = new Map(
      existingRecords.map((r) => [r.studentId, r])
    );

    for (const existing of existingRecords) {
      if (existing.tenantId !== session.tenantId) {
        throw new AttendanceAccessError(
          "Bản ghi điểm danh không khớp không gian giáo viên của buổi học."
        );
      }
    }

    for (const update of deduped.values()) {
      const existing = existingByStudent.get(update.studentId);
      if (existing) {
        await tx.attendanceRecord.updateMany({
          where: {
            id: existing.id,
            sessionId: session.id,
            tenantId: session.tenantId,
            studentId: update.studentId,
          },
          data: {
            status: update.status,
            ...(update.note !== undefined ? { note: update.note } : {}),
            markedById: input.teacherId,
            markedAt: now,
          },
        });
      } else {
        await tx.attendanceRecord.create({
          data: {
            tenantId: session.tenantId,
            sessionId: session.id,
            studentId: update.studentId,
            status: update.status,
            note: update.note ?? null,
            markedById: input.teacherId,
            markedAt: now,
          },
        });
      }
    }
  });

  return buildSessionDetailDto(database, { tenantId, sessionId });
}

/**
 * Update a ClassSession's attached makeup `lessonId` (must belong to same tenant & Course)
 * and/or session `note`.
 */
export async function updateClassSessionMeta(
  database: PrismaClient,
  input: {
    tenantId: string;
    sessionId: string;
    lessonId?: string | null;
    note?: string | null;
  }
): Promise<ClassSessionDetailDto> {
  const tenantId = requireTenantId(input.tenantId);
  const sessionId = requireEntityId(
    input.sessionId,
    "Không tìm thấy buổi điểm danh trong không gian của bạn."
  );

  const normalizedNote =
    input.note !== undefined
      ? normalizeOptionalNote(input.note, MAX_SESSION_NOTE_LENGTH, "Ghi chú buổi học")
      : undefined;

  await database.$transaction(async (tx) => {
    const session = await tx.classSession.findFirst({
      where: { id: sessionId, tenantId },
      select: {
        id: true,
        classGroup: { select: { courseId: true } },
      },
    });

    if (!session) {
      throw new AttendanceNotFoundError(
        "Không tìm thấy buổi điểm danh trong không gian của bạn."
      );
    }

    let validatedLessonId: string | null | undefined;
    if (input.lessonId !== undefined) {
      if (input.lessonId === null || input.lessonId.trim() === "") {
        validatedLessonId = null;
      } else {
        const lesson = await verifyLessonInTenantAndCourse(tx, {
          tenantId,
          courseId: session.classGroup.courseId,
          lessonId: input.lessonId,
        });
        validatedLessonId = lesson.id;
      }
    }

    if (validatedLessonId === undefined && normalizedNote === undefined) {
      return;
    }

    await tx.classSession.updateMany({
      where: { id: session.id, tenantId },
      data: {
        ...(validatedLessonId !== undefined
          ? { lessonId: validatedLessonId }
          : {}),
        ...(normalizedNote !== undefined ? { note: normalizedNote } : {}),
      },
    });
  });

  return buildSessionDetailDto(database, { tenantId, sessionId });
}

/**
 * Read-only monthly attendance summary for a ClassGroup (for monthly tuition
 * reconciliation & consecutive absence warnings).
 */
export async function getClassMonthlyAttendanceSummary(
  database: PrismaClient,
  input: {
    tenantId: string;
    classGroupId: string;
    month?: string;
    now?: Date;
  }
): Promise<ClassMonthlyAttendanceSummaryDto> {
  const tenantId = requireTenantId(input.tenantId);
  const classGroupId = requireEntityId(
    input.classGroupId,
    "Không tìm thấy lớp học trong không gian của bạn."
  );
  const monthStr = input.month?.trim() || getCurrentVnMonthString(input.now);
  const { month, startDate, endDate } = getMonthDateBounds(monthStr);

  const classGroup = await database.classGroup.findFirst({
    where: { id: classGroupId, tenantId },
    select: {
      id: true,
      name: true,
      courseId: true,
      scheduleText: true,
      course: { select: { title: true } },
    },
  });

  if (!classGroup) {
    throw new AttendanceNotFoundError(
      "Không tìm thấy lớp học trong không gian của bạn."
    );
  }

  const [activeEnrollments, monthSessions] = await Promise.all([
    database.enrollment.findMany({
      where: {
        classGroupId: classGroup.id,
        status: EnrollmentStatus.ACTIVE,
        classGroup: { tenantId },
        user: { tenantId, role: UserRole.STUDENT, isActive: true },
      },
      orderBy: [{ user: { fullName: "asc" } }],
      select: {
        user: {
          select: {
            id: true,
            fullName: true,
            phone: true,
            schoolGrade: true,
          },
        },
      },
    }),
    database.classSession.findMany({
      where: {
        tenantId,
        classGroupId: classGroup.id,
        sessionDate: { gte: startDate, lt: endDate },
      },
      orderBy: [{ sessionDate: "asc" }],
      select: {
        id: true,
        records: {
          where: { tenantId },
          select: {
            studentId: true,
            status: true,
            student: {
              select: {
                id: true,
                fullName: true,
                phone: true,
                schoolGrade: true,
              },
            },
          },
        },
      },
    }),
  ]);

  // Union of active students + any student who has a record in this month
  const studentMap = new Map<
    string,
    { id: string; fullName: string; phone: string | null; schoolGrade: string | null }
  >();
  for (const enrollment of activeEnrollments) {
    studentMap.set(enrollment.user.id, enrollment.user);
  }

  const monthRecordsByStudent = new Map<
    string,
    Array<{ status: AttendanceStatus }>
  >();

  for (const session of monthSessions) {
    for (const rec of session.records) {
      if (!studentMap.has(rec.studentId)) {
        studentMap.set(rec.studentId, rec.student);
      }
      const list = monthRecordsByStudent.get(rec.studentId) ?? [];
      list.push({ status: rec.status });
      monthRecordsByStudent.set(rec.studentId, list);
    }
  }

  const allStudentIds = Array.from(studentMap.keys());
  const streaks = await computeClassStudentStreaks(database, {
    tenantId,
    classGroupId: classGroup.id,
    studentIds: allStudentIds,
  });

  const students: StudentMonthlySummaryRowDto[] = Array.from(studentMap.values())
    .sort((a, b) => a.fullName.localeCompare(b.fullName, "vi"))
    .map((student) => {
      const counts = summarizeMonthlyAttendance(
        monthRecordsByStudent.get(student.id) ?? []
      );
      const streak = streaks.get(student.id) ?? {
        currentStreak: 0,
        maxStreak: 0,
        hasWarning: false,
      };
      return {
        student,
        ...counts,
        currentUnexcusedStreak: streak.currentStreak,
        maxUnexcusedStreak: streak.maxStreak,
        hasConsecutiveAbsenceWarning: streak.hasWarning,
      };
    });

  return {
    classGroup: {
      id: classGroup.id,
      name: classGroup.name,
      courseId: classGroup.courseId,
      courseTitle: classGroup.course.title,
      scheduleText: classGroup.scheduleText,
    },
    month,
    totalSessionsInMonth: monthSessions.length,
    students,
  };
}

/**
 * Student-facing attendance history scoped strictly to `(tenantId, userId)`.
 * Includes weekly `scheduleText` for enrolled classes and makeup lesson links
 * ONLY for `ABSENT`/`EXCUSED` records whose attached lesson is published & unlocked
 * (reusing `/student/classes/[classGroupId]?lessonId=[lessonId]` access guards).
 */
export async function getStudentAttendanceHistory(
  database: PrismaClient,
  input: {
    tenantId: string;
    userId: string;
    month?: string;
    now?: Date;
  }
): Promise<StudentAttendanceHistoryDto> {
  const tenantId = requireTenantId(input.tenantId);
  const userId = typeof input.userId === "string" ? input.userId.trim() : "";
  if (!userId) {
    throw new AttendanceAccessError("Bạn không có quyền xem lịch sử điểm danh.");
  }

  const student = await database.user.findFirst({
    where: {
      id: userId,
      tenantId,
      role: UserRole.STUDENT,
      isActive: true,
    },
    select: { id: true },
  });

  if (!student) {
    throw new AttendanceAccessError(
      "Tài khoản học sinh không hợp lệ hoặc đang bị tạm khóa."
    );
  }

  const monthStr = input.month?.trim() || getCurrentVnMonthString(input.now);
  const { month, startDate, endDate } = getMonthDateBounds(monthStr);

  const [enrollments, monthRecordRows, recentMissedRows] = await Promise.all([
    database.enrollment.findMany({
      where: {
        userId: student.id,
        status: EnrollmentStatus.ACTIVE,
        classGroup: { tenantId, isActive: true },
      },
      orderBy: [{ joinedAt: "asc" }],
      select: {
        classGroupId: true,
        classGroup: {
          select: {
            id: true,
            name: true,
            scheduleText: true,
            course: { select: { id: true, title: true } },
          },
        },
      },
    }),
    database.attendanceRecord.findMany({
      where: {
        tenantId,
        studentId: student.id,
        session: {
          tenantId,
          sessionDate: { gte: startDate, lt: endDate },
        },
      },
      orderBy: [{ session: { sessionDate: "desc" } }, { markedAt: "desc" }],
      select: {
        id: true,
        sessionId: true,
        status: true,
        note: true,
        session: {
          select: {
            sessionDate: true,
            classGroupId: true,
            classGroup: {
              select: {
                id: true,
                name: true,
                isActive: true,
                course: {
                  select: { id: true, title: true, isPublished: true },
                },
              },
            },
            lesson: {
              select: {
                id: true,
                title: true,
                isPublished: true,
                chapter: {
                  select: {
                    title: true,
                    isPublished: true,
                    unlockLocked: true,
                    term: { select: { isPublished: true } },
                  },
                },
              },
            },
          },
        },
      },
    }),
    database.attendanceRecord.findMany({
      where: {
        tenantId,
        studentId: student.id,
        status: { in: [AttendanceStatus.ABSENT, AttendanceStatus.EXCUSED] },
        session: {
          tenantId,
          lessonId: { not: null },
        },
      },
      orderBy: [{ session: { sessionDate: "desc" } }],
      take: 10,
      select: {
        status: true,
        session: {
          select: {
            sessionDate: true,
            classGroupId: true,
            classGroup: {
              select: {
                id: true,
                name: true,
                isActive: true,
                course: {
                  select: { id: true, title: true, isPublished: true },
                },
              },
            },
            lesson: {
              select: {
                id: true,
                title: true,
                isPublished: true,
                chapter: {
                  select: {
                    title: true,
                    isPublished: true,
                    unlockLocked: true,
                    term: { select: { isPublished: true } },
                  },
                },
              },
            },
          },
        },
      },
    }),
  ]);

  const activeClassIdSet = new Set(enrollments.map((e) => e.classGroupId));

  function canAccessMakeupLesson(session: {
    classGroupId: string;
    classGroup: { isActive: boolean; course: { isPublished: boolean } };
    lesson: {
      id: string;
      title: string;
      isPublished: boolean;
      chapter: {
        title: string;
        isPublished: boolean;
        unlockLocked: boolean;
        term: { isPublished: boolean };
      };
    } | null;
  }): boolean {
    if (!session.lesson) return false;
    if (!activeClassIdSet.has(session.classGroupId)) return false;
    if (!session.classGroup.isActive || !session.classGroup.course.isPublished) {
      return false;
    }
    return (
      session.lesson.isPublished &&
      session.lesson.chapter.isPublished &&
      !session.lesson.chapter.unlockLocked &&
      session.lesson.chapter.term.isPublished
    );
  }

  const records: StudentAttendanceHistoryItemDto[] = monthRecordRows.map(
    (row) => {
      const isMissed =
        row.status === AttendanceStatus.ABSENT ||
        row.status === AttendanceStatus.EXCUSED;
      const showMakeup = isMissed && canAccessMakeupLesson(row.session);

      return {
        id: row.id,
        sessionId: row.sessionId,
        sessionDate: formatDbDateToVnString(row.session.sessionDate),
        classGroupId: row.session.classGroupId,
        classGroupName: row.session.classGroup.name,
        courseTitle: row.session.classGroup.course.title,
        status: row.status,
        note: row.note,
        makeupLesson:
          showMakeup && row.session.lesson
            ? {
                lessonId: row.session.lesson.id,
                lessonTitle: row.session.lesson.title,
                chapterTitle: row.session.lesson.chapter.title,
                href: `/student/classes/${row.session.classGroupId}?lessonId=${row.session.lesson.id}`,
              }
            : null,
      };
    }
  );

  const pendingMakeupLessons: StudentMakeupLessonDto[] = [];
  for (const row of recentMissedRows) {
    if (!canAccessMakeupLesson(row.session) || !row.session.lesson) {
      continue;
    }
    pendingMakeupLessons.push({
      lessonId: row.session.lesson.id,
      lessonTitle: row.session.lesson.title,
      chapterTitle: row.session.lesson.chapter.title,
      classGroupId: row.session.classGroupId,
      classGroupName: row.session.classGroup.name,
      courseTitle: row.session.classGroup.course.title,
      sessionDate: formatDbDateToVnString(row.session.sessionDate),
      status: row.status,
      href: `/student/classes/${row.session.classGroupId}?lessonId=${row.session.lesson.id}`,
    });
  }

  return {
    month,
    enrolledClasses: enrollments.map((e) => ({
      classGroupId: e.classGroup.id,
      classGroupName: e.classGroup.name,
      courseId: e.classGroup.course.id,
      courseTitle: e.classGroup.course.title,
      scheduleText: e.classGroup.scheduleText,
    })),
    summary: summarizeMonthlyAttendance(records),
    records,
    pendingMakeupLessons,
  };
}
