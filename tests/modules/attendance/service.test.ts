import { afterEach, describe, expect, it } from "vitest";
import {
  AttendanceStatus,
  EnrollmentStatus,
  UserRole,
} from "@prisma/client";
import { db } from "@/lib/db";
import {
  AttendanceNotFoundError,
  AttendanceValidationError,
} from "@/modules/attendance/errors";
import {
  getClassMonthlyAttendanceSummary,
  getClassSessionDetail,
  getStudentAttendanceHistory,
  listClassSessions,
  openOrGetClassSession,
  updateAttendanceRecords,
  updateClassSessionMeta,
} from "@/modules/attendance/service";
import {
  createChapter,
  createLesson,
  createTerm,
  updateChapter,
} from "@/modules/courses/curriculum";
import {
  createClassGroup,
  createCourse,
  updateClassGroup,
} from "@/modules/courses/service";

describe("attendance/service (PGlite integration: roll-call, makeup lessons, tenant & class guards)", () => {
  const createdTenantIds: string[] = [];

  function uniqueSlug(prefix: string) {
    return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  }

  async function seedTenant(prefix: string) {
    const slug = uniqueSlug(prefix);
    const tenant = await db.tenant.create({
      data: { slug, name: `Workspace ${slug}`, isActive: true },
    });
    createdTenantIds.push(tenant.id);

    const teacher = await db.user.create({
      data: {
        tenantId: tenant.id,
        role: UserRole.TEACHER,
        phone: `09${Math.floor(10_000_000 + Math.random() * 89_999_999)}`,
        fullName: `Cô giáo ${prefix}`,
        isActive: true,
      },
    });

    const createStudent = async (fullName: string) =>
      db.user.create({
        data: {
          tenantId: tenant.id,
          role: UserRole.STUDENT,
          phone: `09${Math.floor(10_000_000 + Math.random() * 89_999_999)}`,
          fullName,
          isActive: true,
        },
      });

    return { tenant, teacher, createStudent };
  }

  afterEach(async () => {
    if (createdTenantIds.length > 0) {
      await db.tenant.deleteMany({
        where: { id: { in: createdTenantIds } },
      });
      createdTenantIds.length = 0;
    }
  });

  it("opens a session with PRESENT for ACTIVE students only, reopens idempotently without overwriting, and appends newly ACTIVE students", async () => {
    const { tenant, teacher, createStudent } = await seedTenant("att-open");
    const { defaultClassGroup } = await createCourse(db, {
      tenantId: tenant.id,
      title: "Toán 12",
      isPublished: true,
    });

    const active1 = await createStudent("Nguyễn An");
    const active2 = await createStudent("Trần Bình");
    const pendingStudent = await createStudent("Lê Chờ Duyệt");
    const suspendedStudent = await createStudent("Phạm Tạm Khóa");

    await db.enrollment.createMany({
      data: [
        { userId: active1.id, classGroupId: defaultClassGroup.id, status: EnrollmentStatus.ACTIVE },
        { userId: active2.id, classGroupId: defaultClassGroup.id, status: EnrollmentStatus.ACTIVE },
        { userId: pendingStudent.id, classGroupId: defaultClassGroup.id, status: EnrollmentStatus.PENDING },
        { userId: suspendedStudent.id, classGroupId: defaultClassGroup.id, status: EnrollmentStatus.SUSPENDED },
      ],
    });

    const session1 = await openOrGetClassSession(db, {
      tenantId: tenant.id,
      teacherId: teacher.id,
      classGroupId: defaultClassGroup.id,
      sessionDate: "2026-12-01",
    });

    expect(session1.records).toHaveLength(2);
    expect(session1.records.every((r) => r.status === AttendanceStatus.PRESENT)).toBe(true);
    expect(session1.counts.presentCount).toBe(2);

    // Teacher marks active1 as ABSENT with a note and active2 as LATE
    const afterUpdate = await updateAttendanceRecords(db, {
      tenantId: tenant.id,
      teacherId: teacher.id,
      sessionId: session1.id,
      updates: [
        { studentId: active1.id, status: AttendanceStatus.ABSENT, note: "Vắng không báo" },
        { studentId: active2.id, status: AttendanceStatus.LATE, note: "Đến muộn 10p" },
      ],
    });
    expect(afterUpdate.counts.absentCount).toBe(1);
    expect(afterUpdate.counts.lateCount).toBe(1);

    // Note > 200 chars is rejected
    await expect(
      updateAttendanceRecords(db, {
        tenantId: tenant.id,
        teacherId: teacher.id,
        sessionId: session1.id,
        updates: [
          { studentId: active1.id, status: AttendanceStatus.ABSENT, note: "a".repeat(201) },
        ],
      })
    ).rejects.toThrow(AttendanceValidationError);

    // Now approve pendingStudent -> ACTIVE after session was opened
    await db.enrollment.updateMany({
      where: { userId: pendingStudent.id, classGroupId: defaultClassGroup.id },
      data: { status: EnrollmentStatus.ACTIVE },
    });

    // Reopen the same session -> no duplicate session, existing ABSENT/LATE preserved, newly ACTIVE student gets PRESENT!
    const reopened = await openOrGetClassSession(db, {
      tenantId: tenant.id,
      teacherId: teacher.id,
      classGroupId: defaultClassGroup.id,
      sessionDate: "2026-12-01",
    });

    expect(reopened.id).toBe(session1.id);
    expect(reopened.records).toHaveLength(3);
    const byStudent = new Map(reopened.records.map((r) => [r.studentId, r]));
    expect(byStudent.get(active1.id)?.status).toBe(AttendanceStatus.ABSENT);
    expect(byStudent.get(active1.id)?.note).toBe("Vắng không báo");
    expect(byStudent.get(active2.id)?.status).toBe(AttendanceStatus.LATE);
    expect(byStudent.get(pendingStudent.id)?.status).toBe(AttendanceStatus.PRESENT);
  });

  it("enforces strict tenant isolation and blocks marking students from wrong class, wrong tenant, or non-ACTIVE status", async () => {
    const tenantA = await seedTenant("att-iso-a");
    const tenantB = await seedTenant("att-iso-b");

    const { course: courseA, defaultClassGroup: classA1 } = await createCourse(db, {
      tenantId: tenantA.tenant.id,
      title: "Toán 12 A",
      isPublished: true,
    });
    const classA2 = await createClassGroup(db, {
      tenantId: tenantA.tenant.id,
      courseId: courseA.id,
      name: "Toán 12 - Ca B",
    });

    const studentA1 = await tenantA.createStudent("HS Lớp A1");
    const studentA2 = await tenantA.createStudent("HS Lớp A2");
    const studentPending = await tenantA.createStudent("HS Chưa Duyệt");
    const studentB = await tenantB.createStudent("HS Bên Tenant B");

    await db.enrollment.createMany({
      data: [
        { userId: studentA1.id, classGroupId: classA1.id, status: EnrollmentStatus.ACTIVE },
        { userId: studentA2.id, classGroupId: classA2.id, status: EnrollmentStatus.ACTIVE },
        { userId: studentPending.id, classGroupId: classA1.id, status: EnrollmentStatus.PENDING },
      ],
    });

    const sessionA1 = await openOrGetClassSession(db, {
      tenantId: tenantA.tenant.id,
      teacherId: tenantA.teacher.id,
      classGroupId: classA1.id,
      sessionDate: "2026-12-02",
    });

    // Teacher B cannot read/list/update/summarize Tenant A's class or session
    await expect(
      openOrGetClassSession(db, {
        tenantId: tenantB.tenant.id,
        teacherId: tenantB.teacher.id,
        classGroupId: classA1.id,
        sessionDate: "2026-12-02",
      })
    ).rejects.toThrow(AttendanceNotFoundError);

    await expect(
      getClassSessionDetail(db, {
        tenantId: tenantB.tenant.id,
        sessionId: sessionA1.id,
      })
    ).rejects.toThrow(AttendanceNotFoundError);

    await expect(
      listClassSessions(db, {
        tenantId: tenantB.tenant.id,
        classGroupId: classA1.id,
      })
    ).rejects.toThrow(AttendanceNotFoundError);

    await expect(
      getClassMonthlyAttendanceSummary(db, {
        tenantId: tenantB.tenant.id,
        classGroupId: classA1.id,
        month: "2026-12",
      })
    ).rejects.toThrow(AttendanceNotFoundError);

    // Wrong class student (enrolled in classA2, NOT classA1) rejected!
    await expect(
      updateAttendanceRecords(db, {
        tenantId: tenantA.tenant.id,
        teacherId: tenantA.teacher.id,
        sessionId: sessionA1.id,
        updates: [{ studentId: studentA2.id, status: AttendanceStatus.ABSENT }],
      })
    ).rejects.toThrow(AttendanceValidationError);

    // PENDING student in classA1 rejected!
    await expect(
      updateAttendanceRecords(db, {
        tenantId: tenantA.tenant.id,
        teacherId: tenantA.teacher.id,
        sessionId: sessionA1.id,
        updates: [{ studentId: studentPending.id, status: AttendanceStatus.ABSENT }],
      })
    ).rejects.toThrow(AttendanceValidationError);

    // Cross-tenant student (studentB) rejected!
    await expect(
      updateAttendanceRecords(db, {
        tenantId: tenantA.tenant.id,
        teacherId: tenantA.teacher.id,
        sessionId: sessionA1.id,
        updates: [{ studentId: studentB.id, status: AttendanceStatus.ABSENT }],
      })
    ).rejects.toThrow(AttendanceValidationError);

    // DB-level composite FK rejects mismatched tenantId between AttendanceRecord and ClassSession
    await expect(
      db.attendanceRecord.create({
        data: {
          tenantId: tenantB.tenant.id,
          sessionId: sessionA1.id,
          studentId: studentB.id,
          status: AttendanceStatus.PRESENT,
        },
      })
    ).rejects.toThrow();

    // Student A2 sees 0 records from classA1
    const historyA2 = await getStudentAttendanceHistory(db, {
      tenantId: tenantA.tenant.id,
      userId: studentA2.id,
      month: "2026-12",
    });
    expect(historyA2.records).toHaveLength(0);
  });

  it("links makeup Lessons within same tenant/course, respects publish/lock access rules, and tracks cross-month absence streaks + scheduleText", async () => {
    const tenantA = await seedTenant("att-makeup-a");
    const tenantB = await seedTenant("att-makeup-b");

    const { course: courseA, defaultClassGroup: classA } = await createCourse(db, {
      tenantId: tenantA.tenant.id,
      title: "Toán 12 Chuyên đề",
      isPublished: true,
    });
    await updateClassGroup(db, {
      tenantId: tenantA.tenant.id,
      classGroupId: classA.id,
      scheduleText: "Thứ 2 & Thứ 5 · 17:30–19:30 · Phòng 2",
    });

    const termA = await createTerm(db, {
      tenantId: tenantA.tenant.id,
      courseId: courseA.id,
      title: "Học kỳ 1",
    });
    const chapterA = await createChapter(db, {
      tenantId: tenantA.tenant.id,
      termId: termA.id,
      title: "Chương 1: Nguyên hàm",
    });
    const lessonA = await createLesson(db, {
      tenantId: tenantA.tenant.id,
      chapterId: chapterA.id,
      title: "Bài 1: Nguyên hàm cơ bản",
    });

    // Cross-tenant lesson (Tenant B)
    const { course: courseB } = await createCourse(db, {
      tenantId: tenantB.tenant.id,
      title: "Lý 12",
      isPublished: true,
    });
    const termB = await createTerm(db, {
      tenantId: tenantB.tenant.id,
      courseId: courseB.id,
      title: "HK1",
    });
    const chapterB = await createChapter(db, {
      tenantId: tenantB.tenant.id,
      termId: termB.id,
      title: "Chương 1",
    });
    const lessonB = await createLesson(db, {
      tenantId: tenantB.tenant.id,
      chapterId: chapterB.id,
      title: "Bài bên Tenant B",
    });

    const studentAbsent = await tenantA.createStudent("Nguyễn Vắng");
    const studentPresent = await tenantA.createStudent("Trần Đi Đủ");
    await db.enrollment.createMany({
      data: [
        { userId: studentAbsent.id, classGroupId: classA.id, status: EnrollmentStatus.ACTIVE },
        { userId: studentPresent.id, classGroupId: classA.id, status: EnrollmentStatus.ACTIVE },
      ],
    });

    // Session 1 at end of Nov (2026-11-30) -> studentAbsent is ABSENT
    const sessionNov = await openOrGetClassSession(db, {
      tenantId: tenantA.tenant.id,
      teacherId: tenantA.teacher.id,
      classGroupId: classA.id,
      sessionDate: "2026-11-30",
    });
    await updateAttendanceRecords(db, {
      tenantId: tenantA.tenant.id,
      teacherId: tenantA.teacher.id,
      sessionId: sessionNov.id,
      updates: [
        { studentId: studentAbsent.id, status: AttendanceStatus.ABSENT },
      ],
    });

    // Session 2 at start of Dec (2026-12-01) -> studentAbsent is ABSENT again (2 consecutive across month boundary!)
    const sessionDec = await openOrGetClassSession(db, {
      tenantId: tenantA.tenant.id,
      teacherId: tenantA.teacher.id,
      classGroupId: classA.id,
      sessionDate: "2026-12-01",
    });

    // Cannot attach Tenant B's lesson!
    await expect(
      updateClassSessionMeta(db, {
        tenantId: tenantA.tenant.id,
        sessionId: sessionDec.id,
        lessonId: lessonB.id,
      })
    ).rejects.toThrow(AttendanceValidationError);

    // Attach valid Tenant A lesson
    const withLesson = await updateClassSessionMeta(db, {
      tenantId: tenantA.tenant.id,
      sessionId: sessionDec.id,
      lessonId: lessonA.id,
    });
    expect(withLesson.lesson?.id).toBe(lessonA.id);

    await updateAttendanceRecords(db, {
      tenantId: tenantA.tenant.id,
      teacherId: tenantA.teacher.id,
      sessionId: sessionDec.id,
      updates: [
        { studentId: studentAbsent.id, status: AttendanceStatus.ABSENT },
        { studentId: studentPresent.id, status: AttendanceStatus.MAKEUP },
      ],
    });

    // Monthly summary for December: only 1 session in Dec, yet cross-month streak warning is TRUE for studentAbsent!
    const decSummary = await getClassMonthlyAttendanceSummary(db, {
      tenantId: tenantA.tenant.id,
      classGroupId: classA.id,
      month: "2026-12",
    });
    expect(decSummary.totalSessionsInMonth).toBe(1);
    expect(decSummary.classGroup.scheduleText).toBe(
      "Thứ 2 & Thứ 5 · 17:30–19:30 · Phòng 2"
    );

    const absentRow = decSummary.students.find(
      (s) => s.student.id === studentAbsent.id
    )!;
    expect(absentRow.attendedCount).toBe(0);
    expect(absentRow.absentCount).toBe(1);
    expect(absentRow.currentUnexcusedStreak).toBe(2);
    expect(absentRow.hasConsecutiveAbsenceWarning).toBe(true);

    const presentRow = decSummary.students.find(
      (s) => s.student.id === studentPresent.id
    )!;
    expect(presentRow.attendedCount).toBe(1); // MAKEUP counts as attended!
    expect(presentRow.makeupCount).toBe(1);
    expect(presentRow.hasConsecutiveAbsenceWarning).toBe(false);

    // Student absent sees makeup lesson link & scheduleText; present student does NOT get makeup prompt
    const absentHistory = await getStudentAttendanceHistory(db, {
      tenantId: tenantA.tenant.id,
      userId: studentAbsent.id,
      month: "2026-12",
    });
    expect(absentHistory.enrolledClasses[0]?.scheduleText).toBe(
      "Thứ 2 & Thứ 5 · 17:30–19:30 · Phòng 2"
    );
    expect(absentHistory.records[0]?.makeupLesson?.lessonId).toBe(lessonA.id);
    expect(absentHistory.pendingMakeupLessons).toHaveLength(1);

    const presentHistory = await getStudentAttendanceHistory(db, {
      tenantId: tenantA.tenant.id,
      userId: studentPresent.id,
      month: "2026-12",
    });
    expect(presentHistory.records[0]?.makeupLesson).toBeNull();
    expect(presentHistory.pendingMakeupLessons).toHaveLength(0);

    // Locking the chapter hides the makeup lesson link (no unauthorized exposure!)
    await updateChapter(db, {
      tenantId: tenantA.tenant.id,
      chapterId: chapterA.id,
      unlockLocked: true,
    });
    const lockedHistory = await getStudentAttendanceHistory(db, {
      tenantId: tenantA.tenant.id,
      userId: studentAbsent.id,
      month: "2026-12",
    });
    expect(lockedHistory.records[0]?.makeupLesson).toBeNull();
    expect(lockedHistory.pendingMakeupLessons).toHaveLength(0);
  });
});
