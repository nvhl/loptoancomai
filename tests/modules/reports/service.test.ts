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
import { AttendanceValidationError } from "@/modules/attendance/domain-errors";
import {
  ReportNotFoundError,
  ReportValidationError,
  reportErrorResponse,
} from "@/modules/reports/errors";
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

    // Student 1 sees own attempt & comment & classGroupId
    const p1 = await getStudentProgressReport(db, {
      tenantId: s.tenant.id,
      userId: s.st1.id,
    });
    expect(p1.attempts).toHaveLength(1);
    expect(p1.attempts[0].classGroupId).toBe(s.classGroup.id);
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

  it("rejects cross-course classGroupId in analytics & Excel export and scopes includeAttendance to inferredCourseId when classGroupId is omitted", async () => {
    const s = await seedFullScenario("cross-course");

    // Create a second course & class where st1 is ALSO enrolled and attended 2 sessions
    const course2 = await db.course.create({
      data: {
        tenantId: s.tenant.id,
        slug: uniqueSlug("course2"),
        title: "Vật Lý 9",
        isPublished: true,
      },
    });
    const class2 = await db.classGroup.create({
      data: {
        tenantId: s.tenant.id,
        courseId: course2.id,
        name: "9L1",
        joinCode: uniqueSlug("j2").slice(0, 12),
      },
    });
    await db.enrollment.create({
      data: {
        userId: s.st1.id,
        classGroupId: class2.id,
        status: EnrollmentStatus.ACTIVE,
      },
    });

    // Add 2 PRESENT sessions for st1 in course2 (should NEVER leak into course1 Excel export!)
    for (let i = 10; i < 12; i++) {
      const sess2 = await db.classSession.create({
        data: {
          tenantId: s.tenant.id,
          classGroupId: class2.id,
          sessionDate: new Date(Date.UTC(2026, 11, i)),
        },
      });
      await db.attendanceRecord.create({
        data: {
          tenantId: s.tenant.id,
          sessionId: sess2.id,
          studentId: s.st1.id,
          status: AttendanceStatus.PRESENT,
        },
      });
    }

    // Cross-course classGroupId rejected on analytics & Excel export
    await expect(
      getTeacherExamAnalytics(db, {
        tenantId: s.tenant.id,
        examId: s.exam.id,
        classGroupId: class2.id,
      })
    ).rejects.toThrow(ReportValidationError);

    await expect(
      exportGradebookExcelBuffer(db, {
        tenantId: s.tenant.id,
        scope: "EXAM",
        targetId: s.exam.id,
        classGroupId: class2.id,
      })
    ).rejects.toThrow(ReportValidationError);

    // Export EXAM without classGroupId + includeAttendance: true -> must count ONLY the 5 sessions of course1 (3 attended, 5 total), NOT 5+2=7!
    const scopedExport = await exportGradebookExcelBuffer(db, {
      tenantId: s.tenant.id,
      scope: "EXAM",
      targetId: s.exam.id,
      includeAttendance: true,
      attendanceMonth: "2026-12",
    });

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(scopedExport.buffer as unknown as ArrayBuffer);
    const scoreSheet = wb.getWorksheet("Bảng điểm")!;
    const st1Row = [2, 3]
      .map((r) => scoreSheet.getRow(r))
      .find((r) => String(r.getCell(2).value).includes("An"))!;
    expect(st1Row.getCell(8).value).toBe(3); // attendedCount
    expect(st1Row.getCell(11).value).toBe(5); // totalSessions (not 7!)
  });

  it("throws ReportValidationError (and reportErrorResponse returns 400) for invalid attendanceMonth", async () => {
    const s = await seedFullScenario("invalid-month");

    await expect(
      exportGradebookExcelBuffer(db, {
        tenantId: s.tenant.id,
        scope: "EXAM",
        targetId: s.exam.id,
        includeAttendance: true,
        attendanceMonth: "2026-13",
      })
    ).rejects.toThrow(ReportValidationError);

    const directErrRes = reportErrorResponse(
      new AttendanceValidationError(
        "Tháng tổng hợp phải đúng định dạng YYYY-MM (VD: 2026-12).",
        "INVALID_MONTH"
      )
    );
    expect(directErrRes.status).toBe(400);
    const body = (await directErrRes.json()) as { error: string; code?: string };
    expect(body.error).toContain("YYYY-MM");
    expect(body.code).toBe("INVALID_MONTH");
  });

  it("excludes suspended users, other-class attempts, inactive classes, draft/trial exams, and WAITING_ESSAY autoScores while preferring GRADED over WAITING_ESSAY", async () => {
    const s = await seedFullScenario("integrity");

    // Add a second active class + an inactive class in the same course
    const class2 = await db.classGroup.create({
      data: {
        tenantId: s.tenant.id,
        courseId: s.course.id,
        name: "9A2",
        joinCode: uniqueSlug("j9a2").slice(0, 12),
        isActive: true,
      },
    });
    const inactiveClass = await db.classGroup.create({
      data: {
        tenantId: s.tenant.id,
        courseId: s.course.id,
        name: "9A3 Đã Đóng",
        joinCode: uniqueSlug("j9a3").slice(0, 12),
        isActive: false,
      },
    });

    // Suspended student (user.isActive: false) with a GRADED attempt -> must be excluded everywhere
    const suspendedStudent = await db.user.create({
      data: {
        tenantId: s.tenant.id,
        role: UserRole.STUDENT,
        phone: "0933333333",
        fullName: "Học Sinh Bị Khóa",
        isActive: false,
      },
    });
    const inactiveClassStudent = await db.user.create({
      data: {
        tenantId: s.tenant.id,
        role: UserRole.STUDENT,
        phone: "0944444444",
        fullName: "Học Sinh Lớp Đóng",
        isActive: true,
      },
    });
    const waitingStudent = await db.user.create({
      data: {
        tenantId: s.tenant.id,
        role: UserRole.STUDENT,
        phone: "0955555555",
        fullName: "Học Sinh Chờ Chấm",
        isActive: true,
      },
    });

    await db.enrollment.createMany({
      data: [
        { userId: suspendedStudent.id, classGroupId: s.classGroup.id, status: EnrollmentStatus.ACTIVE },
        { userId: inactiveClassStudent.id, classGroupId: inactiveClass.id, status: EnrollmentStatus.ACTIVE },
        { userId: waitingStudent.id, classGroupId: s.classGroup.id, status: EnrollmentStatus.ACTIVE },
      ],
    });

    // Create a second lesson with lower sortOrder (0) vs lesson 1 (1) to verify CHAPTER lesson ordering
    const lessonZero = await db.lesson.create({
      data: { chapterId: s.chapter.id, title: "Bài 0", sortOrder: 0 },
    });
    const examZero = await db.exam.create({
      data: {
        tenantId: s.tenant.id,
        courseId: s.course.id,
        lessonId: lessonZero.id,
        title: "Đề Bài 0",
        examPdfKey: `tenants/${s.tenant.id}/exams/2026/12/e0.pdf`,
        durationMinutes: 30,
        totalMaxScore: 10,
        isPublished: true,
        isPublicTrial: false,
        questionsSchemaJson: { part1: [], part2: [], part3: [], part4: [] },
        answerKeyJson: { part1: {}, part2: {}, part3: {} },
      },
    });
    // Draft & public trial exams in the same chapter -> must be excluded from CHAPTER/TERM Excel export
    const draftExam = await db.exam.create({
      data: {
        tenantId: s.tenant.id,
        courseId: s.course.id,
        lessonId: lessonZero.id,
        title: "Đề Nháp Ẩn",
        examPdfKey: `tenants/${s.tenant.id}/exams/2026/12/ed.pdf`,
        durationMinutes: 30,
        totalMaxScore: 10,
        isPublished: false,
        isPublicTrial: false,
        questionsSchemaJson: { part1: [], part2: [], part3: [], part4: [] },
        answerKeyJson: { part1: {}, part2: {}, part3: {} },
      },
    });
    const trialExam = await db.exam.create({
      data: {
        tenantId: s.tenant.id,
        courseId: s.course.id,
        lessonId: lessonZero.id,
        title: "Đề Thi Thử Public",
        examPdfKey: `tenants/${s.tenant.id}/exams/2026/12/et.pdf`,
        durationMinutes: 30,
        totalMaxScore: 10,
        isPublished: true,
        isPublicTrial: true,
        questionsSchemaJson: { part1: [], part2: [], part3: [], part4: [] },
        answerKeyJson: { part1: {}, part2: {}, part3: {} },
      },
    });

    await db.examAttempt.createMany({
      data: [
        // Suspended student has a 10/10 attempt -> excluded
        {
          examId: s.exam.id,
          userId: suspendedStudent.id,
          classGroupId: s.classGroup.id,
          status: AttemptStatus.GRADED,
          autoScore: 5,
          essayScore: 5,
          totalScore: 10,
          submittedAt: new Date("2026-12-03T10:00:00Z"),
        },
        // st1 also took a newer WAITING_ESSAY attempt (totalScore: null) -> GRADED (9) MUST beat WAITING_ESSAY!
        {
          examId: s.exam.id,
          userId: s.st1.id,
          classGroupId: s.classGroup.id,
          status: AttemptStatus.WAITING_ESSAY,
          answersJson: { part1: { "1": "A" } },
          autoScore: 2,
          totalScore: null,
          submittedAt: new Date("2026-12-04T10:00:00Z"),
        },
        // waitingStudent only has WAITING_ESSAY (autoScore: 4, totalScore: null) -> excluded from averages
        {
          examId: s.exam.id,
          userId: waitingStudent.id,
          classGroupId: s.classGroup.id,
          status: AttemptStatus.WAITING_ESSAY,
          answersJson: { part1: { "1": "A" } },
          autoScore: 4,
          totalScore: null,
          submittedAt: new Date("2026-12-04T11:00:00Z"),
        },
        // st2 took examZero under class2 -> must NOT leak into s.classGroup Excel export
        {
          examId: examZero.id,
          userId: s.st2.id,
          classGroupId: class2.id,
          status: AttemptStatus.GRADED,
          autoScore: 8,
          totalScore: 8,
          submittedAt: new Date("2026-12-04T12:00:00Z"),
        },
      ],
    });
    void draftExam;
    void trialExam;

    // 1. Analytics check
    const analytics = await getTeacherExamAnalytics(db, {
      tenantId: s.tenant.id,
      examId: s.exam.id,
      classGroupId: s.classGroup.id,
    });
    expect(analytics.submissions.map((row) => row.studentId)).not.toContain(
      suspendedStudent.id
    );
    expect(analytics.summary.submittedCount).toBe(2); // st1 (GRADED 9) + waitingStudent (WAITING_ESSAY)
    expect(analytics.summary.averageScore).toBe(9); // NOT (9 + 4)/2 = 6.5!
    expect(analytics.summary.highestScore).toBe(9);
    expect(analytics.summary.lowestScore).toBe(9);
    const st1Sub = analytics.submissions.find((row) => row.studentId === s.st1.id)!;
    expect(st1Sub.status).toBe(AttemptStatus.GRADED);
    expect(st1Sub.totalScore).toBe(9);

    // 2. CHAPTER Excel export scoped to s.classGroup -> ordered [Đề Bài 0, Đề Chương 1], no draft/trial, no other-class attempt, WAITING_ESSAY excluded from avg
    const chapterClassExport = await exportGradebookExcelBuffer(db, {
      tenantId: s.tenant.id,
      scope: "CHAPTER",
      targetId: s.chapter.id,
      classGroupId: s.classGroup.id,
    });
    const wbClass = new ExcelJS.Workbook();
    await wbClass.xlsx.load(chapterClassExport.buffer as unknown as ArrayBuffer);
    const sheetClass = wbClass.getWorksheet("Bảng điểm")!;
    const headers = sheetClass.getRow(1).values as unknown[];
    expect(String(headers[5])).toContain("Đề Bài 0");
    expect(String(headers[6])).toContain("Đề Chương 1");
    expect(headers.some((h) => String(h).includes("Đề Nháp Ẩn"))).toBe(false);
    expect(headers.some((h) => String(h).includes("Đề Thi Thử Public"))).toBe(false);

    const allRowsClass: ExcelJS.Row[] = [];
    sheetClass.eachRow((r, rowNum) => {
      if (rowNum > 1) allRowsClass.push(r);
    });
    expect(
      allRowsClass.some((r) => String(r.getCell(2).value).includes("Học Sinh Bị Khóa"))
    ).toBe(false);

    const st2Row = allRowsClass.find((r) =>
      String(r.getCell(2).value).includes("Trần Thị Bình")
    )!;
    // st2's attempt on examZero was in class2, so in s.classGroup export it is "Chưa làm"
    expect(st2Row.getCell(5).value).toBe("Chưa làm");

    const waitingRow = allRowsClass.find((r) =>
      String(r.getCell(2).value).includes("Học Sinh Chờ Chấm")
    )!;
    expect(String(waitingRow.getCell(6).value)).toContain("Chờ chấm TL");
    expect(waitingRow.getCell(7).value).toBe(""); // avgScore empty when only WAITING_ESSAY

    const st1Row = allRowsClass.find((r) =>
      String(r.getCell(2).value).includes("An")
    )!;
    expect(st1Row.getCell(6).value).toBe(9); // GRADED beats WAITING_ESSAY

    // 3. Course-wide TERM export excludes inactiveClass students & suspended students
    const termCourseExport = await exportGradebookExcelBuffer(db, {
      tenantId: s.tenant.id,
      scope: "TERM",
      targetId: s.term.id,
    });
    const wbTerm = new ExcelJS.Workbook();
    await wbTerm.xlsx.load(termCourseExport.buffer as unknown as ArrayBuffer);
    const sheetTerm = wbTerm.getWorksheet("Bảng điểm")!;
    const termNames: string[] = [];
    sheetTerm.eachRow((r, rowNum) => {
      if (rowNum > 1) termNames.push(String(r.getCell(2).value));
    });
    expect(termNames).not.toContain("Học Sinh Lớp Đóng");
    expect(termNames).not.toContain("Học Sinh Bị Khóa");
  });
});
