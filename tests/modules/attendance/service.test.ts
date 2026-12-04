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
  deleteClassSession,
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

describe("attendance/service hardening (phase 5.5 integration)", () => {
  const hardeningTenantIds: string[] = [];

  async function setupHardeningFixture(prefix: string) {
    const slug = `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const tenant = await db.tenant.create({
      data: { slug, name: `Workspace ${slug}`, isActive: true },
    });
    hardeningTenantIds.push(tenant.id);

    const { UserRole: PrismaUserRole, EnrollmentStatus: PrismaEnrollmentStatus } =
      await import("@prisma/client");
    const { createCourse: createCourseFn } = await import("@/modules/courses/service");
    const {
      createTerm: createTermFn,
      createChapter: createChapterFn,
      createLesson: createLessonFn,
    } = await import("@/modules/courses/curriculum");

    const randBase = Math.floor(10_000_000 + Math.random() * 80_000_000);
    const teacher = await db.user.create({
      data: {
        tenantId: tenant.id,
        role: PrismaUserRole.TEACHER,
        phone: `09${randBase + 1}`,
        fullName: "Cô Giáo Test",
        isActive: true,
        mustChangePassword: false,
      },
    });
    const student = await db.user.create({
      data: {
        tenantId: tenant.id,
        role: PrismaUserRole.STUDENT,
        phone: `09${randBase + 2}`,
        fullName: "Học Sinh Test",
        isActive: true,
        mustChangePassword: false,
      },
    });

    const { course, defaultClassGroup } = await createCourseFn(db, {
      tenantId: tenant.id,
      title: "Toán 12 Hardening",
      isPublished: true,
    });
    await db.enrollment.create({
      data: {
        userId: student.id,
        classGroupId: defaultClassGroup.id,
        status: PrismaEnrollmentStatus.ACTIVE,
      },
    });
    const term = await createTermFn(db, {
      tenantId: tenant.id,
      courseId: course.id,
      title: "HK1",
    });
    const chapter = await createChapterFn(db, {
      tenantId: tenant.id,
      termId: term.id,
      title: "Chương 1",
    });
    const lesson = await createLessonFn(db, {
      tenantId: tenant.id,
      chapterId: chapter.id,
      title: "Bài 1",
    });

    return { tenant, teacher, student, course, classGroup: defaultClassGroup, term, chapter, lesson };
  }

  afterEach(async () => {
    if (hardeningTenantIds.length > 0) {
      await db.tenant.deleteMany({
        where: { id: { in: hardeningTenantIds } },
      });
      hardeningTenantIds.length = 0;
    }
  });

  it("preserves >=2 prior unexcused ABSENT warning when opening a new session with default PRESENT until explicitly saved", async () => {
    const fx = await setupHardeningFixture("att-open-warn");
    const {
      openOrGetClassSession: openSessionFn,
      updateAttendanceRecords: updateRecordsFn,
    } = await import("@/modules/attendance/service");

    const day1 = await openSessionFn(db, {
      tenantId: fx.tenant.id,
      teacherId: fx.teacher.id,
      classGroupId: fx.classGroup.id,
      sessionDate: "2026-12-01",
    });
    await updateRecordsFn(db, {
      tenantId: fx.tenant.id,
      teacherId: fx.teacher.id,
      sessionId: day1.id,
      updates: [{ studentId: fx.student.id, status: AttendanceStatus.ABSENT }],
    });

    const day2 = await openSessionFn(db, {
      tenantId: fx.tenant.id,
      teacherId: fx.teacher.id,
      classGroupId: fx.classGroup.id,
      sessionDate: "2026-12-03",
    });
    await updateRecordsFn(db, {
      tenantId: fx.tenant.id,
      teacherId: fx.teacher.id,
      sessionId: day2.id,
      updates: [{ studentId: fx.student.id, status: AttendanceStatus.ABSENT }],
    });

    // Opening Day 3 creates default PRESENT row, must preserve Day1+Day2 streak = 2
    const day3Opened = await openSessionFn(db, {
      tenantId: fx.tenant.id,
      teacherId: fx.teacher.id,
      classGroupId: fx.classGroup.id,
      sessionDate: "2026-12-05",
    });
    expect(day3Opened.records[0]?.status).toBe(AttendanceStatus.PRESENT);
    expect(day3Opened.records[0]?.consecutiveUnexcusedAbsences).toBe(2);
    expect(day3Opened.records[0]?.hasConsecutiveAbsenceWarning).toBe(true);

    // Marking Day 3 ABSENT advances streak to 3
    const day3Absent = await updateRecordsFn(db, {
      tenantId: fx.tenant.id,
      teacherId: fx.teacher.id,
      sessionId: day3Opened.id,
      updates: [{ studentId: fx.student.id, status: AttendanceStatus.ABSENT }],
    });
    expect(day3Absent.records[0]?.consecutiveUnexcusedAbsences).toBe(3);
    expect(day3Absent.records[0]?.hasConsecutiveAbsenceWarning).toBe(true);

    // Marking Day 3 PRESENT breaks the prior streak for subsequent sessions (Day 4)
    await updateRecordsFn(db, {
      tenantId: fx.tenant.id,
      teacherId: fx.teacher.id,
      sessionId: day3Opened.id,
      updates: [{ studentId: fx.student.id, status: AttendanceStatus.PRESENT }],
    });
    const day4Opened = await openSessionFn(db, {
      tenantId: fx.tenant.id,
      teacherId: fx.teacher.id,
      classGroupId: fx.classGroup.id,
      sessionDate: "2026-12-07",
    });
    expect(day4Opened.records[0]?.consecutiveUnexcusedAbsences).toBe(0);
    expect(day4Opened.records[0]?.hasConsecutiveAbsenceWarning).toBe(false);
  });

  it("bounds monthly summary consecutive absence streaks by month end so Dec sessions do not clear Nov warnings", async () => {
    const fx = await setupHardeningFixture("att-month-bound");
    const {
      openOrGetClassSession: openSessionFn,
      updateAttendanceRecords: updateRecordsFn,
      getClassMonthlyAttendanceSummary: getMonthlyFn,
    } = await import("@/modules/attendance/service");

    const nov1 = await openSessionFn(db, {
      tenantId: fx.tenant.id,
      teacherId: fx.teacher.id,
      classGroupId: fx.classGroup.id,
      sessionDate: "2026-11-20",
    });
    await updateRecordsFn(db, {
      tenantId: fx.tenant.id,
      teacherId: fx.teacher.id,
      sessionId: nov1.id,
      updates: [{ studentId: fx.student.id, status: AttendanceStatus.ABSENT }],
    });

    const nov2 = await openSessionFn(db, {
      tenantId: fx.tenant.id,
      teacherId: fx.teacher.id,
      classGroupId: fx.classGroup.id,
      sessionDate: "2026-11-25",
    });
    await updateRecordsFn(db, {
      tenantId: fx.tenant.id,
      teacherId: fx.teacher.id,
      sessionId: nov2.id,
      updates: [{ studentId: fx.student.id, status: AttendanceStatus.ABSENT }],
    });

    const dec1 = await openSessionFn(db, {
      tenantId: fx.tenant.id,
      teacherId: fx.teacher.id,
      classGroupId: fx.classGroup.id,
      sessionDate: "2026-12-02",
    });
    await updateRecordsFn(db, {
      tenantId: fx.tenant.id,
      teacherId: fx.teacher.id,
      sessionId: dec1.id,
      updates: [{ studentId: fx.student.id, status: AttendanceStatus.PRESENT }],
    });

    const novSummary = await getMonthlyFn(db, {
      tenantId: fx.tenant.id,
      classGroupId: fx.classGroup.id,
      month: "2026-11",
    });
    expect(novSummary.students[0]?.currentUnexcusedStreak).toBe(2);
    expect(novSummary.students[0]?.hasConsecutiveAbsenceWarning).toBe(true);

    const decSummary = await getMonthlyFn(db, {
      tenantId: fx.tenant.id,
      classGroupId: fx.classGroup.id,
      month: "2026-12",
    });
    expect(decSummary.students[0]?.currentUnexcusedStreak).toBe(0);
    expect(decSummary.students[0]?.hasConsecutiveAbsenceWarning).toBe(false);
  });

  it("enforces tuition paywall on student makeup lesson links while preserving isFreePreview and sessionNote", async () => {
    const fx = await setupHardeningFixture("att-paywall");
    const { BillingMode, InvoiceStatus } = await import("@prisma/client");
    const { createLesson: createLessonFn } = await import("@/modules/courses/curriculum");
    const {
      openOrGetClassSession: openSessionFn,
      updateClassSession: updateSessionFn,
      getStudentAttendanceHistory: getStudentHistoryFn,
    } = await import("@/modules/attendance/service");

    const freeLesson = await createLessonFn(db, {
      tenantId: fx.tenant.id,
      chapterId: fx.chapter.id,
      title: "Bài mở đầu (Miễn phí)",
      isFreePreview: true,
    });

    await db.classGroup.update({
      where: { id: fx.classGroup.id },
      data: { billingMode: BillingMode.MONTHLY, tuitionAmount: 500_000 },
    });
    const cycle = await db.billingCycle.create({
      data: {
        classGroupId: fx.classGroup.id,
        title: "Tháng 12/2026",
        amount: 500_000,
        dueDate: new Date("2026-12-15T10:00:00.000Z"),
        graceDays: 5,
        periodMonth: "2026-12",
      },
    });
    const invoice = await db.tuitionInvoice.create({
      data: {
        tenantId: fx.tenant.id,
        userId: fx.student.id,
        classGroupId: fx.classGroup.id,
        billingCycleId: cycle.id,
        transferCode: `HP ATT${Date.now().toString().slice(-4)}`,
        amount: 500_000,
        status: InvoiceStatus.UNPAID,
      },
    });

    const paidSession = await openSessionFn(db, {
      tenantId: fx.tenant.id,
      teacherId: fx.teacher.id,
      classGroupId: fx.classGroup.id,
      sessionDate: "2026-12-03",
    });
    await updateSessionFn(db, {
      tenantId: fx.tenant.id,
      teacherId: fx.teacher.id,
      sessionId: paidSession.id,
      lessonId: fx.lesson.id,
      note: "Ôn tập Chương 1",
      updates: [{ studentId: fx.student.id, status: AttendanceStatus.ABSENT }],
    });

    const freeSession = await openSessionFn(db, {
      tenantId: fx.tenant.id,
      teacherId: fx.teacher.id,
      classGroupId: fx.classGroup.id,
      sessionDate: "2026-12-05",
    });
    await updateSessionFn(db, {
      tenantId: fx.tenant.id,
      teacherId: fx.teacher.id,
      sessionId: freeSession.id,
      lessonId: freeLesson.id,
      note: "Bài mở đầu",
      updates: [{ studentId: fx.student.id, status: AttendanceStatus.ABSENT }],
    });

    // Unpaid: free preview makeup is visible, paid makeup is blocked, sessionNote shown on both
    const unpaidHistory = await getStudentHistoryFn(db, {
      tenantId: fx.tenant.id,
      userId: fx.student.id,
      month: "2026-12",
    });
    const paidRec = unpaidHistory.records.find((r) => r.sessionDate === "2026-12-03");
    const freeRec = unpaidHistory.records.find((r) => r.sessionDate === "2026-12-05");
    expect(paidRec?.sessionNote).toBe("Ôn tập Chương 1");
    expect(paidRec?.makeupLesson).toBeNull();
    expect(freeRec?.sessionNote).toBe("Bài mở đầu");
    expect(freeRec?.makeupLesson?.lessonId).toBe(freeLesson.id);
    expect(unpaidHistory.pendingMakeupLessons.map((m) => m.lessonId)).toEqual([
      freeLesson.id,
    ]);

    // Approved: paid makeup unlocks too
    await db.tuitionInvoice.update({
      where: { id: invoice.id },
      data: { status: InvoiceStatus.APPROVED },
    });
    const paidHistory = await getStudentHistoryFn(db, {
      tenantId: fx.tenant.id,
      userId: fx.student.id,
      month: "2026-12",
    });
    const unlockedPaidRec = paidHistory.records.find((r) => r.sessionDate === "2026-12-03");
    expect(unlockedPaidRec?.makeupLesson?.lessonId).toBe(fx.lesson.id);
    expect(paidHistory.pendingMakeupLessons).toHaveLength(2);
  });

  it("retains accessible pendingMakeupLessons even when 11 newer missed sessions link to locked/unpublished lessons", async () => {
    const fx = await setupHardeningFixture("att-missed-filter");
    const {
      createChapter: createChapterFn,
      createLesson: createLessonFn,
    } = await import("@/modules/courses/curriculum");
    const {
      openOrGetClassSession: openSessionFn,
      updateClassSession: updateSessionFn,
      getStudentAttendanceHistory: getStudentHistoryFn,
    } = await import("@/modules/attendance/service");

    const lockedChapter = await createChapterFn(db, {
      tenantId: fx.tenant.id,
      termId: fx.term.id,
      title: "Chương bị khóa",
      unlockLocked: true,
    });
    const lockedLesson = await createLessonFn(db, {
      tenantId: fx.tenant.id,
      chapterId: lockedChapter.id,
      title: "Bài bị khóa",
    });

    // Oldest session is accessible (fx.lesson)
    const oldSession = await openSessionFn(db, {
      tenantId: fx.tenant.id,
      teacherId: fx.teacher.id,
      classGroupId: fx.classGroup.id,
      sessionDate: "2026-12-01",
    });
    await updateSessionFn(db, {
      tenantId: fx.tenant.id,
      teacherId: fx.teacher.id,
      sessionId: oldSession.id,
      lessonId: fx.lesson.id,
      updates: [{ studentId: fx.student.id, status: AttendanceStatus.ABSENT }],
    });

    // 11 newer sessions link to lockedLesson
    for (let i = 0; i < 11; i++) {
      const day = String(5 + i).padStart(2, "0");
      const newer = await openSessionFn(db, {
        tenantId: fx.tenant.id,
        teacherId: fx.teacher.id,
        classGroupId: fx.classGroup.id,
        sessionDate: `2026-12-${day}`,
      });
      await updateSessionFn(db, {
        tenantId: fx.tenant.id,
        teacherId: fx.teacher.id,
        sessionId: newer.id,
        lessonId: lockedLesson.id,
        updates: [{ studentId: fx.student.id, status: AttendanceStatus.ABSENT }],
      });
    }

    const history = await getStudentHistoryFn(db, {
      tenantId: fx.tenant.id,
      userId: fx.student.id,
      month: "2026-12",
    });
    expect(history.pendingMakeupLessons.map((m) => m.lessonId)).toEqual([
      fx.lesson.id,
    ]);
  });

  it("deduplicates pendingMakeupLessons by lessonId while retaining latest missed session metadata and keeping all monthly records", async () => {
    const fx = await setupHardeningFixture("att-makeup-dedup");
    const {
      openOrGetClassSession: openSessionFn,
      updateClassSession: updateSessionFn,
      getStudentAttendanceHistory: getStudentHistoryFn,
    } = await import("@/modules/attendance/service");

    const earlier = await openSessionFn(db, {
      tenantId: fx.tenant.id,
      teacherId: fx.teacher.id,
      classGroupId: fx.classGroup.id,
      sessionDate: "2026-12-02",
    });
    await updateSessionFn(db, {
      tenantId: fx.tenant.id,
      teacherId: fx.teacher.id,
      sessionId: earlier.id,
      lessonId: fx.lesson.id,
      updates: [{ studentId: fx.student.id, status: AttendanceStatus.ABSENT }],
    });

    const latest = await openSessionFn(db, {
      tenantId: fx.tenant.id,
      teacherId: fx.teacher.id,
      classGroupId: fx.classGroup.id,
      sessionDate: "2026-12-10",
    });
    await updateSessionFn(db, {
      tenantId: fx.tenant.id,
      teacherId: fx.teacher.id,
      sessionId: latest.id,
      lessonId: fx.lesson.id,
      updates: [{ studentId: fx.student.id, status: AttendanceStatus.EXCUSED }],
    });

    const history = await getStudentHistoryFn(db, {
      tenantId: fx.tenant.id,
      userId: fx.student.id,
      month: "2026-12",
    });

    expect(history.records).toHaveLength(2);
    expect(history.pendingMakeupLessons).toHaveLength(1);
    expect(history.pendingMakeupLessons[0]).toMatchObject({
      lessonId: fx.lesson.id,
      sessionDate: "2026-12-10",
      status: AttendanceStatus.EXCUSED,
    });
  });

  it("rolls back atomic updateClassSession on invalid student and serializes concurrent attendance updates without P2002", async () => {
    const fx = await setupHardeningFixture("att-atomic-tx");
    const { AttendanceValidationError } = await import("@/modules/attendance/errors");
    const {
      openOrGetClassSession: openSessionFn,
      updateClassSession: updateSessionFn,
      updateAttendanceRecords: updateRecordsFn,
      getClassSessionDetail: getDetailFn,
    } = await import("@/modules/attendance/service");

    const session = await openSessionFn(db, {
      tenantId: fx.tenant.id,
      teacherId: fx.teacher.id,
      classGroupId: fx.classGroup.id,
      sessionDate: "2026-12-07",
    });

    // Mixed valid meta + nonexistent studentId must fail and leave lesson/note untouched
    await expect(
      updateSessionFn(db, {
        tenantId: fx.tenant.id,
        teacherId: fx.teacher.id,
        sessionId: session.id,
        lessonId: fx.lesson.id,
        note: "Should rollback",
        updates: [{ studentId: "non-existent-student-id", status: AttendanceStatus.ABSENT }],
      })
    ).rejects.toBeInstanceOf(AttendanceValidationError);

    const afterRollback = await getDetailFn(db, {
      tenantId: fx.tenant.id,
      sessionId: session.id,
    });
    expect(afterRollback.lesson).toBeNull();
    expect(afterRollback.note).toBeNull();

    // Concurrent calls targeting the same session must succeed under advisory lock
    const results = await Promise.all([
      updateRecordsFn(db, {
        tenantId: fx.tenant.id,
        teacherId: fx.teacher.id,
        sessionId: session.id,
        updates: [{ studentId: fx.student.id, status: AttendanceStatus.LATE }],
      }),
      updateRecordsFn(db, {
        tenantId: fx.tenant.id,
        teacherId: fx.teacher.id,
        sessionId: session.id,
        updates: [{ studentId: fx.student.id, status: AttendanceStatus.ABSENT }],
      }),
    ]);
    expect(results).toHaveLength(2);

    const finalDetail = await getDetailFn(db, {
      tenantId: fx.tenant.id,
      sessionId: session.id,
    });
    expect([AttendanceStatus.LATE, AttendanceStatus.ABSENT]).toContain(
      finalDetail.records[0]?.status
    );
  });

  it("deleteClassSession deletes session and AttendanceRecords within tenant and rejects cross-tenant", async () => {
    const fxA = await setupHardeningFixture("att-del-a");
    const fxB = await setupHardeningFixture("att-del-b");

    const session = await openOrGetClassSession(db, {
      tenantId: fxA.tenant.id,
      teacherId: fxA.teacher.id,
      classGroupId: fxA.classGroup.id,
      sessionDate: "2026-12-08",
    });

    // Cross-tenant delete blocked with 404
    await expect(
      deleteClassSession(db, {
        tenantId: fxB.tenant.id,
        sessionId: session.id,
      })
    ).rejects.toThrow(AttendanceNotFoundError);

    const deleted = await deleteClassSession(db, {
      tenantId: fxA.tenant.id,
      sessionId: session.id,
    });
    expect(deleted).toEqual({
      id: session.id,
      classGroupId: fxA.classGroup.id,
      deleted: true,
    });

    expect(
      await db.classSession.findUnique({ where: { id: session.id } })
    ).toBeNull();
    expect(
      await db.attendanceRecord.count({ where: { sessionId: session.id } })
    ).toBe(0);
  });

  it("excludes suspended user accounts (isActive: false) with existing records from getClassMonthlyAttendanceSummary while keeping active users", async () => {
    const fx = await setupHardeningFixture("att-suspended-summary");
    const { UserRole: PrismaUserRole, EnrollmentStatus: PrismaEnrollmentStatus } =
      await import("@prisma/client");

    const suspendedUser = await db.user.create({
      data: {
        tenantId: fx.tenant.id,
        role: PrismaUserRole.STUDENT,
        phone: `09${Math.floor(10_000_000 + Math.random() * 80_000_000)}`,
        fullName: "Học Sinh Đã Khóa",
        isActive: true,
      },
    });
    const formerEnrolledActiveUser = await db.user.create({
      data: {
        tenantId: fx.tenant.id,
        role: PrismaUserRole.STUDENT,
        phone: `09${Math.floor(10_000_000 + Math.random() * 80_000_000)}`,
        fullName: "Học Sinh Chuyển Lớp Nhưng Tài Khoản Active",
        isActive: true,
      },
    });
    await db.enrollment.createMany({
      data: [
        {
          userId: suspendedUser.id,
          classGroupId: fx.classGroup.id,
          status: PrismaEnrollmentStatus.ACTIVE,
        },
        {
          userId: formerEnrolledActiveUser.id,
          classGroupId: fx.classGroup.id,
          status: PrismaEnrollmentStatus.ACTIVE,
        },
      ],
    });

    const session = await openOrGetClassSession(db, {
      tenantId: fx.tenant.id,
      teacherId: fx.teacher.id,
      classGroupId: fx.classGroup.id,
      sessionDate: "2026-12-09",
    });
    await updateAttendanceRecords(db, {
      tenantId: fx.tenant.id,
      teacherId: fx.teacher.id,
      sessionId: session.id,
      updates: [
        { studentId: suspendedUser.id, status: AttendanceStatus.ABSENT },
        { studentId: formerEnrolledActiveUser.id, status: AttendanceStatus.LATE },
      ],
    });

    // Deactivate suspendedUser's account & suspend enrollment of formerEnrolledActiveUser
    await db.user.update({
      where: { id: suspendedUser.id },
      data: { isActive: false },
    });
    await db.enrollment.updateMany({
      where: { userId: formerEnrolledActiveUser.id, classGroupId: fx.classGroup.id },
      data: { status: PrismaEnrollmentStatus.SUSPENDED },
    });

    const summary = await getClassMonthlyAttendanceSummary(db, {
      tenantId: fx.tenant.id,
      classGroupId: fx.classGroup.id,
      month: "2026-12",
    });

    const listedIds = summary.students.map((s) => s.student.id);
    expect(listedIds).toContain(fx.student.id);
    expect(listedIds).toContain(formerEnrolledActiveUser.id);
    expect(listedIds).not.toContain(suspendedUser.id);
  });
});
