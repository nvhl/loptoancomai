import { randomInt } from "node:crypto";
import {
  BankRoutingMode,
  BillingMode,
  EnrollmentStatus,
  type ExamMode,
  Prisma,
  type PrismaClient,
} from "@prisma/client";
import {
  CourseError,
  CourseNotFoundError,
  CourseValidationError,
} from "@/modules/courses/errors";

const JOIN_CODE_REGEX = /^[A-Z0-9-]{4,16}$/;
const JOIN_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const MIN_LABEL_LENGTH = 2;
const DEFAULT_CLASS_NAME = "Lớp mặc định";

const COURSE_SELECT = {
  id: true,
  tenantId: true,
  title: true,
  slug: true,
  description: true,
  gradeLevel: true,
  isPublished: true,
  sortOrder: true,
  createdAt: true,
  updatedAt: true,
} as const;

const CLASS_GROUP_SELECT = {
  id: true,
  tenantId: true,
  courseId: true,
  name: true,
  joinCode: true,
  scheduleText: true,
  zaloGroupUrl: true,
  autoApproveJoin: true,
  billingMode: true,
  tuitionAmount: true,
  bankRoutingMode: true,
  fixedBankAccountId: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
} as const;

export interface CourseRecord {
  id: string;
  tenantId: string;
  title: string;
  slug: string;
  description: string | null;
  gradeLevel: string | null;
  isPublished: boolean;
  sortOrder: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface ClassGroupRecord {
  id: string;
  tenantId: string;
  courseId: string;
  name: string;
  joinCode: string;
  scheduleText: string | null;
  zaloGroupUrl: string | null;
  autoApproveJoin: boolean;
  billingMode: BillingMode;
  tuitionAmount: number;
  bankRoutingMode: BankRoutingMode;
  fixedBankAccountId: string | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface TeacherCourseClassGroupSummary {
  id: string;
  name: string;
  joinCode: string;
  scheduleText: string | null;
  zaloGroupUrl: string | null;
  autoApproveJoin: boolean;
  isActive: boolean;
  billingMode: BillingMode;
  tuitionAmount: number;
  bankRoutingMode: BankRoutingMode;
  fixedBankAccountId: string | null;
  activeCount: number;
  pendingCount: number;
}

export interface TeacherCourseSummary extends CourseRecord {
  classGroups: TeacherCourseClassGroupSummary[];
  classGroupCount: number;
  activeEnrollmentCount: number;
  pendingEnrollmentCount: number;
  lessonCount: number;
}

export interface TeacherCourseDetailClassGroup extends ClassGroupRecord {
  activeCount: number;
  pendingCount: number;
  suspendedCount: number;
}

export interface TeacherCourseDetail extends CourseRecord {
  classGroups: TeacherCourseDetailClassGroup[];
  terms: Array<{
    id: string;
    courseId: string;
    title: string;
    sortOrder: number;
    isPublished: boolean;
    createdAt: Date;
    updatedAt: Date;
    chapters: Array<{
      id: string;
      termId: string;
      title: string;
      sortOrder: number;
      unlockLocked: boolean;
      isFreePreview: boolean;
      isPublished: boolean;
      createdAt: Date;
      updatedAt: Date;
      lessons: Array<{
        id: string;
        chapterId: string;
        title: string;
        contentNote: string | null;
        isFreePreview: boolean;
        isPublished: boolean;
        sortOrder: number;
        createdAt: Date;
        updatedAt: Date;
        documents: Array<{
          id: string;
          lessonId: string;
          title: string;
          r2Key: string;
          allowDownload: boolean;
          sortOrder: number;
          createdAt: Date;
        }>;
        videos: Array<{
          id: string;
          lessonId: string;
          title: string;
          youtubeUrl: string;
          sortOrder: number;
          createdAt: Date;
        }>;
        exams: Array<{
          id: string;
          title: string;
          mode: ExamMode;
          isPublished: boolean;
          isPublicTrial: boolean;
          totalMaxScore: number;
          durationMinutes: number;
        }>;
      }>;
    }>;
  }>;
}

export interface CreateCourseInput {
  tenantId: string;
  title: string;
  description?: string | null;
  gradeLevel?: string | null;
  isPublished?: boolean;
  defaultClassName?: string;
  defaultJoinCode?: string;
  autoApproveJoin?: boolean;
}

export interface CreateCourseResult {
  course: CourseRecord;
  defaultClassGroup: ClassGroupRecord;
}

export interface UpdateCourseInput {
  tenantId: string;
  courseId: string;
  title?: string;
  description?: string | null;
  gradeLevel?: string | null;
  isPublished?: boolean;
  sortOrder?: number;
}

export interface CreateClassGroupInput {
  tenantId: string;
  courseId: string;
  name: string;
  joinCode?: string;
  scheduleText?: string | null;
  zaloGroupUrl?: string | null;
  autoApproveJoin?: boolean;
}

export interface UpdateClassGroupInput {
  tenantId: string;
  classGroupId: string;
  name?: string;
  joinCode?: string;
  scheduleText?: string | null;
  zaloGroupUrl?: string | null;
  autoApproveJoin?: boolean;
  isActive?: boolean;
  billingMode?: BillingMode;
  tuitionAmount?: number;
  bankRoutingMode?: BankRoutingMode;
  fixedBankAccountId?: string | null;
}

export interface DeleteCourseInput {
  tenantId: string;
  courseId: string;
}

export interface DeleteClassGroupInput {
  tenantId: string;
  classGroupId: string;
}

export interface DeleteCourseEntityResult {
  id: string;
  deleted: true;
}

/**
 * Convert Vietnamese text into a clean ASCII lowercase URL slug.
 */
export function slugifyVietnamese(input: string): string {
  return input
    .trim()
    .replace(/[đĐ]/g, "d")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * Trim, remove internal whitespace, uppercase, and validate a class join code.
 */
export function normalizeJoinCode(raw: string): string {
  if (typeof raw !== "string") {
    throw new CourseValidationError(
      "Mã lớp không hợp lệ.",
      "INVALID_JOIN_CODE",
      400
    );
  }

  const normalized = raw.replace(/\s+/g, "").toUpperCase();
  if (!JOIN_CODE_REGEX.test(normalized)) {
    throw new CourseValidationError(
      "Mã lớp chỉ được gồm 4–16 ký tự chữ in hoa, số hoặc dấu gạch ngang (-).",
      "INVALID_JOIN_CODE",
      400
    );
  }

  return normalized;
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

function validateLabel(
  raw: string,
  code: string,
  message: string
): string {
  if (typeof raw !== "string") {
    throw new CourseValidationError(message, code, 400);
  }
  const trimmed = raw.trim();
  if (trimmed.length < MIN_LABEL_LENGTH) {
    throw new CourseValidationError(message, code, 400);
  }
  return trimmed;
}

function normalizeOptionalText(raw: string | null | undefined): string | null {
  if (raw === undefined || raw === null) {
    return null;
  }
  const trimmed = raw.trim();
  return trimmed || null;
}

function normalizeScheduleText(raw: string | null | undefined): string | null {
  const normalized = normalizeOptionalText(raw);
  if (normalized && normalized.length > 200) {
    throw new CourseValidationError(
      "Lịch học cố định không được vượt quá 200 ký tự.",
      "INVALID_SCHEDULE_TEXT",
      400
    );
  }
  return normalized;
}

function normalizeZaloGroupUrl(raw: string | null | undefined): string | null {
  const normalized = normalizeOptionalText(raw);
  if (!normalized) {
    return null;
  }
  if (normalized.length > 300) {
    throw new CourseValidationError(
      "Link nhóm Zalo lớp không được vượt quá 300 ký tự.",
      "INVALID_ZALO_GROUP_URL",
      400
    );
  }
  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    throw new CourseValidationError(
      "Link nhóm Zalo lớp phải là đường dẫn https://zalo.me/... hợp lệ.",
      "INVALID_ZALO_GROUP_URL",
      400
    );
  }
  const host = parsed.hostname.toLowerCase();
  if (
    parsed.protocol !== "https:" ||
    (host !== "zalo.me" && host !== "chat.zalo.me")
  ) {
    throw new CourseValidationError(
      "Link nhóm Zalo lớp phải bắt đầu bằng https://zalo.me/ hoặc https://chat.zalo.me/.",
      "INVALID_ZALO_GROUP_URL",
      400
    );
  }
  return parsed.toString();
}

function generateRandomChars(length: number): string {
  let out = "";
  for (let i = 0; i < length; i++) {
    out += JOIN_CODE_ALPHABET[randomInt(0, JOIN_CODE_ALPHABET.length)];
  }
  return out;
}

function buildJoinCodeCandidate(seed?: string): string {
  const asciiAlnum = slugifyVietnamese(seed ?? "")
    .replace(/-/g, "")
    .toUpperCase();
  const prefix = asciiAlnum.slice(0, 4);
  if (prefix.length >= 2) {
    return `${prefix}${generateRandomChars(4)}`;
  }
  return generateRandomChars(6);
}

function getUniqueTarget(error: unknown): string {
  if (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002"
  ) {
    const rawTarget = error.meta?.target;
    return Array.isArray(rawTarget)
      ? rawTarget.join(",").toLowerCase()
      : String(rawTarget ?? "").toLowerCase();
  }
  return "";
}

async function resolveUniqueCourseSlug(
  tx: Prisma.TransactionClient,
  tenantId: string,
  title: string
): Promise<string> {
  const baseSlug = slugifyVietnamese(title) || "khoa-hoc";
  const existing = await tx.course.findMany({
    where: {
      tenantId,
      slug: { startsWith: baseSlug },
    },
    select: { slug: true },
  });

  const taken = new Set(existing.map((c) => c.slug));
  if (!taken.has(baseSlug)) {
    return baseSlug;
  }

  let suffix = 2;
  while (taken.has(`${baseSlug}-${suffix}`)) {
    suffix += 1;
  }
  return `${baseSlug}-${suffix}`;
}

function throwJoinCodeConflict(joinCode?: string): never {
  const message = joinCode
    ? `Mã lớp "${joinCode}" đã tồn tại trong không gian của bạn.`
    : "Mã lớp này đã tồn tại trong không gian của bạn.";
  throw new CourseValidationError(message, "JOIN_CODE_CONFLICT", 409);
}

async function resolveUniqueJoinCode(
  tx: Prisma.TransactionClient,
  tenantId: string,
  explicitJoinCode?: string,
  seed?: string
): Promise<string> {
  if (explicitJoinCode !== undefined && explicitJoinCode.trim() !== "") {
    const normalized = normalizeJoinCode(explicitJoinCode);
    const conflict = await tx.classGroup.findUnique({
      where: {
        tenantId_joinCode: {
          tenantId,
          joinCode: normalized,
        },
      },
      select: { id: true },
    });

    if (conflict) {
      throwJoinCodeConflict(normalized);
    }

    return normalized;
  }

  for (let attempt = 0; attempt < 16; attempt++) {
    const candidate = buildJoinCodeCandidate(seed);
    const conflict = await tx.classGroup.findUnique({
      where: {
        tenantId_joinCode: {
          tenantId,
          joinCode: candidate,
        },
      },
      select: { id: true },
    });

    if (!conflict) {
      return candidate;
    }
  }

  throw new CourseError(
    "Không thể sinh mã lớp duy nhất. Vui lòng thử lại hoặc tự nhập mã lớp.",
    "JOIN_CODE_GENERATION_FAILED",
    500
  );
}

function mapJoinCodeUniqueError(error: unknown): never {
  const target = getUniqueTarget(error);
  if (target.includes("joincode")) {
    throwJoinCodeConflict();
  }
  throw error;
}

/**
 * Create a new Course together with 1 default ClassGroup inside a transaction,
 * scoped strictly by `tenantId`.
 */
export async function createCourse(
  database: PrismaClient,
  input: CreateCourseInput
): Promise<CreateCourseResult> {
  const tenantId = requireTenantId(input.tenantId);
  const title = validateLabel(
    input.title,
    "INVALID_TITLE",
    "Tên khóa học phải có ít nhất 2 ký tự."
  );
  const description = normalizeOptionalText(input.description);
  const gradeLevel = normalizeOptionalText(input.gradeLevel);
  const isPublished = input.isPublished ?? false;
  const autoApproveJoin = input.autoApproveJoin ?? false;

  const defaultClassName =
    input.defaultClassName !== undefined && input.defaultClassName.trim() !== ""
      ? validateLabel(
          input.defaultClassName,
          "INVALID_CLASS_NAME",
          "Tên lớp mặc định phải có ít nhất 2 ký tự."
        )
      : DEFAULT_CLASS_NAME;

  const hasExplicitJoinCode =
    input.defaultJoinCode !== undefined && input.defaultJoinCode.trim() !== "";
  if (hasExplicitJoinCode) {
    normalizeJoinCode(input.defaultJoinCode!);
  }

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await database.$transaction(async (tx) => {
        const slug = await resolveUniqueCourseSlug(tx, tenantId, title);
        const joinCode = await resolveUniqueJoinCode(
          tx,
          tenantId,
          input.defaultJoinCode,
          title
        );

        const course = await tx.course.create({
          data: {
            tenantId,
            title,
            slug,
            description,
            gradeLevel,
            isPublished,
          },
          select: COURSE_SELECT,
        });

        const defaultClassGroup = await tx.classGroup.create({
          data: {
            tenantId,
            courseId: course.id,
            name: defaultClassName,
            joinCode,
            autoApproveJoin,
          },
          select: CLASS_GROUP_SELECT,
        });

        return { course, defaultClassGroup };
      });
    } catch (error) {
      const target = getUniqueTarget(error);
      if (target.includes("joincode")) {
        if (hasExplicitJoinCode) {
          throwJoinCodeConflict();
        }
        if (attempt < 2) {
          continue;
        }
        break;
      }
      if (target.includes("slug")) {
        if (attempt < 2) {
          continue;
        }
        break;
      }
      throw error;
    }
  }

  throw new CourseError(
    "Không thể tạo khóa học do xung đột dữ liệu duy nhất. Vui lòng thử lại.",
    "COURSE_CREATE_CONFLICT",
    409
  );
}

/**
 * List all courses belonging to `tenantId` with class group summaries,
 * ACTIVE/PENDING enrollment counts, and total lesson count.
 */
export async function listTeacherCourses(
  database: PrismaClient,
  rawTenantId: string
): Promise<TeacherCourseSummary[]> {
  const tenantId = requireTenantId(rawTenantId);

  const courses = await database.course.findMany({
    where: { tenantId },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    select: {
      ...COURSE_SELECT,
      classGroups: {
        where: { tenantId },
        orderBy: [{ createdAt: "asc" }],
        select: {
          id: true,
          name: true,
          joinCode: true,
          scheduleText: true,
          zaloGroupUrl: true,
          autoApproveJoin: true,
          isActive: true,
          billingMode: true,
          tuitionAmount: true,
          bankRoutingMode: true,
          fixedBankAccountId: true,
        },
      },
    },
  });

  if (courses.length === 0) {
    return [];
  }

  const courseIds = courses.map((course) => course.id);
  const classGroupIds = courses.flatMap((course) =>
    course.classGroups.map((group) => group.id)
  );

  const [enrollmentCounts, termsWithLessonCounts] = await Promise.all([
    classGroupIds.length > 0
      ? database.enrollment.groupBy({
          by: ["classGroupId", "status"],
          where: {
            classGroupId: { in: classGroupIds },
            classGroup: { tenantId },
            status: { in: [EnrollmentStatus.ACTIVE, EnrollmentStatus.PENDING] },
          },
          _count: { _all: true },
        })
      : Promise.resolve([]),
    database.term.findMany({
      where: {
        courseId: { in: courseIds },
        course: { tenantId },
      },
      select: {
        courseId: true,
        chapters: {
          select: {
            _count: {
              select: { lessons: true },
            },
          },
        },
      },
    }),
  ]);

  const groupCounts = new Map<string, { active: number; pending: number }>();
  for (const row of enrollmentCounts) {
    const entry = groupCounts.get(row.classGroupId) ?? {
      active: 0,
      pending: 0,
    };
    if (row.status === EnrollmentStatus.ACTIVE) {
      entry.active = row._count._all;
    } else if (row.status === EnrollmentStatus.PENDING) {
      entry.pending = row._count._all;
    }
    groupCounts.set(row.classGroupId, entry);
  }

  const lessonCountsByCourse = new Map<string, number>();
  for (const term of termsWithLessonCounts) {
    const termLessons = term.chapters.reduce(
      (sum, chapter) => sum + chapter._count.lessons,
      0
    );
    lessonCountsByCourse.set(
      term.courseId,
      (lessonCountsByCourse.get(term.courseId) ?? 0) + termLessons
    );
  }

  return courses.map((course) => {
    let activeEnrollmentCount = 0;
    let pendingEnrollmentCount = 0;

    const classGroups: TeacherCourseClassGroupSummary[] = course.classGroups.map(
      (group) => {
        const counts = groupCounts.get(group.id) ?? { active: 0, pending: 0 };
        activeEnrollmentCount += counts.active;
        pendingEnrollmentCount += counts.pending;

        return {
          id: group.id,
          name: group.name,
          joinCode: group.joinCode,
          scheduleText: group.scheduleText,
          zaloGroupUrl: group.zaloGroupUrl,
          autoApproveJoin: group.autoApproveJoin,
          isActive: group.isActive,
          billingMode: group.billingMode,
          tuitionAmount: group.tuitionAmount,
          bankRoutingMode: group.bankRoutingMode,
          fixedBankAccountId: group.fixedBankAccountId,
          activeCount: counts.active,
          pendingCount: counts.pending,
        };
      }
    );

    return {
      id: course.id,
      tenantId: course.tenantId,
      title: course.title,
      slug: course.slug,
      description: course.description,
      gradeLevel: course.gradeLevel,
      isPublished: course.isPublished,
      sortOrder: course.sortOrder,
      createdAt: course.createdAt,
      updatedAt: course.updatedAt,
      classGroups,
      classGroupCount: classGroups.length,
      activeEnrollmentCount,
      pendingEnrollmentCount,
      lessonCount: lessonCountsByCourse.get(course.id) ?? 0,
    };
  });
}

export interface TeacherDashboardCourseItem {
  id: string;
  title: string;
  gradeLevel: string | null;
  isPublished: boolean;
  classGroupCount: number;
  activeEnrollmentCount: number;
  pendingEnrollmentCount: number;
  lessonCount: number;
}

export interface TeacherAdminDashboardData {
  courses: TeacherDashboardCourseItem[];
  waitingEssayCount: number;
  pendingInvoiceCount: number;
  newLeadCount: number;
}

/**
 * Single-query dashboard summary for `/admin` combining pending action counts
 * with per-course class/enrollment/lesson aggregates.
 */
export async function getTeacherAdminDashboardData(
  database: PrismaClient,
  rawTenantId: string
): Promise<TeacherAdminDashboardData> {
  const tenantId = requireTenantId(rawTenantId);

  const rows = await database.$queryRaw<
    Array<{
      waitingEssayCount: number;
      pendingInvoiceCount: number;
      newLeadCount: number;
      coursesJson: unknown;
    }>
  >`
    SELECT
      (
        SELECT COUNT(*)::int
        FROM "ExamAttempt" a
        INNER JOIN "Exam" e ON e.id = a."examId"
        WHERE e."tenantId" = ${tenantId}
          AND a.status = 'WAITING_ESSAY'::"AttemptStatus"
      ) AS "waitingEssayCount",
      (
        SELECT COUNT(*)::int
        FROM "TuitionInvoice"
        WHERE "tenantId" = ${tenantId}
          AND status = 'PENDING_REVIEW'::"InvoiceStatus"
      ) AS "pendingInvoiceCount",
      (
        SELECT COUNT(*)::int
        FROM "TrialLead"
        WHERE "tenantId" = ${tenantId}
          AND status = 'NEW'::"TrialLeadStatus"
      ) AS "newLeadCount",
      COALESCE((
        SELECT json_agg(
          json_build_object(
            'id', course_row.id,
            'title', course_row.title,
            'gradeLevel', course_row."gradeLevel",
            'isPublished', course_row."isPublished",
            'classGroupCount', course_row."classGroupCount",
            'activeEnrollmentCount', course_row."activeEnrollmentCount",
            'pendingEnrollmentCount', course_row."pendingEnrollmentCount",
            'lessonCount', course_row."lessonCount"
          )
          ORDER BY course_row."sortOrder" ASC, course_row."createdAt" ASC
        )
        FROM (
          SELECT
            c.id,
            c.title,
            c."gradeLevel",
            c."isPublished",
            c."sortOrder",
            c."createdAt",
            COALESCE(cg_stats."classGroupCount", 0)::int AS "classGroupCount",
            COALESCE(cg_stats."activeEnrollmentCount", 0)::int AS "activeEnrollmentCount",
            COALESCE(cg_stats."pendingEnrollmentCount", 0)::int AS "pendingEnrollmentCount",
            COALESCE(l_stats."lessonCount", 0)::int AS "lessonCount"
          FROM "Course" c
          LEFT JOIN (
            SELECT
              cg."courseId",
              COUNT(DISTINCT cg.id)::int AS "classGroupCount",
              COUNT(en.id) FILTER (WHERE en.status = 'ACTIVE'::"EnrollmentStatus")::int AS "activeEnrollmentCount",
              COUNT(en.id) FILTER (WHERE en.status = 'PENDING'::"EnrollmentStatus")::int AS "pendingEnrollmentCount"
            FROM "ClassGroup" cg
            LEFT JOIN "Enrollment" en ON en."classGroupId" = cg.id
            WHERE cg."tenantId" = ${tenantId}
            GROUP BY cg."courseId"
          ) cg_stats ON cg_stats."courseId" = c.id
          LEFT JOIN (
            SELECT
              t."courseId",
              COUNT(l.id)::int AS "lessonCount"
            FROM "Term" t
            INNER JOIN "Chapter" ch ON ch."termId" = t.id
            INNER JOIN "Lesson" l ON l."chapterId" = ch.id
            GROUP BY t."courseId"
          ) l_stats ON l_stats."courseId" = c.id
          WHERE c."tenantId" = ${tenantId}
        ) course_row
      ), '[]'::json) AS "coursesJson"
  `;

  const row = rows[0];
  const rawCourses = Array.isArray(row?.coursesJson) ? row.coursesJson : [];
  const courses: TeacherDashboardCourseItem[] = rawCourses.map((item) => {
    const rec = (item ?? {}) as Record<string, unknown>;
    return {
      id: String(rec.id ?? ""),
      title: String(rec.title ?? ""),
      gradeLevel: typeof rec.gradeLevel === "string" ? rec.gradeLevel : null,
      isPublished: Boolean(rec.isPublished),
      classGroupCount: Number(rec.classGroupCount ?? 0),
      activeEnrollmentCount: Number(rec.activeEnrollmentCount ?? 0),
      pendingEnrollmentCount: Number(rec.pendingEnrollmentCount ?? 0),
      lessonCount: Number(rec.lessonCount ?? 0),
    };
  });

  return {
    courses,
    waitingEssayCount: Number(row?.waitingEssayCount ?? 0),
    pendingInvoiceCount: Number(row?.pendingInvoiceCount ?? 0),
    newLeadCount: Number(row?.newLeadCount ?? 0),
  };
}

/**
 * Retrieve a single Course belonging to `tenantId` with its ClassGroups
 * and full curriculum tree (`terms -> chapters -> lessons -> documents & videos`).
 */
export async function getTeacherCourseDetail(
  database: PrismaClient,
  input: { tenantId: string; courseId: string }
): Promise<TeacherCourseDetail> {
  const tenantId = requireTenantId(input.tenantId);
  if (!input.courseId?.trim()) {
    throw new CourseNotFoundError("Không tìm thấy khóa học trong không gian của bạn.");
  }

  const course = await database.course.findFirst({
    where: {
      id: input.courseId,
      tenantId,
    },
    select: {
      ...COURSE_SELECT,
      classGroups: {
        where: { tenantId },
        orderBy: [{ createdAt: "asc" }],
        select: CLASS_GROUP_SELECT,
      },
      terms: {
        orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
        select: {
          id: true,
          courseId: true,
          title: true,
          sortOrder: true,
          isPublished: true,
          createdAt: true,
          updatedAt: true,
          chapters: {
            orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
            select: {
              id: true,
              termId: true,
              title: true,
              sortOrder: true,
              unlockLocked: true,
              isFreePreview: true,
              isPublished: true,
              createdAt: true,
              updatedAt: true,
              lessons: {
                orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
                select: {
                  id: true,
                  chapterId: true,
                  title: true,
                  contentNote: true,
                  isFreePreview: true,
                  isPublished: true,
                  sortOrder: true,
                  createdAt: true,
                  updatedAt: true,
                  documents: {
                    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
                    select: {
                      id: true,
                      lessonId: true,
                      title: true,
                      r2Key: true,
                      allowDownload: true,
                      sortOrder: true,
                      createdAt: true,
                    },
                  },
                  videos: {
                    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
                    select: {
                      id: true,
                      lessonId: true,
                      title: true,
                      youtubeUrl: true,
                      sortOrder: true,
                      createdAt: true,
                    },
                  },
                  exams: {
                    where: { tenantId },
                    orderBy: [{ createdAt: "asc" }],
                    select: {
                      id: true,
                      title: true,
                      mode: true,
                      isPublished: true,
                      isPublicTrial: true,
                      totalMaxScore: true,
                      durationMinutes: true,
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
  });

  if (!course) {
    throw new CourseNotFoundError(
      "Không tìm thấy khóa học trong không gian của bạn."
    );
  }

  const classGroupIds = course.classGroups.map((group) => group.id);
  const enrollmentCounts =
    classGroupIds.length > 0
      ? await database.enrollment.groupBy({
          by: ["classGroupId", "status"],
          where: {
            classGroupId: { in: classGroupIds },
            classGroup: { tenantId, courseId: course.id },
          },
          _count: { _all: true },
        })
      : [];

  const statusMap = new Map<
    string,
    { active: number; pending: number; suspended: number }
  >();
  for (const row of enrollmentCounts) {
    const entry = statusMap.get(row.classGroupId) ?? {
      active: 0,
      pending: 0,
      suspended: 0,
    };
    if (row.status === EnrollmentStatus.ACTIVE) {
      entry.active = row._count._all;
    } else if (row.status === EnrollmentStatus.PENDING) {
      entry.pending = row._count._all;
    } else if (row.status === EnrollmentStatus.SUSPENDED) {
      entry.suspended = row._count._all;
    }
    statusMap.set(row.classGroupId, entry);
  }

  return {
    id: course.id,
    tenantId: course.tenantId,
    title: course.title,
    slug: course.slug,
    description: course.description,
    gradeLevel: course.gradeLevel,
    isPublished: course.isPublished,
    sortOrder: course.sortOrder,
    createdAt: course.createdAt,
    updatedAt: course.updatedAt,
    classGroups: course.classGroups.map((group) => {
      const counts = statusMap.get(group.id) ?? {
        active: 0,
        pending: 0,
        suspended: 0,
      };
      return {
        ...group,
        activeCount: counts.active,
        pendingCount: counts.pending,
        suspendedCount: counts.suspended,
      };
    }),
    terms: course.terms,
  };
}

/**
 * Update a Course owned by `tenantId`. Throws `CourseNotFoundError` on missing
 * or cross-tenant records.
 */
export async function updateCourse(
  database: PrismaClient,
  input: UpdateCourseInput
): Promise<CourseRecord> {
  const tenantId = requireTenantId(input.tenantId);
  if (!input.courseId?.trim()) {
    throw new CourseNotFoundError("Không tìm thấy khóa học trong không gian của bạn.");
  }

  const updates: Prisma.CourseUpdateManyMutationInput = {};
  if (input.title !== undefined) {
    updates.title = validateLabel(
      input.title,
      "INVALID_TITLE",
      "Tên khóa học phải có ít nhất 2 ký tự."
    );
  }
  if (input.description !== undefined) {
    updates.description = normalizeOptionalText(input.description);
  }
  if (input.gradeLevel !== undefined) {
    updates.gradeLevel = normalizeOptionalText(input.gradeLevel);
  }
  if (input.isPublished !== undefined) {
    updates.isPublished = input.isPublished;
  }
  if (input.sortOrder !== undefined) {
    if (!Number.isInteger(input.sortOrder)) {
      throw new CourseValidationError(
        "Thứ tự sắp xếp phải là số nguyên.",
        "INVALID_SORT_ORDER",
        400
      );
    }
    updates.sortOrder = input.sortOrder;
  }

  return database.$transaction(async (tx) => {
    const existing = await tx.course.findFirst({
      where: { id: input.courseId, tenantId },
      select: COURSE_SELECT,
    });

    if (!existing) {
      throw new CourseNotFoundError(
        "Không tìm thấy khóa học trong không gian của bạn."
      );
    }

    if (Object.keys(updates).length === 0) {
      return existing;
    }

    const updated = await tx.course.updateMany({
      where: { id: input.courseId, tenantId },
      data: updates,
    });

    if (updated.count === 0) {
      throw new CourseNotFoundError(
        "Không tìm thấy khóa học trong không gian của bạn."
      );
    }

    return tx.course.findFirstOrThrow({
      where: { id: input.courseId, tenantId },
      select: COURSE_SELECT,
    });
  });
}

/**
 * Create a ClassGroup under a Course belonging to `tenantId`.
 */
export async function createClassGroup(
  database: PrismaClient,
  input: CreateClassGroupInput
): Promise<ClassGroupRecord> {
  const tenantId = requireTenantId(input.tenantId);
  if (!input.courseId?.trim()) {
    throw new CourseNotFoundError("Không tìm thấy khóa học trong không gian của bạn.");
  }

  const name = validateLabel(
    input.name,
    "INVALID_CLASS_NAME",
    "Tên lớp học phải có ít nhất 2 ký tự."
  );

  if (input.joinCode !== undefined && input.joinCode.trim() !== "") {
    normalizeJoinCode(input.joinCode);
  }

  try {
    return await database.$transaction(async (tx) => {
      const course = await tx.course.findFirst({
        where: { id: input.courseId, tenantId },
        select: { id: true, title: true },
      });

      if (!course) {
        throw new CourseNotFoundError(
          "Không tìm thấy khóa học trong không gian của bạn."
        );
      }

      const joinCode = await resolveUniqueJoinCode(
        tx,
        tenantId,
        input.joinCode,
        `${course.title} ${name}`
      );

      return tx.classGroup.create({
        data: {
          tenantId,
          courseId: course.id,
          name,
          joinCode,
          scheduleText: normalizeScheduleText(input.scheduleText),
          zaloGroupUrl: normalizeZaloGroupUrl(input.zaloGroupUrl),
          autoApproveJoin: input.autoApproveJoin ?? false,
        },
        select: CLASS_GROUP_SELECT,
      });
    });
  } catch (error) {
    mapJoinCodeUniqueError(error);
  }
}

/**
 * Update a ClassGroup belonging to `tenantId`. Throws `CourseNotFoundError`
 * if the ClassGroup does not exist in `tenantId`.
 */
export async function updateClassGroup(
  database: PrismaClient,
  input: UpdateClassGroupInput
): Promise<ClassGroupRecord> {
  const tenantId = requireTenantId(input.tenantId);
  if (!input.classGroupId?.trim()) {
    throw new CourseNotFoundError("Không tìm thấy lớp học trong không gian của bạn.");
  }

  const updates: Prisma.ClassGroupUncheckedUpdateManyInput = {};
  let nextJoinCode: string | undefined;

  if (input.name !== undefined) {
    updates.name = validateLabel(
      input.name,
      "INVALID_CLASS_NAME",
      "Tên lớp học phải có ít nhất 2 ký tự."
    );
  }
  if (input.joinCode !== undefined) {
    nextJoinCode = normalizeJoinCode(input.joinCode);
    updates.joinCode = nextJoinCode;
  }
  if (input.scheduleText !== undefined) {
    updates.scheduleText = normalizeScheduleText(input.scheduleText);
  }
  if (input.zaloGroupUrl !== undefined) {
    updates.zaloGroupUrl = normalizeZaloGroupUrl(input.zaloGroupUrl);
  }
  if (input.autoApproveJoin !== undefined) {
    updates.autoApproveJoin = input.autoApproveJoin;
  }
  if (input.isActive !== undefined) {
    updates.isActive = input.isActive;
  }
  if (input.billingMode !== undefined) {
    if (!Object.values(BillingMode).includes(input.billingMode)) {
      throw new CourseValidationError(
        "Chế độ thu học phí không hợp lệ.",
        "INVALID_BILLING_MODE",
        400
      );
    }
    updates.billingMode = input.billingMode;
  }
  if (input.tuitionAmount !== undefined) {
    if (
      typeof input.tuitionAmount !== "number" ||
      !Number.isInteger(input.tuitionAmount) ||
      input.tuitionAmount < 0 ||
      input.tuitionAmount > 2_000_000_000
    ) {
      throw new CourseValidationError(
        "Mức học phí phải là số nguyên không âm hợp lệ (VND).",
        "INVALID_TUITION_AMOUNT",
        400
      );
    }
    updates.tuitionAmount = input.tuitionAmount;
  }
  if (input.bankRoutingMode !== undefined) {
    if (!Object.values(BankRoutingMode).includes(input.bankRoutingMode)) {
      throw new CourseValidationError(
        "Chế độ điều phối tài khoản ngân hàng không hợp lệ.",
        "INVALID_BANK_ROUTING_MODE",
        400
      );
    }
    updates.bankRoutingMode = input.bankRoutingMode;
  }
  let normalizedFixedBankAccountId: string | null | undefined;
  if (input.fixedBankAccountId !== undefined) {
    if (input.fixedBankAccountId === null || input.fixedBankAccountId.trim() === "") {
      normalizedFixedBankAccountId = null;
      updates.fixedBankAccountId = null;
    } else {
      normalizedFixedBankAccountId = input.fixedBankAccountId.trim();
      updates.fixedBankAccountId = normalizedFixedBankAccountId;
    }
  }

  try {
    return await database.$transaction(async (tx) => {
      const existing = await tx.classGroup.findFirst({
        where: { id: input.classGroupId, tenantId },
        select: CLASS_GROUP_SELECT,
      });

      if (!existing) {
        throw new CourseNotFoundError(
          "Không tìm thấy lớp học trong không gian của bạn."
        );
      }

      let validatedInputBank: { id: string; isActive: boolean } | null = null;
      if (
        normalizedFixedBankAccountId !== undefined &&
        normalizedFixedBankAccountId !== null
      ) {
        const bank = await tx.bankAccount.findFirst({
          where: { id: normalizedFixedBankAccountId, tenantId },
          select: { id: true, isActive: true },
        });
        if (!bank) {
          throw new CourseValidationError(
            "Không tìm thấy tài khoản ngân hàng trong không gian của bạn.",
            "BANK_ACCOUNT_NOT_FOUND",
            404
          );
        }
        validatedInputBank = bank;
      }

      const effectiveBillingMode = input.billingMode ?? existing.billingMode;
      const effectiveBankRoutingMode =
        input.bankRoutingMode ?? existing.bankRoutingMode;
      const effectiveFixedBankAccountId =
        normalizedFixedBankAccountId !== undefined
          ? normalizedFixedBankAccountId
          : existing.fixedBankAccountId;

      if (
        effectiveBillingMode !== BillingMode.FREE &&
        effectiveBankRoutingMode === BankRoutingMode.FIXED
      ) {
        if (!effectiveFixedBankAccountId) {
          throw new CourseValidationError(
            "Vui lòng chọn tài khoản ngân hàng cố định khi bật thu học phí với chế độ cố định 1 tài khoản.",
            "FIXED_BANK_ACCOUNT_REQUIRED",
            400
          );
        }

        const effectiveBank =
          validatedInputBank &&
          validatedInputBank.id === effectiveFixedBankAccountId
            ? validatedInputBank
            : await tx.bankAccount.findFirst({
                where: { id: effectiveFixedBankAccountId, tenantId },
                select: { id: true, isActive: true },
              });

        if (!effectiveBank) {
          throw new CourseValidationError(
            "Không tìm thấy tài khoản ngân hàng trong không gian của bạn.",
            "BANK_ACCOUNT_NOT_FOUND",
            404
          );
        }
        if (!effectiveBank.isActive) {
          throw new CourseValidationError(
            "Tài khoản ngân hàng cố định đang tạm tắt. Vui lòng chọn tài khoản đang hoạt động hoặc bật lại trong mục Học phí.",
            "FIXED_BANK_ACCOUNT_INACTIVE",
            400
          );
        }
      }

      if (nextJoinCode !== undefined && nextJoinCode !== existing.joinCode) {
        const conflict = await tx.classGroup.findUnique({
          where: {
            tenantId_joinCode: {
              tenantId,
              joinCode: nextJoinCode,
            },
          },
          select: { id: true },
        });
        if (conflict) {
          throwJoinCodeConflict(nextJoinCode);
        }
      }

      if (Object.keys(updates).length === 0) {
        return existing;
      }

      const updated = await tx.classGroup.updateMany({
        where: { id: input.classGroupId, tenantId },
        data: updates,
      });

      if (updated.count === 0) {
        throw new CourseNotFoundError(
          "Không tìm thấy lớp học trong không gian của bạn."
        );
      }

      return tx.classGroup.findFirstOrThrow({
        where: { id: input.classGroupId, tenantId },
        select: CLASS_GROUP_SELECT,
      });
    });
  } catch (error) {
    mapJoinCodeUniqueError(error);
  }
}

/**
 * Safely delete an empty Course owned by `tenantId` (including empty default
 * ClassGroups), blocking with 409 if any curriculum, exam, enrollment,
 * attendance, or tuition dependency exists.
 */
export async function deleteCourse(
  database: PrismaClient,
  input: DeleteCourseInput
): Promise<DeleteCourseEntityResult> {
  const tenantId = requireTenantId(input.tenantId);
  if (!input.courseId?.trim()) {
    throw new CourseNotFoundError("Không tìm thấy khóa học trong không gian của bạn.");
  }

  return database.$transaction(async (tx) => {
    const course = await tx.course.findFirst({
      where: { id: input.courseId, tenantId },
      select: {
        id: true,
        classGroups: { select: { id: true } },
        _count: {
          select: {
            terms: true,
            exams: true,
          },
        },
      },
    });

    if (!course) {
      throw new CourseNotFoundError(
        "Không tìm thấy khóa học trong không gian của bạn."
      );
    }

    const classGroupIds = course.classGroups.map((group) => group.id);
    const [
      enrollmentCount,
      overrideCount,
      attemptCount,
      billingCycleCount,
      invoiceCount,
      sessionCount,
    ] =
      classGroupIds.length > 0
        ? await Promise.all([
            tx.enrollment.count({
              where: { classGroupId: { in: classGroupIds } },
            }),
            tx.classExamOverride.count({
              where: { classGroupId: { in: classGroupIds } },
            }),
            tx.examAttempt.count({
              where: { classGroupId: { in: classGroupIds } },
            }),
            tx.billingCycle.count({
              where: { classGroupId: { in: classGroupIds } },
            }),
            tx.tuitionInvoice.count({
              where: { classGroupId: { in: classGroupIds } },
            }),
            tx.classSession.count({
              where: { classGroupId: { in: classGroupIds } },
            }),
          ])
        : [0, 0, 0, 0, 0, 0];

    if (
      course._count.terms > 0 ||
      course._count.exams > 0 ||
      enrollmentCount > 0 ||
      overrideCount > 0 ||
      attemptCount > 0 ||
      billingCycleCount > 0 ||
      invoiceCount > 0 ||
      sessionCount > 0
    ) {
      throw new CourseValidationError(
        "Không thể xóa khóa học đang có học kỳ, đề thi, học sinh, lịch sử điểm danh hoặc hóa đơn học phí.",
        "COURSE_NOT_EMPTY",
        409
      );
    }

    const deleted = await tx.course.deleteMany({
      where: { id: course.id, tenantId },
    });
    if (deleted.count === 0) {
      throw new CourseNotFoundError(
        "Không tìm thấy khóa học trong không gian của bạn."
      );
    }

    return { id: course.id, deleted: true };
  });
}

/**
 * Safely delete an empty ClassGroup owned by `tenantId`, blocking with 409 if
 * any enrollment, exam override, exam attempt, billing cycle, invoice, or
 * attendance session references it.
 */
export async function deleteClassGroup(
  database: PrismaClient,
  input: DeleteClassGroupInput
): Promise<DeleteCourseEntityResult> {
  const tenantId = requireTenantId(input.tenantId);
  if (!input.classGroupId?.trim()) {
    throw new CourseNotFoundError("Không tìm thấy lớp học trong không gian của bạn.");
  }

  return database.$transaction(async (tx) => {
    const classGroup = await tx.classGroup.findFirst({
      where: { id: input.classGroupId, tenantId },
      select: {
        id: true,
        _count: {
          select: {
            enrollments: true,
            examOverrides: true,
            examAttempts: true,
            billingCycles: true,
            tuitionInvoices: true,
            classSessions: true,
          },
        },
      },
    });

    if (!classGroup) {
      throw new CourseNotFoundError(
        "Không tìm thấy lớp học trong không gian của bạn."
      );
    }

    const counts = classGroup._count;
    if (
      counts.enrollments > 0 ||
      counts.examOverrides > 0 ||
      counts.examAttempts > 0 ||
      counts.billingCycles > 0 ||
      counts.tuitionInvoices > 0 ||
      counts.classSessions > 0
    ) {
      throw new CourseValidationError(
        "Không thể xóa ca học đang có học sinh, lịch thi riêng, lượt làm bài, điểm danh hoặc hóa đơn học phí.",
        "CLASS_GROUP_NOT_EMPTY",
        409
      );
    }

    const deleted = await tx.classGroup.deleteMany({
      where: { id: classGroup.id, tenantId },
    });
    if (deleted.count === 0) {
      throw new CourseNotFoundError(
        "Không tìm thấy lớp học trong không gian của bạn."
      );
    }

    return { id: classGroup.id, deleted: true };
  });
}
