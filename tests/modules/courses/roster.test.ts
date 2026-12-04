import { afterEach, describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { EnrollmentStatus, UserRole } from "@prisma/client";
import { db } from "@/lib/db";
import { hashPassword, verifyPassword } from "@/modules/auth/password";
import { createSession } from "@/modules/auth/session";
import {
  CourseAccessError,
  CourseNotFoundError,
  CourseValidationError,
} from "@/modules/courses/errors";
import { createClassGroup, createCourse } from "@/modules/courses/service";
import {
  approveEnrollments,
  buildStudentImportTemplateBuffer,
  importStudentsFromExcelBuffer,
  joinClassByCode,
  listClassEnrollments,
  listStudentEnrollments,
  resetStudentPasswordToDefault,
  updateEnrollmentStatus,
  updateStudentParentPhone,
} from "@/modules/courses/roster";

describe("courses roster, join codes, password reset & Excel import", () => {
  const createdTenantIds: string[] = [];
  const createdUserIds: string[] = [];

  function uniqueSlug(prefix: string) {
    return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  }

  async function createTenant(namePrefix = "tenant") {
    const slug = uniqueSlug(namePrefix);
    const tenant = await db.tenant.create({
      data: {
        slug,
        name: `Workspace ${slug}`,
        isActive: true,
      },
    });
    createdTenantIds.push(tenant.id);
    return tenant;
  }

  async function createUser(input: {
    tenantId: string;
    role?: UserRole;
    phone?: string;
    fullName?: string;
    schoolGrade?: string | null;
    password?: string;
    mustChangePassword?: boolean;
    isActive?: boolean;
  }) {
    const randomDigits = String(Math.floor(10000000 + Math.random() * 89999999));
    const passwordHash = input.password
      ? await hashPassword(input.password)
      : undefined;

    const user = await db.user.create({
      data: {
        tenantId: input.tenantId,
        role: input.role ?? UserRole.STUDENT,
        phone: input.phone ?? `09${randomDigits}`,
        fullName: input.fullName ?? "Học sinh kiểm thử",
        schoolGrade: input.schoolGrade ?? null,
        passwordHash,
        mustChangePassword: input.mustChangePassword ?? false,
        isActive: input.isActive ?? true,
      },
    });
    createdUserIds.push(user.id);
    return user;
  }

  async function buildWorkbookBuffer(
    buildSheet: (sheet: ExcelJS.Worksheet) => void
  ): Promise<Buffer> {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("HocSinh");
    buildSheet(sheet);
    const buf = await workbook.xlsx.writeBuffer();
    return Buffer.from(buf);
  }

  afterEach(async () => {
    if (createdUserIds.length > 0) {
      await db.user.deleteMany({ where: { id: { in: createdUserIds } } });
      createdUserIds.length = 0;
    }
    if (createdTenantIds.length > 0) {
      await db.tenant.deleteMany({ where: { id: { in: createdTenantIds } } });
      createdTenantIds.length = 0;
    }
  });

  describe("joinClassByCode & listStudentEnrollments", () => {
    it("creates PENDING enrollment when autoApproveJoin is false, ACTIVE when true, and stays idempotent", async () => {
      const tenant = await createTenant("join");
      const student = await createUser({ tenantId: tenant.id });

      const { course, defaultClassGroup } = await createCourse(db, {
        tenantId: tenant.id,
        title: "Toán 12",
        defaultJoinCode: "TOAN12A",
        autoApproveJoin: false,
      });

      const autoGroup = await createClassGroup(db, {
        tenantId: tenant.id,
        courseId: course.id,
        name: "Ca B Tự Duyệt",
        joinCode: "TOAN12B",
        autoApproveJoin: true,
      });

      const pendingFirst = await joinClassByCode(db, {
        tenantId: tenant.id,
        userId: student.id,
        joinCode: " toan 12a ",
      });
      expect(pendingFirst.status).toBe(EnrollmentStatus.PENDING);
      expect(pendingFirst.classGroupId).toBe(defaultClassGroup.id);
      expect(pendingFirst.classGroup.course.id).toBe(course.id);

      const pendingSecond = await joinClassByCode(db, {
        tenantId: tenant.id,
        userId: student.id,
        joinCode: "TOAN12A",
      });
      expect(pendingSecond.id).toBe(pendingFirst.id);
      expect(pendingSecond.status).toBe(EnrollmentStatus.PENDING);

      const activeFirst = await joinClassByCode(db, {
        tenantId: tenant.id,
        userId: student.id,
        joinCode: "toan12b",
      });
      expect(activeFirst.status).toBe(EnrollmentStatus.ACTIVE);
      expect(activeFirst.classGroupId).toBe(autoGroup.id);

      const activeSecond = await joinClassByCode(db, {
        tenantId: tenant.id,
        userId: student.id,
        joinCode: "TOAN12B",
      });
      expect(activeSecond.id).toBe(activeFirst.id);
      expect(activeSecond.status).toBe(EnrollmentStatus.ACTIVE);
    });

    it("rejects SUSPENDED student re-joining even when autoApproveJoin is true (Review Focus #2)", async () => {
      const tenant = await createTenant("suspended");
      const student = await createUser({ tenantId: tenant.id });

      const { defaultClassGroup } = await createCourse(db, {
        tenantId: tenant.id,
        title: "Vật Lý 12",
        defaultJoinCode: "LY12VIP",
        autoApproveJoin: true,
      });

      const enrollment = await joinClassByCode(db, {
        tenantId: tenant.id,
        userId: student.id,
        joinCode: "LY12VIP",
      });
      expect(enrollment.status).toBe(EnrollmentStatus.ACTIVE);

      await updateEnrollmentStatus(db, {
        tenantId: tenant.id,
        enrollmentId: enrollment.id,
        status: EnrollmentStatus.SUSPENDED,
      });

      await expect(
        joinClassByCode(db, {
          tenantId: tenant.id,
          userId: student.id,
          joinCode: "LY12VIP",
        })
      ).rejects.toThrow(CourseAccessError);

      const persisted = await db.enrollment.findUniqueOrThrow({
        where: { id: enrollment.id },
      });
      expect(persisted.status).toBe(EnrollmentStatus.SUSPENDED);
    });

    it("enforces inactive class rejection, joinCode format validation, and cross-tenant isolation", async () => {
      const tenantA = await createTenant("join-a");
      const tenantB = await createTenant("join-b");
      const studentA = await createUser({ tenantId: tenantA.id });
      const inactiveStudentA = await createUser({
        tenantId: tenantA.id,
        isActive: false,
      });
      const teacherA = await createUser({
        tenantId: tenantA.id,
        role: UserRole.TEACHER,
      });
      const studentB = await createUser({ tenantId: tenantB.id });

      const { course: courseA } = await createCourse(db, {
        tenantId: tenantA.id,
        title: "Hóa 12",
        defaultJoinCode: "HOA12A",
      });

      const closedClass = await createClassGroup(db, {
        tenantId: tenantA.id,
        courseId: courseA.id,
        name: "Ca Đóng",
        joinCode: "HOA12CLOSED",
      });
      await db.classGroup.update({
        where: { id: closedClass.id },
        data: { isActive: false },
      });

      await createCourse(db, {
        tenantId: tenantB.id,
        title: "Sinh 12",
        defaultJoinCode: "SINH12B",
      });

      await expect(
        joinClassByCode(db, {
          tenantId: tenantA.id,
          userId: studentA.id,
          joinCode: "BAD",
        })
      ).rejects.toThrow(CourseValidationError);

      await expect(
        joinClassByCode(db, {
          tenantId: tenantA.id,
          userId: studentA.id,
          joinCode: "HOA12CLOSED",
        })
      ).rejects.toThrow(CourseAccessError);

      await expect(
        joinClassByCode(db, {
          tenantId: tenantA.id,
          userId: studentA.id,
          joinCode: "SINH12B",
        })
      ).rejects.toThrow(CourseNotFoundError);

      await expect(
        joinClassByCode(db, {
          tenantId: tenantA.id,
          userId: studentB.id,
          joinCode: "HOA12A",
        })
      ).rejects.toThrow(CourseAccessError);

      await expect(
        joinClassByCode(db, {
          tenantId: tenantA.id,
          userId: inactiveStudentA.id,
          joinCode: "HOA12A",
        })
      ).rejects.toThrow(CourseAccessError);

      await expect(
        joinClassByCode(db, {
          tenantId: tenantA.id,
          userId: teacherA.id,
          joinCode: "HOA12A",
        })
      ).rejects.toThrow(CourseAccessError);
    });

    it("listStudentEnrollments returns only tenant-scoped classes with published lessonCount", async () => {
      const tenantA = await createTenant("stud-list-a");
      const tenantB = await createTenant("stud-list-b");
      const studentA = await createUser({ tenantId: tenantA.id });
      const studentB = await createUser({ tenantId: tenantB.id });

      const { course: courseA, defaultClassGroup: classA } = await createCourse(
        db,
        {
          tenantId: tenantA.id,
          title: "Toán 12 Nâng Cao",
          defaultJoinCode: "TOANNC1",
          autoApproveJoin: true,
          isPublished: true,
        }
      );

      await db.term.create({
        data: {
          courseId: courseA.id,
          title: "Học kỳ 1",
          isPublished: true,
          chapters: {
            create: [
              {
                title: "Chương 1",
                isPublished: true,
                lessons: {
                  create: [
                    { title: "Bài 1", isPublished: true },
                    { title: "Bài 2", isPublished: true },
                    { title: "Bài nháp", isPublished: false },
                  ],
                },
              },
              {
                title: "Chương ẩn",
                isPublished: false,
                lessons: {
                  create: [{ title: "Bài thuộc chương ẩn", isPublished: true }],
                },
              },
            ],
          },
        },
      });

      await db.term.create({
        data: {
          courseId: courseA.id,
          title: "Học kỳ 2 (ẩn)",
          isPublished: false,
          chapters: {
            create: {
              title: "Chương HK2",
              isPublished: true,
              lessons: {
                create: [{ title: "Bài HK2", isPublished: true }],
              },
            },
          },
        },
      });

      await createCourse(db, {
        tenantId: tenantB.id,
        title: "Khóa Tenant B",
        defaultJoinCode: "TENANTB1",
        autoApproveJoin: true,
      });

      await joinClassByCode(db, {
        tenantId: tenantA.id,
        userId: studentA.id,
        joinCode: "TOANNC1",
      });
      await joinClassByCode(db, {
        tenantId: tenantB.id,
        userId: studentB.id,
        joinCode: "TENANTB1",
      });

      const listA = await listStudentEnrollments(db, {
        tenantId: tenantA.id,
        userId: studentA.id,
      });
      expect(listA).toHaveLength(1);
      expect(listA[0]?.classGroup.id).toBe(classA.id);
      expect(listA[0]?.course.id).toBe(courseA.id);
      expect(listA[0]?.lessonCount).toBe(2);

      // Cross-tenant query must return empty
      const crossList = await listStudentEnrollments(db, {
        tenantId: tenantB.id,
        userId: studentA.id,
      });
      expect(crossList).toEqual([]);
    });
  });

  describe("listClassEnrollments, approveEnrollments & updateEnrollmentStatus", () => {
    it("lists, filters, searches, approves (selected or all PENDING), and updates enrollment statuses strictly by tenantId", async () => {
      const tenantA = await createTenant("roster-a");
      const tenantB = await createTenant("roster-b");

      const s1 = await createUser({
        tenantId: tenantA.id,
        fullName: "Nguyễn Văn An",
        phone: "0911111111",
        schoolGrade: "12A1 - THPT Chu Văn An",
      });
      const s2 = await createUser({
        tenantId: tenantA.id,
        fullName: "Trần Thị Bình",
        phone: "0922222222",
        schoolGrade: "12A2 - THPT Chuyên",
      });
      const s3 = await createUser({
        tenantId: tenantA.id,
        fullName: "Lê Minh Châu",
        phone: "0933333333",
        schoolGrade: "11B1 - THPT Kim Liên",
      });

      const { defaultClassGroup: classA } = await createCourse(db, {
        tenantId: tenantA.id,
        title: "Toán Tổng Hợp",
        defaultJoinCode: "TOANTH1",
        autoApproveJoin: false,
      });

      const { defaultClassGroup: classB } = await createCourse(db, {
        tenantId: tenantB.id,
        title: "Lớp B",
        defaultJoinCode: "LOPB01",
        autoApproveJoin: false,
      });

      const e1 = await joinClassByCode(db, {
        tenantId: tenantA.id,
        userId: s1.id,
        joinCode: "TOANTH1",
      });
      const e2 = await joinClassByCode(db, {
        tenantId: tenantA.id,
        userId: s2.id,
        joinCode: "TOANTH1",
      });
      const e3 = await joinClassByCode(db, {
        tenantId: tenantA.id,
        userId: s3.id,
        joinCode: "TOANTH1",
      });

      await updateEnrollmentStatus(db, {
        tenantId: tenantA.id,
        enrollmentId: e3.id,
        status: EnrollmentStatus.SUSPENDED,
      });

      // Search & status filtering
      const byName = await listClassEnrollments(db, {
        tenantId: tenantA.id,
        classGroupId: classA.id,
        search: "nguyễn văn",
      });
      expect(byName.map((r) => r.userId)).toEqual([s1.id]);

      const byPhone = await listClassEnrollments(db, {
        tenantId: tenantA.id,
        classGroupId: classA.id,
        search: "092222",
      });
      expect(byPhone.map((r) => r.userId)).toEqual([s2.id]);

      const bySchool = await listClassEnrollments(db, {
        tenantId: tenantA.id,
        classGroupId: classA.id,
        search: "chuyên",
      });
      expect(bySchool.map((r) => r.userId)).toEqual([s2.id]);

      await updateStudentParentPhone(db, {
        tenantId: tenantA.id,
        classGroupId: classA.id,
        enrollmentId: e1.id,
        parentPhone: "0988777666",
      });
      const byParentPhone = await listClassEnrollments(db, {
        tenantId: tenantA.id,
        classGroupId: classA.id,
        search: "988777",
      });
      expect(byParentPhone.map((r) => r.userId)).toEqual([s1.id]);

      const pendingOnly = await listClassEnrollments(db, {
        tenantId: tenantA.id,
        classGroupId: classA.id,
        status: EnrollmentStatus.PENDING,
      });
      expect(pendingOnly).toHaveLength(2);

      // Empty array approves 0
      const zeroApproved = await approveEnrollments(db, {
        tenantId: tenantA.id,
        classGroupId: classA.id,
        enrollmentIds: [],
      });
      expect(zeroApproved.approvedCount).toBe(0);

      // Approve selected ID (also pass SUSPENDED e3.id which must NOT be reactivated)
      const oneApproved = await approveEnrollments(db, {
        tenantId: tenantA.id,
        classGroupId: classA.id,
        enrollmentIds: [e1.id, e3.id],
      });
      expect(oneApproved.approvedCount).toBe(1);

      // Approve remaining all PENDING (only e2 remains PENDING)
      const restApproved = await approveEnrollments(db, {
        tenantId: tenantA.id,
        classGroupId: classA.id,
      });
      expect(restApproved.approvedCount).toBe(1);

      const finalRows = await listClassEnrollments(db, {
        tenantId: tenantA.id,
        classGroupId: classA.id,
      });
      const statusByUser = new Map(
        finalRows.map((row) => [row.userId, row.status])
      );
      expect(statusByUser.get(s1.id)).toBe(EnrollmentStatus.ACTIVE);
      expect(statusByUser.get(s2.id)).toBe(EnrollmentStatus.ACTIVE);
      expect(statusByUser.get(s3.id)).toBe(EnrollmentStatus.SUSPENDED);

      // Cross-tenant protections
      await expect(
        listClassEnrollments(db, {
          tenantId: tenantB.id,
          classGroupId: classA.id,
        })
      ).rejects.toThrow(CourseNotFoundError);

      await expect(
        approveEnrollments(db, {
          tenantId: tenantB.id,
          classGroupId: classA.id,
        })
      ).rejects.toThrow(CourseNotFoundError);

      await expect(
        updateEnrollmentStatus(db, {
          tenantId: tenantB.id,
          enrollmentId: e1.id,
          status: EnrollmentStatus.SUSPENDED,
        })
      ).rejects.toThrow(CourseNotFoundError);

      expect(classB.id).toBeTruthy();
    });
  });

  describe("resetStudentPasswordToDefault (Review Focus #5)", () => {
    it("resets password to 123456, sets mustChangePassword=true, revokes all active sessions, and guards tenant/role", async () => {
      const tenantA = await createTenant("reset-a");
      const tenantB = await createTenant("reset-b");

      const studentA = await createUser({
        tenantId: tenantA.id,
        role: UserRole.STUDENT,
        password: "OldPassword@123",
        mustChangePassword: false,
      });
      const otherStudentA = await createUser({
        tenantId: tenantA.id,
        role: UserRole.STUDENT,
        password: "KeepMe@123",
      });
      const teacherA = await createUser({
        tenantId: tenantA.id,
        role: UserRole.TEACHER,
        password: "TeacherPass@123",
      });
      const studentB = await createUser({
        tenantId: tenantB.id,
        role: UserRole.STUDENT,
        password: "TenantBPass@123",
      });

      await createSession(db, {
        userId: studentA.id,
        tenantId: tenantA.id,
        role: UserRole.STUDENT,
        deviceLabel: "iPhone",
      });
      await createSession(db, {
        userId: studentA.id,
        tenantId: tenantA.id,
        role: UserRole.STUDENT,
        deviceLabel: "Laptop",
      });
      await createSession(db, {
        userId: otherStudentA.id,
        tenantId: tenantA.id,
        role: UserRole.STUDENT,
        deviceLabel: "Other Phone",
      });
      await createSession(db, {
        userId: studentB.id,
        tenantId: tenantB.id,
        role: UserRole.STUDENT,
        deviceLabel: "TenantB Phone",
      });

      // Cross-tenant reset must fail
      await expect(
        resetStudentPasswordToDefault(db, {
          tenantId: tenantB.id,
          studentUserId: studentA.id,
        })
      ).rejects.toThrow(CourseNotFoundError);

      // Resetting a TEACHER must fail
      await expect(
        resetStudentPasswordToDefault(db, {
          tenantId: tenantA.id,
          studentUserId: teacherA.id,
        })
      ).rejects.toThrow(CourseValidationError);

      const result = await resetStudentPasswordToDefault(db, {
        tenantId: tenantA.id,
        studentUserId: studentA.id,
      });

      expect(result.userId).toBe(studentA.id);
      expect(result.mustChangePassword).toBe(true);
      expect(result.revokedSessionCount).toBe(2);

      const updatedStudent = await db.user.findUniqueOrThrow({
        where: { id: studentA.id },
      });
      expect(updatedStudent.mustChangePassword).toBe(true);
      expect(updatedStudent.passwordHash).toBeTruthy();
      expect(
        await verifyPassword("123456", updatedStudent.passwordHash!)
      ).toBe(true);
      expect(
        await verifyPassword("OldPassword@123", updatedStudent.passwordHash!)
      ).toBe(false);

      const studentASessions = await db.session.count({
        where: { userId: studentA.id },
      });
      const otherStudentSessions = await db.session.count({
        where: { userId: otherStudentA.id },
      });
      const studentBSessions = await db.session.count({
        where: { userId: studentB.id },
      });

      expect(studentASessions).toBe(0);
      expect(otherStudentSessions).toBe(1);
      expect(studentBSessions).toBe(1);
    });
  });

  describe("Excel template & importStudentsFromExcelBuffer (Review Focus #1)", () => {
    it("generates a valid .xlsx template keeping leading zero phones as text and imports it cleanly", async () => {
      const buffer = await buildStudentImportTemplateBuffer();
      expect(Buffer.isBuffer(buffer)).toBe(true);
      expect(buffer.length).toBeGreaterThan(100);

      const workbook = new ExcelJS.Workbook();
      await workbook.xlsx.load(
        buffer as unknown as Parameters<ExcelJS.Xlsx["load"]>[0]
      );
      const sheet = workbook.worksheets[0];
      expect(sheet).toBeDefined();

      const headerRow = sheet!.getRow(1);
      expect([
        headerRow.getCell(1).value,
        headerRow.getCell(2).value,
        headerRow.getCell(3).value,
        headerRow.getCell(4).value,
      ]).toEqual(["Họ tên", "Số điện thoại", "Trường / Lớp", "Mật khẩu ban đầu"]);

      const row2PhoneCell = sheet!.getRow(2).getCell(2);
      const row3PhoneCell = sheet!.getRow(3).getCell(2);
      expect(typeof row2PhoneCell.value).toBe("string");
      expect(String(row2PhoneCell.value)).toMatch(/^0[35789]\d{8}$/);
      expect(row2PhoneCell.numFmt).toBe("@");
      expect(typeof row3PhoneCell.value).toBe("string");
      expect(String(row3PhoneCell.value)).toMatch(/^0[35789]\d{8}$/);
      expect(row3PhoneCell.numFmt).toBe("@");

      const tenant = await createTenant("template-import");
      const { defaultClassGroup } = await createCourse(db, {
        tenantId: tenant.id,
        title: "Khóa Mẫu",
      });

      const imported = await importStudentsFromExcelBuffer(db, {
        tenantId: tenant.id,
        classGroupId: defaultClassGroup.id,
        buffer,
      });
      expect(imported).toEqual({
        totalRows: 2,
        createdCount: 2,
        enrolledExistingCount: 0,
        skippedDuplicateInFileCount: 0,
        errors: [],
      });

      const createdUsers = await db.user.findMany({
        where: { tenantId: tenant.id, role: UserRole.STUDENT },
      });
      createdUserIds.push(...createdUsers.map((u) => u.id));
    });

    it("handles 9-digit numeric phones, richText/formula/hyperlink cells, deduplication, TEACHER guard, existing STUDENT preservation & cross-tenant isolation", async () => {
      const tenantA = await createTenant("excel-a");
      const tenantB = await createTenant("excel-b");

      const { defaultClassGroup: classA } = await createCourse(db, {
        tenantId: tenantA.id,
        title: "Toán 12 Excel",
      });
      await createCourse(db, {
        tenantId: tenantB.id,
        title: "Toán 12 Tenant B",
      });

      // Existing teacher in Tenant A (must NOT be overwritten)
      await createUser({
        tenantId: tenantA.id,
        role: UserRole.TEACHER,
        phone: "0901111111",
        fullName: "Cô Giáo A",
        password: "TeacherSecret@1",
      });

      // Existing assistant in Tenant A (must NOT be overwritten)
      await createUser({
        tenantId: tenantA.id,
        role: UserRole.ASSISTANT,
        phone: "0902222222",
        fullName: "Trợ Giảng A",
      });

      // Existing student in Tenant A (must keep custom password & mustChangePassword=false)
      const existingStudentA = await createUser({
        tenantId: tenantA.id,
        role: UserRole.STUDENT,
        phone: "0903333333",
        fullName: "Học Sinh Cũ A",
        password: "KeepMyRealPassword!",
        mustChangePassword: false,
      });

      // User in Tenant B with phone 0904444444 (must be isolated from Tenant A import)
      const tenantBTeacher = await createUser({
        tenantId: tenantB.id,
        role: UserRole.TEACHER,
        phone: "0904444444",
        fullName: "Cô Giáo B",
        password: "TenantBPassword!",
      });

      const buffer = await buildWorkbookBuffer((sheet) => {
        // Alternate column headers
        sheet.addRow(["Họ và tên", "SĐT", "Lớp", "Mật khẩu"]);
        // Row 2: Numeric 9-digit VN phone (Excel stripped leading 0), default password
        sheet.addRow(["Nguyễn Numeric", 912345678, "12A1", ""]);
        // Row 3: RichText name, formula phone returning 9-digit number, numeric 6-digit password
        sheet.addRow([
          { richText: [{ text: "Trần " }, { text: "RichText" }] },
          { formula: 'VALUE("987654321")', result: 987654321 },
          {
            hyperlink: "https://example.com",
            text: "12A2 - Chuyên",
          },
          888999,
        ]);
        // Row 4: Duplicate phone of Row 2 written as string with spaces + +84
        sheet.addRow(["Trùng Số", "+84 912 345 678", "12A1", ""]);
        // Row 5: Existing STUDENT in Tenant A (preserve password)
        sheet.addRow(["Tên Mới Bị Bỏ Qua", "0903333333", "12A3", "ResetAttempt99"]);
        // Row 6: Same phone as Tenant B TEACHER -> must create brand-new STUDENT in Tenant A
        sheet.addRow(["Học Sinh Trùng SĐT Cô B", 904444444, "12A4", "CustomPass@1"]);
        // Row 7: Conflict with Tenant A TEACHER
        sheet.addRow(["Giả Cô Giáo", "0901111111", "12A1", ""]);
        // Row 8: Conflict with Tenant A ASSISTANT
        sheet.addRow(["Giả Trợ Giảng", "0902222222", "12A1", ""]);
        // Row 9: Invalid phone
        sheet.addRow(["Sai SĐT", "0123456789", "12A1", ""]);
        // Row 10: Invalid short name
        sheet.addRow(["A", "0905555555", "12A1", ""]);
        // Row 11: Invalid short custom password
        sheet.addRow(["Sai Mật Khẩu", "0906666666", "12A1", "123"]);
        // Row 12 & 13: Blank rows (must be skipped cleanly, not counted in totalRows/errors)
        sheet.addRow(["", "", "", ""]);
        sheet.addRow([null, null, null, null]);
      });

      const result = await importStudentsFromExcelBuffer(db, {
        tenantId: tenantA.id,
        classGroupId: classA.id,
        buffer,
      });

      expect(result.totalRows).toBe(10);
      expect(result.createdCount).toBe(3); // rows 2, 3, 6
      expect(result.enrolledExistingCount).toBe(1); // row 5
      expect(result.skippedDuplicateInFileCount).toBe(1); // row 4
      expect(result.errors).toHaveLength(5); // rows 7, 8, 9, 10, 11
      expect(result.errors.map((e) => e.row)).toEqual([7, 8, 9, 10, 11]);

      const newStudentsA = await db.user.findMany({
        where: {
          tenantId: tenantA.id,
          phone: { in: ["0912345678", "0987654321", "0904444444"] },
        },
      });
      createdUserIds.push(...newStudentsA.map((u) => u.id));
      expect(newStudentsA).toHaveLength(3);

      const s1 = newStudentsA.find((u) => u.phone === "0912345678")!;
      expect(s1.fullName).toBe("Nguyễn Numeric");
      expect(s1.mustChangePassword).toBe(true);
      expect(await verifyPassword("123456", s1.passwordHash!)).toBe(true);

      const s2 = newStudentsA.find((u) => u.phone === "0987654321")!;
      expect(s2.fullName).toBe("Trần RichText");
      expect(s2.schoolGrade).toBe("12A2 - Chuyên");
      expect(s2.mustChangePassword).toBe(true);
      expect(await verifyPassword("888999", s2.passwordHash!)).toBe(true);

      const s3 = newStudentsA.find((u) => u.phone === "0904444444")!;
      expect(s3.role).toBe(UserRole.STUDENT);
      expect(s3.tenantId).toBe(tenantA.id);
      expect(await verifyPassword("CustomPass@1", s3.passwordHash!)).toBe(true);

      // Existing student A kept original passwordHash & mustChangePassword=false, and is ACTIVE in classA
      const refreshedExistingA = await db.user.findUniqueOrThrow({
        where: { id: existingStudentA.id },
      });
      expect(refreshedExistingA.mustChangePassword).toBe(false);
      expect(
        await verifyPassword(
          "KeepMyRealPassword!",
          refreshedExistingA.passwordHash!
        )
      ).toBe(true);
      const existingEnrollment = await db.enrollment.findUniqueOrThrow({
        where: {
          userId_classGroupId: {
            userId: existingStudentA.id,
            classGroupId: classA.id,
          },
        },
      });
      expect(existingEnrollment.status).toBe(EnrollmentStatus.ACTIVE);

      // Tenant A TEACHER was NOT enrolled
      const teacherEnrollment = await db.enrollment.findFirst({
        where: {
          classGroupId: classA.id,
          user: { phone: "0901111111" },
        },
      });
      expect(teacherEnrollment).toBeNull();

      // Tenant B TEACHER remained completely untouched
      const refreshedTeacherB = await db.user.findUniqueOrThrow({
        where: { id: tenantBTeacher.id },
      });
      expect(refreshedTeacherB.role).toBe(UserRole.TEACHER);
      expect(
        await verifyPassword("TenantBPassword!", refreshedTeacherB.passwordHash!)
      ).toBe(true);

      // Cross-tenant classGroupId & malformed buffer errors
      await expect(
        importStudentsFromExcelBuffer(db, {
          tenantId: tenantB.id,
          classGroupId: classA.id,
          buffer,
        })
      ).rejects.toThrow(CourseNotFoundError);

      await expect(
        importStudentsFromExcelBuffer(db, {
          tenantId: tenantA.id,
          classGroupId: classA.id,
          buffer: Buffer.from("not-an-xlsx-file"),
        })
      ).rejects.toThrow(CourseValidationError);

      await expect(
        importStudentsFromExcelBuffer(db, {
          tenantId: tenantA.id,
          classGroupId: classA.id,
          buffer: Buffer.alloc(0),
        })
      ).rejects.toThrow(CourseValidationError);

      const missingHeaderBuf = await buildWorkbookBuffer((sheet) => {
        sheet.addRow(["Cột lạ", "Ghi chú"]);
        sheet.addRow(["Nguyễn Văn X", "0912345678"]);
      });
      await expect(
        importStudentsFromExcelBuffer(db, {
          tenantId: tenantA.id,
          classGroupId: classA.id,
          buffer: missingHeaderBuf,
        })
      ).rejects.toThrow(CourseValidationError);
    });

    it("supports bulk importing 500 students with shared custom password and rejects files exceeding 500 data rows", async () => {
      const tenant = await createTenant("bulk-500");
      const { defaultClassGroup } = await createCourse(db, {
        tenantId: tenant.id,
        title: "Khóa 500 HS",
      });

      const buffer500 = await buildWorkbookBuffer((sheet) => {
        sheet.addRow(["Họ tên", "Số điện thoại", "Trường / Lớp", "Mật khẩu ban đầu"]);
        for (let i = 0; i < 500; i++) {
          const suffix = String(10000000 + i);
          sheet.addRow([`Học sinh ${i + 1}`, `09${suffix}`, "12A1", "Toan12@2026"]);
        }
      });

      const res500 = await importStudentsFromExcelBuffer(db, {
        tenantId: tenant.id,
        classGroupId: defaultClassGroup.id,
        buffer: buffer500,
      });
      expect(res500.totalRows).toBe(500);
      expect(res500.createdCount).toBe(500);
      expect(res500.errors).toEqual([]);

      const sampleStudent = await db.user.findUniqueOrThrow({
        where: {
          tenantId_phone: { tenantId: tenant.id, phone: "0910000000" },
        },
      });
      expect(
        await verifyPassword("Toan12@2026", sampleStudent.passwordHash!)
      ).toBe(true);

      const buffer501 = await buildWorkbookBuffer((sheet) => {
        sheet.addRow(["Họ tên", "Số điện thoại"]);
        for (let i = 0; i < 501; i++) {
          const suffix = String(20000000 + i);
          sheet.addRow([`Học sinh ${i + 1}`, `09${suffix}`]);
        }
      });

      await expect(
        importStudentsFromExcelBuffer(db, {
          tenantId: tenant.id,
          classGroupId: defaultClassGroup.id,
          buffer: buffer501,
        })
      ).rejects.toThrow(CourseValidationError);
    });

    it("handles concurrent importStudentsFromExcelBuffer calls and TOCTOU races without P2002 or role overwrites", async () => {
      const tenant = await createTenant("concurrent-import");
      const { defaultClassGroup } = await createCourse(db, {
        tenantId: tenant.id,
        title: "Khóa Đồng Thời",
      });

      const batch1 = await buildWorkbookBuffer((sheet) => {
        sheet.addRow(["Họ tên", "Số điện thoại", "Mật khẩu"]);
        sheet.addRow(["Học sinh 1", "0961111111", "Shared@2026"]);
        sheet.addRow(["Học sinh 2", "0962222222", "Shared@2026"]);
      });

      const batch2 = await buildWorkbookBuffer((sheet) => {
        sheet.addRow(["Họ tên", "Số điện thoại", "Mật khẩu"]);
        sheet.addRow(["Học sinh 2 Trùng", "0962222222", "Shared@2026"]);
        sheet.addRow(["Học sinh 3", "0963333333", "Shared@2026"]);
      });

      const [res1, res2] = await Promise.all([
        importStudentsFromExcelBuffer(db, {
          tenantId: tenant.id,
          classGroupId: defaultClassGroup.id,
          buffer: batch1,
        }),
        importStudentsFromExcelBuffer(db, {
          tenantId: tenant.id,
          classGroupId: defaultClassGroup.id,
          buffer: batch2,
        }),
      ]);

      expect(res1.errors).toEqual([]);
      expect(res2.errors).toEqual([]);
      expect(res1.createdCount + res2.createdCount).toBe(3);
      expect(res1.enrolledExistingCount + res2.enrolledExistingCount).toBe(1);

      const enrolledRows = await listClassEnrollments(db, {
        tenantId: tenant.id,
        classGroupId: defaultClassGroup.id,
      });
      expect(enrolledRows).toHaveLength(3);
      expect(
        enrolledRows.every((row) => row.status === EnrollmentStatus.ACTIVE)
      ).toBe(true);

      // Deterministic TOCTOU test: inject a TEACHER and a STUDENT after pre-check findMany
      const toctouBuffer = await buildWorkbookBuffer((sheet) => {
        sheet.addRow(["Họ tên", "Số điện thoại", "Mật khẩu"]);
        sheet.addRow(["Trùng Cô Mới", "0977777771", ""]);
        sheet.addRow(["Trùng HS Mới", "0977777772", "AttemptOverwrite1"]);
        sheet.addRow(["HS Mới Thật", "0977777773", ""]);
      });

      let injectedRace = false;
      const raceDbProxy = new Proxy(db, {
        get(target, prop) {
          if (prop === "user") {
            return new Proxy(target.user, {
              get(userTarget, userProp) {
                if (userProp === "findMany") {
                  return async (...args: Parameters<typeof target.user.findMany>) => {
                    const result = await userTarget.findMany.apply(
                      userTarget,
                      args
                    );
                    if (!injectedRace) {
                      injectedRace = true;
                      await createUser({
                        tenantId: tenant.id,
                        role: UserRole.TEACHER,
                        phone: "0977777771",
                        fullName: "Cô Giáo Đăng Ký Kịp",
                        password: "TeacherRealPassword!",
                      });
                      await createUser({
                        tenantId: tenant.id,
                        role: UserRole.STUDENT,
                        phone: "0977777772",
                        fullName: "HS Đăng Ký Kịp",
                        password: "StudentRealPassword!",
                        mustChangePassword: false,
                      });
                    }
                    return result;
                  };
                }
                const userValue = Reflect.get(userTarget, userProp, userTarget);
                return typeof userValue === "function"
                  ? userValue.bind(userTarget)
                  : userValue;
              },
            });
          }
          const dbValue = Reflect.get(target, prop, target);
          return typeof dbValue === "function" ? dbValue.bind(target) : dbValue;
        },
      });

      const raceResult = await importStudentsFromExcelBuffer(raceDbProxy, {
        tenantId: tenant.id,
        classGroupId: defaultClassGroup.id,
        buffer: toctouBuffer,
      });

      expect(raceResult.totalRows).toBe(3);
      expect(raceResult.createdCount).toBe(1);
      expect(raceResult.enrolledExistingCount).toBe(1);
      expect(raceResult.errors).toHaveLength(1);
      expect(raceResult.errors[0]?.row).toBe(2);
      expect(raceResult.errors[0]?.phone).toBe("0977777771");

      const racedTeacher = await db.user.findUniqueOrThrow({
        where: {
          tenantId_phone: { tenantId: tenant.id, phone: "0977777771" },
        },
      });
      expect(racedTeacher.role).toBe(UserRole.TEACHER);
      expect(
        await verifyPassword("TeacherRealPassword!", racedTeacher.passwordHash!)
      ).toBe(true);
      const teacherEnrollment = await db.enrollment.findUnique({
        where: {
          userId_classGroupId: {
            userId: racedTeacher.id,
            classGroupId: defaultClassGroup.id,
          },
        },
      });
      expect(teacherEnrollment).toBeNull();

      const racedStudent = await db.user.findUniqueOrThrow({
        where: {
          tenantId_phone: { tenantId: tenant.id, phone: "0977777772" },
        },
      });
      expect(racedStudent.mustChangePassword).toBe(false);
      expect(
        await verifyPassword("StudentRealPassword!", racedStudent.passwordHash!)
      ).toBe(true);
      const studentEnrollment = await db.enrollment.findUniqueOrThrow({
        where: {
          userId_classGroupId: {
            userId: racedStudent.id,
            classGroupId: defaultClassGroup.id,
          },
        },
      });
      expect(studentEnrollment.status).toBe(EnrollmentStatus.ACTIVE);
    });

    it("supports optional 5th template column 'SĐT Phụ huynh (nếu khác)' on import and inline updateStudentParentPhone", async () => {
      const workbook = new ExcelJS.Workbook();
      const tpl = await buildStudentImportTemplateBuffer();
      await workbook.xlsx.load(
        tpl as unknown as Parameters<ExcelJS.Xlsx["load"]>[0]
      );
      const sheet = workbook.worksheets[0]!;
      expect(sheet.getRow(1).getCell(5).value).toBe("SĐT Phụ huynh (nếu khác)");

      const tenant = await createTenant("parent-phone-a");
      const otherTenant = await createTenant("parent-phone-b");
      const { defaultClassGroup } = await createCourse(db, {
        tenantId: tenant.id,
        title: "Khóa SĐT Phụ huynh",
      });

      const importBuf = await buildWorkbookBuffer((ws) => {
        ws.addRow([
          "Họ tên",
          "Số điện thoại",
          "Trường / Lớp",
          "Mật khẩu ban đầu",
          "SĐT Phụ huynh (nếu khác)",
        ]);
        ws.addRow(["Nguyễn Học Sinh", "0912340001", "8A1", "", "0988 123 456"]);
      });

      const res = await importStudentsFromExcelBuffer(db, {
        tenantId: tenant.id,
        classGroupId: defaultClassGroup.id,
        buffer: importBuf,
      });
      expect(res.createdCount).toBe(1);

      const enrolledList = await listClassEnrollments(db, {
        tenantId: tenant.id,
        classGroupId: defaultClassGroup.id,
      });
      expect(enrolledList).toHaveLength(1);
      expect(enrolledList[0]?.student.parentPhone).toBe("0988123456");

      const updated = await updateStudentParentPhone(db, {
        tenantId: tenant.id,
        classGroupId: defaultClassGroup.id,
        enrollmentId: enrolledList[0]!.id,
        parentPhone: "+84 977 654 321",
      });
      expect(updated.student.parentPhone).toBe("0977654321");

      const cleared = await updateStudentParentPhone(db, {
        tenantId: tenant.id,
        classGroupId: defaultClassGroup.id,
        enrollmentId: enrolledList[0]!.id,
        parentPhone: "   ",
      });
      expect(cleared.student.parentPhone).toBeNull();

      await expect(
        updateStudentParentPhone(db, {
          tenantId: otherTenant.id,
          classGroupId: defaultClassGroup.id,
          enrollmentId: enrolledList[0]!.id,
          parentPhone: "0988000111",
        })
      ).rejects.toThrow(CourseNotFoundError);
    });

    it("stops scanning trailing empty styled rows via consecutive empty-row and scan caps", async () => {
      const tenant = await createTenant("empty-row-cap");
      const { defaultClassGroup } = await createCourse(db, {
        tenantId: tenant.id,
        title: "Khóa DoS Guard",
      });

      const sparseBuffer = await buildWorkbookBuffer((ws) => {
        ws.addRow(["Họ tên", "Số điện thoại"]);
        ws.addRow(["Nguyễn An", "0911000001"]);
        ws.addRow(["Trần Bình", "0911000002"]);
        // Simulate trailing empty styled cell far down the sheet
        ws.getCell("A50000").fill = {
          type: "pattern",
          pattern: "solid",
          fgColor: { argb: "FFFFFFFF" },
        };
      });

      const res = await importStudentsFromExcelBuffer(db, {
        tenantId: tenant.id,
        classGroupId: defaultClassGroup.id,
        buffer: sparseBuffer,
      });

      expect(res.totalRows).toBe(2);
      expect(res.createdCount).toBe(2);
      expect(res.errors).toEqual([]);
    });
  });
});
