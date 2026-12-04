import ExcelJS from "exceljs";
import { afterEach, describe, expect, it } from "vitest";
import { AttemptStatus, EnrollmentStatus, UserRole } from "@prisma/client";
import { db } from "@/lib/db";
import { ReportNotFoundError } from "@/modules/reports/errors";
import {
  exportExamProgressMatrixExcelBuffer,
  getTeacherExamProgressMatrix,
} from "@/modules/reports/matrix";
import { getTeacherReportCatalog } from "@/modules/reports/service";

describe("reports/matrix (exam progress matrix, attempt counts, branding & Excel export)", () => {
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

  it("aggregates grouped best scores, attempt counts, waiting essays, zero-attempt warnings, branding & heatmap Excel", async () => {
    const slugA = uniqueSlug("matrix-a");
    const slugB = uniqueSlug("matrix-b");

    const [tenantA, tenantB] = await Promise.all([
      db.tenant.create({
        data: {
          slug: slugA,
          name: "Không gian Cô Mai",
          isActive: true,
          siteSetting: {
            create: {
              brandName: "Lớp Toán Cô Mai",
              teacherName: "Cô Lê Thị Ngọc Mai",
              primaryColor: "#047857",
              hotlinePhone: "0983528303",
              addressText: "277/26 Nguyễn Hoàng, Đồng Nai",
            },
          },
        },
      }),
      db.tenant.create({
        data: {
          slug: slugB,
          name: "Không gian Khác",
          isActive: true,
        },
      }),
    ]);
    createdTenantIds.push(tenantA.id, tenantB.id);

    const course = await db.course.create({
      data: {
        tenantId: tenantA.id,
        slug: uniqueSlug("toan-9"),
        title: "Toán 9 Ôn thi",
        gradeLevel: "Lớp 9",
        isPublished: true,
      },
    });

    const term1 = await db.term.create({
      data: {
        courseId: course.id,
        title: "Học kì 1",
        sortOrder: 1,
      },
    });
    const chapter1 = await db.chapter.create({
      data: {
        termId: term1.id,
        title: "Chương 1: Căn thức",
        sortOrder: 1,
      },
    });
    const lesson1 = await db.lesson.create({
      data: {
        chapterId: chapter1.id,
        title: "Bài 1",
        sortOrder: 1,
      },
    });
    const lesson2 = await db.lesson.create({
      data: {
        chapterId: chapter1.id,
        title: "Bài 2",
        sortOrder: 2,
      },
    });

    const [classMon, classTue] = await Promise.all([
      db.classGroup.create({
        data: {
          tenantId: tenantA.id,
          courseId: course.id,
          name: "9A1",
          scheduleText: "Thứ 2, 4",
          joinCode: uniqueSlug("m9a1").slice(0, 12),
        },
      }),
      db.classGroup.create({
        data: {
          tenantId: tenantA.id,
          courseId: course.id,
          name: "9A2",
          scheduleText: "Ca 3, 5",
          joinCode: uniqueSlug("m9a2").slice(0, 12),
        },
      }),
    ]);

    const [stuActive, stuZero, stuWaiting, stuUnmatched] = await Promise.all([
      db.user.create({
        data: {
          tenantId: tenantA.id,
          role: UserRole.STUDENT,
          phone: "0911000001",
          fullName: "Nguyễn Quốc Huy",
        },
      }),
      db.user.create({
        data: {
          tenantId: tenantA.id,
          role: UserRole.STUDENT,
          phone: "0911000002",
          fullName: "=SUM(1,2)", // also tests Excel formula injection sanitization
        },
      }),
      db.user.create({
        data: {
          tenantId: tenantA.id,
          role: UserRole.STUDENT,
          phone: "0911000003",
          fullName: "Trần Bảo Anh",
        },
      }),
      db.user.create({
        data: {
          tenantId: tenantA.id,
          role: UserRole.STUDENT,
          phone: "0911000004",
          fullName: "Lê Ngoài Lớp",
        },
      }),
    ]);

    await db.enrollment.createMany({
      data: [
        {
          userId: stuActive.id,
          classGroupId: classMon.id,
          status: EnrollmentStatus.ACTIVE,
        },
        {
          userId: stuZero.id,
          classGroupId: classMon.id,
          status: EnrollmentStatus.ACTIVE,
        },
        {
          userId: stuWaiting.id,
          classGroupId: classTue.id,
          status: EnrollmentStatus.ACTIVE,
        },
      ],
    });

    const [exam1, exam2, examDraft] = await Promise.all([
      db.exam.create({
        data: {
          tenantId: tenantA.id,
          courseId: course.id,
          lessonId: lesson1.id,
          title: "T1 - Đề ôn số 1",
          examPdfKey: `tenants/${tenantA.id}/exams/2026/12/t1.pdf`,
          questionsSchemaJson: { part1: [], part2: [], part3: [], part4: [] },
          answerKeyJson: { part1: {}, part2: {}, part3: {} },
          durationMinutes: 45,
          totalMaxScore: 10,
          isPublished: true,
        },
      }),
      db.exam.create({
        data: {
          tenantId: tenantA.id,
          courseId: course.id,
          lessonId: lesson2.id,
          title: "T2 - Đề ôn số 2",
          examPdfKey: `tenants/${tenantA.id}/exams/2026/12/t2.pdf`,
          questionsSchemaJson: { part1: [], part2: [], part3: [], part4: [] },
          answerKeyJson: { part1: {}, part2: {}, part3: {} },
          durationMinutes: 45,
          totalMaxScore: 20,
          isPublished: true,
        },
      }),
      db.exam.create({
        data: {
          tenantId: tenantA.id,
          courseId: course.id,
          lessonId: lesson2.id,
          title: "T3 - Đề nháp",
          examPdfKey: `tenants/${tenantA.id}/exams/2026/12/t3.pdf`,
          questionsSchemaJson: { part1: [], part2: [], part3: [], part4: [] },
          answerKeyJson: { part1: {}, part2: {}, part3: {} },
          durationMinutes: 45,
          totalMaxScore: 10,
          isPublished: false,
        },
      }),
    ]);

    // stuActive took exam1 TWICE (6.5 then 9.5 -> best=9.5, count=2) and exam2 ONCE (17/20 -> 8.5 on scale 10)
    await db.examAttempt.createMany({
      data: [
        {
          examId: exam1.id,
          userId: stuActive.id,
          classGroupId: classMon.id,
          status: AttemptStatus.GRADED,
          autoScore: 6.5,
          totalScore: 6.5,
          submittedAt: new Date("2026-11-28T09:00:00Z"),
        },
        {
          examId: exam1.id,
          userId: stuActive.id,
          classGroupId: classMon.id,
          status: AttemptStatus.GRADED,
          autoScore: 9.5,
          totalScore: 9.5,
          submittedAt: new Date("2026-11-30T10:00:00Z"),
        },
        {
          examId: exam2.id,
          userId: stuActive.id,
          classGroupId: classMon.id,
          status: AttemptStatus.SUBMITTED,
          autoScore: 17,
          totalScore: 17,
          submittedAt: new Date("2026-11-29T10:00:00Z"),
        },
        // stuWaiting has a WAITING_ESSAY attempt on exam1
        {
          examId: exam1.id,
          userId: stuWaiting.id,
          classGroupId: classTue.id,
          status: AttemptStatus.WAITING_ESSAY,
          autoScore: 6,
          totalScore: null,
          submittedAt: new Date("2026-11-30T11:00:00Z"),
        },
        // stuUnmatched has a GRADED attempt on exam2
        {
          examId: exam2.id,
          userId: stuUnmatched.id,
          status: AttemptStatus.GRADED,
          autoScore: 8,
          totalScore: 8,
          submittedAt: new Date("2026-11-27T11:00:00Z"),
        },
        // Draft exam attempt ignored when includeDraftExams=false
        {
          examId: examDraft.id,
          userId: stuZero.id,
          status: AttemptStatus.GRADED,
          autoScore: 10,
          totalScore: 10,
          submittedAt: new Date("2026-11-30T12:00:00Z"),
        },
      ],
    });

    // Catalog should return courses + course-linked terms & chapters
    const catalog = await getTeacherReportCatalog(db, tenantA.id);
    expect(catalog.courses).toHaveLength(1);
    expect(catalog.terms[0]?.courseId).toBe(course.id);
    expect(catalog.chapters[0]?.courseId).toBe(course.id);

    // Cross-tenant isolation check
    await expect(
      getTeacherExamProgressMatrix(db, {
        tenantId: tenantB.id,
        courseId: course.id,
      })
    ).rejects.toThrow(ReportNotFoundError);

    const matrix = await getTeacherExamProgressMatrix(db, {
      tenantId: tenantA.id,
      courseId: course.id,
    });

    expect(matrix.brand.brandName).toBe("Lớp Toán Cô Mai");
    expect(matrix.brand.teacherName).toBe("Cô Lê Thị Ngọc Mai");
    expect(matrix.brand.primaryColor).toBe("#047857");
    expect(matrix.brand.hotlinePhone).toBe("0983528303");
    expect(matrix.brand.addressText).toBe("277/26 Nguyễn Hoàng, Đồng Nai");

    expect(matrix.exams.map((e) => e.shortLabel)).toEqual(["T1", "T2"]);
    expect(matrix.groups).toHaveLength(3); // 9A1, 9A2, unmatched
    expect(matrix.groups[2]?.isUnmatchedGroup).toBe(true);

    const groupMon = matrix.groups[0]!;
    const huyRow = groupMon.rows.find((r) => r.studentId === stuActive.id)!;
    const zeroRow = groupMon.rows.find((r) => r.studentId === stuZero.id)!;

    expect(huyRow.hasAnyAttempt).toBe(true);
    expect(huyRow.completedExamCount).toBe(2);
    expect(huyRow.totalAttemptCount).toBe(3); // 2 attempts on exam1 + 1 on exam2
    expect(huyRow.averageScore10).toBe(9); // (9.5 + 8.5) / 2
    expect(huyRow.cells[exam1.id]?.bestNormalized10).toBe(9.5);
    expect(huyRow.cells[exam1.id]?.attemptCount).toBe(2);
    expect(huyRow.cells[exam1.id]?.tier).toBe("HIGH");
    expect(huyRow.cells[exam2.id]?.bestNormalized10).toBe(8.5);
    expect(huyRow.cells[exam2.id]?.tier).toBe("MEDIUM");

    expect(zeroRow.hasAnyAttempt).toBe(false);
    expect(zeroRow.completedExamCount).toBe(0);
    expect(zeroRow.totalAttemptCount).toBe(0);

    const waitingRow = matrix.groups[1]!.rows[0]!;
    expect(waitingRow.cells[exam1.id]?.hasWaitingEssay).toBe(true);
    expect(waitingRow.cells[exam1.id]?.tier).toBe("WAITING_ESSAY");
    expect(waitingRow.averageScore10).toBeNull();

    expect(matrix.completedCountByExam[exam1.id]).toBe(2); // stuActive + stuWaiting
    expect(matrix.completedCountByExam[exam2.id]).toBe(2); // stuActive + stuUnmatched
    expect(matrix.summary.totalStudents).toBe(4);
    expect(matrix.summary.zeroAttemptStudentCount).toBe(1);
    expect(matrix.summary.totalCompletedSubmissions).toBe(4);
    expect(matrix.summary.totalAttemptSubmissions).toBe(5);
    expect(matrix.zaloReminderText).toContain("=SUM(1,2)");

    // Filter by single classGroupId omits unmatched group
    const filteredByClass = await getTeacherExamProgressMatrix(db, {
      tenantId: tenantA.id,
      courseId: course.id,
      chapterId: chapter1.id,
      classGroupId: classMon.id,
    });
    expect(filteredByClass.groups).toHaveLength(1);
    expect(filteredByClass.scopeTitle).toContain("Chương 1: Căn thức");

    // Excel export check
    const { buffer, filename } = await exportExamProgressMatrixExcelBuffer(db, {
      tenantId: tenantA.id,
      courseId: course.id,
    });
    expect(filename).toContain("bang-tong-hop");
    expect(filename.endsWith(".xlsx")).toBe(true);

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(
      buffer as unknown as Parameters<ExcelJS.Xlsx["load"]>[0]
    );
    expect(workbook.worksheets.map((ws) => ws.name)).toEqual([
      "Bảng tổng hợp",
      "Danh sách đề",
    ]);

    const mainWs = workbook.getWorksheet("Bảng tổng hợp")!;
    const cellTexts: string[] = [];
    mainWs.eachRow((row) => {
      row.eachCell((cell) => {
        if (cell.value !== null && cell.value !== undefined) {
          cellTexts.push(String(cell.value));
        }
      });
    });

    expect(cellTexts.some((t) => t.includes("Lớp Toán Cô Mai"))).toBe(true);
    expect(cellTexts.some((t) => t === "'=SUM(1,2)")).toBe(true);
    expect(cellTexts.some((t) => t === "CHƯA LÀM ĐỀ NÀO")).toBe(true);
    expect(cellTexts.some((t) => t === "Số HS đã làm")).toBe(true);
  });

  it("deduplicates dual-enrolled students in course-wide summary & completedCountByExam and excludes suspended users", async () => {
    const tenant = await db.tenant.create({
      data: { slug: uniqueSlug("matrix-dedup"), name: "Dedup", isActive: true },
    });
    createdTenantIds.push(tenant.id);

    const course = await db.course.create({
      data: {
        tenantId: tenant.id,
        slug: uniqueSlug("c-dedup"),
        title: "Toán 12",
        isPublished: true,
      },
    });
    const term = await db.term.create({
      data: { courseId: course.id, title: "HK1", sortOrder: 1 },
    });
    const chapter = await db.chapter.create({
      data: { termId: term.id, title: "C1", sortOrder: 1 },
    });
    const lesson = await db.lesson.create({
      data: { chapterId: chapter.id, title: "B1", sortOrder: 1 },
    });
    const [cg1, cg2] = await Promise.all([
      db.classGroup.create({
        data: {
          tenantId: tenant.id,
          courseId: course.id,
          name: "Ca 1",
          joinCode: uniqueSlug("ca1").slice(0, 12),
        },
      }),
      db.classGroup.create({
        data: {
          tenantId: tenant.id,
          courseId: course.id,
          name: "Ca 2",
          joinCode: uniqueSlug("ca2").slice(0, 12),
        },
      }),
    ]);

    const [dualDone, dualZero, suspendedStu] = await Promise.all([
      db.user.create({
        data: {
          tenantId: tenant.id,
          role: UserRole.STUDENT,
          phone: "0961000001",
          fullName: "Học Sinh Hai Lớp Đã Làm",
          isActive: true,
        },
      }),
      db.user.create({
        data: {
          tenantId: tenant.id,
          role: UserRole.STUDENT,
          phone: "0961000002",
          fullName: "Học Sinh Hai Lớp Chưa Làm",
          isActive: true,
        },
      }),
      db.user.create({
        data: {
          tenantId: tenant.id,
          role: UserRole.STUDENT,
          phone: "0961000003",
          fullName: "Học Sinh Bị Khóa",
          isActive: false,
        },
      }),
    ]);

    await db.enrollment.createMany({
      data: [
        { userId: dualDone.id, classGroupId: cg1.id, status: EnrollmentStatus.ACTIVE },
        { userId: dualDone.id, classGroupId: cg2.id, status: EnrollmentStatus.ACTIVE },
        { userId: dualZero.id, classGroupId: cg1.id, status: EnrollmentStatus.ACTIVE },
        { userId: dualZero.id, classGroupId: cg2.id, status: EnrollmentStatus.ACTIVE },
        { userId: suspendedStu.id, classGroupId: cg1.id, status: EnrollmentStatus.ACTIVE },
      ],
    });

    const exam = await db.exam.create({
      data: {
        tenantId: tenant.id,
        courseId: course.id,
        lessonId: lesson.id,
        title: "Đề 1",
        examPdfKey: `tenants/${tenant.id}/exams/2026/12/d1.pdf`,
        questionsSchemaJson: { part1: [], part2: [], part3: [], part4: [] },
        answerKeyJson: { part1: {}, part2: {}, part3: {} },
        durationMinutes: 45,
        totalMaxScore: 10,
        isPublished: true,
      },
    });

    await db.examAttempt.createMany({
      data: [
        {
          examId: exam.id,
          userId: dualDone.id,
          classGroupId: cg1.id,
          status: AttemptStatus.GRADED,
          autoScore: 9,
          totalScore: 9,
          submittedAt: new Date("2026-12-01T10:00:00Z"),
        },
        {
          examId: exam.id,
          userId: suspendedStu.id,
          classGroupId: cg1.id,
          status: AttemptStatus.GRADED,
          autoScore: 10,
          totalScore: 10,
          submittedAt: new Date("2026-12-01T10:05:00Z"),
        },
      ],
    });

    const matrix = await getTeacherExamProgressMatrix(db, {
      tenantId: tenant.id,
      courseId: course.id,
    });

    // Suspended student excluded from groups
    for (const grp of matrix.groups) {
      expect(grp.rows.map((r) => r.studentId)).not.toContain(suspendedStu.id);
    }

    // 2 unique active students (dualDone + dualZero), NOT 4!
    expect(matrix.summary.totalStudents).toBe(2);
    expect(matrix.summary.zeroAttemptStudentCount).toBe(1);
    expect(matrix.summary.totalCompletedSubmissions).toBe(1);
    expect(matrix.summary.totalAttemptSubmissions).toBe(1);
    expect(matrix.completedCountByExam[exam.id]).toBe(1);
  });
});
