import { Prisma, PrismaClient, UserRole } from "@prisma/client";
import { hashPassword, verifyPassword } from "@/modules/auth/password";
import { normalizeVnPhone } from "@/modules/auth/phone";
import { AuthenticatedUser, createSession } from "@/modules/auth/session";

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

function toAuthenticatedUser(user: {
  id: string;
  role: UserRole;
  fullName: string;
  phone: string | null;
  mustChangePassword: boolean;
}): AuthenticatedUser {
  return {
    id: user.id,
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

export async function registerStudentWithPhone(
  db: PrismaClient,
  input: {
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

  const existing = await db.user.findUnique({
    where: { phone },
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
        fullName,
        phone,
        passwordHash,
        schoolGrade,
        role: UserRole.STUDENT,
        mustChangePassword: false,
      },
      select: {
        id: true,
        role: true,
        fullName: true,
        phone: true,
        mustChangePassword: true,
      },
    });
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      throw new PhoneAlreadyRegisteredError();
    }
    throw error;
  }

  const session = await createSession(db, {
    userId: created.id,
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
    phone: string;
    password: string;
    userAgent?: string;
    ipAddress?: string;
  }
): Promise<AuthSessionResult> {
  const phone = normalizeVnPhone(input.phone);

  const user = await db.user.findUnique({
    where: { phone },
    select: {
      id: true,
      role: true,
      fullName: true,
      phone: true,
      passwordHash: true,
      mustChangePassword: true,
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
      passwordHash: true,
      isActive: true,
    },
  });

  if (!user) {
    throw new InvalidCredentialsError("Không tìm thấy tài khoản.");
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
    select: {
      id: true,
      role: true,
      fullName: true,
      phone: true,
      mustChangePassword: true,
    },
  });

  return toAuthenticatedUser(updated);
}

export async function authenticateGoogleProfile(
  db: PrismaClient,
  input: {
    googleId: string;
    name: string;
    userAgent?: string;
    ipAddress?: string;
  }
): Promise<AuthSessionResult> {
  let user = await db.user.findUnique({
    where: { googleId: input.googleId },
    select: {
      id: true,
      role: true,
      fullName: true,
      phone: true,
      mustChangePassword: true,
      isActive: true,
    },
  });

  if (!user) {
    user = await db.user.create({
      data: {
        googleId: input.googleId,
        fullName: input.name.trim() || "Học sinh",
        phone: null,
        role: UserRole.STUDENT,
        mustChangePassword: false,
      },
      select: {
        id: true,
        role: true,
        fullName: true,
        phone: true,
        mustChangePassword: true,
        isActive: true,
      },
    });
  }

  if (!user.isActive) {
    throw new AccountDisabledError();
  }

  const session = await createSession(db, {
    userId: user.id,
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
    userId: string;
    fullName: string;
    phone: string;
    schoolGrade?: string;
  }
): Promise<AuthenticatedUser> {
  const fullName = validateFullName(input.fullName);
  const phone = normalizeVnPhone(input.phone);

  const conflict = await db.user.findFirst({
    where: {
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
      select: {
        id: true,
        role: true,
        fullName: true,
        phone: true,
        mustChangePassword: true,
      },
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
