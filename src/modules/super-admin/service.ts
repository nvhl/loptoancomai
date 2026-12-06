import { Prisma, PrismaClient, UserRole } from "@prisma/client";
import { hashPassword } from "@/modules/auth/password";
import { normalizeVnPhone } from "@/modules/auth/phone";

export class SuperAdminError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(message: string, code: string, status: number) {
    super(message);
    this.name = new.target.name;
    this.code = code;
    this.status = status;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

const SLUG_REGEX = /^[a-z0-9](?:[a-z0-9-]{0,48}[a-z0-9])?$/;
const DOMAIN_REGEX =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const IPV4_REGEX = /^\d{1,3}(?:\.\d{1,3}){3}$/;

export const RESERVED_SLUGS = new Set([
  "www",
  "super-admin",
  "api",
  "t",
  "login",
  "register",
  "change-password",
  "complete-profile",
  "admin",
  "student",
  "lich-hoc",
  "trial-exams",
]);

const DEFAULT_RESET_PASSWORD = "123456";
const MIN_PASSWORD_LENGTH = 6;
const MIN_TEXT_LENGTH = 2;

export interface TenantTeacherInfo {
  id: string;
  fullName: string;
  phone: string | null;
  mustChangePassword: boolean;
  isActive: boolean;
  createdAt: Date;
}

export interface TenantSiteSettingInfo {
  id: string;
  tenantId: string;
  brandName: string;
  teacherName: string;
  primaryColor: string;
  enrollmentBanner: string | null;
}

export interface TenantSummary {
  id: string;
  slug: string;
  name: string;
  customDomain: string | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
  siteSetting: TenantSiteSettingInfo | null;
  teachers: TenantTeacherInfo[];
  _count: {
    teachers: number;
    assistants: number;
    students: number;
  };
}

export interface CreateTeacherTenantInput {
  slug: string;
  name: string;
  brandName?: string;
  customDomain?: string | null;
  teacherFullName: string;
  teacherPhone: string;
  teacherPassword?: string;
  mustChangePassword?: boolean;
}

export interface CreateTeacherTenantResult {
  tenant: {
    id: string;
    slug: string;
    name: string;
    customDomain: string | null;
    isActive: boolean;
    createdAt: Date;
    updatedAt: Date;
  };
  siteSetting: TenantSiteSettingInfo;
  teacher: TenantTeacherInfo & {
    tenantId: string;
    role: UserRole;
  };
}

export interface UpdateTenantConfigInput {
  slug?: string;
  name?: string;
  brandName?: string;
  customDomain?: string | null;
  isActive?: boolean;
}

export interface ResetTenantTeacherPasswordInput {
  tenantId: string;
  teacherUserId: string;
  newPassword?: string;
}

function normalizeAndValidateSlug(rawSlug: string): string {
  const normalized = rawSlug.trim().toLowerCase();
  if (!SLUG_REGEX.test(normalized)) {
    throw new SuperAdminError(
      "Mã đường dẫn (slug) chỉ được gồm chữ thường, số và dấu gạch ngang ở giữa (2–50 ký tự hoặc 1 ký tự chữ/số).",
      "INVALID_SLUG",
      400
    );
  }
  if (RESERVED_SLUGS.has(normalized)) {
    throw new SuperAdminError(
      `Mã đường dẫn "${normalized}" được hệ thống dành riêng. Vui lòng chọn mã khác.`,
      "RESERVED_SLUG",
      400
    );
  }
  return normalized;
}

function normalizeDomainValue(rawDomain: string | undefined): string | null {
  if (!rawDomain) {
    return null;
  }
  const normalized = rawDomain.trim().toLowerCase().replace(/\.+$/, "");
  return normalized || null;
}

function extractNormalizedAppHost(): string | null {
  const rawAppUrl = process.env.APP_URL?.trim();
  if (!rawAppUrl) {
    return null;
  }

  try {
    const parsed = new URL(rawAppUrl);
    const hostname = normalizeDomainValue(parsed.hostname);
    if (!hostname || hostname === "localhost" || hostname.endsWith(".localhost")) {
      return null;
    }
    return hostname;
  } catch {
    return null;
  }
}

function normalizeAndValidateCustomDomain(
  rawDomain: string | null | undefined
): string | null {
  if (rawDomain === undefined || rawDomain === null) {
    return null;
  }

  const normalized = rawDomain.trim().toLowerCase().replace(/\.+$/, "");
  if (!normalized) {
    return null;
  }

  if (
    normalized.length > 253 ||
    normalized.includes("://") ||
    /[\/\s:?#@\\]/.test(normalized) ||
    normalized === "localhost" ||
    normalized.endsWith(".localhost") ||
    IPV4_REGEX.test(normalized) ||
    !DOMAIN_REGEX.test(normalized)
  ) {
    throw new SuperAdminError(
      "Tên miền riêng không hợp lệ (ví dụ hợp lệ: luyenthicohuong.vn, không dùng địa chỉ IP, localhost, http:// hoặc cổng).",
      "INVALID_CUSTOM_DOMAIN",
      400
    );
  }

  const baseDomain = normalizeDomainValue(process.env.BASE_DOMAIN);
  if (
    baseDomain &&
    (normalized === baseDomain || normalized.endsWith(`.${baseDomain}`))
  ) {
    throw new SuperAdminError(
      "Không thể dùng tên miền hệ thống hoặc tên miền phụ mặc định làm tên miền riêng.",
      "INVALID_CUSTOM_DOMAIN",
      400
    );
  }

  const superAdminDomain = normalizeDomainValue(process.env.SUPER_ADMIN_DOMAIN);
  if (
    superAdminDomain &&
    (normalized === superAdminDomain ||
      normalized.endsWith(`.${superAdminDomain}`))
  ) {
    throw new SuperAdminError(
      "Không thể dùng tên miền quản trị Super Admin làm tên miền riêng.",
      "INVALID_CUSTOM_DOMAIN",
      400
    );
  }

  const appHost = extractNormalizedAppHost();
  if (appHost && normalized === appHost) {
    throw new SuperAdminError(
      "Không thể dùng tên miền chính của hệ thống làm tên miền riêng.",
      "INVALID_CUSTOM_DOMAIN",
      400
    );
  }

  return normalized;
}

function validateNonEmptyLabel(
  rawValue: string,
  code: string,
  message: string
): string {
  const trimmed = rawValue.trim();
  if (trimmed.length < MIN_TEXT_LENGTH) {
    throw new SuperAdminError(message, code, 400);
  }
  return trimmed;
}

function mapUniqueConstraintError(error: unknown): never {
  if (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002"
  ) {
    const rawTarget = error.meta?.target;
    const targetText = Array.isArray(rawTarget)
      ? rawTarget.join(",")
      : String(rawTarget ?? "");

    if (targetText.toLowerCase().includes("customdomain")) {
      throw new SuperAdminError(
        "Tên miền riêng này đã được gán cho một không gian khác.",
        "CUSTOM_DOMAIN_CONFLICT",
        409
      );
    }

    throw new SuperAdminError(
      "Mã đường dẫn (slug) này đã tồn tại.",
      "SLUG_CONFLICT",
      409
    );
  }

  throw error;
}

export async function listTenants(
  database: PrismaClient
): Promise<TenantSummary[]> {
  const tenants = await database.tenant.findMany({
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      slug: true,
      name: true,
      customDomain: true,
      isActive: true,
      createdAt: true,
      updatedAt: true,
      siteSetting: {
        select: {
          id: true,
          tenantId: true,
          brandName: true,
          teacherName: true,
          primaryColor: true,
          enrollmentBanner: true,
        },
      },
      users: {
        where: { role: UserRole.TEACHER },
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          fullName: true,
          phone: true,
          mustChangePassword: true,
          isActive: true,
          createdAt: true,
        },
      },
    },
  });

  if (tenants.length === 0) {
    return [];
  }

  const tenantIds = tenants.map((t) => t.id);
  const roleCounts = await database.user.groupBy({
    by: ["tenantId", "role"],
    where: {
      tenantId: { in: tenantIds },
      role: { in: [UserRole.TEACHER, UserRole.ASSISTANT, UserRole.STUDENT] },
    },
    _count: { _all: true },
  });

  const countMap = new Map<
    string,
    { teachers: number; assistants: number; students: number }
  >();
  for (const row of roleCounts) {
    if (!row.tenantId) continue;
    const entry = countMap.get(row.tenantId) ?? {
      teachers: 0,
      assistants: 0,
      students: 0,
    };
    if (row.role === UserRole.TEACHER) {
      entry.teachers = row._count._all;
    } else if (row.role === UserRole.ASSISTANT) {
      entry.assistants = row._count._all;
    } else if (row.role === UserRole.STUDENT) {
      entry.students = row._count._all;
    }
    countMap.set(row.tenantId, entry);
  }

  return tenants.map((tenant) => ({
    id: tenant.id,
    slug: tenant.slug,
    name: tenant.name,
    customDomain: tenant.customDomain,
    isActive: tenant.isActive,
    createdAt: tenant.createdAt,
    updatedAt: tenant.updatedAt,
    siteSetting: tenant.siteSetting,
    teachers: tenant.users,
    _count: countMap.get(tenant.id) ?? {
      teachers: tenant.users.length,
      assistants: 0,
      students: 0,
    },
  }));
}

export async function createTeacherTenant(
  database: PrismaClient,
  input: CreateTeacherTenantInput
): Promise<CreateTeacherTenantResult> {
  const slug = normalizeAndValidateSlug(input.slug);
  const name = validateNonEmptyLabel(
    input.name,
    "INVALID_NAME",
    "Tên không gian phải có ít nhất 2 ký tự."
  );
  const brandName = input.brandName?.trim()
    ? validateNonEmptyLabel(
        input.brandName,
        "INVALID_BRAND_NAME",
        "Tên thương hiệu phải có ít nhất 2 ký tự."
      )
    : name;
  const customDomain = normalizeAndValidateCustomDomain(input.customDomain);
  const teacherFullName = validateNonEmptyLabel(
    input.teacherFullName,
    "INVALID_TEACHER_NAME",
    "Họ tên giáo viên phải có ít nhất 2 ký tự."
  );
  const teacherPhone = normalizeVnPhone(input.teacherPhone);

  const rawPassword =
    input.teacherPassword === undefined
      ? DEFAULT_RESET_PASSWORD
      : input.teacherPassword;
  if (rawPassword.length < MIN_PASSWORD_LENGTH) {
    throw new SuperAdminError(
      "Mật khẩu giáo viên phải có ít nhất 6 ký tự.",
      "WEAK_PASSWORD",
      400
    );
  }

  const mustChangePassword = input.mustChangePassword ?? true;
  const passwordHash = await hashPassword(rawPassword);

  try {
    return await database.$transaction(async (tx) => {
      const tenant = await tx.tenant.create({
        data: {
          slug,
          name,
          customDomain,
          isActive: true,
        },
        select: {
          id: true,
          slug: true,
          name: true,
          customDomain: true,
          isActive: true,
          createdAt: true,
          updatedAt: true,
        },
      });

      const siteSetting = await tx.siteSetting.create({
        data: {
          tenantId: tenant.id,
          brandName,
          teacherName: teacherFullName,
        },
        select: {
          id: true,
          tenantId: true,
          brandName: true,
          teacherName: true,
          primaryColor: true,
          enrollmentBanner: true,
        },
      });

      const teacher = await tx.user.create({
        data: {
          tenantId: tenant.id,
          role: UserRole.TEACHER,
          phone: teacherPhone,
          passwordHash,
          fullName: teacherFullName,
          mustChangePassword,
          isActive: true,
        },
        select: {
          id: true,
          tenantId: true,
          role: true,
          fullName: true,
          phone: true,
          mustChangePassword: true,
          isActive: true,
          createdAt: true,
        },
      });

      return {
        tenant,
        siteSetting,
        teacher: {
          ...teacher,
          tenantId: teacher.tenantId ?? tenant.id,
        },
      };
    });
  } catch (error) {
    mapUniqueConstraintError(error);
  }
}

export async function updateTenantConfig(
  database: PrismaClient,
  tenantId: string,
  input: UpdateTenantConfigInput
) {
  const existing = await database.tenant.findUnique({
    where: { id: tenantId },
    select: {
      id: true,
      name: true,
      siteSetting: {
        select: { id: true, brandName: true, teacherName: true },
      },
    },
  });

  if (!existing) {
    throw new SuperAdminError(
      "Không tìm thấy không gian giáo viên.",
      "TENANT_NOT_FOUND",
      404
    );
  }

  const tenantUpdates: Prisma.TenantUpdateInput = {};
  if (input.slug !== undefined) {
    tenantUpdates.slug = normalizeAndValidateSlug(input.slug);
  }
  if (input.name !== undefined) {
    tenantUpdates.name = validateNonEmptyLabel(
      input.name,
      "INVALID_NAME",
      "Tên không gian phải có ít nhất 2 ký tự."
    );
  }
  if (input.customDomain !== undefined) {
    tenantUpdates.customDomain = normalizeAndValidateCustomDomain(
      input.customDomain
    );
  }
  if (input.isActive !== undefined) {
    tenantUpdates.isActive = input.isActive;
  }

  let nextBrandName: string | undefined;
  if (input.brandName !== undefined) {
    nextBrandName = validateNonEmptyLabel(
      input.brandName,
      "INVALID_BRAND_NAME",
      "Tên thương hiệu phải có ít nhất 2 ký tự."
    );
  }

  try {
    return await database.$transaction(async (tx) => {
      if (Object.keys(tenantUpdates).length > 0) {
        await tx.tenant.update({
          where: { id: tenantId },
          data: tenantUpdates,
        });
      }

      if (nextBrandName !== undefined) {
        await tx.siteSetting.upsert({
          where: { tenantId },
          create: {
            tenantId,
            brandName: nextBrandName,
            teacherName:
              existing.siteSetting?.teacherName ??
              (typeof tenantUpdates.name === "string"
                ? tenantUpdates.name
                : existing.name),
          },
          update: {
            brandName: nextBrandName,
          },
        });
      }

      const refreshed = await tx.tenant.findUniqueOrThrow({
        where: { id: tenantId },
        select: {
          id: true,
          slug: true,
          name: true,
          customDomain: true,
          isActive: true,
          createdAt: true,
          updatedAt: true,
          siteSetting: {
            select: {
              id: true,
              tenantId: true,
              brandName: true,
              teacherName: true,
              primaryColor: true,
              enrollmentBanner: true,
            },
          },
        },
      });

      return refreshed;
    });
  } catch (error) {
    mapUniqueConstraintError(error);
  }
}

export async function resetTenantTeacherPassword(
  database: PrismaClient,
  input: ResetTenantTeacherPasswordInput
): Promise<TenantTeacherInfo> {
  const rawPassword =
    input.newPassword === undefined
      ? DEFAULT_RESET_PASSWORD
      : input.newPassword;
  if (rawPassword.length < MIN_PASSWORD_LENGTH) {
    throw new SuperAdminError(
      "Mật khẩu mới phải có ít nhất 6 ký tự.",
      "WEAK_PASSWORD",
      400
    );
  }

  const targetUser = await database.user.findUnique({
    where: { id: input.teacherUserId },
    select: {
      id: true,
      tenantId: true,
      role: true,
    },
  });

  if (!targetUser || targetUser.tenantId !== input.tenantId) {
    throw new SuperAdminError(
      "Không tìm thấy tài khoản giáo viên trong không gian này.",
      "TEACHER_NOT_FOUND",
      404
    );
  }

  if (targetUser.role !== UserRole.TEACHER) {
    throw new SuperAdminError(
      "Chỉ có thể đặt lại mật khẩu cho tài khoản Giáo viên.",
      "INVALID_TARGET_ROLE",
      400
    );
  }

  const passwordHash = await hashPassword(rawPassword);

  return database.$transaction(async (tx) => {
    const updatedTeacher = await tx.user.update({
      where: { id: targetUser.id },
      data: {
        passwordHash,
        mustChangePassword: true,
      },
      select: {
        id: true,
        fullName: true,
        phone: true,
        mustChangePassword: true,
        isActive: true,
        createdAt: true,
      },
    });

    await tx.session.deleteMany({
      where: { userId: targetUser.id },
    });

    return updatedTeacher;
  });
}

export interface TenantUserItem {
  id: string;
  tenantId: string | null;
  fullName: string;
  phone: string | null;
  schoolGrade: string | null;
  role: UserRole;
  isActive: boolean;
  mustChangePassword: boolean;
  createdAt: Date;
}

const TENANT_MANAGED_ROLES: UserRole[] = [
  UserRole.TEACHER,
  UserRole.ASSISTANT,
  UserRole.STUDENT,
];

export async function listTenantUsers(
  database: PrismaClient,
  input: {
    tenantId: string;
    search?: string;
    role?: UserRole | "ALL";
  }
): Promise<TenantUserItem[]> {
  const tenantId = input.tenantId.trim();
  const tenant = await database.tenant.findUnique({
    where: { id: tenantId },
    select: { id: true },
  });
  if (!tenant) {
    throw new SuperAdminError(
      "Không tìm thấy không gian giáo viên.",
      "TENANT_NOT_FOUND",
      404
    );
  }

  const search = input.search?.trim();
  const roleFilter =
    input.role && input.role !== "ALL" && TENANT_MANAGED_ROLES.includes(input.role)
      ? input.role
      : { in: TENANT_MANAGED_ROLES };

  return database.user.findMany({
    where: {
      tenantId,
      role: roleFilter,
      ...(search
        ? {
            OR: [
              { fullName: { contains: search, mode: "insensitive" } },
              { phone: { contains: search, mode: "insensitive" } },
              { schoolGrade: { contains: search, mode: "insensitive" } },
            ],
          }
        : {}),
    },
    orderBy: [{ role: "asc" }, { createdAt: "desc" }],
    select: {
      id: true,
      tenantId: true,
      fullName: true,
      phone: true,
      schoolGrade: true,
      role: true,
      isActive: true,
      mustChangePassword: true,
      createdAt: true,
    },
  });
}

export async function toggleTenantUserActive(
  database: PrismaClient,
  input: {
    tenantId: string;
    userId: string;
    isActive: boolean;
  }
): Promise<TenantUserItem> {
  const tenantId = input.tenantId.trim();
  const userId = input.userId.trim();

  const targetUser = await database.user.findUnique({
    where: { id: userId },
    select: { id: true, tenantId: true, role: true },
  });

  if (!targetUser || targetUser.tenantId !== tenantId) {
    throw new SuperAdminError(
      "Không tìm thấy tài khoản người dùng trong không gian này.",
      "USER_NOT_FOUND",
      404
    );
  }

  if (targetUser.role === UserRole.SUPER_ADMIN) {
    throw new SuperAdminError(
      "Không thể thay đổi trạng thái tài khoản Quản trị hệ thống tại đây.",
      "INVALID_TARGET_ROLE",
      400
    );
  }

  return database.$transaction(async (tx) => {
    const updatedUser = await tx.user.update({
      where: { id: targetUser.id },
      data: { isActive: input.isActive },
      select: {
        id: true,
        tenantId: true,
        fullName: true,
        phone: true,
        schoolGrade: true,
        role: true,
        isActive: true,
        mustChangePassword: true,
        createdAt: true,
      },
    });

    if (!input.isActive) {
      await tx.session.deleteMany({
        where: { userId: targetUser.id },
      });
    }

    return updatedUser;
  });
}

export async function resetTenantUserPassword(
  database: PrismaClient,
  input: {
    tenantId: string;
    userId: string;
    newPassword?: string;
  }
): Promise<TenantUserItem> {
  const rawPassword =
    input.newPassword === undefined
      ? DEFAULT_RESET_PASSWORD
      : input.newPassword;
  if (rawPassword.length < MIN_PASSWORD_LENGTH) {
    throw new SuperAdminError(
      "Mật khẩu mới phải có ít nhất 6 ký tự.",
      "WEAK_PASSWORD",
      400
    );
  }

  const tenantId = input.tenantId.trim();
  const userId = input.userId.trim();

  const targetUser = await database.user.findUnique({
    where: { id: userId },
    select: { id: true, tenantId: true, role: true },
  });

  if (!targetUser || targetUser.tenantId !== tenantId) {
    throw new SuperAdminError(
      "Không tìm thấy tài khoản người dùng trong không gian này.",
      "USER_NOT_FOUND",
      404
    );
  }

  if (targetUser.role === UserRole.SUPER_ADMIN) {
    throw new SuperAdminError(
      "Không thể đặt lại mật khẩu tài khoản Quản trị hệ thống tại đây.",
      "INVALID_TARGET_ROLE",
      400
    );
  }

  const passwordHash = await hashPassword(rawPassword);

  return database.$transaction(async (tx) => {
    const updatedUser = await tx.user.update({
      where: { id: targetUser.id },
      data: {
        passwordHash,
        mustChangePassword: true,
      },
      select: {
        id: true,
        tenantId: true,
        fullName: true,
        phone: true,
        schoolGrade: true,
        role: true,
        isActive: true,
        mustChangePassword: true,
        createdAt: true,
      },
    });

    await tx.session.deleteMany({
      where: { userId: targetUser.id },
    });

    return updatedUser;
  });
}

export interface CreateTenantTeacherInput {
  tenantId: string;
  fullName: string;
  phone: string;
  password?: string;
  mustChangePassword?: boolean;
}

export async function createTenantTeacher(
  database: PrismaClient,
  input: CreateTenantTeacherInput
): Promise<TenantUserItem> {
  const tenantId = input.tenantId.trim();
  if (!tenantId) {
    throw new SuperAdminError(
      "Thiếu mã không gian giáo viên.",
      "INVALID_TENANT_ID",
      400
    );
  }

  const tenant = await database.tenant.findUnique({
    where: { id: tenantId },
    select: { id: true },
  });
  if (!tenant) {
    throw new SuperAdminError(
      "Không tìm thấy không gian giáo viên.",
      "TENANT_NOT_FOUND",
      404
    );
  }

  const fullName = validateNonEmptyLabel(
    input.fullName,
    "INVALID_TEACHER_NAME",
    "Họ tên giáo viên phải có ít nhất 2 ký tự."
  );
  const phone = normalizeVnPhone(input.phone);

  const rawPassword =
    input.password === undefined ? DEFAULT_RESET_PASSWORD : input.password;
  if (rawPassword.length < MIN_PASSWORD_LENGTH) {
    throw new SuperAdminError(
      "Mật khẩu giáo viên phải có ít nhất 6 ký tự.",
      "WEAK_PASSWORD",
      400
    );
  }

  const mustChangePassword = input.mustChangePassword ?? true;
  const passwordHash = await hashPassword(rawPassword);

  try {
    return await database.user.create({
      data: {
        tenantId: tenant.id,
        role: UserRole.TEACHER,
        phone,
        passwordHash,
        fullName,
        mustChangePassword,
        isActive: true,
      },
      select: {
        id: true,
        tenantId: true,
        fullName: true,
        phone: true,
        schoolGrade: true,
        role: true,
        isActive: true,
        mustChangePassword: true,
        createdAt: true,
      },
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      throw new SuperAdminError(
        "Số điện thoại này đã được đăng ký trong không gian giáo viên.",
        "PHONE_CONFLICT",
        409
      );
    }
    throw error;
  }
}
