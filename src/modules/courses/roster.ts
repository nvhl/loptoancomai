import {
  type BankRoutingMode,
  type BillingMode,
  EnrollmentStatus,
  Prisma,
  type PrismaClient,
  UserRole,
} from "@prisma/client";
import ExcelJS from "exceljs";
import { hashPassword } from "@/modules/auth/password";
import { InvalidPhoneError, normalizeVnPhone } from "@/modules/auth/phone";
import {
  CourseAccessError,
  CourseNotFoundError,
  CourseValidationError,
} from "@/modules/courses/errors";
import { normalizeJoinCode, slugifyVietnamese } from "@/modules/courses/service";

const DEFAULT_STUDENT_PASSWORD = "123456";
const MIN_FULL_NAME_LENGTH = 2;
const MIN_PASSWORD_LENGTH = 6;
const MAX_EXCEL_IMPORT_ROWS = 500;
const MAX_CONSECUTIVE_EMPTY_EXCEL_ROWS = 100;
const MAX_EXCEL_SCAN_ROWS = 2000;
const HEADER_SCAN_LIMIT = 5;

const STRIP_PHONE_CHARS_REGEX = /[\s.\-()\u200B-\u200F\u202A-\u202E\uFEFF]/g;
const MISSING_LEADING_ZERO_VN_PHONE_REGEX = /^[35789]\d{8}$/;
const NON_STUDENT_PHONE_ERROR =
  "Số điện thoại thuộc tài khoản giáo viên hoặc trợ giảng trong không gian này, không thể ghi đè.";

const COLUMN_ALIASES = {
  fullName: new Set([
    "ho-ten",
    "ho-va-ten",
    "ten-hoc-sinh",
    "ten-hs",
    "hoc-sinh",
    "full-name",
    "fullname",
  ]),
  phone: new Set([
    "so-dien-thoai",
    "sdt",
    "dien-thoai",
    "so-dt",
    "phone",
    "so-dien-thoai-hs",
  ]),
  schoolGrade: new Set([
    "truong-lop",
    "truong",
    "lop",
    "khoi-lop",
    "khoi",
    "school-grade",
    "school",
  ]),
  parentPhone: new Set([
    "sdt-phu-huynh",
    "so-dien-thoai-phu-huynh",
    "sdt-phu-huynh-neu-khac",
    "phu-huynh",
    "parent-phone",
    "zalo-phu-huynh",
  ]),
  password: new Set(["mat-khau-ban-dau", "mat-khau", "mk", "password"]),
} as const;

const STUDENT_SAFE_SELECT = {
  id: true,
  fullName: true,
  phone: true,
  parentPhone: true,
  schoolGrade: true,
  role: true,
  mustChangePassword: true,
  isActive: true,
  createdAt: true,
} as const;

const CLASS_ENROLLMENT_SELECT = {
  id: true,
  userId: true,
  classGroupId: true,
  status: true,
  manualAccessUntil: true,
  customTuitionAmount: true,
  customTuitionNote: true,
  joinedAt: true,
  updatedAt: true,
  user: { select: STUDENT_SAFE_SELECT },
} as const;

const JOINED_ENROLLMENT_SELECT = {
  id: true,
  userId: true,
  classGroupId: true,
  status: true,
  manualAccessUntil: true,
  joinedAt: true,
  updatedAt: true,
  classGroup: {
    select: {
      id: true,
      name: true,
      joinCode: true,
      scheduleText: true,
      autoApproveJoin: true,
      isActive: true,
      course: {
        select: {
          id: true,
          title: true,
          slug: true,
          gradeLevel: true,
          isPublished: true,
        },
      },
    },
  },
} as const;

export interface JoinClassByCodeInput {
  tenantId: string;
  userId: string;
  joinCode: string;
}

export interface JoinedClassEnrollment {
  id: string;
  userId: string;
  classGroupId: string;
  status: EnrollmentStatus;
  manualAccessUntil: Date | null;
  joinedAt: Date;
  updatedAt: Date;
  created: boolean;
  classGroup: {
    id: string;
    name: string;
    joinCode: string;
    scheduleText: string | null;
    autoApproveJoin: boolean;
    isActive: boolean;
    course: {
      id: string;
      title: string;
      slug: string;
      gradeLevel: string | null;
      isPublished: boolean;
    };
  };
}

export interface StudentEnrollmentSummary {
  id: string;
  userId: string;
  classGroupId: string;
  status: EnrollmentStatus;
  manualAccessUntil: Date | null;
  joinedAt: Date;
  updatedAt: Date;
  classGroup: {
    id: string;
    name: string;
    joinCode: string;
    scheduleText: string | null;
    autoApproveJoin: boolean;
    billingMode: BillingMode;
    tuitionAmount: number;
    bankRoutingMode: BankRoutingMode;
    isActive: boolean;
  };
  course: {
    id: string;
    title: string;
    slug: string;
    description: string | null;
    gradeLevel: string | null;
    isPublished: boolean;
  };
  lessonCount: number;
}

export interface ListClassEnrollmentsInput {
  tenantId: string;
  classGroupId: string;
  status?: EnrollmentStatus;
  search?: string;
}

export interface ClassEnrollmentStudent {
  id: string;
  fullName: string;
  phone: string | null;
  parentPhone: string | null;
  schoolGrade: string | null;
  role: UserRole;
  mustChangePassword: boolean;
  isActive: boolean;
  createdAt: Date;
}

export interface ClassEnrollmentItem {
  id: string;
  userId: string;
  classGroupId: string;
  status: EnrollmentStatus;
  manualAccessUntil: Date | null;
  customTuitionAmount: number | null;
  customTuitionNote: string | null;
  joinedAt: Date;
  updatedAt: Date;
  student: ClassEnrollmentStudent;
}

export interface ApproveEnrollmentsInput {
  tenantId: string;
  classGroupId: string;
  enrollmentIds?: string[];
}

export interface ApproveEnrollmentsResult {
  approvedCount: number;
}

export interface UpdateEnrollmentStatusInput {
  tenantId: string;
  enrollmentId: string;
  status: EnrollmentStatus;
}

export interface ResetStudentPasswordInput {
  tenantId: string;
  studentUserId: string;
}

export interface ResetStudentPasswordResult {
  userId: string;
  fullName: string;
  phone: string | null;
  mustChangePassword: true;
  revokedSessionCount: number;
}

export interface ImportStudentsFromExcelInput {
  tenantId: string;
  classGroupId: string;
  buffer: Buffer;
}

export interface ExcelImportRowError {
  row: number;
  phone?: string;
  reason: string;
}

export interface ExcelImportResult {
  totalRows: number;
  createdCount: number;
  enrolledExistingCount: number;
  skippedDuplicateInFileCount: number;
  errors: ExcelImportRowError[];
}

interface ExcelColumnMap {
  headerRowNumber: number;
  fullNameCol: number;
  phoneCol: number;
  schoolGradeCol?: number;
  parentPhoneCol?: number;
  passwordCol?: number;
}

interface ValidatedExcelStudentRow {
  rowNumber: number;
  fullName: string;
  phone: string;
  parentPhone: string | null;
  schoolGrade: string | null;
  password: string | null;
}

function requireTenantId(tenantId: string): string {
  if (typeof tenantId !== "string" || !tenantId.trim()) {
    throw new CourseValidationError(
      "Không xác định được không gian giáo viên.",
      "INVALID_TENANT",
      400
    );
  }
  return tenantId.trim();
}

function requireEntityId(
  rawId: string,
  notFoundMessage: string,
  code = "COURSE_NOT_FOUND"
): string {
  if (typeof rawId !== "string" || !rawId.trim()) {
    throw new CourseNotFoundError(notFoundMessage, code);
  }
  return rawId.trim();
}

function mapClassEnrollmentItem(row: {
  id: string;
  userId: string;
  classGroupId: string;
  status: EnrollmentStatus;
  manualAccessUntil: Date | null;
  customTuitionAmount?: number | null;
  customTuitionNote?: string | null;
  joinedAt: Date;
  updatedAt: Date;
  user: ClassEnrollmentStudent;
}): ClassEnrollmentItem {
  return {
    id: row.id,
    userId: row.userId,
    classGroupId: row.classGroupId,
    status: row.status,
    manualAccessUntil: row.manualAccessUntil,
    customTuitionAmount: row.customTuitionAmount ?? null,
    customTuitionNote: row.customTuitionNote ?? null,
    joinedAt: row.joinedAt,
    updatedAt: row.updatedAt,
    student: row.user,
  };
}

async function requireClassGroupInTenant(
  database: PrismaClient,
  tenantId: string,
  rawClassGroupId: string
): Promise<string> {
  const classGroupId = requireEntityId(
    rawClassGroupId,
    "Không tìm thấy lớp học trong không gian của bạn."
  );
  const classGroup = await database.classGroup.findFirst({
    where: { id: classGroupId, tenantId },
    select: { id: true },
  });
  if (!classGroup) {
    throw new CourseNotFoundError(
      "Không tìm thấy lớp học trong không gian của bạn."
    );
  }
  return classGroup.id;
}

function isUniqueEnrollmentConflict(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002"
  );
}

/**
 * Enroll an active `STUDENT` in `tenantId` into a `ClassGroup` using its `joinCode`.
 * Idempotent for `ACTIVE`/`PENDING` enrollments; rejects `SUSPENDED` enrollments with `CourseAccessError`.
 */
export async function joinClassByCode(
  database: PrismaClient,
  input: JoinClassByCodeInput
): Promise<JoinedClassEnrollment> {
  const tenantId = requireTenantId(input.tenantId);
  const joinCode = normalizeJoinCode(input.joinCode);

  if (typeof input.userId !== "string" || !input.userId.trim()) {
    throw new CourseAccessError(
      "Tài khoản học sinh không hợp lệ trong không gian này.",
      "STUDENT_ACCESS_DENIED"
    );
  }
  const userId = input.userId.trim();

  try {
    return await database.$transaction(async (tx) => {
      const user = await tx.user.findFirst({
        where: { id: userId, tenantId },
        select: { id: true, role: true, isActive: true },
      });

      if (!user || !user.isActive || user.role !== UserRole.STUDENT) {
        throw new CourseAccessError(
          "Tài khoản học sinh không hợp lệ hoặc không thuộc không gian này.",
          "STUDENT_ACCESS_DENIED"
        );
      }

      const classGroup = await tx.classGroup.findUnique({
        where: {
          tenantId_joinCode: { tenantId, joinCode },
        },
        select: {
          id: true,
          autoApproveJoin: true,
          isActive: true,
        },
      });

      if (!classGroup) {
        throw new CourseNotFoundError(
          "Không tìm thấy lớp học với mã lớp này.",
          "CLASS_GROUP_NOT_FOUND"
        );
      }

      if (!classGroup.isActive) {
        throw new CourseAccessError(
          "Lớp học này hiện đã tạm ngừng nhận học sinh.",
          "CLASS_GROUP_INACTIVE"
        );
      }

      const existing = await tx.enrollment.findUnique({
        where: {
          userId_classGroupId: {
            userId: user.id,
            classGroupId: classGroup.id,
          },
        },
        select: JOINED_ENROLLMENT_SELECT,
      });

      if (existing) {
        if (existing.status === EnrollmentStatus.SUSPENDED) {
          throw new CourseAccessError(
            "Bạn đã bị tạm khóa khỏi lớp học này. Vui lòng liên hệ giáo viên.",
            "ENROLLMENT_SUSPENDED"
          );
        }
        return { ...existing, created: false };
      }

      const created = await tx.enrollment.create({
        data: {
          userId: user.id,
          classGroupId: classGroup.id,
          status: classGroup.autoApproveJoin
            ? EnrollmentStatus.ACTIVE
            : EnrollmentStatus.PENDING,
        },
        select: JOINED_ENROLLMENT_SELECT,
      });
      return { ...created, created: true };
    });
  } catch (error) {
    if (!isUniqueEnrollmentConflict(error)) {
      throw error;
    }

    const existing = await database.enrollment.findFirst({
      where: {
        userId,
        user: { tenantId },
        classGroup: { tenantId, joinCode },
      },
      select: JOINED_ENROLLMENT_SELECT,
    });

    if (!existing) {
      throw error;
    }
    if (existing.status === EnrollmentStatus.SUSPENDED) {
      throw new CourseAccessError(
        "Bạn đã bị tạm khóa khỏi lớp học này. Vui lòng liên hệ giáo viên.",
        "ENROLLMENT_SUSPENDED"
      );
    }
    return { ...existing, created: false };
  }
}

/**
 * List a student's enrollments strictly within `tenantId`, including `course`,
 * `classGroup`, and published `lessonCount`.
 */
export async function listStudentEnrollments(
  database: PrismaClient,
  input: { tenantId: string; userId: string }
): Promise<StudentEnrollmentSummary[]> {
  const tenantId = requireTenantId(input.tenantId);
  if (typeof input.userId !== "string" || !input.userId.trim()) {
    return [];
  }
  const userId = input.userId.trim();

  const enrollments = await database.enrollment.findMany({
    where: {
      userId,
      user: { tenantId },
      classGroup: { tenantId },
    },
    orderBy: [{ joinedAt: "desc" }],
    select: {
      id: true,
      userId: true,
      classGroupId: true,
      status: true,
      manualAccessUntil: true,
      joinedAt: true,
      updatedAt: true,
      classGroup: {
        select: {
          id: true,
          name: true,
          joinCode: true,
          scheduleText: true,
          autoApproveJoin: true,
          billingMode: true,
          tuitionAmount: true,
          bankRoutingMode: true,
          isActive: true,
          course: {
            select: {
              id: true,
              title: true,
              slug: true,
              description: true,
              gradeLevel: true,
              isPublished: true,
            },
          },
        },
      },
    },
  });

  if (enrollments.length === 0) {
    return [];
  }

  const courseIds = [
    ...new Set(enrollments.map((item) => item.classGroup.course.id)),
  ];

  const publishedLessons = await database.lesson.findMany({
    where: {
      isPublished: true,
      chapter: {
        isPublished: true,
        term: {
          isPublished: true,
          courseId: { in: courseIds },
          course: { tenantId },
        },
      },
    },
    select: {
      chapter: {
        select: {
          term: {
            select: { courseId: true },
          },
        },
      },
    },
  });

  const lessonCountByCourse = new Map<string, number>();
  for (const lesson of publishedLessons) {
    const courseId = lesson.chapter.term.courseId;
    lessonCountByCourse.set(
      courseId,
      (lessonCountByCourse.get(courseId) ?? 0) + 1
    );
  }

  return enrollments.map((item) => {
    const { course, ...classGroup } = item.classGroup;
    return {
      id: item.id,
      userId: item.userId,
      classGroupId: item.classGroupId,
      status: item.status,
      manualAccessUntil: item.manualAccessUntil,
      joinedAt: item.joinedAt,
      updatedAt: item.updatedAt,
      classGroup,
      course,
      lessonCount: lessonCountByCourse.get(course.id) ?? 0,
    };
  });
}

/**
 * List enrollments of a `ClassGroup` owned by `tenantId`, with optional status
 * and case-insensitive search on `fullName`, `phone`, `parentPhone`, or `schoolGrade`.
 */
export async function listClassEnrollments(
  database: PrismaClient,
  input: ListClassEnrollmentsInput
): Promise<ClassEnrollmentItem[]> {
  const tenantId = requireTenantId(input.tenantId);
  if (
    input.status !== undefined &&
    !Object.values(EnrollmentStatus).includes(input.status)
  ) {
    throw new CourseValidationError(
      "Trạng thái ghi danh không hợp lệ.",
      "INVALID_ENROLLMENT_STATUS",
      400
    );
  }

  const classGroupId = await requireClassGroupInTenant(
    database,
    tenantId,
    input.classGroupId
  );

  const trimmedSearch = input.search?.trim();
  const userWhere: Prisma.UserWhereInput = {
    tenantId,
    ...(trimmedSearch
      ? {
          OR: [
            { fullName: { contains: trimmedSearch, mode: "insensitive" } },
            { phone: { contains: trimmedSearch, mode: "insensitive" } },
            { parentPhone: { contains: trimmedSearch, mode: "insensitive" } },
            { schoolGrade: { contains: trimmedSearch, mode: "insensitive" } },
          ],
        }
      : {}),
  };

  const rows = await database.enrollment.findMany({
    where: {
      classGroupId,
      classGroup: { tenantId },
      user: userWhere,
      ...(input.status !== undefined ? { status: input.status } : {}),
    },
    orderBy: [{ status: "asc" }, { joinedAt: "desc" }],
    select: CLASS_ENROLLMENT_SELECT,
  });

  return rows.map(mapClassEnrollmentItem);
}

/**
 * Approve `PENDING` enrollments in `classGroupId` (all pending if `enrollmentIds`
 * is omitted, or only matching IDs when provided).
 */
export async function approveEnrollments(
  database: PrismaClient,
  input: ApproveEnrollmentsInput
): Promise<ApproveEnrollmentsResult> {
  const tenantId = requireTenantId(input.tenantId);
  const classGroupId = await requireClassGroupInTenant(
    database,
    tenantId,
    input.classGroupId
  );

  let idFilter: { in: string[] } | undefined;
  if (input.enrollmentIds !== undefined) {
    if (!Array.isArray(input.enrollmentIds)) {
      throw new CourseValidationError(
        "Danh sách mã ghi danh cần duyệt không hợp lệ.",
        "INVALID_ENROLLMENT_IDS",
        400
      );
    }

    const ids = [
      ...new Set(
        input.enrollmentIds.filter(
          (id): id is string => typeof id === "string" && id.trim() !== ""
        )
      ),
    ];
    if (ids.length === 0) {
      return { approvedCount: 0 };
    }
    idFilter = { in: ids };
  }

  const result = await database.enrollment.updateMany({
    where: {
      ...(idFilter ? { id: idFilter } : {}),
      classGroupId,
      classGroup: { tenantId },
      status: EnrollmentStatus.PENDING,
    },
    data: { status: EnrollmentStatus.ACTIVE },
  });

  return { approvedCount: result.count };
}

/**
 * Set or clear a student's custom monthly/course tuition override on an Enrollment
 * (used automatically when future billing cycles are issued).
 */
export async function updateEnrollmentCustomTuition(
  database: PrismaClient,
  input: {
    tenantId: string;
    classGroupId: string;
    enrollmentId: string;
    customTuitionAmount: number | null;
    customTuitionNote?: string | null;
  }
): Promise<ClassEnrollmentItem> {
  const tenantId = requireTenantId(input.tenantId);
  const classGroupId = await requireClassGroupInTenant(
    database,
    tenantId,
    input.classGroupId
  );
  const enrollmentId = requireEntityId(
    input.enrollmentId,
    "Không tìm thấy ghi danh trong lớp học này."
  );

  let cleanAmount: number | null = null;
  if (input.customTuitionAmount !== null) {
    const num = Number(input.customTuitionAmount);
    if (
      !Number.isInteger(num) ||
      num < 0 ||
      (num > 0 && num < 1000) ||
      num > 100_000_000
    ) {
      throw new CourseValidationError(
        "Mức học phí riêng phải là 0 đ hoặc từ 1.000 đ đến 100.000.000 đ.",
        "INVALID_CUSTOM_TUITION",
        400
      );
    }
    cleanAmount = num;
  }

  let cleanNote: string | null = null;
  if (cleanAmount !== null && typeof input.customTuitionNote === "string") {
    const trimmed = input.customTuitionNote.trim();
    if (trimmed.length > 300) {
      throw new CourseValidationError(
        "Ghi chú mức học phí riêng tối đa 300 ký tự.",
        "INVALID_CUSTOM_TUITION_NOTE",
        400
      );
    }
    cleanNote = trimmed.length > 0 ? trimmed : null;
  }

  return database.$transaction(async (tx) => {
    const updated = await tx.enrollment.updateMany({
      where: {
        id: enrollmentId,
        classGroupId,
        classGroup: { tenantId },
      },
      data: {
        customTuitionAmount: cleanAmount,
        customTuitionNote: cleanNote,
      },
    });

    if (updated.count === 0) {
      throw new CourseNotFoundError(
        "Không tìm thấy ghi danh trong lớp học này."
      );
    }

    const refreshed = await tx.enrollment.findFirstOrThrow({
      where: { id: enrollmentId, classGroupId, classGroup: { tenantId } },
      select: CLASS_ENROLLMENT_SELECT,
    });

    return mapClassEnrollmentItem(refreshed);
  });
}

/**
 * Update a single enrollment's status after verifying `tenantId` ownership.
 */
export async function updateEnrollmentStatus(
  database: PrismaClient,
  input: UpdateEnrollmentStatusInput
): Promise<ClassEnrollmentItem> {
  const tenantId = requireTenantId(input.tenantId);
  const enrollmentId = requireEntityId(
    input.enrollmentId,
    "Không tìm thấy ghi danh trong không gian của bạn."
  );

  if (!Object.values(EnrollmentStatus).includes(input.status)) {
    throw new CourseValidationError(
      "Trạng thái ghi danh không hợp lệ.",
      "INVALID_ENROLLMENT_STATUS",
      400
    );
  }

  return database.$transaction(async (tx) => {
    const updated = await tx.enrollment.updateMany({
      where: {
        id: enrollmentId,
        classGroup: { tenantId },
      },
      data: { status: input.status },
    });

    if (updated.count === 0) {
      throw new CourseNotFoundError(
        "Không tìm thấy ghi danh trong không gian của bạn."
      );
    }

    const refreshed = await tx.enrollment.findFirstOrThrow({
      where: {
        id: enrollmentId,
        classGroup: { tenantId },
      },
      select: CLASS_ENROLLMENT_SELECT,
    });

    return mapClassEnrollmentItem(refreshed);
  });
}

/**
 * Reset a student's password to `"123456"`, enforce `mustChangePassword = true`,
 * and revoke all active sessions inside one transaction.
 */
export async function resetStudentPasswordToDefault(
  database: PrismaClient,
  input: ResetStudentPasswordInput
): Promise<ResetStudentPasswordResult> {
  const tenantId = requireTenantId(input.tenantId);
  const studentUserId = requireEntityId(
    input.studentUserId,
    "Không tìm thấy học sinh trong không gian của bạn.",
    "STUDENT_NOT_FOUND"
  );

  return database.$transaction(async (tx) => {
    const user = await tx.user.findFirst({
      where: {
        id: studentUserId,
        tenantId,
      },
      select: {
        id: true,
        role: true,
        fullName: true,
        phone: true,
      },
    });

    if (!user) {
      throw new CourseNotFoundError(
        "Không tìm thấy học sinh trong không gian của bạn.",
        "STUDENT_NOT_FOUND"
      );
    }

    if (user.role !== UserRole.STUDENT) {
      throw new CourseValidationError(
        "Chỉ được đặt lại mật khẩu cho tài khoản học sinh.",
        "INVALID_TARGET_ROLE",
        400
      );
    }

    const passwordHash = await hashPassword(DEFAULT_STUDENT_PASSWORD);

    await tx.user.updateMany({
      where: {
        id: user.id,
        tenantId,
        role: UserRole.STUDENT,
      },
      data: {
        passwordHash,
        mustChangePassword: true,
      },
    });

    const deletedSessions = await tx.session.deleteMany({
      where: { userId: user.id },
    });

    return {
      userId: user.id,
      fullName: user.fullName,
      phone: user.phone,
      mustChangePassword: true,
      revokedSessionCount: deletedSessions.count,
    };
  });
}

/**
 * Build a downloadable `.xlsx` template with standard headers and 2 example rows
 * whose phone cells are formatted as text (`@`) so leading zeroes are preserved.
 */
export async function buildStudentImportTemplateBuffer(): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Danh sách học sinh");

  sheet.columns = [
    { header: "Họ tên", width: 28 },
    { header: "Số điện thoại", width: 18 },
    { header: "Trường / Lớp", width: 26 },
    { header: "Mật khẩu ban đầu", width: 20 },
    { header: "SĐT Phụ huynh (nếu khác)", width: 24 },
  ];

  sheet.getColumn(2).numFmt = "@";
  sheet.getColumn(5).numFmt = "@";
  sheet.getRow(1).font = { bold: true };

  const sampleRows = [
    ["Nguyễn Văn An", "0912345678", "12A1 - THPT Chu Văn An", "", ""],
    ["Trần Thị Bình", "0987654321", "12A2 - THPT Lê Quý Đôn", "MatKhau123", ""],
  ];

  for (const rowData of sampleRows) {
    const added = sheet.addRow(rowData);
    const phoneCell = added.getCell(2);
    phoneCell.value = rowData[1];
    phoneCell.numFmt = "@";
    const parentPhoneCell = added.getCell(5);
    parentPhoneCell.value = rowData[4];
    parentPhoneCell.numFmt = "@";
  }

  const rawBuffer = await workbook.xlsx.writeBuffer();
  return Buffer.isBuffer(rawBuffer) ? rawBuffer : Buffer.from(rawBuffer);
}

function extractCellText(value: unknown): string {
  if (value === null || value === undefined) {
    return "";
  }
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? String(value) : "";
  }
  if (typeof value === "boolean") {
    return value ? "TRUE" : "FALSE";
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (typeof value === "object") {
    if ("richText" in value && Array.isArray(value.richText)) {
      return value.richText
        .map((part) =>
          part && typeof part === "object" && "text" in part && typeof part.text === "string"
            ? part.text
            : ""
        )
        .join("");
    }
    if ("result" in value) {
      return extractCellText((value as { result?: unknown }).result);
    }
    if ("text" in value) {
      return extractCellText((value as { text?: unknown }).text);
    }
    if ("error" in value) {
      return "";
    }
  }
  return "";
}

function normalizeExcelPhone(rawPhone: string): string {
  const stripped = rawPhone.replace(STRIP_PHONE_CHARS_REGEX, "");
  const candidate = MISSING_LEADING_ZERO_VN_PHONE_REGEX.test(stripped)
    ? `0${stripped}`
    : rawPhone;
  return normalizeVnPhone(candidate);
}

function matchHeaderColumn(headerSlug: string): keyof Omit<ExcelColumnMap, "headerRowNumber"> | null {
  if (COLUMN_ALIASES.fullName.has(headerSlug)) return "fullNameCol";
  if (COLUMN_ALIASES.phone.has(headerSlug)) return "phoneCol";
  if (COLUMN_ALIASES.parentPhone.has(headerSlug)) return "parentPhoneCol";
  if (COLUMN_ALIASES.schoolGrade.has(headerSlug)) return "schoolGradeCol";
  if (COLUMN_ALIASES.password.has(headerSlug)) return "passwordCol";
  return null;
}

function resolveExcelColumns(worksheet: ExcelJS.Worksheet): ExcelColumnMap {
  const maxScan = Math.min(worksheet.rowCount, HEADER_SCAN_LIMIT);
  for (let rowNumber = 1; rowNumber <= maxScan; rowNumber++) {
    const row = worksheet.getRow(rowNumber);
    const map: Partial<ExcelColumnMap> = { headerRowNumber: rowNumber };

    row.eachCell({ includeEmpty: false }, (cell, colNumber) => {
      const slug = slugifyVietnamese(extractCellText(cell.value));
      if (!slug) {
        return;
      }
      const field = matchHeaderColumn(slug);
      if (field && map[field] === undefined) {
        map[field] = colNumber;
      }
    });

    if (map.fullNameCol !== undefined && map.phoneCol !== undefined) {
      return map as ExcelColumnMap;
    }
  }

  throw new CourseValidationError(
    "File Excel thiếu cột bắt buộc 'Họ tên' hoặc 'Số điện thoại'.",
    "MISSING_EXCEL_COLUMNS",
    400
  );
}

async function parseStudentExcelRows(buffer: Buffer): Promise<{
  totalRows: number;
  validRows: ValidatedExcelStudentRow[];
  skippedDuplicateInFileCount: number;
  errors: ExcelImportRowError[];
}> {
  if (!buffer || buffer.length === 0) {
    throw new CourseValidationError(
      "File Excel tải lên bị trống hoặc không hợp lệ.",
      "INVALID_EXCEL_FILE",
      400
    );
  }

  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(
      buffer as unknown as Parameters<ExcelJS.Xlsx["load"]>[0]
    );
  } catch {
    throw new CourseValidationError(
      "Không thể đọc file Excel. Vui lòng kiểm tra đúng định dạng .xlsx.",
      "INVALID_EXCEL_FILE",
      400
    );
  }

  const worksheet = workbook.worksheets[0];
  if (!worksheet || worksheet.rowCount < 1) {
    throw new CourseValidationError(
      "File Excel không có trang tính hợp lệ.",
      "INVALID_EXCEL_FILE",
      400
    );
  }

  const cols = resolveExcelColumns(worksheet);
  const rawRows: Array<{
    rowNumber: number;
    fullName: string;
    rawPhone: string;
    rawParentPhone: string;
    schoolGrade: string;
    rawPassword: string;
  }> = [];

  const maxRowToScan = Math.min(
    worksheet.rowCount,
    cols.headerRowNumber + MAX_EXCEL_SCAN_ROWS
  );
  let consecutiveEmptyRows = 0;

  for (let rowNumber = cols.headerRowNumber + 1; rowNumber <= maxRowToScan; rowNumber++) {
    const row = worksheet.getRow(rowNumber);
    const fullName = extractCellText(row.getCell(cols.fullNameCol).value).trim();
    const rawPhone = extractCellText(row.getCell(cols.phoneCol).value).trim();
    const rawParentPhone = cols.parentPhoneCol
      ? extractCellText(row.getCell(cols.parentPhoneCol).value).trim()
      : "";
    const schoolGrade = cols.schoolGradeCol
      ? extractCellText(row.getCell(cols.schoolGradeCol).value).trim()
      : "";
    const rawPassword = cols.passwordCol
      ? extractCellText(row.getCell(cols.passwordCol).value).trim()
      : "";

    if (!fullName && !rawPhone && !rawParentPhone && !schoolGrade && !rawPassword) {
      consecutiveEmptyRows += 1;
      if (consecutiveEmptyRows >= MAX_CONSECUTIVE_EMPTY_EXCEL_ROWS) {
        break;
      }
      continue;
    }

    consecutiveEmptyRows = 0;
    rawRows.push({
      rowNumber,
      fullName,
      rawPhone,
      rawParentPhone,
      schoolGrade,
      rawPassword,
    });
  }

  if (rawRows.length > MAX_EXCEL_IMPORT_ROWS) {
    throw new CourseValidationError(
      `Mỗi lần chỉ nhập tối đa ${MAX_EXCEL_IMPORT_ROWS} học sinh.`,
      "IMPORT_ROW_LIMIT_EXCEEDED",
      400
    );
  }

  const seenPhones = new Set<string>();
  const validRows: ValidatedExcelStudentRow[] = [];
  const errors: ExcelImportRowError[] = [];
  let skippedDuplicateInFileCount = 0;

  for (const row of rawRows) {
    if (!row.rawPhone) {
      errors.push({ row: row.rowNumber, reason: "Thiếu số điện thoại." });
      continue;
    }

    let normalizedPhone: string;
    try {
      normalizedPhone = normalizeExcelPhone(row.rawPhone);
    } catch (error) {
      const reason =
        error instanceof InvalidPhoneError
          ? error.message
          : "Số điện thoại Việt Nam không hợp lệ.";
      errors.push({ row: row.rowNumber, phone: row.rawPhone, reason });
      continue;
    }

    if (seenPhones.has(normalizedPhone)) {
      skippedDuplicateInFileCount += 1;
      continue;
    }

    if (row.fullName.length < MIN_FULL_NAME_LENGTH) {
      errors.push({
        row: row.rowNumber,
        phone: normalizedPhone,
        reason: "Họ tên phải có ít nhất 2 ký tự.",
      });
      continue;
    }

    if (row.rawPassword.length > 0 && row.rawPassword.length < MIN_PASSWORD_LENGTH) {
      errors.push({
        row: row.rowNumber,
        phone: normalizedPhone,
        reason: "Mật khẩu ban đầu phải có ít nhất 6 ký tự.",
      });
      continue;
    }

    let normalizedParentPhone: string | null = null;
    if (row.rawParentPhone.length > 0) {
      try {
        normalizedParentPhone = normalizeExcelPhone(row.rawParentPhone);
      } catch (error) {
        const reason =
          error instanceof InvalidPhoneError
            ? `SĐT phụ huynh: ${error.message}`
            : "Số điện thoại phụ huynh không hợp lệ.";
        errors.push({
          row: row.rowNumber,
          phone: row.rawParentPhone,
          reason,
        });
        continue;
      }
    }

    seenPhones.add(normalizedPhone);
    validRows.push({
      rowNumber: row.rowNumber,
      fullName: row.fullName,
      phone: normalizedPhone,
      parentPhone: normalizedParentPhone,
      schoolGrade: row.schoolGrade || null,
      password: row.rawPassword || null,
    });
  }

  return {
    totalRows: rawRows.length,
    validRows,
    skippedDuplicateInFileCount,
    errors,
  };
}

function toPhoneUserMap(
  users: Array<{ id: string; phone: string | null; role: UserRole }>
): Map<string, { id: string; role: UserRole }> {
  return new Map(
    users
      .filter((u): u is { id: string; phone: string; role: UserRole } => u.phone !== null)
      .map((u) => [u.phone, { id: u.id, role: u.role }])
  );
}

function partitionRowsByExistingUsers<T extends { rowNumber: number; phone: string }>(
  rows: T[],
  usersByPhone: Map<string, { id: string; role: UserRole }>
): {
  existingStudentIds: string[];
  roleErrors: ExcelImportRowError[];
  remainingRows: T[];
} {
  const existingStudentIds: string[] = [];
  const roleErrors: ExcelImportRowError[] = [];
  const remainingRows: T[] = [];

  for (const row of rows) {
    const existing = usersByPhone.get(row.phone);
    if (!existing) {
      remainingRows.push(row);
      continue;
    }
    if (existing.role !== UserRole.STUDENT) {
      roleErrors.push({
        row: row.rowNumber,
        phone: row.phone,
        reason: NON_STUDENT_PHONE_ERROR,
      });
      continue;
    }
    existingStudentIds.push(existing.id);
  }

  return { existingStudentIds, roleErrors, remainingRows };
}

/**
 * Bulk-import students from an `.xlsx` buffer into `classGroupId` strictly isolated by `tenantId`.
 * Protects `TEACHER`/`ASSISTANT` accounts, preserves existing `STUDENT` passwords, and enrolls all valid rows as `ACTIVE`.
 */
export async function importStudentsFromExcelBuffer(
  database: PrismaClient,
  input: ImportStudentsFromExcelInput
): Promise<ExcelImportResult> {
  const tenantId = requireTenantId(input.tenantId);
  const classGroupId = await requireClassGroupInTenant(
    database,
    tenantId,
    input.classGroupId
  );

  const buffer = Buffer.isBuffer(input.buffer)
    ? input.buffer
    : Buffer.from(input.buffer ?? []);
  const parsed = await parseStudentExcelRows(buffer);

  if (parsed.validRows.length === 0) {
    return {
      totalRows: parsed.totalRows,
      createdCount: 0,
      enrolledExistingCount: 0,
      skippedDuplicateInFileCount: parsed.skippedDuplicateInFileCount,
      errors: [...parsed.errors],
    };
  }

  const candidatePhones = parsed.validRows.map((row) => row.phone);
  const preExistingUsers = await database.user.findMany({
    where: {
      tenantId,
      phone: { in: candidatePhones },
    },
    select: {
      id: true,
      phone: true,
      role: true,
    },
  });

  const prePartition = partitionRowsByExistingUsers(
    parsed.validRows,
    toPhoneUserMap(preExistingUsers)
  );

  const passwordHashCache = new Map<string, string>();
  const preparedRows: Array<{
    rowNumber: number;
    phone: string;
    data: Prisma.UserCreateManyInput;
  }> = [];

  for (const row of prePartition.remainingRows) {
    const plainPassword = row.password ?? DEFAULT_STUDENT_PASSWORD;
    let passwordHash = passwordHashCache.get(plainPassword);
    if (!passwordHash) {
      passwordHash = await hashPassword(plainPassword);
      passwordHashCache.set(plainPassword, passwordHash);
    }

    preparedRows.push({
      rowNumber: row.rowNumber,
      phone: row.phone,
      data: {
        tenantId,
        phone: row.phone,
        parentPhone: row.parentPhone,
        fullName: row.fullName,
        schoolGrade: row.schoolGrade,
        passwordHash,
        role: UserRole.STUDENT,
        mustChangePassword: true,
        isActive: true,
      },
    });
  }

  const txResult = await database.$transaction(async (tx) => {
    const existingStudentIds = [...prePartition.existingStudentIds];
    const txErrors: ExcelImportRowError[] = [];
    const createdUserIds: string[] = [];

    if (preparedRows.length > 0) {
      const inTxExisting = await tx.user.findMany({
        where: {
          tenantId,
          phone: { in: preparedRows.map((item) => item.phone) },
        },
        select: { id: true, phone: true, role: true },
      });
      const inTxPartition = partitionRowsByExistingUsers(
        preparedRows,
        toPhoneUserMap(inTxExisting)
      );
      existingStudentIds.push(...inTxPartition.existingStudentIds);
      txErrors.push(...inTxPartition.roleErrors);

      if (inTxPartition.remainingRows.length > 0) {
        const insertedUsers = await tx.user.createManyAndReturn({
          data: inTxPartition.remainingRows.map((item) => item.data),
          skipDuplicates: true,
          select: { id: true, phone: true },
        });

        const insertedPhones = new Set<string>();
        for (const user of insertedUsers) {
          createdUserIds.push(user.id);
          if (user.phone) {
            insertedPhones.add(user.phone);
          }
        }

        const conflictedRows = inTxPartition.remainingRows.filter(
          (item) => !insertedPhones.has(item.phone)
        );
        if (conflictedRows.length > 0) {
          const racedUsers = await tx.user.findMany({
            where: {
              tenantId,
              phone: { in: conflictedRows.map((item) => item.phone) },
            },
            select: { id: true, phone: true, role: true },
          });
          const racedPartition = partitionRowsByExistingUsers(
            conflictedRows,
            toPhoneUserMap(racedUsers)
          );
          existingStudentIds.push(...racedPartition.existingStudentIds);
          txErrors.push(...racedPartition.roleErrors);
        }
      }
    }

    const userIdsToEnroll = [
      ...new Set([...existingStudentIds, ...createdUserIds]),
    ];

    if (userIdsToEnroll.length > 0) {
      const existingEnrollments = await tx.enrollment.findMany({
        where: {
          classGroupId,
          classGroup: { tenantId },
          userId: { in: userIdsToEnroll },
        },
        select: { id: true, userId: true },
      });

      const alreadyEnrolledUserIds = new Set(
        existingEnrollments.map((item) => item.userId)
      );

      if (existingEnrollments.length > 0) {
        await tx.enrollment.updateMany({
          where: {
            id: { in: existingEnrollments.map((item) => item.id) },
            classGroupId,
            classGroup: { tenantId },
          },
          data: { status: EnrollmentStatus.ACTIVE },
        });
      }

      const missingUserIds = userIdsToEnroll.filter(
        (id) => !alreadyEnrolledUserIds.has(id)
      );
      if (missingUserIds.length > 0) {
        const insertedEnrollments = await tx.enrollment.createMany({
          data: missingUserIds.map((userId) => ({
            userId,
            classGroupId,
            status: EnrollmentStatus.ACTIVE,
          })),
          skipDuplicates: true,
        });
        if (insertedEnrollments.count < missingUserIds.length) {
          await tx.enrollment.updateMany({
            where: {
              classGroupId,
              classGroup: { tenantId },
              userId: { in: missingUserIds },
            },
            data: { status: EnrollmentStatus.ACTIVE },
          });
        }
      }
    }

    return {
      createdCount: createdUserIds.length,
      enrolledExistingCount: existingStudentIds.length,
      txErrors,
    };
  });

  const errors = [
    ...parsed.errors,
    ...prePartition.roleErrors,
    ...txResult.txErrors,
  ];
  errors.sort((a, b) => a.row - b.row);

  return {
    totalRows: parsed.totalRows,
    createdCount: txResult.createdCount,
    enrolledExistingCount: txResult.enrolledExistingCount,
    skippedDuplicateInFileCount: parsed.skippedDuplicateInFileCount,
    errors,
  };
}

/**
 * Update (or clear) a student's `parentPhone` (normalized 10-digit VN phone)
 * scoped to `tenantId` and verified against `classGroupId`.
 */
export async function updateStudentParentPhone(
  database: PrismaClient,
  input: {
    tenantId: string;
    classGroupId: string;
    enrollmentId: string;
    parentPhone: string | null;
  }
): Promise<ClassEnrollmentItem> {
  const tenantId = requireTenantId(input.tenantId);
  const classGroupId = requireEntityId(
    input.classGroupId,
    "Không tìm thấy lớp học trong không gian của bạn.",
    "CLASS_GROUP_NOT_FOUND"
  );
  const enrollmentId = requireEntityId(
    input.enrollmentId,
    "Không tìm thấy ghi danh trong lớp học này.",
    "ENROLLMENT_NOT_FOUND"
  );

  let normalizedParentPhone: string | null = null;
  if (input.parentPhone !== null && input.parentPhone.trim().length > 0) {
    try {
      normalizedParentPhone = normalizeVnPhone(input.parentPhone.trim());
    } catch (error) {
      throw new CourseValidationError(
        error instanceof InvalidPhoneError
          ? error.message
          : "Số điện thoại phụ huynh không hợp lệ.",
        "INVALID_PARENT_PHONE",
        400
      );
    }
  }

  return database.$transaction(async (tx) => {
    const target = await tx.enrollment.findFirst({
      where: {
        id: enrollmentId,
        classGroupId,
        classGroup: { tenantId },
        user: { tenantId, role: UserRole.STUDENT },
      },
      select: { id: true, userId: true },
    });

    if (!target) {
      throw new CourseNotFoundError(
        "Không tìm thấy học sinh trong lớp học này.",
        "ENROLLMENT_NOT_FOUND"
      );
    }

    await tx.user.updateMany({
      where: { id: target.userId, tenantId, role: UserRole.STUDENT },
      data: { parentPhone: normalizedParentPhone },
    });

    const refreshed = await tx.enrollment.findFirstOrThrow({
      where: { id: target.id, classGroupId, classGroup: { tenantId } },
      select: CLASS_ENROLLMENT_SELECT,
    });
    return mapClassEnrollmentItem(refreshed);
  });
}
