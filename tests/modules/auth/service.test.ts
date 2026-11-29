import { describe, it, expect, afterEach } from "vitest";
import { UserRole } from "@prisma/client";
import { db } from "@/lib/db";
import { hashPassword, verifyPassword } from "@/modules/auth/password";
import { validateSessionToken } from "@/modules/auth/session";
import { InvalidPhoneError } from "@/modules/auth/phone";
import {
  AuthError,
  PhoneAlreadyRegisteredError,
  InvalidCredentialsError,
  AccountDisabledError,
  TenantDisabledError,
  WeakPasswordError,
  registerStudentWithPhone,
  loginWithPhone,
  loginSuperAdminWithPhone,
  changeUserPassword,
  authenticateGoogleProfile,
  completeGoogleStudentProfile,
} from "@/modules/auth/service";

describe("auth service (multi-tenant & super admin)", () => {
  const createdUserIds: string[] = [];
  const createdTenantIds: string[] = [];

  async function createTestTenant(overrides?: {
    slug?: string;
    name?: string;
    isActive?: boolean;
  }) {
    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const tenant = await db.tenant.create({
      data: {
        slug: overrides?.slug ?? `tenant-${suffix}`,
        name: overrides?.name ?? `Lớp Test ${suffix}`,
        isActive: overrides?.isActive ?? true,
      },
    });
    createdTenantIds.push(tenant.id);
    return tenant;
  }

  async function trackUser<T extends { id: string }>(user: T): Promise<T> {
    createdUserIds.push(user.id);
    return user;
  }

  afterEach(async () => {
    if (createdUserIds.length > 0) {
      await db.user.deleteMany({
        where: { id: { in: createdUserIds } },
      });
      createdUserIds.length = 0;
    }
    if (createdTenantIds.length > 0) {
      await db.tenant.deleteMany({
        where: { id: { in: createdTenantIds } },
      });
      createdTenantIds.length = 0;
    }
  });

  describe("phone registration & login", () => {
    it("registers and logs in a student within a tenant using formatted VN phone 0912.345.678", async () => {
      const tenant = await createTestTenant();

      const reg = await registerStudentWithPhone(db, {
        tenantId: tenant.id,
        fullName: "  Nguyễn Minh Anh  ",
        phone: "0912.345.678",
        password: "Password123",
        schoolGrade: "  12A1 ",
      });
      await trackUser(reg.user);

      expect(reg.user).toEqual({
        id: reg.user.id,
        tenantId: tenant.id,
        role: UserRole.STUDENT,
        fullName: "Nguyễn Minh Anh",
        phone: "0912345678",
        mustChangePassword: false,
      });
      expect(reg.rawToken).toBeTruthy();
      expect(reg.expiresAt).toBeInstanceOf(Date);

      const session = await validateSessionToken(db, reg.rawToken, {
        expectedTenantId: tenant.id,
      });
      expect(session?.user.id).toBe(reg.user.id);
      expect(session?.user.tenantId).toBe(tenant.id);

      const stored = await db.user.findUnique({ where: { id: reg.user.id } });
      expect(stored?.schoolGrade).toBe("12A1");
      expect(stored?.tenantId).toBe(tenant.id);
      expect(stored?.passwordHash).toBeTruthy();
      expect(await verifyPassword("Password123", stored!.passwordHash!)).toBe(true);

      const login = await loginWithPhone(db, {
        tenantId: tenant.id,
        phone: "+84 912 345 678",
        password: "Password123",
      });
      expect(login.user.id).toBe(reg.user.id);
      expect(login.user.phone).toBe("0912345678");
      expect(
        await validateSessionToken(db, login.rawToken, {
          expectedTenantId: tenant.id,
        })
      ).not.toBeNull();
    });

    it("rejects invalid password on login with InvalidCredentialsError", async () => {
      const tenant = await createTestTenant();

      const reg = await registerStudentWithPhone(db, {
        tenantId: tenant.id,
        fullName: "Trần Văn Bình",
        phone: "0912345679",
        password: "Secret123",
      });
      await trackUser(reg.user);

      await expect(
        loginWithPhone(db, {
          tenantId: tenant.id,
          phone: "0912.345.679",
          password: "WrongPassword",
        })
      ).rejects.toBeInstanceOf(InvalidCredentialsError);

      await expect(
        loginWithPhone(db, {
          tenantId: tenant.id,
          phone: "0912345670",
          password: "Secret123",
        })
      ).rejects.toBeInstanceOf(InvalidCredentialsError);
    });

    it("rejects duplicate normalized phone registration within the same tenant", async () => {
      const tenant = await createTestTenant();

      const reg = await registerStudentWithPhone(db, {
        tenantId: tenant.id,
        fullName: "Lê Thị Cúc",
        phone: "0912345680",
        password: "Password123",
      });
      await trackUser(reg.user);

      await expect(
        registerStudentWithPhone(db, {
          tenantId: tenant.id,
          fullName: "Người Dùng Khác",
          phone: "+84 912-345-680",
          password: "Password456",
        })
      ).rejects.toBeInstanceOf(PhoneAlreadyRegisteredError);
    });

    it("validates fullName, phone, and password strength on registration", async () => {
      const tenant = await createTestTenant();

      await expect(
        registerStudentWithPhone(db, {
          tenantId: tenant.id,
          fullName: "A",
          phone: "0912345681",
          password: "Password123",
        })
      ).rejects.toBeInstanceOf(AuthError);

      await expect(
        registerStudentWithPhone(db, {
          tenantId: tenant.id,
          fullName: "Nguyễn Văn A",
          phone: "12345",
          password: "Password123",
        })
      ).rejects.toBeInstanceOf(InvalidPhoneError);

      await expect(
        registerStudentWithPhone(db, {
          tenantId: tenant.id,
          fullName: "Nguyễn Văn A",
          phone: "0912345682",
          password: "12345",
        })
      ).rejects.toBeInstanceOf(WeakPasswordError);
    });

    it("rejects disabled account on phone login with AccountDisabledError", async () => {
      const tenant = await createTestTenant();
      const user = await trackUser(
        await db.user.create({
          data: {
            tenantId: tenant.id,
            fullName: "Học Sinh Bị Khóa",
            phone: "0912345683",
            passwordHash: await hashPassword("Password123"),
            role: UserRole.STUDENT,
            isActive: false,
          },
        })
      );

      await expect(
        loginWithPhone(db, {
          tenantId: tenant.id,
          phone: user.phone!,
          password: "Password123",
        })
      ).rejects.toBeInstanceOf(AccountDisabledError);
    });
  });

  describe("multi-tenant account isolation (Review Focus #2)", () => {
    it("allows registering the same phone on Tenant A and Tenant B as independent accounts and isolates password changes", async () => {
      const tenantA = await createTestTenant({ slug: "co-huong-auth" });
      const tenantB = await createTestTenant({ slug: "co-lan-auth" });

      const regA = await registerStudentWithPhone(db, {
        tenantId: tenantA.id,
        fullName: "Minh Anh (Cô Hương)",
        phone: "0912345678",
        password: "PasswordTenantA",
      });
      const regB = await registerStudentWithPhone(db, {
        tenantId: tenantB.id,
        fullName: "Minh Anh (Cô Lan)",
        phone: "+84 912.345.678",
        password: "PasswordTenantB",
      });
      await trackUser(regA.user);
      await trackUser(regB.user);

      expect(regA.user.id).not.toBe(regB.user.id);
      expect(regA.user.tenantId).toBe(tenantA.id);
      expect(regB.user.tenantId).toBe(tenantB.id);

      // Tenant A login fails with Tenant B password and vice versa
      await expect(
        loginWithPhone(db, {
          tenantId: tenantA.id,
          phone: "0912345678",
          password: "PasswordTenantB",
        })
      ).rejects.toBeInstanceOf(InvalidCredentialsError);

      // Change password in Tenant A -> must NOT affect Tenant B
      await changeUserPassword(db, {
        userId: regA.user.id,
        currentPassword: "PasswordTenantA",
        newPassword: "NewPasswordTenantA",
      });

      const loginANew = await loginWithPhone(db, {
        tenantId: tenantA.id,
        phone: "0912345678",
        password: "NewPasswordTenantA",
      });
      expect(loginANew.user.id).toBe(regA.user.id);

      // Tenant B still uses PasswordTenantB
      const loginBOld = await loginWithPhone(db, {
        tenantId: tenantB.id,
        phone: "0912345678",
        password: "PasswordTenantB",
      });
      expect(loginBOld.user.id).toBe(regB.user.id);

      await expect(
        loginWithPhone(db, {
          tenantId: tenantB.id,
          phone: "0912345678",
          password: "NewPasswordTenantA",
        })
      ).rejects.toBeInstanceOf(InvalidCredentialsError);
    });

    it("creates independent Google users per tenant for same googleId and allows completing profile with a phone already used on another tenant", async () => {
      const tenantA = await createTestTenant({ slug: "co-huong-google" });
      const tenantB = await createTestTenant({ slug: "co-lan-google" });

      // Existing phone account in Tenant A
      const existingA = await registerStudentWithPhone(db, {
        tenantId: tenantA.id,
        fullName: "Học sinh đã có ở Cô Hương",
        phone: "0912345678",
        password: "Password123",
      });
      await trackUser(existingA.user);

      // Same Google ID signs into Tenant A and Tenant B
      const googleA = await authenticateGoogleProfile(db, {
        tenantId: tenantA.id,
        googleId: "google-shared-sub-999",
        name: "Nguyễn Gia Bảo",
      });
      const googleB = await authenticateGoogleProfile(db, {
        tenantId: tenantB.id,
        googleId: "google-shared-sub-999",
        name: "Nguyễn Gia Bảo",
      });
      await trackUser(googleA.user);
      await trackUser(googleB.user);

      expect(googleA.user.id).not.toBe(googleB.user.id);
      expect(googleA.user.tenantId).toBe(tenantA.id);
      expect(googleB.user.tenantId).toBe(tenantB.id);

      // Conflict in Tenant A -> rejected
      await expect(
        completeGoogleStudentProfile(db, {
          tenantId: tenantA.id,
          userId: googleA.user.id,
          fullName: "Nguyễn Gia Bảo",
          phone: "0912345678",
          schoolGrade: "12A1",
        })
      ).rejects.toBeInstanceOf(PhoneAlreadyRegisteredError);

      // Cross-tenant userId mismatch -> rejected
      await expect(
        completeGoogleStudentProfile(db, {
          tenantId: tenantB.id,
          userId: googleA.user.id,
          fullName: "Nguyễn Gia Bảo",
          phone: "0912345678",
        })
      ).rejects.toBeInstanceOf(AuthError);

      // Same phone 0912345678 in Tenant B -> SUCCEEDS!
      const completedB = await completeGoogleStudentProfile(db, {
        tenantId: tenantB.id,
        userId: googleB.user.id,
        fullName: "Nguyễn Gia Bảo",
        phone: "0912.345.678",
        schoolGrade: "12A2",
      });
      expect(completedB.phone).toBe("0912345678");
      expect(completedB.tenantId).toBe(tenantB.id);
    });
  });

  describe("disabled and missing tenant enforcement (Review Focus #3)", () => {
    it("throws TenantDisabledError (403) when tenant isActive is false across all tenant auth flows", async () => {
      const tenant = await createTestTenant({ isActive: true });

      const student = await trackUser(
        await db.user.create({
          data: {
            tenantId: tenant.id,
            fullName: "Học sinh",
            phone: "0988111333",
            passwordHash: await hashPassword("Password123"),
            role: UserRole.STUDENT,
            isActive: true,
          },
        })
      );
      const teacher = await trackUser(
        await db.user.create({
          data: {
            tenantId: tenant.id,
            fullName: "Cô giáo",
            phone: "0988111444",
            passwordHash: await hashPassword("Password123"),
            role: UserRole.TEACHER,
            isActive: true,
          },
        })
      );
      const googleUser = await trackUser(
        await db.user.create({
          data: {
            tenantId: tenant.id,
            googleId: "google-disabled-tenant-user",
            fullName: "Google User",
            phone: null,
            role: UserRole.STUDENT,
            isActive: true,
          },
        })
      );

      await db.tenant.update({
        where: { id: tenant.id },
        data: { isActive: false },
      });

      const registerErr = await registerStudentWithPhone(db, {
        tenantId: tenant.id,
        fullName: "New Student",
        phone: "0988111555",
        password: "Password123",
      }).catch((e) => e);
      expect(registerErr).toBeInstanceOf(TenantDisabledError);
      expect(registerErr.status).toBe(403);
      expect(registerErr.code).toBe("TENANT_DISABLED");

      await expect(
        loginWithPhone(db, {
          tenantId: tenant.id,
          phone: student.phone!,
          password: "Password123",
        })
      ).rejects.toBeInstanceOf(TenantDisabledError);

      await expect(
        loginWithPhone(db, {
          tenantId: tenant.id,
          phone: teacher.phone!,
          password: "Password123",
        })
      ).rejects.toBeInstanceOf(TenantDisabledError);

      await expect(
        authenticateGoogleProfile(db, {
          tenantId: tenant.id,
          googleId: "google-disabled-tenant-user",
          name: "Google User",
        })
      ).rejects.toBeInstanceOf(TenantDisabledError);

      await expect(
        completeGoogleStudentProfile(db, {
          tenantId: tenant.id,
          userId: googleUser.id,
          fullName: "Google User",
          phone: "0988111666",
        })
      ).rejects.toBeInstanceOf(TenantDisabledError);

      await expect(
        changeUserPassword(db, {
          userId: student.id,
          currentPassword: "Password123",
          newPassword: "NewPassword123",
        })
      ).rejects.toBeInstanceOf(TenantDisabledError);
    });

    it("throws AuthError 404 TENANT_NOT_FOUND when tenantId does not exist", async () => {
      const err = await loginWithPhone(db, {
        tenantId: "non-existent-tenant-id",
        phone: "0912345678",
        password: "Password123",
      }).catch((e) => e);

      expect(err).toBeInstanceOf(AuthError);
      expect(err.status).toBe(404);
      expect(err.code).toBe("TENANT_NOT_FOUND");
    });
  });

  describe("SUPER_ADMIN authentication", () => {
    it("authenticates SUPER_ADMIN with tenantId: null and isolates from tenant users sharing the same phone", async () => {
      const tenant = await createTestTenant();
      const sharedPhone = "0900112233";

      await trackUser(
        await db.user.create({
          data: {
            tenantId: tenant.id,
            fullName: "Teacher Same Phone",
            phone: sharedPhone,
            passwordHash: await hashPassword("TeacherPass1"),
            role: UserRole.TEACHER,
            isActive: true,
          },
        })
      );

      const superAdmin = await trackUser(
        await db.user.create({
          data: {
            tenantId: null,
            fullName: "Platform Super Admin",
            phone: sharedPhone,
            passwordHash: await hashPassword("SuperPass1"),
            role: UserRole.SUPER_ADMIN,
            isActive: true,
          },
        })
      );

      // Cannot log in as SUPER_ADMIN using the tenant teacher's password
      await expect(
        loginSuperAdminWithPhone(db, {
          phone: sharedPhone,
          password: "TeacherPass1",
        })
      ).rejects.toBeInstanceOf(InvalidCredentialsError);

      // Logs in with SUPER_ADMIN password
      const res = await loginSuperAdminWithPhone(db, {
        phone: "+84 900.112.233",
        password: "SuperPass1",
      });
      expect(res.user).toEqual({
        id: superAdmin.id,
        tenantId: null,
        role: UserRole.SUPER_ADMIN,
        fullName: "Platform Super Admin",
        phone: sharedPhone,
        mustChangePassword: false,
      });

      const superSession = await validateSessionToken(db, res.rawToken, {
        expectedTenantId: null,
      });
      expect(superSession?.user.id).toBe(superAdmin.id);

      // Super admin token cannot be used in tenant context
      expect(
        await validateSessionToken(db, res.rawToken, {
          expectedTenantId: tenant.id,
        })
      ).toBeNull();

      // Disabled super admin is rejected
      await db.user.update({
        where: { id: superAdmin.id },
        data: { isActive: false },
      });
      await expect(
        loginSuperAdminWithPhone(db, {
          phone: sharedPhone,
          password: "SuperPass1",
        })
      ).rejects.toBeInstanceOf(AccountDisabledError);
    });
  });

  describe("forced password change", () => {
    it("allows teacher-imported phone user (0988111222, mustChangePassword: true) to log in and clear mustChangePassword via changeUserPassword", async () => {
      const tenant = await createTestTenant();
      const imported = await trackUser(
        await db.user.create({
          data: {
            tenantId: tenant.id,
            fullName: "Học Sinh Nhập Tay",
            phone: "0988111222",
            passwordHash: await hashPassword("123456"),
            role: UserRole.STUDENT,
            mustChangePassword: true,
            isActive: true,
          },
        })
      );

      const login = await loginWithPhone(db, {
        tenantId: tenant.id,
        phone: "0988.111.222",
        password: "123456",
      });
      expect(login.user.id).toBe(imported.id);
      expect(login.user.mustChangePassword).toBe(true);

      await expect(
        changeUserPassword(db, {
          userId: imported.id,
          currentPassword: "wrong",
          newPassword: "NewStrongPassword1",
        })
      ).rejects.toBeInstanceOf(InvalidCredentialsError);

      await expect(
        changeUserPassword(db, {
          userId: imported.id,
          currentPassword: "123456",
          newPassword: "123",
        })
      ).rejects.toBeInstanceOf(WeakPasswordError);

      const changed = await changeUserPassword(db, {
        userId: imported.id,
        currentPassword: "123456",
        newPassword: "NewStrongPassword1",
      });
      expect(changed.mustChangePassword).toBe(false);
      expect(changed.tenantId).toBe(tenant.id);

      const updated = await db.user.findUnique({ where: { id: imported.id } });
      expect(updated?.mustChangePassword).toBe(false);
      expect(await verifyPassword("NewStrongPassword1", updated!.passwordHash!)).toBe(true);
    });
  });

  describe("Google OAuth & profile completion", () => {
    it("creates Google student with phone: null on first sign-in and reuses same user on subsequent sign-in", async () => {
      const tenant = await createTestTenant();

      const first = await authenticateGoogleProfile(db, {
        tenantId: tenant.id,
        googleId: "google-sub-1001",
        name: "  Phạm Gia Bảo  ",
      });
      await trackUser(first.user);

      expect(first.user).toEqual({
        id: first.user.id,
        tenantId: tenant.id,
        role: UserRole.STUDENT,
        fullName: "Phạm Gia Bảo",
        phone: null,
        mustChangePassword: false,
      });

      const second = await authenticateGoogleProfile(db, {
        tenantId: tenant.id,
        googleId: "google-sub-1001",
        name: "Ignored Update Name",
      });
      expect(second.user.id).toBe(first.user.id);
      expect(second.user.phone).toBeNull();
    });

    it("throws AccountDisabledError when disabled Google user signs in", async () => {
      const tenant = await createTestTenant();

      await trackUser(
        await db.user.create({
          data: {
            tenantId: tenant.id,
            googleId: "google-sub-disabled",
            fullName: "Disabled Google User",
            phone: null,
            role: UserRole.STUDENT,
            isActive: false,
          },
        })
      );

      await expect(
        authenticateGoogleProfile(db, {
          tenantId: tenant.id,
          googleId: "google-sub-disabled",
          name: "Disabled Google User",
        })
      ).rejects.toBeInstanceOf(AccountDisabledError);
    });

    it("rejects completeGoogleStudentProfile with PhoneAlreadyRegisteredError when phone belongs to another user in same tenant", async () => {
      const tenant = await createTestTenant();

      const importedUser = await trackUser(
        await db.user.create({
          data: {
            tenantId: tenant.id,
            fullName: "Học Sinh Đã Có Tài Khoản",
            phone: "0988111222",
            passwordHash: await hashPassword("123456"),
            role: UserRole.STUDENT,
            mustChangePassword: true,
          },
        })
      );

      const googleAuth = await authenticateGoogleProfile(db, {
        tenantId: tenant.id,
        googleId: "google-sub-conflict",
        name: "Google Student",
      });
      await trackUser(googleAuth.user);

      await expect(
        completeGoogleStudentProfile(db, {
          tenantId: tenant.id,
          userId: googleAuth.user.id,
          fullName: "Google Student Updated",
          phone: "0988.111.222",
          schoolGrade: "12A2",
        })
      ).rejects.toBeInstanceOf(PhoneAlreadyRegisteredError);

      const importedAfter = await db.user.findUnique({ where: { id: importedUser.id } });
      const googleAfter = await db.user.findUnique({ where: { id: googleAuth.user.id } });

      expect(importedAfter?.googleId).toBeNull();
      expect(importedAfter?.fullName).toBe("Học Sinh Đã Có Tài Khoản");
      expect(importedAfter?.phone).toBe("0988111222");

      expect(googleAfter?.phone).toBeNull();
      expect(googleAfter?.fullName).toBe("Google Student");
      expect(googleAfter?.schoolGrade).toBeNull();
    });

    it("completes Google student profile when phone is unique in the tenant", async () => {
      const tenant = await createTestTenant();

      const googleAuth = await authenticateGoogleProfile(db, {
        tenantId: tenant.id,
        googleId: "google-sub-success",
        name: "Google New",
      });
      await trackUser(googleAuth.user);

      await completeGoogleStudentProfile(db, {
        tenantId: tenant.id,
        userId: googleAuth.user.id,
        fullName: "  Hoàng Thùy Linh ",
        phone: "+84 912 345 999",
        schoolGrade: " 11B ",
      });

      const updated = await db.user.findUnique({ where: { id: googleAuth.user.id } });
      expect(updated?.fullName).toBe("Hoàng Thùy Linh");
      expect(updated?.phone).toBe("0912345999");
      expect(updated?.schoolGrade).toBe("11B");
    });
  });
});
