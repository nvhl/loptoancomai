import ExcelJS from "exceljs";
import {
  AttemptStatus,
  EnrollmentStatus,
  UserRole,
  type PrismaClient,
} from "@prisma/client";
import { getMonthDateBounds } from "@/modules/attendance/dates";
import { AttendanceValidationError } from "@/modules/attendance/domain-errors";
import { summarizeMonthlyAttendance } from "@/modules/attendance/helpers";
import type { StudentAnswersPayload } from "@/modules/exams/schema";
import {
  normalizeAnswerKeyFromDb,
  normalizeQuestionsSchemaFromDb,
} from "@/modules/exams/student-context";
import { ReportNotFoundError, ReportValidationError } from "./errors";
import {
  buildScoreHistogram,
  computeQuestionAccuracy,
  formatZaloMissingExamReminder,
  sanitizeExcelCell,
  type QuestionAccuracyStat,
  type ScoreHistogramBin,
} from "./helpers";

const TENANT_ID_PATTERN = /^[A-Za-z0-9_-]+$/;
const FINISHED_STATUSES: AttemptStatus[] = [
  AttemptStatus.GRADED,
  AttemptStatus.SUBMITTED,
  AttemptStatus.WAITING_ESSAY,
];

function requireTenantId(raw: string): string {
  const trimmed = typeof raw === "string" ? raw.trim() : "";
  if (!trimmed || !TENANT_ID_PATTERN.test(trimmed)) {
    throw new ReportValidationError("Không xác định được không gian lớp học.");
  }
  return trimmed;
}

function roundTwo(val: number): number {
  return Math.round(val * 100) / 100;
}

interface PrioritizableAttempt {
  status: AttemptStatus;
  totalScore: number | null;
  autoScore: number | null;
  submittedAt: Date | null;
  startedAt: Date;
}

function compareAttemptPriority(
  a: PrioritizableAttempt,
  b: PrioritizableAttempt
): number {
  const aGradable = a.status !== AttemptStatus.WAITING_ESSAY ? 1 : 0;
  const bGradable = b.status !== AttemptStatus.WAITING_ESSAY ? 1 : 0;
  if (aGradable !== bGradable) {
    return bGradable - aGradable;
  }
  const aScore =
    aGradable === 1
      ? (a.totalScore ?? a.autoScore ?? -Infinity)
      : (a.autoScore ?? -Infinity);
  const bScore =
    bGradable === 1
      ? (b.totalScore ?? b.autoScore ?? -Infinity)
      : (b.autoScore ?? -Infinity);
  if (aScore !== bScore) {
    return bScore - aScore;
  }
  const aTime = (a.submittedAt ?? a.startedAt).getTime();
  const bTime = (b.submittedAt ?? b.startedAt).getTime();
  return bTime - aTime;
}

export interface StudentProgressItemDto {
  attemptId: string;
  examId: string;
  examTitle: string;
  classGroupId: string | null;
  classGroupName: string | null;
  status: AttemptStatus;
  autoScore: number | null;
  essayScore: number | null;
  totalScore: number | null;
  totalMaxScore: number;
  normalizedScore10: number | null;
  teacherComment: string | null;
  autoComment: string | null;
  submittedAt: string;
}

export interface StudentProgressReportDto {
  student: {
    id: string;
    fullName: string;
    schoolGrade: string | null;
  };
  brand: {
    brandName: string;
    teacherName: string;
    primaryColor: string;
  };
  summary: {
    attemptCount: number;
    averageScore10: number | null;
    highestScore10: number | null;
    trendDelta10: number | null;
  };
  attempts: StudentProgressItemDto[];
}

/**
 * Load a student's own chronological exam progress & teacher feedback.
 * Strictly isolated by `tenantId` AND `userId`.
 */
export async function getStudentProgressReport(
  database: PrismaClient,
  input: { tenantId: string; userId: string }
): Promise<StudentProgressReportDto> {
  const tenantId = requireTenantId(input.tenantId);
  const userId = input.userId?.trim();
  if (!userId) {
    throw new ReportValidationError("Không xác định được học sinh.");
  }

  const [student, tenant, attempts] = await Promise.all([
    database.user.findFirst({
      where: { id: userId, tenantId, role: UserRole.STUDENT },
      select: { id: true, fullName: true, schoolGrade: true },
    }),
    database.tenant.findFirst({
      where: { id: tenantId },
      select: {
        name: true,
        siteSetting: {
          select: { brandName: true, teacherName: true, primaryColor: true },
        },
      },
    }),
    database.examAttempt.findMany({
      where: {
        userId,
        exam: { tenantId },
        status: { in: FINISHED_STATUSES },
      },
      orderBy: [{ submittedAt: "asc" }, { startedAt: "asc" }],
      select: {
        id: true,
        examId: true,
        classGroupId: true,
        status: true,
        autoScore: true,
        essayScore: true,
        totalScore: true,
        teacherComment: true,
        autoComment: true,
        submittedAt: true,
        startedAt: true,
        exam: { select: { title: true, totalMaxScore: true } },
        classGroup: { select: { name: true } },
      },
    }),
  ]);

  if (!student || !tenant) {
    throw new ReportNotFoundError("Không tìm thấy hồ sơ học sinh.");
  }

  const items: StudentProgressItemDto[] = attempts.map((a) => {
    const effectiveScore = a.totalScore ?? a.autoScore;
    const maxScore = a.exam.totalMaxScore > 0 ? a.exam.totalMaxScore : 10;
    const normalizedScore10 =
      effectiveScore !== null ? roundTwo((effectiveScore / maxScore) * 10) : null;
    return {
      attemptId: a.id,
      examId: a.examId,
      examTitle: a.exam.title,
      classGroupId: a.classGroupId,
      classGroupName: a.classGroup?.name ?? null,
      status: a.status,
      autoScore: a.autoScore,
      essayScore: a.essayScore,
      totalScore: a.totalScore,
      totalMaxScore: a.exam.totalMaxScore,
      normalizedScore10,
      teacherComment: a.teacherComment,
      autoComment: a.autoComment,
      submittedAt: (a.submittedAt ?? a.startedAt).toISOString(),
    };
  });

  const scored10 = items
    .map((i) => i.normalizedScore10)
    .filter((v): v is number => v !== null);
  const averageScore10 =
    scored10.length > 0
      ? roundTwo(scored10.reduce((sum, x) => sum + x, 0) / scored10.length)
      : null;
  const highestScore10 = scored10.length > 0 ? Math.max(...scored10) : null;
  const trendDelta10 =
    scored10.length >= 2
      ? roundTwo(scored10[scored10.length - 1] - scored10[0])
      : null;

  return {
    student,
    brand: {
      brandName: tenant.siteSetting?.brandName || tenant.name,
      teacherName: tenant.siteSetting?.teacherName || tenant.name,
      primaryColor: tenant.siteSetting?.primaryColor || "#1d4ed8",
    },
    summary: {
      attemptCount: items.length,
      averageScore10,
      highestScore10,
      trendDelta10,
    },
    attempts: items,
  };
}

export interface TeacherExamSubmissionRowDto {
  attemptId: string;
  studentId: string;
  studentName: string;
  studentPhone: string | null;
  schoolGrade: string | null;
  classGroupName: string | null;
  status: AttemptStatus;
  autoScore: number | null;
  essayScore: number | null;
  totalScore: number | null;
  totalMaxScore: number;
  teacherComment: string | null;
  autoComment: string | null;
  submittedAt: string;
}

export interface TeacherExamMissingStudentDto {
  studentId: string;
  fullName: string;
  phone: string | null;
  schoolGrade: string | null;
  classGroupName: string;
}

export interface TeacherExamAnalyticsDto {
  exam: {
    id: string;
    title: string;
    totalMaxScore: number;
    courseId: string | null;
  };
  brand: {
    brandName: string;
    teacherName: string;
    primaryColor: string;
  };
  classGroup: { id: string; name: string } | null;
  summary: {
    submittedCount: number;
    missingCount: number;
    averageScore: number | null;
    highestScore: number | null;
    lowestScore: number | null;
  };
  histogram: ScoreHistogramBin[];
  questionAccuracy: QuestionAccuracyStat[];
  submissions: TeacherExamSubmissionRowDto[];
  missingStudents: TeacherExamMissingStudentDto[];
  zaloReminderText: string;
}

/**
 * Per-exam teacher analytics: score histogram, per-question accuracy,
 * missing ACTIVE students list, and ready-to-copy Zalo reminder text.
 */
export async function getTeacherExamAnalytics(
  database: PrismaClient,
  input: { tenantId: string; examId: string; classGroupId?: string | null }
): Promise<TeacherExamAnalyticsDto> {
  const tenantId = requireTenantId(input.tenantId);
  const examId = input.examId?.trim();
  if (!examId) {
    throw new ReportNotFoundError("Không tìm thấy đề thi.");
  }

  const [exam, tenant] = await Promise.all([
    database.exam.findFirst({
      where: { id: examId, tenantId },
      select: {
        id: true,
        title: true,
        courseId: true,
        totalMaxScore: true,
        trueFalseScoringMode: true,
        questionsSchemaJson: true,
        answerKeyJson: true,
      },
    }),
    database.tenant.findFirst({
      where: { id: tenantId },
      select: {
        name: true,
        siteSetting: {
          select: { brandName: true, teacherName: true, primaryColor: true },
        },
      },
    }),
  ]);

  if (!exam || !tenant) {
    throw new ReportNotFoundError("Không tìm thấy đề thi trong không gian của bạn.");
  }

  let selectedClassGroup: { id: string; name: string; courseId: string } | null =
    null;
  if (input.classGroupId?.trim()) {
    const cg = await database.classGroup.findFirst({
      where: { id: input.classGroupId.trim(), tenantId },
      select: { id: true, name: true, courseId: true },
    });
    if (!cg) {
      throw new ReportNotFoundError("Không tìm thấy lớp học trong không gian của bạn.");
    }
    if (exam.courseId && cg.courseId !== exam.courseId) {
      throw new ReportValidationError(
        "Lớp học được chọn không thuộc cùng khóa học với đề thi này."
      );
    }
    selectedClassGroup = cg;
  }

  // Load target ACTIVE roster for missing-student calculation
  const targetEnrollments = selectedClassGroup
    ? await database.enrollment.findMany({
        where: {
          classGroupId: selectedClassGroup.id,
          classGroup: { tenantId },
          status: EnrollmentStatus.ACTIVE,
          user: { tenantId, isActive: true, role: UserRole.STUDENT },
        },
        orderBy: [{ user: { fullName: "asc" } }],
        select: {
          userId: true,
          user: { select: { fullName: true, phone: true, schoolGrade: true } },
          classGroup: { select: { name: true } },
        },
      })
    : exam.courseId
      ? await database.enrollment.findMany({
          where: {
            status: EnrollmentStatus.ACTIVE,
            classGroup: { tenantId, courseId: exam.courseId, isActive: true },
            user: { tenantId, isActive: true, role: UserRole.STUDENT },
          },
          orderBy: [{ user: { fullName: "asc" } }],
          select: {
            userId: true,
            user: { select: { fullName: true, phone: true, schoolGrade: true } },
            classGroup: { select: { name: true } },
          },
        })
      : [];

  const targetStudentIds = new Set(targetEnrollments.map((e) => e.userId));

  const rawAttempts = await database.examAttempt.findMany({
    where: {
      examId: exam.id,
      exam: { tenantId },
      user: { isActive: true },
      status: { in: FINISHED_STATUSES },
      ...(selectedClassGroup
        ? {
            OR: [
              { classGroupId: selectedClassGroup.id },
              { userId: { in: Array.from(targetStudentIds) } },
            ],
          }
        : {}),
    },
    orderBy: [{ totalScore: "desc" }, { submittedAt: "desc" }],
    select: {
      id: true,
      userId: true,
      status: true,
      answersJson: true,
      autoScore: true,
      essayScore: true,
      totalScore: true,
      teacherComment: true,
      autoComment: true,
      submittedAt: true,
      startedAt: true,
      user: { select: { fullName: true, phone: true, schoolGrade: true } },
      classGroup: { select: { name: true } },
    },
  });

  // Deduplicate best finished attempt per student (preferring GRADED/SUBMITTED over WAITING_ESSAY)
  const bestByStudent = new Map<string, (typeof rawAttempts)[number]>();
  for (const attempt of rawAttempts) {
    const existing = bestByStudent.get(attempt.userId);
    if (!existing || compareAttemptPriority(attempt, existing) < 0) {
      bestByStudent.set(attempt.userId, attempt);
    }
  }

  const bestAttempts = Array.from(bestByStudent.values()).sort(
    compareAttemptPriority
  );
  const submittedStudentIds = new Set(bestByStudent.keys());

  const scores = bestAttempts
    .filter((a) => a.status !== AttemptStatus.WAITING_ESSAY)
    .map((a) => a.totalScore ?? a.autoScore)
    .filter((s): s is number => s !== null && Number.isFinite(s));

  const histogram = buildScoreHistogram(scores, exam.totalMaxScore);

  const questionsSchema = normalizeQuestionsSchemaFromDb(
    exam.questionsSchemaJson
  );
  const answerKey = normalizeAnswerKeyFromDb(exam.answerKeyJson);
  const questionAccuracy = computeQuestionAccuracy({
    questionsSchema,
    answerKey,
    trueFalseScoringMode: exam.trueFalseScoringMode,
    attemptsAnswers: bestAttempts.map(
      (a) => (a.answersJson ?? {}) as StudentAnswersPayload
    ),
  });

  // Missing students (deduplicated by userId)
  const missingMap = new Map<string, TeacherExamMissingStudentDto>();
  for (const enrollment of targetEnrollments) {
    if (submittedStudentIds.has(enrollment.userId)) continue;
    if (!missingMap.has(enrollment.userId)) {
      missingMap.set(enrollment.userId, {
        studentId: enrollment.userId,
        fullName: enrollment.user.fullName,
        phone: enrollment.user.phone,
        schoolGrade: enrollment.user.schoolGrade,
        classGroupName: enrollment.classGroup.name,
      });
    }
  }
  const missingStudents = Array.from(missingMap.values());

  const zaloReminderText = formatZaloMissingExamReminder({
    examTitle: exam.title,
    classGroupName: selectedClassGroup?.name ?? null,
    missingStudents,
  });

  return {
    exam: {
      id: exam.id,
      title: exam.title,
      totalMaxScore: exam.totalMaxScore,
      courseId: exam.courseId,
    },
    brand: {
      brandName: tenant.siteSetting?.brandName || tenant.name,
      teacherName: tenant.siteSetting?.teacherName || tenant.name,
      primaryColor: tenant.siteSetting?.primaryColor || "#1d4ed8",
    },
    classGroup: selectedClassGroup,
    summary: {
      submittedCount: bestAttempts.length,
      missingCount: missingStudents.length,
      averageScore:
        scores.length > 0
          ? roundTwo(scores.reduce((s, x) => s + x, 0) / scores.length)
          : null,
      highestScore: scores.length > 0 ? Math.max(...scores) : null,
      lowestScore: scores.length > 0 ? Math.min(...scores) : null,
    },
    histogram,
    questionAccuracy,
    submissions: bestAttempts.map((a) => ({
      attemptId: a.id,
      studentId: a.userId,
      studentName: a.user.fullName,
      studentPhone: a.user.phone,
      schoolGrade: a.user.schoolGrade,
      classGroupName: a.classGroup?.name ?? null,
      status: a.status,
      autoScore: a.autoScore,
      essayScore: a.essayScore,
      totalScore: a.totalScore,
      totalMaxScore: exam.totalMaxScore,
      teacherComment: a.teacherComment,
      autoComment: a.autoComment,
      submittedAt: (a.submittedAt ?? a.startedAt).toISOString(),
    })),
    missingStudents,
    zaloReminderText,
  };
}

/**
 * Load catalog of exams, classGroups, chapters, and terms for teacher report filters.
 */
export async function getTeacherReportCatalog(
  database: PrismaClient,
  rawTenantId: string
) {
  const tenantId = requireTenantId(rawTenantId);
  const [courses, exams, classGroups, terms, chapters] = await Promise.all([
    database.course.findMany({
      where: { tenantId },
      orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
      select: {
        id: true,
        title: true,
        gradeLevel: true,
      },
    }),
    database.exam.findMany({
      where: { tenantId },
      orderBy: [{ createdAt: "desc" }],
      select: {
        id: true,
        title: true,
        courseId: true,
        totalMaxScore: true,
        isPublished: true,
        isPublicTrial: true,
      },
    }),
    database.classGroup.findMany({
      where: { tenantId, isActive: true },
      orderBy: [{ createdAt: "asc" }],
      select: {
        id: true,
        name: true,
        courseId: true,
        course: { select: { title: true } },
      },
    }),
    database.term.findMany({
      where: { course: { tenantId } },
      orderBy: [{ sortOrder: "asc" }],
      select: {
        id: true,
        courseId: true,
        title: true,
        course: { select: { title: true } },
      },
    }),
    database.chapter.findMany({
      where: { term: { course: { tenantId } } },
      orderBy: [{ sortOrder: "asc" }],
      select: {
        id: true,
        termId: true,
        title: true,
        term: {
          select: {
            courseId: true,
            title: true,
            course: { select: { title: true } },
          },
        },
      },
    }),
  ]);

  return {
    courses,
    exams,
    classGroups: classGroups.map((g) => ({
      id: g.id,
      name: g.name,
      courseId: g.courseId,
      courseTitle: g.course.title,
    })),
    terms: terms.map((t) => ({
      id: t.id,
      courseId: t.courseId,
      title: `${t.course.title} · ${t.title}`,
    })),
    chapters: chapters.map((c) => ({
      id: c.id,
      courseId: c.term.courseId,
      termId: c.termId,
      title: `${c.term.course.title} · ${c.term.title} · ${c.title}`,
    })),
  };
}

export type ExcelExportScope = "EXAM" | "CHAPTER" | "TERM";

/**
 * Generate a formatted, formula-injection-safe `.xlsx` gradebook using `exceljs`.
 * Supports EXAM / CHAPTER / TERM scopes and optional Phase 5.5 Attendance columns & sheet.
 */
export async function exportGradebookExcelBuffer(
  database: PrismaClient,
  input: {
    tenantId: string;
    scope: ExcelExportScope;
    targetId: string;
    classGroupId?: string | null;
    includeAttendance?: boolean;
    attendanceMonth?: string | null;
  }
): Promise<{ buffer: Buffer; filename: string }> {
  const tenantId = requireTenantId(input.tenantId);
  const targetId = input.targetId?.trim();
  if (!targetId) {
    throw new ReportValidationError("Vui lòng chọn mục tiêu cần xuất bảng điểm.");
  }

  let selectedClassGroup: { id: string; name: string; courseId: string } | null =
    null;
  if (input.classGroupId?.trim()) {
    const cg = await database.classGroup.findFirst({
      where: { id: input.classGroupId.trim(), tenantId },
      select: { id: true, name: true, courseId: true },
    });
    if (!cg) {
      throw new ReportNotFoundError("Không tìm thấy lớp học.");
    }
    selectedClassGroup = cg;
  }

  // Resolve target exams & title
  let scopeTitle = "Bang-diem";
  let targetExams: Array<{ id: string; title: string; totalMaxScore: number }> =
    [];
  let inferredCourseId: string | null = selectedClassGroup?.courseId ?? null;

  if (input.scope === "EXAM") {
    const exam = await database.exam.findFirst({
      where: { id: targetId, tenantId },
      select: { id: true, title: true, totalMaxScore: true, courseId: true },
    });
    if (!exam) {
      throw new ReportNotFoundError("Không tìm thấy đề thi.");
    }
    if (selectedClassGroup && exam.courseId && selectedClassGroup.courseId !== exam.courseId) {
      throw new ReportValidationError(
        "Lớp học được chọn không thuộc cùng khóa học với đề thi này."
      );
    }
    scopeTitle = `De_${exam.title}`;
    targetExams = [exam];
    inferredCourseId = inferredCourseId ?? exam.courseId;
  } else if (input.scope === "CHAPTER") {
    const chapter = await database.chapter.findFirst({
      where: { id: targetId, term: { course: { tenantId } } },
      select: {
        id: true,
        title: true,
        term: { select: { courseId: true } },
        lessons: {
          orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
          select: {
            exams: {
              where: { tenantId, isPublished: true, isPublicTrial: false },
              orderBy: [{ createdAt: "asc" }],
              select: { id: true, title: true, totalMaxScore: true },
            },
          },
        },
      },
    });
    if (!chapter) {
      throw new ReportNotFoundError("Không tìm thấy chương học.");
    }
    if (selectedClassGroup && selectedClassGroup.courseId !== chapter.term.courseId) {
      throw new ReportValidationError(
        "Lớp học được chọn không thuộc cùng khóa học với chương học này."
      );
    }
    scopeTitle = `Chuong_${chapter.title}`;
    targetExams = chapter.lessons.flatMap((l) => l.exams);
    inferredCourseId = inferredCourseId ?? chapter.term.courseId;
  } else if (input.scope === "TERM") {
    const term = await database.term.findFirst({
      where: { id: targetId, course: { tenantId } },
      select: {
        id: true,
        title: true,
        courseId: true,
        chapters: {
          orderBy: [{ sortOrder: "asc" }],
          select: {
            lessons: {
              orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
              select: {
                exams: {
                  where: { tenantId, isPublished: true, isPublicTrial: false },
                  orderBy: [{ createdAt: "asc" }],
                  select: { id: true, title: true, totalMaxScore: true },
                },
              },
            },
          },
        },
      },
    });
    if (!term) {
      throw new ReportNotFoundError("Không tìm thấy học kỳ.");
    }
    if (selectedClassGroup && selectedClassGroup.courseId !== term.courseId) {
      throw new ReportValidationError(
        "Lớp học được chọn không thuộc cùng khóa học với học kỳ này."
      );
    }
    scopeTitle = `HocKy_${term.title}`;
    targetExams = term.chapters.flatMap((c) =>
      c.lessons.flatMap((l) => l.exams)
    );
    inferredCourseId = inferredCourseId ?? term.courseId;
  } else {
    throw new ReportValidationError("Phạm vi xuất bảng điểm không hợp lệ.");
  }

  const examIds = targetExams.map((e) => e.id);

  // Load students (ACTIVE enrolled in selectedClassGroup or inferredCourseId, plus anyone with attempts)
  const [enrollments, attempts] = await Promise.all([
    selectedClassGroup
      ? database.enrollment.findMany({
          where: {
            classGroupId: selectedClassGroup.id,
            classGroup: { tenantId },
            status: EnrollmentStatus.ACTIVE,
            user: { tenantId, role: UserRole.STUDENT, isActive: true },
          },
          orderBy: [{ user: { fullName: "asc" } }],
          select: {
            userId: true,
            user: { select: { fullName: true, phone: true, schoolGrade: true } },
            classGroup: { select: { name: true } },
          },
        })
      : inferredCourseId
        ? database.enrollment.findMany({
            where: {
              status: EnrollmentStatus.ACTIVE,
              classGroup: { tenantId, courseId: inferredCourseId, isActive: true },
              user: { tenantId, role: UserRole.STUDENT, isActive: true },
            },
            orderBy: [{ user: { fullName: "asc" } }],
            select: {
              userId: true,
              user: { select: { fullName: true, phone: true, schoolGrade: true } },
              classGroup: { select: { name: true } },
            },
          })
        : Promise.resolve([]),
    examIds.length > 0
      ? database.examAttempt.findMany({
          where: {
            examId: { in: examIds },
            exam: { tenantId },
            user: { isActive: true },
            status: { in: FINISHED_STATUSES },
            ...(selectedClassGroup
              ? {
                  OR: [
                    { classGroupId: selectedClassGroup.id },
                    { classGroupId: null },
                  ],
                }
              : {}),
          },
          orderBy: [{ totalScore: "desc" }, { submittedAt: "desc" }],
          select: {
            examId: true,
            userId: true,
            status: true,
            autoScore: true,
            essayScore: true,
            totalScore: true,
            teacherComment: true,
            autoComment: true,
            submittedAt: true,
            startedAt: true,
            user: { select: { fullName: true, phone: true, schoolGrade: true } },
            classGroup: { select: { name: true } },
          },
        })
      : Promise.resolve([]),
  ]);

  // Build unified student map
  const studentMap = new Map<
    string,
    {
      id: string;
      fullName: string;
      phone: string | null;
      schoolGrade: string | null;
      classGroupName: string;
    }
  >();

  for (const enr of enrollments) {
    if (!studentMap.has(enr.userId)) {
      studentMap.set(enr.userId, {
        id: enr.userId,
        fullName: enr.user.fullName,
        phone: enr.user.phone,
        schoolGrade: enr.user.schoolGrade,
        classGroupName: enr.classGroup.name,
      });
    }
  }
  if (!selectedClassGroup) {
    for (const att of attempts) {
      if (!studentMap.has(att.userId)) {
        studentMap.set(att.userId, {
          id: att.userId,
          fullName: att.user.fullName,
          phone: att.user.phone,
          schoolGrade: att.user.schoolGrade,
          classGroupName: att.classGroup?.name ?? "",
        });
      }
    }
  }

  const bestAttemptByStudentExam = new Map<
    string,
    (typeof attempts)[number]
  >();
  for (const att of attempts) {
    const key = `${att.userId}:${att.examId}`;
    const existing = bestAttemptByStudentExam.get(key);
    if (!existing || compareAttemptPriority(att, existing) < 0) {
      bestAttemptByStudentExam.set(key, att);
    }
  }

  // Optional Phase 5.5 Attendance summary per student
  const attendanceByStudent = new Map<
    string,
    ReturnType<typeof summarizeMonthlyAttendance>
  >();
  if (input.includeAttendance) {
    let monthBounds: ReturnType<typeof getMonthDateBounds> | null = null;
    if (input.attendanceMonth?.trim()) {
      try {
        monthBounds = getMonthDateBounds(input.attendanceMonth.trim());
      } catch (error) {
        if (error instanceof AttendanceValidationError) {
          throw new ReportValidationError(
            error.message,
            error.code ?? "INVALID_ATTENDANCE_MONTH"
          );
        }
        throw error;
      }
    }

    const studentIds = Array.from(studentMap.keys());
    const sessionFilter =
      selectedClassGroup || inferredCourseId || monthBounds
        ? {
            ...(selectedClassGroup
              ? { classGroupId: selectedClassGroup.id }
              : inferredCourseId
                ? { classGroup: { tenantId, courseId: inferredCourseId } }
                : {}),
            ...(monthBounds
              ? {
                  sessionDate: {
                    gte: monthBounds.startDate,
                    lt: monthBounds.endDate,
                  },
                }
              : {}),
          }
        : undefined;

    const records =
      studentIds.length > 0
        ? await database.attendanceRecord.findMany({
            where: {
              tenantId,
              studentId: { in: studentIds },
              ...(sessionFilter ? { session: sessionFilter } : {}),
            },
            select: { studentId: true, status: true },
          })
        : [];

    const grouped = new Map<
      string,
      Array<{ status: (typeof records)[number]["status"] }>
    >();
    for (const rec of records) {
      const list = grouped.get(rec.studentId) ?? [];
      list.push({ status: rec.status });
      grouped.set(rec.studentId, list);
    }
    for (const [sid, statuses] of grouped.entries()) {
      attendanceByStudent.set(sid, summarizeMonthlyAttendance(statuses));
    }
  }

  const workbook = new ExcelJS.Workbook();
  workbook.creator = "WebDayHoc";
  workbook.created = new Date();

  const sheet = workbook.addWorksheet("Bảng điểm");
  const headerColumns: Array<{ header: string; key: string; width: number }> = [
    { header: "STT", key: "stt", width: 6 },
    { header: "Họ và tên", key: "fullName", width: 26 },
    { header: "SĐT", key: "phone", width: 15 },
    { header: "Lớp", key: "classGroupName", width: 18 },
    ...targetExams.map((ex, idx) => ({
      header: sanitizeExcelCell(`${ex.title} (/${ex.totalMaxScore})`),
      key: `exam_${idx}`,
      width: 18,
    })),
    { header: "Điểm TB", key: "avgScore", width: 12 },
  ];

  if (input.scope === "EXAM") {
    headerColumns.push({ header: "Nhận xét giáo viên", key: "comment", width: 32 });
  }

  if (input.includeAttendance) {
    headerColumns.push(
      { header: "Buổi đi học (P+M+B)", key: "attendedCount", width: 20 },
      { header: "Vắng KP", key: "absentCount", width: 12 },
      { header: "Vắng CP", key: "excusedCount", width: 12 },
      { header: "Tổng buổi", key: "totalSessions", width: 12 }
    );
  }

  sheet.columns = headerColumns;
  const headerRow = sheet.getRow(1);
  headerRow.font = { bold: true };

  const students = Array.from(studentMap.values());
  students.forEach((student, idx) => {
    const rowData: Record<string, string | number> = {
      stt: idx + 1,
      fullName: sanitizeExcelCell(student.fullName),
      phone: sanitizeExcelCell(student.phone ?? ""),
      classGroupName: sanitizeExcelCell(student.classGroupName),
    };

    const studentScores: number[] = [];
    let singleExamComment = "";
    targetExams.forEach((ex, examIdx) => {
      const entry = bestAttemptByStudentExam.get(`${student.id}:${ex.id}`);
      if (!entry) {
        rowData[`exam_${examIdx}`] = "Chưa làm";
        return;
      }
      const comment = entry.teacherComment || entry.autoComment;
      if (entry.status === AttemptStatus.WAITING_ESSAY) {
        rowData[`exam_${examIdx}`] =
          entry.autoScore !== null
            ? `${roundTwo(entry.autoScore)} (Chờ chấm TL)`
            : "Chờ chấm TL";
        if (input.scope === "EXAM" && comment) {
          singleExamComment = comment;
        }
        return;
      }
      const finalScore = entry.totalScore ?? entry.autoScore;
      if (finalScore !== null) {
        rowData[`exam_${examIdx}`] = roundTwo(finalScore);
        studentScores.push(finalScore);
        if (input.scope === "EXAM" && comment) {
          singleExamComment = comment;
        }
      } else {
        rowData[`exam_${examIdx}`] = "Chưa làm";
      }
    });

    rowData.avgScore =
      studentScores.length > 0
        ? roundTwo(
            studentScores.reduce((s, x) => s + x, 0) / studentScores.length
          )
        : "";

    if (input.scope === "EXAM") {
      rowData.comment = sanitizeExcelCell(singleExamComment);
    }

    if (input.includeAttendance) {
      const att = attendanceByStudent.get(student.id);
      rowData.attendedCount = att?.attendedCount ?? 0;
      rowData.absentCount = att?.absentCount ?? 0;
      rowData.excusedCount = att?.excusedCount ?? 0;
      rowData.totalSessions = att?.totalSessions ?? 0;
    }

    sheet.addRow(rowData);
  });

  if (input.includeAttendance) {
    const attSheet = workbook.addWorksheet("Chuyên cần");
    attSheet.columns = [
      { header: "STT", key: "stt", width: 6 },
      { header: "Họ và tên", key: "fullName", width: 26 },
      { header: "Lớp", key: "classGroupName", width: 18 },
      { header: "Có mặt", key: "presentCount", width: 12 },
      { header: "Đi muộn", key: "lateCount", width: 12 },
      { header: "Học bù", key: "makeupCount", width: 12 },
      { header: "Số buổi đi học", key: "attendedCount", width: 16 },
      { header: "Vắng không phép", key: "absentCount", width: 16 },
      { header: "Vắng có phép", key: "excusedCount", width: 15 },
      { header: "Tổng buổi", key: "totalSessions", width: 12 },
    ];
    attSheet.getRow(1).font = { bold: true };

    students.forEach((student, idx) => {
      const att = attendanceByStudent.get(student.id);
      attSheet.addRow({
        stt: idx + 1,
        fullName: sanitizeExcelCell(student.fullName),
        classGroupName: sanitizeExcelCell(student.classGroupName),
        presentCount: att?.presentCount ?? 0,
        lateCount: att?.lateCount ?? 0,
        makeupCount: att?.makeupCount ?? 0,
        attendedCount: att?.attendedCount ?? 0,
        absentCount: att?.absentCount ?? 0,
        excusedCount: att?.excusedCount ?? 0,
        totalSessions: att?.totalSessions ?? 0,
      });
    });
  }

  const arrayBuffer = await workbook.xlsx.writeBuffer();
  const safeFilenameBase = scopeTitle
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);

  return {
    buffer: Buffer.from(arrayBuffer),
    filename: `${safeFilenameBase || "bang-diem"}.xlsx`,
  };
}
