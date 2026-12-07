import { Prisma, PrismaClient, UserRole } from "@prisma/client";
import { hashPassword, verifyPassword } from "@/modules/auth/password";
import { normalizeVnPhone } from "@/modules/auth/phone";
import {
  AuthenticatedUser,
  createSession,
  createSessionInTx,
  revokeSession,
} from "@/modules/auth/session";

export class AuthError extends Error {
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

export class PhoneAlreadyRegisteredError extends AuthError {
  constructor(
    message = "Số điện thoại này đã được đăng ký. Vui lòng đăng nhập bằng số điện thoại và mật khẩu."
  ) {
    super(message, "PHONE_ALREADY_REGISTERED", 409);
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export class InvalidCredentialsError extends AuthError {
  constructor(message = "Số điện thoại hoặc mật khẩu không chính xác.") {
    super(message, "INVALID_CREDENTIALS", 401);
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export class AccountDisabledError extends AuthError {
  constructor(
    message = "Tài khoản của bạn đã bị tạm khóa. Vui lòng liên hệ giáo viên để được hỗ trợ."
  ) {
    super(message, "ACCOUNT_DISABLED", 403);
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export class TenantDisabledError extends AuthError {
  constructor(
    message = "Không gian lớp học này hiện đang tạm ngưng hoạt động. Vui lòng liên hệ giáo viên hoặc quản trị viên."
  ) {
    super(message, "TENANT_DISABLED", 403);
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export class WeakPasswordError extends AuthError {
  constructor(message = "Mật khẩu phải có ít nhất 6 ký tự.") {
    super(message, "WEAK_PASSWORD", 400);
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export interface AuthSessionResult {
  user: AuthenticatedUser;
  rawToken: string;
  expiresAt: Date;
}

const MIN_PASSWORD_LENGTH = 6;
const MIN_FULL_NAME_LENGTH = 2;

const AUTH_USER_SELECT = {
  id: true,
  tenantId: true,
  role: true,
  fullName: true,
  phone: true,
  mustChangePassword: true,
} as const;

function toAuthenticatedUser(user: {
  id: string;
  tenantId: string | null;
  role: UserRole;
  fullName: string;
  phone: string | null;
  mustChangePassword: boolean;
}): AuthenticatedUser {
  return {
    id: user.id,
    tenantId: user.tenantId,
    role: user.role,
    fullName: user.fullName,
    phone: user.phone,
    mustChangePassword: user.mustChangePassword,
  };
}

function validateFullName(rawName: string): string {
  const trimmed = rawName.trim();
  if (trimmed.length < MIN_FULL_NAME_LENGTH) {
    throw new AuthError(
      "Họ và tên phải có ít nhất 2 ký tự.",
      "INVALID_FULL_NAME",
      400
    );
  }
  return trimmed;
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002"
  );
}

async function requireActiveTenant(db: PrismaClient, tenantId: string) {
  if (!tenantId) {
    throw new AuthError(
      "Không tìm thấy không gian lớp học.",
      "TENANT_NOT_FOUND",
      404
    );
  }

  const tenant = await db.tenant.findUnique({
    where: { id: tenantId },
    select: { id: true, isActive: true },
  });

  if (!tenant) {
    throw new AuthError(
      "Không tìm thấy không gian lớp học.",
      "TENANT_NOT_FOUND",
      404
    );
  }

  if (!tenant.isActive) {
    throw new TenantDisabledError();
  }

  return tenant;
}

export async function registerStudentWithPhone(
  db: PrismaClient,
  input: {
    tenantId: string;
    fullName: string;
    phone: string;
    password: string;
    schoolGrade?: string;
    userAgent?: string;
    ipAddress?: string;
  }
): Promise<AuthSessionResult> {
  const fullName = validateFullName(input.fullName);
  const phone = normalizeVnPhone(input.phone);

  if (input.password.length < MIN_PASSWORD_LENGTH) {
    throw new WeakPasswordError();
  }

  await requireActiveTenant(db, input.tenantId);

  const existing = await db.user.findUnique({
    where: {
      tenantId_phone: {
        tenantId: input.tenantId,
        phone,
      },
    },
    select: { id: true },
  });
  if (existing) {
    throw new PhoneAlreadyRegisteredError();
  }

  const passwordHash = await hashPassword(input.password);
  const schoolGrade = input.schoolGrade?.trim() || null;

  let created;
  try {
    created = await db.user.create({
      data: {
        tenantId: input.tenantId,
        fullName,
        phone,
        passwordHash,
        schoolGrade,
        role: UserRole.STUDENT,
        mustChangePassword: false,
      },
      select: AUTH_USER_SELECT,
    });
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      throw new PhoneAlreadyRegisteredError();
    }
    throw error;
  }

  const session = await createSession(db, {
    userId: created.id,
    tenantId: input.tenantId,
    role: created.role,
    userAgent: input.userAgent,
    ipAddress: input.ipAddress,
  });

  return {
    user: toAuthenticatedUser(created),
    rawToken: session.rawToken,
    expiresAt: session.expiresAt,
  };
}

export async function loginWithPhone(
  db: PrismaClient,
  input: {
    tenantId: string;
    phone: string;
    password: string;
    userAgent?: string;
    ipAddress?: string;
  }
): Promise<AuthSessionResult> {
  const phone = normalizeVnPhone(input.phone);

  await requireActiveTenant(db, input.tenantId);

  const user = await db.user.findUnique({
    where: {
      tenantId_phone: {
        tenantId: input.tenantId,
        phone,
      },
    },
    select: {
      ...AUTH_USER_SELECT,
      passwordHash: true,
      isActive: true,
    },
  });

  if (!user || !user.passwordHash || user.role === UserRole.SUPER_ADMIN) {
    throw new InvalidCredentialsError();
  }

  const valid = await verifyPassword(input.password, user.passwordHash);
  if (!valid) {
    throw new InvalidCredentialsError();
  }

  if (!user.isActive) {
    throw new AccountDisabledError();
  }

  const session = await createSession(db, {
    userId: user.id,
    tenantId: input.tenantId,
    role: user.role,
    userAgent: input.userAgent,
    ipAddress: input.ipAddress,
  });

  return {
    user: toAuthenticatedUser(user),
    rawToken: session.rawToken,
    expiresAt: session.expiresAt,
  };
}

export async function loginSuperAdminWithPhone(
  db: PrismaClient,
  input: {
    phone: string;
    password: string;
    userAgent?: string;
    ipAddress?: string;
  }
): Promise<AuthSessionResult> {
  const phone = normalizeVnPhone(input.phone);

  const user = await db.user.findFirst({
    where: {
      role: UserRole.SUPER_ADMIN,
      tenantId: null,
      phone,
    },
    select: {
      ...AUTH_USER_SELECT,
      passwordHash: true,
      isActive: true,
    },
  });

  if (!user || !user.passwordHash) {
    throw new InvalidCredentialsError();
  }

  const valid = await verifyPassword(input.password, user.passwordHash);
  if (!valid) {
    throw new InvalidCredentialsError();
  }

  if (!user.isActive) {
    throw new AccountDisabledError();
  }

  const session = await createSession(db, {
    userId: user.id,
    tenantId: null,
    role: user.role,
    userAgent: input.userAgent,
    ipAddress: input.ipAddress,
  });

  return {
    user: toAuthenticatedUser(user),
    rawToken: session.rawToken,
    expiresAt: session.expiresAt,
  };
}

export async function changeUserPassword(
  db: PrismaClient,
  input: {
    userId: string;
    currentPassword: string;
    newPassword: string;
  }
): Promise<AuthenticatedUser> {
  if (input.newPassword.length < MIN_PASSWORD_LENGTH) {
    throw new WeakPasswordError();
  }

  const user = await db.user.findUnique({
    where: { id: input.userId },
    select: {
      id: true,
      tenantId: true,
      passwordHash: true,
      isActive: true,
      tenant: {
        select: {
          isActive: true,
        },
      },
    },
  });

  if (!user) {
    throw new InvalidCredentialsError("Không tìm thấy tài khoản.");
  }

  if (user.tenantId !== null && user.tenant?.isActive === false) {
    throw new TenantDisabledError();
  }

  if (!user.isActive) {
    throw new AccountDisabledError();
  }

  if (user.passwordHash) {
    const valid = await verifyPassword(input.currentPassword, user.passwordHash);
    if (!valid) {
      throw new InvalidCredentialsError("Mật khẩu hiện tại không chính xác.");
    }
  }

  const newHash = await hashPassword(input.newPassword);
  const updated = await db.user.update({
    where: { id: user.id },
    data: {
      passwordHash: newHash,
      mustChangePassword: false,
    },
    select: AUTH_USER_SELECT,
  });

  return toAuthenticatedUser(updated);
}

export async function authenticateGoogleProfile(
  db: PrismaClient,
  input: {
    tenantId: string;
    googleId: string;
    name: string;
    userAgent?: string;
    ipAddress?: string;
  }
): Promise<AuthSessionResult> {
  await requireActiveTenant(db, input.tenantId);

  const selectWithActive = {
    ...AUTH_USER_SELECT,
    isActive: true,
  } as const;

  let user = await db.user.findUnique({
    where: {
      tenantId_googleId: {
        tenantId: input.tenantId,
        googleId: input.googleId,
      },
    },
    select: selectWithActive,
  });

  if (!user) {
    try {
      user = await db.user.create({
        data: {
          tenantId: input.tenantId,
          googleId: input.googleId,
          fullName: input.name.trim() || "Học sinh",
          phone: null,
          role: UserRole.STUDENT,
          mustChangePassword: false,
        },
        select: selectWithActive,
      });
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        user = await db.user.findUnique({
          where: {
            tenantId_googleId: {
              tenantId: input.tenantId,
              googleId: input.googleId,
            },
          },
          select: selectWithActive,
        });
      } else {
        throw error;
      }
    }
  }

  if (!user) {
    throw new AuthError(
      "Không thể tạo hoặc truy xuất tài khoản Google.",
      "GOOGLE_AUTH_FAILED",
      500
    );
  }

  if (!user.isActive) {
    throw new AccountDisabledError();
  }

  const session = await createSession(db, {
    userId: user.id,
    tenantId: input.tenantId,
    role: user.role,
    userAgent: input.userAgent,
    ipAddress: input.ipAddress,
  });

  return {
    user: toAuthenticatedUser(user),
    rawToken: session.rawToken,
    expiresAt: session.expiresAt,
  };
}

export async function completeGoogleStudentProfile(
  db: PrismaClient,
  input: {
    tenantId: string;
    userId: string;
    fullName: string;
    phone: string;
    schoolGrade?: string;
  }
): Promise<AuthenticatedUser> {
  const fullName = validateFullName(input.fullName);
  const phone = normalizeVnPhone(input.phone);

  await requireActiveTenant(db, input.tenantId);

  const existingUser = await db.user.findUnique({
    where: { id: input.userId },
    select: {
      id: true,
      tenantId: true,
      isActive: true,
    },
  });

  if (!existingUser || existingUser.tenantId !== input.tenantId) {
    throw new AuthError(
      "Không tìm thấy tài khoản trong không gian lớp học này.",
      "ACCOUNT_NOT_FOUND",
      404
    );
  }

  if (!existingUser.isActive) {
    throw new AccountDisabledError();
  }

  const conflict = await db.user.findFirst({
    where: {
      tenantId: input.tenantId,
      phone,
      id: { not: input.userId },
    },
    select: { id: true },
  });

  if (conflict) {
    throw new PhoneAlreadyRegisteredError(
      "Số điện thoại này đã được đăng ký cho tài khoản khác. Vui lòng đăng xuất và đăng nhập bằng Số điện thoại + Mật khẩu."
    );
  }

  const schoolGrade = input.schoolGrade?.trim() || null;

  try {
    const updated = await db.user.update({
      where: { id: input.userId },
      data: {
        fullName,
        phone,
        schoolGrade,
      },
      select: AUTH_USER_SELECT,
    });

    return toAuthenticatedUser(updated);
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      throw new PhoneAlreadyRegisteredError(
        "Số điện thoại này đã được đăng ký cho tài khoản khác. Vui lòng đăng xuất và đăng nhập bằng Số điện thoại + Mật khẩu."
      );
    }
    throw error;
  }
}

const DOMAIN_DATA_COUNT_SELECT = {
  enrollments: true,
  examAttempts: true,
  tuitionInvoices: true,
  tuitionPaymentBatches: true,
  createdClassSessions: true,
  studentAttendanceRecords: true,
  markedAttendanceRecords: true,
} as const;

function hasAnyDomainRecords(counts: {
  enrollments: number;
  examAttempts: number;
  tuitionInvoices: number;
  tuitionPaymentBatches: number;
  createdClassSessions: number;
  studentAttendanceRecords: number;
  markedAttendanceRecords: number;
}): boolean {
  return (
    counts.enrollments > 0 ||
    counts.examAttempts > 0 ||
    counts.tuitionInvoices > 0 ||
    counts.tuitionPaymentBatches > 0 ||
    counts.createdClassSessions > 0 ||
    counts.studentAttendanceRecords > 0 ||
    counts.markedAttendanceRecords > 0
  );
}

export async function linkGoogleOnboardingToExistingPhone(
  db: PrismaClient,
  input: {
    tenantId: string;
    currentUserId: string;
    phone: string;
    password: string;
    schoolGrade?: string;
    userAgent?: string;
    ipAddress?: string;
  }
): Promise<AuthSessionResult> {
  await requireActiveTenant(db, input.tenantId);

  const phone = normalizeVnPhone(input.phone);
  if (!input.password) {
    throw new InvalidCredentialsError();
  }

  const currentUser = await db.user.findUnique({
    where: { id: input.currentUserId },
    select: {
      id: true,
      tenantId: true,
      phone: true,
      googleId: true,
      role: true,
      isActive: true,
      _count: { select: DOMAIN_DATA_COUNT_SELECT },
    },
  });

  if (!currentUser || currentUser.tenantId !== input.tenantId) {
    throw new AuthError(
      "Không tìm thấy tài khoản trong không gian lớp học này.",
      "ACCOUNT_NOT_FOUND",
      404
    );
  }

  if (!currentUser.isActive) {
    throw new AccountDisabledError();
  }

  if (
    currentUser.phone !== null ||
    currentUser.googleId === null ||
    currentUser.role !== UserRole.STUDENT
  ) {
    throw new AuthError(
      "Tài khoản hiện tại đã hoàn tất hồ sơ hoặc không hợp lệ để liên kết.",
      "PROFILE_ALREADY_COMPLETED",
      400
    );
  }

  if (hasAnyDomainRecords(currentUser._count)) {
    throw new AuthError(
      "Tài khoản tạm này đã phát sinh dữ liệu học tập, không thể tự động gộp.",
      "ONBOARDING_HAS_DATA",
      409
    );
  }

  const targetUser = await db.user.findUnique({
    where: {
      tenantId_phone: {
        tenantId: input.tenantId,
        phone,
      },
    },
    select: {
      ...AUTH_USER_SELECT,
      passwordHash: true,
      isActive: true,
      googleId: true,
      schoolGrade: true,
    },
  });

  if (!targetUser || !targetUser.passwordHash) {
    throw new InvalidCredentialsError();
  }

  const valid = await verifyPassword(input.password, targetUser.passwordHash);
  if (!valid) {
    throw new InvalidCredentialsError();
  }

  if (targetUser.role !== UserRole.STUDENT) {
    throw new AuthError(
      "Không thể liên kết Google với tài khoản giáo viên hoặc quản trị. Vui lòng đăng nhập bằng SĐT và mật khẩu.",
      "ROLE_LINK_NOT_ALLOWED",
      403
    );
  }

  if (!targetUser.isActive) {
    throw new AccountDisabledError();
  }

  if (targetUser.googleId !== null) {
    throw new AuthError(
      "Tài khoản này đã được liên kết với một tài khoản Google khác. Vui lòng đăng nhập bằng SĐT + mật khẩu hoặc tài khoản Google đó.",
      "GOOGLE_ALREADY_LINKED",
      409
    );
  }

  const googleIdToLink = currentUser.googleId;
  const trimmedGrade = input.schoolGrade?.trim() || null;

  return db.$transaction(async (tx) => {
    const freshCurrent = await tx.user.findUnique({
      where: { id: currentUser.id },
      select: {
        id: true,
        tenantId: true,
        phone: true,
        googleId: true,
        role: true,
        _count: { select: DOMAIN_DATA_COUNT_SELECT },
      },
    });
    if (
      !freshCurrent ||
      freshCurrent.tenantId !== input.tenantId ||
      freshCurrent.phone !== null ||
      freshCurrent.googleId !== googleIdToLink ||
      freshCurrent.role !== UserRole.STUDENT ||
      hasAnyDomainRecords(freshCurrent._count)
    ) {
      throw new AuthError(
        "Trạng thái tài khoản đã thay đổi. Vui lòng tải lại trang và thử lại.",
        "PROFILE_ALREADY_COMPLETED",
        409
      );
    }

    const freshTarget = await tx.user.findUnique({
      where: { id: targetUser.id },
      select: {
        id: true,
        googleId: true,
        schoolGrade: true,
      },
    });
    if (!freshTarget || freshTarget.googleId !== null) {
      throw new AuthError(
        "Tài khoản này đã được liên kết với một tài khoản Google khác.",
        "GOOGLE_ALREADY_LINKED",
        409
      );
    }

    await tx.user.delete({ where: { id: freshCurrent.id } });

    const updatedTarget = await tx.user.update({
      where: { id: freshTarget.id },
      data: {
        googleId: googleIdToLink,
        ...(!freshTarget.schoolGrade && trimmedGrade
          ? { schoolGrade: trimmedGrade }
          : {}),
      },
      select: AUTH_USER_SELECT,
    });

    const session = await createSessionInTx(tx, {
      userId: updatedTarget.id,
      tenantId: input.tenantId,
      role: updatedTarget.role,
      userAgent: input.userAgent,
      ipAddress: input.ipAddress,
    });

    return {
      user: toAuthenticatedUser(updatedTarget),
      rawToken: session.rawToken,
      expiresAt: session.expiresAt,
    };
  });
}

export async function cancelUnlinkedGoogleOnboarding(
  db: PrismaClient,
  input: {
    tenantId: string;
    userId: string;
    rawSessionToken?: string | null;
  }
): Promise<{ deletedOrphanUser: boolean }> {
  const user = await db.user.findUnique({
    where: { id: input.userId },
    select: {
      id: true,
      tenantId: true,
      phone: true,
      googleId: true,
      role: true,
      _count: { select: DOMAIN_DATA_COUNT_SELECT },
    },
  });

  if (
    user &&
    user.tenantId === input.tenantId &&
    user.phone === null &&
    user.googleId !== null &&
    user.role === UserRole.STUDENT &&
    !hasAnyDomainRecords(user._count)
  ) {
    await db.user.delete({ where: { id: user.id } });
    return { deletedOrphanUser: true };
  }

  if (input.rawSessionToken) {
    await revokeSession(db, input.rawSessionToken);
  }
  return { deletedOrphanUser: false };
}
