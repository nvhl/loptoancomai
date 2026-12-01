import ExcelJS from "exceljs";
import { afterEach, describe, expect, it } from "vitest";
import {
  AttendanceStatus,
  AttemptStatus,
  EnrollmentStatus,
  TrueFalseScoringMode,
  UserRole,
} from "@prisma/client";
import { db } from "@/lib/db";
import { ReportNotFoundError } from "@/modules/reports/errors";
import {
  buildScoreHistogram,
  computeQuestionAccuracy,
  formatZaloMissingExamReminder,
  sanitizeExcelCell,
} from "@/modules/reports/helpers";
import {
  exportGradebookExcelBuffer,
  getStudentProgressReport,
  getTeacherExamAnalytics,
} from "@/modules/reports/service";

describe("reports/helpers (formula-injection neutralization, histogram, accuracy, Zalo reminder)", () => {
  it("neutralizes spreadsheet formula injection prefixes", () => {
    expect(sanitizeExcelCell("=SUM(A1:A5)")).toBe("'=SUM(A1:A5)");
    expect(sanitizeExcelCell("+1+1")).toBe("'+1+1");
    expect(sanitizeExcelCell("-2+3")).toBe("'-2+3");
    expect(sanitizeExcelCell("@SUM(1,2)")).toBe("'@SUM(1,2)");
    expect(sanitizeExcelCell("\t=cmd|' /C calc'!A0")).toBe(
      "'\t=cmd|' /C calc'!A0"
    );
    expect(sanitizeExcelCell("  =HYPERLINK(\"http://evil\")")).toBe(
      "'  =HYPERLINK(\"http://evil\")"
    );
    expect(sanitizeExcelCell("Nguyễn Văn An")).toBe("Nguyễn Văn An");
    expect(sanitizeExcelCell(null)).toBe("");
  });

  it("computes histogram bins, per-question accuracy, and Zalo reminder text", () => {
    const hist = buildScoreHistogram([3.5, 5.0, 7.0, 8.5, 9.5, 10.0], 10);
    expect(hist.reduce((s, b) => s + b.count, 0)).toBe(6);
    expect(hist[4].count).toBe(2); // 9.0–10.0

    const acc = computeQuestionAccuracy({
      questionsSchema: {
        part1: [
          { questionNumber: 1, maxScore: 5 },
          { questionNumber: 2, maxScore: 5 },
        ],
        part2: [],
        part3: [],
        part4: [],
      },
      answerKey: { part1: { "1": "A", "2": "B" }, part2: {}, part3: {} },
      trueFalseScoringMode: TrueFalseScoringMode.PROGRESSIVE_2018,
      attemptsAnswers: [
        { part1: { "1": "A", "2": "B" } },
        { part1: { "1": "A", "2": "C" } },
      ],
    });
    expect(acc).toHaveLength(2);
    expect(acc[0].accuracyPercent).toBe(100);
    expect(acc[1].accuracyPercent).toBe(50);

    const reminder = formatZaloMissingExamReminder({
      examTitle: "Đề kiểm tra Chương 1",
      classGroupName: "9A1",
      missingStudents: [
        { fullName: "Nguyễn Văn A" },
        { fullName: "Trần Thị B" },
      ],
    });
    expect(reminder).toContain("[NHẮC LÀM BÀI] Đề kiểm tra Chương 1 (9A1)");
    expect(reminder).toContain("1. Nguyễn Văn A");
    expect(reminder).toContain("2. Trần Thị B");
  });
});

describe("reports/service (6C student progress, exam analytics, Excel export with attendance, tenant isolation)", () => {
  const createdTenantIds: string[] = [];

  function uniqueSlug(prefix: string) {
    return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  }

  afterEach(async () => {
    if (createdTenantIds.length > 0) {
      await db.tenant.deleteMany({ where: { id: { in: createdTenantIds } } });
      createdTenantIds.length = 0;
    }
  });

  async function seedFullScenario(prefix: string) {
    const tenant = await db.tenant.create({
      data: { slug: uniqueSlug(prefix), name: `Lớp Toán ${prefix}`, isActive: true },
    });
    createdTenantIds.push(tenant.id);

    const course = await db.course.create({
      data: {
        tenantId: tenant.id,
        slug: uniqueSlug("course"),
        title: "Toán 9",
        isPublished: true,
      },
    });
    const term = await db.term.create({
      data: { courseId: course.id, title: "Học kỳ 1", sortOrder: 1 },
    });
    const chapter = await db.chapter.create({
      data: { termId: term.id, title: "Chương 1", sortOrder: 1 },
    });
    const lesson = await db.lesson.create({
      data: { chapterId: chapter.id, title: "Bài 1", sortOrder: 1 },
    });
    const classGroup = await db.classGroup.create({
      data: {
        tenantId: tenant.id,
        courseId: course.id,
        name: "9A1",
        joinCode: uniqueSlug("join").slice(0, 12),
      },
    });

    const st1 = await db.user.create({
      data: {
        tenantId: tenant.id,
        role: UserRole.STUDENT,
        phone: "0911111111",
        fullName: "=HYPERLINK(\"http://evil\",\"An\")",
      },
    });
    const st2 = await db.user.create({
      data: {
        tenantId: tenant.id,
        role: UserRole.STUDENT,
        phone: "0922222222",
        fullName: "Trần Thị Bình",
      },
    });

    await db.enrollment.createMany({
      data: [
        {
          userId: st1.id,
          classGroupId: classGroup.id,
          status: EnrollmentStatus.ACTIVE,
        },
        {
          userId: st2.id,
          classGroupId: classGroup.id,
          status: EnrollmentStatus.ACTIVE,
        },
      ],
    });

    const exam = await db.exam.create({
      data: {
        tenantId: tenant.id,
        courseId: course.id,
        lessonId: lesson.id,
        title: "Đề Chương 1",
        examPdfKey: `tenants/${tenant.id}/exams/2026/12/e1.pdf`,
        durationMinutes: 45,
        totalMaxScore: 10,
        isPublished: true,
        questionsSchemaJson: {
          part1: [{ questionNumber: 1, maxScore: 5 }],
          part2: [],
          part3: [],
          part4: [{ questionNumber: 1, maxScore: 5 }],
        },
        answerKeyJson: { part1: { "1": "A" }, part2: {}, part3: {} },
      },
    });

    await db.examAttempt.create({
      data: {
        examId: exam.id,
        userId: st1.id,
        classGroupId: classGroup.id,
        status: AttemptStatus.GRADED,
        answersJson: { part1: { "1": "A" } },
        autoScore: 5,
        essayScore: 4,
        totalScore: 9,
        teacherComment: "+CMD|' /C calc'!A0 làm bài tốt",
        submittedAt: new Date("2026-12-02T10:00:00Z"),
      },
    });

    // Seed 5 attendance sessions for st1 in 2026-12: PRESENT, LATE, MAKEUP (3 attended), ABSENT (1), EXCUSED (1)
    const statuses: AttendanceStatus[] = [
      AttendanceStatus.PRESENT,
      AttendanceStatus.LATE,
      AttendanceStatus.MAKEUP,
      AttendanceStatus.ABSENT,
      AttendanceStatus.EXCUSED,
    ];
    for (let i = 0; i < statuses.length; i++) {
      const session = await db.classSession.create({
        data: {
          tenantId: tenant.id,
          classGroupId: classGroup.id,
          sessionDate: new Date(Date.UTC(2026, 11, i + 1)),
        },
      });
      await db.attendanceRecord.create({
        data: {
          tenantId: tenant.id,
          sessionId: session.id,
          studentId: st1.id,
          status: statuses[i],
        },
      });
    }

    return { tenant, course, term, chapter, classGroup, st1, st2, exam };
  }

  it("returns isolated student progress & teacher analytics with missing students and Zalo reminder", async () => {
    const s = await seedFullScenario("progress");
    const otherTenant = await db.tenant.create({
      data: { slug: uniqueSlug("other"), name: "Lớp Khác", isActive: true },
    });
    createdTenantIds.push(otherTenant.id);

    // Student 1 sees own attempt & comment
    const p1 = await getStudentProgressReport(db, {
      tenantId: s.tenant.id,
      userId: s.st1.id,
    });
    expect(p1.attempts).toHaveLength(1);
    expect(p1.summary.averageScore10).toBe(9);
    expect(p1.attempts[0].teacherComment).toContain("làm bài tốt");

    // Student 2 sees 0 attempts (never sees Student 1's data)
    const p2 = await getStudentProgressReport(db, {
      tenantId: s.tenant.id,
      userId: s.st2.id,
    });
    expect(p2.attempts).toHaveLength(0);

    // Teacher analytics detects 1 submitted (st1) and 1 missing (st2)
    const analytics = await getTeacherExamAnalytics(db, {
      tenantId: s.tenant.id,
      examId: s.exam.id,
      classGroupId: s.classGroup.id,
    });
    expect(analytics.summary.submittedCount).toBe(1);
    expect(analytics.summary.missingCount).toBe(1);
    expect(analytics.missingStudents[0].fullName).toBe("Trần Thị Bình");
    expect(analytics.zaloReminderText).toContain("Trần Thị Bình");
    expect(analytics.questionAccuracy[0].accuracyPercent).toBe(100);

    // Cross-tenant analytics blocked
    await expect(
      getTeacherExamAnalytics(db, {
        tenantId: otherTenant.id,
        examId: s.exam.id,
      })
    ).rejects.toThrow(ReportNotFoundError);
  });

  it("exports formula-safe Excel .xlsx gradebook by EXAM/CHAPTER/TERM with Phase 5.5 Attendance columns & sheet", async () => {
    const s = await seedFullScenario("excel");

    const exported = await exportGradebookExcelBuffer(db, {
      tenantId: s.tenant.id,
      scope: "EXAM",
      targetId: s.exam.id,
      classGroupId: s.classGroup.id,
      includeAttendance: true,
      attendanceMonth: "2026-12",
    });

    expect(exported.filename).toMatch(/\.xlsx$/);
    expect(exported.buffer.byteLength).toBeGreaterThan(1000);

    // Parse back with ExcelJS to verify actual cells & formula neutralization
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(exported.buffer as unknown as ArrayBuffer);

    const scoreSheet = wb.getWorksheet("Bảng điểm");
    expect(scoreSheet).toBeDefined();
    const row2 = scoreSheet!.getRow(2);
    // Formula injection in student name & comment is neutralized with leading quote
    expect(String(row2.getCell(2).value)).toBe(
      "'=HYPERLINK(\"http://evil\",\"An\")"
    );
    expect(String(row2.getCell(7).value)).toBe("'+CMD|' /C calc'!A0 làm bài tốt");
    // Attendance attendedCount = PRESENT + LATE + MAKEUP = 3
    expect(row2.getCell(8).value).toBe(3);
    expect(row2.getCell(9).value).toBe(1); // absentCount
    expect(row2.getCell(10).value).toBe(1); // excusedCount
    expect(row2.getCell(11).value).toBe(5); // totalSessions

    // Dedicated Attendance worksheet exists and matches
    const attSheet = wb.getWorksheet("Chuyên cần");
    expect(attSheet).toBeDefined();
    expect(attSheet!.getRow(2).getCell(7).value).toBe(3); // Số buổi đi học

    // CHAPTER & TERM scopes also generate valid workbooks
    const chapterExport = await exportGradebookExcelBuffer(db, {
      tenantId: s.tenant.id,
      scope: "CHAPTER",
      targetId: s.chapter.id,
    });
    expect(chapterExport.buffer.byteLength).toBeGreaterThan(1000);

    const termExport = await exportGradebookExcelBuffer(db, {
      tenantId: s.tenant.id,
      scope: "TERM",
      targetId: s.term.id,
    });
    expect(termExport.buffer.byteLength).toBeGreaterThan(1000);
  });
});
