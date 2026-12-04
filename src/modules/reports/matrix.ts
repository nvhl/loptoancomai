import ExcelJS from "exceljs";
import {
  EnrollmentStatus,
  Prisma,
  type PrismaClient,
} from "@prisma/client";
import { createPresignedDownloadUrlForTenant } from "@/modules/storage/r2";
import { ReportNotFoundError, ReportValidationError } from "./errors";
import { sanitizeExcelCell } from "./helpers";
import {
  buildBrandMonogram,
  extractShortExamLabel,
  formatMatrixScoreVi,
  formatShortDayMonthVn,
  formatUpdatedAtVn,
  formatZeroAttemptZaloReminder,
  getScoreHeatmapTier,
  type MatrixScoreTier,
} from "./matrix-helpers";

const TENANT_ID_PATTERN = /^[A-Za-z0-9_-]+$/;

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

function toExcelArgb(hexColor: string | null | undefined): string {
  const clean = typeof hexColor === "string" ? hexColor.trim().replace(/^#/, "") : "";
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    return `FF${clean.toUpperCase()}`;
  }
  return "FF1D4ED8";
}

async function safeSignBrandingLogoUrl(
  tenantId: string,
  logoKey: string | null | undefined
): Promise<string | null> {
  if (!logoKey || !logoKey.startsWith(`tenants/${tenantId}/branding/`)) {
    return null;
  }
  try {
    return await createPresignedDownloadUrlForTenant(tenantId, logoKey, 7200);
  } catch {
    return null;
  }
}

export interface MatrixExamColumnDto {
  id: string;
  title: string;
  shortLabel: string;
  totalMaxScore: number;
  isPublished: boolean;
  lessonTitle: string | null;
  chapterTitle: string | null;
}

export interface MatrixCellDto {
  examId: string;
  attemptCount: number;
  bestScore: number | null;
  bestNormalized10: number | null;
  tier: MatrixScoreTier;
  hasWaitingEssay: boolean;
  latestSubmittedAt: string | null;
}

export interface MatrixStudentRowDto {
  stt: number;
  studentId: string;
  fullName: string;
  phone: string | null;
  schoolGrade: string | null;
  classGroupName: string;
  hasAnyAttempt: boolean;
  completedExamCount: number;
  totalAttemptCount: number;
  averageScore10: number | null;
  latestSubmittedAt: string | null;
  cells: Record<string, MatrixCellDto>;
}

export interface MatrixClassGroupDto {
  id: string;
  name: string;
  scheduleText: string | null;
  studentCount: number;
  isUnmatchedGroup: boolean;
  rows: MatrixStudentRowDto[];
}

export interface ExamProgressMatrixDto {
  course: {
    id: string;
    title: string;
    gradeLevel: string | null;
  };
  scopeTitle: string;
  generatedAt: string;
  brand: {
    brandName: string;
    teacherName: string;
    primaryColor: string;
    monogram: string;
    logoUrl: string | null;
    hotlinePhone: string | null;
    zaloPhone: string | null;
    addressText: string | null;
  };
  exams: MatrixExamColumnDto[];
  groups: MatrixClassGroupDto[];
  completedCountByExam: Record<string, number>;
  summary: {
    totalStudents: number;
    zeroAttemptStudentCount: number;
    totalCompletedSubmissions: number;
    totalAttemptSubmissions: number;
  };
  zaloReminderText: string;
}

export interface GetExamProgressMatrixInput {
  tenantId: string;
  courseId: string;
  termId?: string | null;
  chapterId?: string | null;
  classGroupId?: string | null;
  includeDraftExams?: boolean;
  now?: Date;
}

/**
 * Load the teacher-only GDPT Exam Progress Matrix aggregating best scores,
 * attempt counts, average score (scale 10), and zero-attempt warnings grouped by class.
 */
export async function getTeacherExamProgressMatrix(
  database: PrismaClient,
  input: GetExamProgressMatrixInput
): Promise<ExamProgressMatrixDto> {
  const tenantId = requireTenantId(input.tenantId);
  const courseId = input.courseId?.trim();
  if (!courseId) {
    throw new ReportValidationError("Vui lòng chọn khóa học để xem bảng tổng hợp.");
  }

  const termId = input.termId?.trim() || null;
  const chapterId = input.chapterId?.trim() || null;
  const classGroupId = input.classGroupId?.trim() || null;
  const includeDraftExams = Boolean(input.includeDraftExams);
  const generatedAt = (input.now ?? new Date()).toISOString();

  const [course, tenant] = await Promise.all([
    database.course.findFirst({
      where: { id: courseId, tenantId },
      select: { id: true, title: true, gradeLevel: true },
    }),
    database.tenant.findFirst({
      where: { id: tenantId },
      select: {
        name: true,
        siteSetting: {
          select: {
            brandName: true,
            teacherName: true,
            primaryColor: true,
            logoKey: true,
            hotlinePhone: true,
            zaloPhone: true,
            addressText: true,
          },
        },
      },
    }),
  ]);

  if (!course || !tenant) {
    throw new ReportNotFoundError("Không tìm thấy khóa học trong không gian của bạn.");
  }

  let scopeLabel = "Tất cả đề trong khóa";
  if (chapterId) {
    const chapter = await database.chapter.findFirst({
      where: {
        id: chapterId,
        term: { courseId, course: { tenantId } },
      },
      select: { id: true, title: true, termId: true },
    });
    if (!chapter) {
      throw new ReportNotFoundError("Không tìm thấy chương trong khóa học này.");
    }
    if (termId && chapter.termId !== termId) {
      throw new ReportValidationError("Chương được chọn không thuộc học kỳ hiện tại.");
    }
    scopeLabel = chapter.title;
  } else if (termId) {
    const term = await database.term.findFirst({
      where: { id: termId, courseId, course: { tenantId } },
      select: { id: true, title: true },
    });
    if (!term) {
      throw new ReportNotFoundError("Không tìm thấy học kỳ trong khóa học này.");
    }
    scopeLabel = term.title;
  }

  if (classGroupId) {
    const classGroupExists = await database.classGroup.findFirst({
      where: { id: classGroupId, courseId, tenantId },
      select: { id: true },
    });
    if (!classGroupExists) {
      throw new ReportNotFoundError("Không tìm thấy lớp học trong khóa này.");
    }
  }

  const setting = tenant.siteSetting;
  const brandName = setting?.brandName || tenant.name;
  const teacherName = setting?.teacherName || tenant.name;
  const primaryColor = setting?.primaryColor || "#1d4ed8";

  const [logoUrl, rawExams, classGroups] = await Promise.all([
    safeSignBrandingLogoUrl(tenantId, setting?.logoKey),
    database.exam.findMany({
      where: {
        tenantId,
        courseId,
        ...(includeDraftExams ? {} : { isPublished: true }),
        ...(chapterId
          ? { lesson: { chapterId } }
          : termId
            ? { lesson: { chapter: { termId } } }
            : {}),
      },
      orderBy: [{ createdAt: "asc" }],
      select: {
        id: true,
        title: true,
        totalMaxScore: true,
        isPublished: true,
        createdAt: true,
        lesson: {
          select: {
            title: true,
            sortOrder: true,
            chapter: {
              select: {
                title: true,
                sortOrder: true,
                term: {
                  select: {
                    sortOrder: true,
                  },
                },
              },
            },
          },
        },
      },
    }),
    database.classGroup.findMany({
      where: {
        tenantId,
        courseId,
        isActive: true,
        ...(classGroupId ? { id: classGroupId } : {}),
      },
      orderBy: [{ createdAt: "asc" }],
      select: {
        id: true,
        name: true,
        scheduleText: true,
        enrollments: {
          where: { status: EnrollmentStatus.ACTIVE, user: { isActive: true } },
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
        },
      },
    }),
  ]);

  const sortedExams = [...rawExams].sort((a, b) => {
    const termA = a.lesson?.chapter.term.sortOrder ?? 9999;
    const termB = b.lesson?.chapter.term.sortOrder ?? 9999;
    if (termA !== termB) return termA - termB;

    const chA = a.lesson?.chapter.sortOrder ?? 9999;
    const chB = b.lesson?.chapter.sortOrder ?? 9999;
    if (chA !== chB) return chA - chB;

    const lA = a.lesson?.sortOrder ?? 9999;
    const lB = b.lesson?.sortOrder ?? 9999;
    if (lA !== lB) return lA - lB;

    return a.createdAt.getTime() - b.createdAt.getTime();
  });

  const usedLabels = new Set<string>();
  const exams: MatrixExamColumnDto[] = sortedExams.map((ex, idx) => {
    let shortLabel = extractShortExamLabel(ex.title, idx);
    if (usedLabels.has(shortLabel)) {
      shortLabel = `Đ${idx + 1}`;
      let suffix = 2;
      while (usedLabels.has(shortLabel)) {
        shortLabel = `Đ${idx + 1}-${suffix}`;
        suffix += 1;
      }
    }
    usedLabels.add(shortLabel);
    return {
      id: ex.id,
      title: ex.title,
      shortLabel,
      totalMaxScore: ex.totalMaxScore,
      isPublished: ex.isPublished,
      lessonTitle: ex.lesson?.title ?? null,
      chapterTitle: ex.lesson?.chapter.title ?? null,
    };
  });

  const examIds = exams.map((e) => e.id);
  const examById = new Map(exams.map((e) => [e.id, e]));

  interface AggregatedCellState {
    attemptCount: number;
    bestGradableScore: number | null;
    bestAnyScore: number | null;
    hasGradableAttempt: boolean;
    hasWaitingEssay: boolean;
    latestAtMs: number;
  }

  const aggMap = new Map<string, AggregatedCellState>();
  const attemptUserIds = new Set<string>();

  if (examIds.length > 0) {
    const classGroupClause = classGroupId
      ? Prisma.sql`AND (att."classGroupId" IS NULL OR att."classGroupId" = ${classGroupId})`
      : Prisma.empty;

    const aggregatedRows = await database.$queryRaw<
      Array<{
        userId: string;
        examId: string;
        attemptCount: number;
        bestGradableScore: number | null;
        bestAnyScore: number | null;
        hasGradableAttempt: boolean;
        hasWaitingEssay: boolean;
        latestAt: Date | null;
      }>
    >`
      SELECT
        att."userId" AS "userId",
        att."examId" AS "examId",
        COUNT(*)::int AS "attemptCount",
        MAX(COALESCE(att."totalScore", att."autoScore")) FILTER (
          WHERE att."status" <> 'WAITING_ESSAY'::"AttemptStatus"
        ) AS "bestGradableScore",
        MAX(COALESCE(att."totalScore", att."autoScore")) AS "bestAnyScore",
        BOOL_OR(att."status" <> 'WAITING_ESSAY'::"AttemptStatus") AS "hasGradableAttempt",
        BOOL_OR(att."status" = 'WAITING_ESSAY'::"AttemptStatus") AS "hasWaitingEssay",
        MAX(COALESCE(att."submittedAt", att."startedAt")) AS "latestAt"
      FROM "ExamAttempt" att
      INNER JOIN "Exam" e
        ON e.id = att."examId"
       AND e."tenantId" = ${tenantId}
      INNER JOIN "User" u
        ON u.id = att."userId"
       AND u."isActive" = true
      WHERE att."examId" IN (${Prisma.join(examIds)})
        AND att."status" IN (
          'GRADED'::"AttemptStatus",
          'SUBMITTED'::"AttemptStatus",
          'WAITING_ESSAY'::"AttemptStatus"
        )
        ${classGroupClause}
      GROUP BY att."userId", att."examId"
    `;

    for (const row of aggregatedRows) {
      attemptUserIds.add(row.userId);
      aggMap.set(`${row.userId}:${row.examId}`, {
        attemptCount: Number(row.attemptCount),
        bestGradableScore:
          row.bestGradableScore !== null ? Number(row.bestGradableScore) : null,
        bestAnyScore:
          row.bestAnyScore !== null ? Number(row.bestAnyScore) : null,
        hasGradableAttempt: Boolean(row.hasGradableAttempt),
        hasWaitingEssay: Boolean(row.hasWaitingEssay),
        latestAtMs: row.latestAt ? new Date(row.latestAt).getTime() : 0,
      });
    }
  }

  function buildStudentRow(
    stt: number,
    student: {
      id: string;
      fullName: string;
      phone: string | null;
      schoolGrade: string | null;
    },
    groupDisplayName: string
  ): MatrixStudentRowDto {
    const cells: Record<string, MatrixCellDto> = {};
    let completedExamCount = 0;
    let totalAttemptCount = 0;
    let sumNormalized10 = 0;
    let countForAverage = 0;
    let maxSubmittedMs = 0;

    for (const ex of exams) {
      const state = aggMap.get(`${student.id}:${ex.id}`);
      if (!state || state.attemptCount === 0) {
        cells[ex.id] = {
          examId: ex.id,
          attemptCount: 0,
          bestScore: null,
          bestNormalized10: null,
          tier: "EMPTY",
          hasWaitingEssay: false,
          latestSubmittedAt: null,
        };
        continue;
      }

      completedExamCount += 1;
      totalAttemptCount += state.attemptCount;
      if (state.latestAtMs > maxSubmittedMs) {
        maxSubmittedMs = state.latestAtMs;
      }

      const waitingOnly = !state.hasGradableAttempt && state.hasWaitingEssay;
      const chosenScore = waitingOnly
        ? state.bestAnyScore
        : (state.bestGradableScore ?? state.bestAnyScore);
      const examMeta = examById.get(ex.id)!;
      const normalized10 =
        chosenScore !== null && examMeta.totalMaxScore > 0
          ? roundTwo((chosenScore / examMeta.totalMaxScore) * 10)
          : null;

      if (!waitingOnly && normalized10 !== null) {
        sumNormalized10 += normalized10;
        countForAverage += 1;
      }

      cells[ex.id] = {
        examId: ex.id,
        attemptCount: state.attemptCount,
        bestScore: chosenScore !== null ? roundTwo(chosenScore) : null,
        bestNormalized10: normalized10,
        tier: getScoreHeatmapTier(normalized10, waitingOnly),
        hasWaitingEssay: waitingOnly,
        latestSubmittedAt:
          state.latestAtMs > 0 ? new Date(state.latestAtMs).toISOString() : null,
      };
    }

    return {
      stt,
      studentId: student.id,
      fullName: student.fullName,
      phone: student.phone,
      schoolGrade: student.schoolGrade,
      classGroupName: groupDisplayName,
      hasAnyAttempt: completedExamCount > 0,
      completedExamCount,
      totalAttemptCount,
      averageScore10:
        countForAverage > 0 ? roundTwo(sumNormalized10 / countForAverage) : null,
      latestSubmittedAt:
        maxSubmittedMs > 0 ? new Date(maxSubmittedMs).toISOString() : null,
      cells,
    };
  }

  let runningStt = 1;
  const listedStudentIds = new Set<string>();
  const groups: MatrixClassGroupDto[] = [];

  for (const cg of classGroups) {
    const sortedStudents = [...cg.enrollments]
      .map((e) => e.user)
      .sort((a, b) => a.fullName.localeCompare(b.fullName, "vi"));

    const groupRows: MatrixStudentRowDto[] = sortedStudents.map((stu) => {
      listedStudentIds.add(stu.id);
      return buildStudentRow(runningStt++, stu, cg.name);
    });

    groups.push({
      id: cg.id,
      name: cg.name,
      scheduleText: cg.scheduleText,
      studentCount: groupRows.length,
      isUnmatchedGroup: false,
      rows: groupRows,
    });
  }

  // Only add unmatched attempt students when viewing the full course matrix
  if (!classGroupId) {
    const unmatchedIds = Array.from(attemptUserIds).filter(
      (id) => !listedStudentIds.has(id)
    );
    if (unmatchedIds.length > 0) {
      const unmatchedUsers = await database.user.findMany({
        where: { id: { in: unmatchedIds }, tenantId, isActive: true },
        select: {
          id: true,
          fullName: true,
          phone: true,
          schoolGrade: true,
        },
      });
      const unmatchedStudents = unmatchedUsers.sort((a, b) =>
        a.fullName.localeCompare(b.fullName, "vi")
      );

      if (unmatchedStudents.length > 0) {
        const unmatchedLabel =
          "Học sinh khác có bài làm (chưa khớp danh sách lớp)";
        groups.push({
          id: "__unmatched__",
          name: unmatchedLabel,
          scheduleText: null,
          studentCount: unmatchedStudents.length,
          isUnmatchedGroup: true,
          rows: unmatchedStudents.map((stu) =>
            buildStudentRow(runningStt++, stu, unmatchedLabel)
          ),
        });
      }
    }
  }

  const completedCountByExam: Record<string, number> = {};
  for (const ex of exams) {
    completedCountByExam[ex.id] = 0;
  }

  let totalStudents = 0;
  let zeroAttemptStudentCount = 0;
  let totalCompletedSubmissions = 0;
  let totalAttemptSubmissions = 0;
  const zeroStudents: Array<{ fullName: string; classGroupName: string }> = [];
  const seenSummaryStudentIds = new Set<string>();

  for (const grp of groups) {
    for (const row of grp.rows) {
      if (seenSummaryStudentIds.has(row.studentId)) {
        continue;
      }
      seenSummaryStudentIds.add(row.studentId);
      totalStudents += 1;
      totalCompletedSubmissions += row.completedExamCount;
      totalAttemptSubmissions += row.totalAttemptCount;
      if (!row.hasAnyAttempt) {
        zeroAttemptStudentCount += 1;
        zeroStudents.push({
          fullName: row.fullName,
          classGroupName: grp.name,
        });
      }
      for (const ex of exams) {
        if ((row.cells[ex.id]?.attemptCount ?? 0) > 0) {
          completedCountByExam[ex.id] = (completedCountByExam[ex.id] ?? 0) + 1;
        }
      }
    }
  }

  const scopeTitle = `${course.title} – ${scopeLabel}`;
  const zaloReminderText = formatZeroAttemptZaloReminder({
    headerTitle: scopeTitle,
    brandName,
    zeroStudents,
  });

  return {
    course,
    scopeTitle,
    generatedAt,
    brand: {
      brandName,
      teacherName,
      primaryColor,
      monogram: buildBrandMonogram(brandName),
      logoUrl,
      hotlinePhone: setting?.hotlinePhone ?? null,
      zaloPhone: setting?.zaloPhone ?? null,
      addressText: setting?.addressText ?? null,
    },
    exams,
    groups,
    completedCountByExam,
    summary: {
      totalStudents,
      zeroAttemptStudentCount,
      totalCompletedSubmissions,
      totalAttemptSubmissions,
    },
    zaloReminderText,
  };
}

const EXCEL_TIER_FILL: Record<MatrixScoreTier, string | null> = {
  HIGH: "FFDCFCE7",
  MEDIUM: "FFFEF9C3",
  LOW: "FFFED7AA",
  WAITING_ESSAY: "FFDBEAFE",
  EMPTY: null,
};

const EXCEL_TIER_FONT: Record<MatrixScoreTier, string> = {
  HIGH: "FF166534",
  MEDIUM: "FF854D0E",
  LOW: "FF9A3412",
  WAITING_ESSAY: "FF1E40AF",
  EMPTY: "FF52525B",
};

/**
 * Generate a heatmap-colored `.xlsx` workbook matching the teacher matrix UI,
 * including per-exam attempt counts, a zero-attempt highlight banner, and teacher branding.
 */
export async function exportExamProgressMatrixExcelBuffer(
  database: PrismaClient,
  input: GetExamProgressMatrixInput
): Promise<{ buffer: Buffer; filename: string }> {
  const matrix = await getTeacherExamProgressMatrix(database, input);

  const workbook = new ExcelJS.Workbook();
  workbook.creator = "WebDayHoc";
  workbook.created = new Date();
  const sheet = workbook.addWorksheet("Bảng tổng hợp");

  const examCount = matrix.exams.length;
  const totalCols = 2 + examCount + 4; // STT + Họ tên + Exams + Số đề + Tổng lượt + TB + Gần nhất
  const brandArgb = toExcelArgb(matrix.brand.primaryColor);

  // Row 1: Brand banner
  sheet.addRow([
    sanitizeExcelCell(
      `${matrix.brand.brandName} · GV: ${matrix.brand.teacherName}`
    ),
  ]);
  sheet.mergeCells(1, 1, 1, totalCols);
  const brandRow = sheet.getRow(1);
  brandRow.height = 24;
  brandRow.getCell(1).fill = {
    type: "pattern",
    pattern: "solid",
    fgColor: { argb: brandArgb },
  };
  brandRow.getCell(1).font = {
    bold: true,
    size: 12,
    color: { argb: "FFFFFFFF" },
  };
  brandRow.getCell(1).alignment = { vertical: "middle", horizontal: "left" };

  // Row 2: Scope & timestamp
  sheet.addRow([
    sanitizeExcelCell(
      `${matrix.scopeTitle} · cập nhật ${formatUpdatedAtVn(matrix.generatedAt)}`
    ),
  ]);
  sheet.mergeCells(2, 1, 2, totalCols);
  const titleRow = sheet.getRow(2);
  titleRow.height = 20;
  titleRow.getCell(1).font = {
    bold: true,
    size: 11,
    color: { argb: "FF18181B" },
  };

  // Row 3: Table Header
  const headerValues = [
    "STT",
    "Họ tên",
    ...matrix.exams.map((e) => sanitizeExcelCell(e.shortLabel)),
    "Số đề đã làm",
    "Tổng lượt làm",
    "Điểm TB",
    "Làm gần nhất",
  ];
  const headerRow = sheet.addRow(headerValues);
  headerRow.height = 22;
  headerRow.eachCell((cell) => {
    cell.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FFF1F5F9" },
    };
    cell.font = { bold: true, size: 10, color: { argb: "FF1E293B" } };
    cell.alignment = { vertical: "middle", horizontal: "center" };
    cell.border = {
      top: { style: "thin", color: { argb: "FFCBD5E1" } },
      bottom: { style: "thin", color: { argb: "FFCBD5E1" } },
      left: { style: "thin", color: { argb: "FFCBD5E1" } },
      right: { style: "thin", color: { argb: "FFCBD5E1" } },
    };
  });

  // Column widths
  sheet.getColumn(1).width = 6;
  sheet.getColumn(2).width = 28;
  for (let i = 0; i < examCount; i++) {
    sheet.getColumn(3 + i).width = 8;
  }
  sheet.getColumn(3 + examCount).width = 13;
  sheet.getColumn(4 + examCount).width = 13;
  sheet.getColumn(5 + examCount).width = 10;
  sheet.getColumn(6 + examCount).width = 14;

  // Group + Student rows
  for (const grp of matrix.groups) {
    const grpTitle = grp.scheduleText
      ? `${grp.name} (${grp.scheduleText}) · ${grp.studentCount} bạn`
      : `${grp.name} · ${grp.studentCount} bạn`;
    const grpRow = sheet.addRow([sanitizeExcelCell(grpTitle)]);
    const grpRowIdx = grpRow.number;
    sheet.mergeCells(grpRowIdx, 1, grpRowIdx, totalCols);
    grpRow.height = 20;
    grpRow.getCell(1).fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: grp.isUnmatchedGroup ? "FFFFFBEB" : "FFEFF6FF" },
    };
    grpRow.getCell(1).font = {
      bold: true,
      size: 10,
      color: { argb: grp.isUnmatchedGroup ? "FF92400E" : "FF1E3A8A" },
    };

    for (const stu of grp.rows) {
      if (!stu.hasAnyAttempt) {
        const vals: Array<string | number> = [
          stu.stt,
          sanitizeExcelCell(stu.fullName),
          ...matrix.exams.map((_, idx) =>
            idx === 0 ? "CHƯA LÀM ĐỀ NÀO" : ""
          ),
          0,
          0,
          "–",
          formatShortDayMonthVn(stu.latestSubmittedAt),
        ];
        const row = sheet.addRow(vals);
        const rIdx = row.number;
        if (examCount > 1) {
          sheet.mergeCells(rIdx, 3, rIdx, 2 + examCount);
        }
        row.getCell(1).alignment = { horizontal: "center" };
        row.getCell(2).font = { color: { argb: "FF18181B" } };
        if (examCount > 0) {
          const mergedCell = row.getCell(3);
          mergedCell.fill = {
            type: "pattern",
            pattern: "solid",
            fgColor: { argb: "FFFEE2E2" },
          };
          mergedCell.font = {
            bold: true,
            size: 9,
            color: { argb: "FFB91C1C" },
          };
          mergedCell.alignment = { horizontal: "center", vertical: "middle" };
        }
        for (const colIdx of [3 + examCount, 4 + examCount]) {
          const c = row.getCell(colIdx);
          c.fill = {
            type: "pattern",
            pattern: "solid",
            fgColor: { argb: "FFFEE2E2" },
          };
          c.font = { bold: true, color: { argb: "FFB91C1C" } };
          c.alignment = { horizontal: "center" };
        }
        row.getCell(5 + examCount).alignment = { horizontal: "center" };
        row.getCell(6 + examCount).alignment = { horizontal: "center" };
        continue;
      }

      const vals: Array<string | number> = [
        stu.stt,
        sanitizeExcelCell(stu.fullName),
        ...matrix.exams.map((ex) => {
          const cell = stu.cells[ex.id];
          if (!cell || cell.attemptCount === 0) return "";
          const scoreStr = formatMatrixScoreVi(cell.bestNormalized10);
          return cell.hasWaitingEssay ? `${scoreStr}*` : scoreStr;
        }),
        stu.completedExamCount,
        stu.totalAttemptCount,
        formatMatrixScoreVi(stu.averageScore10, { fixedOneDecimal: true }),
        formatShortDayMonthVn(stu.latestSubmittedAt),
      ];
      const row = sheet.addRow(vals);
      row.getCell(1).alignment = { horizontal: "center" };
      matrix.exams.forEach((ex, i) => {
        const state = stu.cells[ex.id];
        if (!state || state.attemptCount === 0) return;
        const cell = row.getCell(3 + i);
        const fillArgb = EXCEL_TIER_FILL[state.tier];
        if (fillArgb) {
          cell.fill = {
            type: "pattern",
            pattern: "solid",
            fgColor: { argb: fillArgb },
          };
        }
        cell.font = {
          size: 9.5,
          color: { argb: EXCEL_TIER_FONT[state.tier] },
        };
        cell.alignment = { horizontal: "center", vertical: "middle" };
      });
      for (const idx of [
        3 + examCount,
        4 + examCount,
        5 + examCount,
        6 + examCount,
      ]) {
        row.getCell(idx).alignment = { horizontal: "center" };
      }
      row.getCell(5 + examCount).font = { bold: true };
    }
  }

  // Footer summary row
  const footerRow = sheet.addRow([
    "",
    "Số HS đã làm",
    ...matrix.exams.map((ex) => matrix.completedCountByExam[ex.id] ?? 0),
    matrix.summary.totalCompletedSubmissions,
    matrix.summary.totalAttemptSubmissions,
    "",
    "",
  ]);
  footerRow.eachCell((cell, colNumber) => {
    cell.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FFFEF9C3" },
    };
    cell.font = { bold: true, size: 10, color: { argb: "FF18181B" } };
    if (colNumber !== 2) {
      cell.alignment = { horizontal: "center", vertical: "middle" };
    }
  });

  // Legend + Branding note
  const contactNote = [
    matrix.brand.hotlinePhone || matrix.brand.zaloPhone
      ? `SĐT/Zalo: ${matrix.brand.hotlinePhone || matrix.brand.zaloPhone}`
      : null,
    matrix.brand.addressText,
  ]
    .filter(Boolean)
    .join(" · ");
  const legendRow = sheet.addRow([
    sanitizeExcelCell(
      `Ô xanh: 9–10 · vàng: 5–8,5 · cam: < 5 · xanh dương (*): chờ chấm tự luận · điểm là điểm CAO NHẤT HS đạt ở đề đó. ${matrix.brand.brandName}${contactNote ? ` (${contactNote})` : ""}`
    ),
  ]);
  sheet.mergeCells(legendRow.number, 1, legendRow.number, totalCols);
  legendRow.getCell(1).font = {
    italic: true,
    size: 9,
    color: { argb: "FF52525B" },
  };

  // Second sheet mapping short labels to full exam titles
  const refSheet = workbook.addWorksheet("Danh sách đề");
  refSheet.columns = [
    { header: "Mã cột", key: "shortLabel", width: 12 },
    { header: "Tên đề đầy đủ", key: "title", width: 44 },
    { header: "Chương", key: "chapterTitle", width: 26 },
    { header: "Thang điểm", key: "totalMaxScore", width: 14 },
    { header: "Số HS đã làm", key: "completedCount", width: 16 },
  ];
  refSheet.getRow(1).font = { bold: true };
  for (const ex of matrix.exams) {
    refSheet.addRow({
      shortLabel: sanitizeExcelCell(ex.shortLabel),
      title: sanitizeExcelCell(ex.title),
      chapterTitle: sanitizeExcelCell(ex.chapterTitle ?? ""),
      totalMaxScore: ex.totalMaxScore,
      completedCount: matrix.completedCountByExam[ex.id] ?? 0,
    });
  }

  const arrayBuffer = await workbook.xlsx.writeBuffer();
  const safeBase = matrix.scopeTitle
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);

  return {
    buffer: Buffer.from(arrayBuffer),
    filename: `bang-tong-hop-${safeBase || "lam-bai"}.xlsx`,
  };
}
