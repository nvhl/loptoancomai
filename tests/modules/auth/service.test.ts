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
  WeakPasswordError,
  registerStudentWithPhone,
  loginWithPhone,
  changeUserPassword,
  authenticateGoogleProfile,
  completeGoogleStudentProfile,
} from "@/modules/auth/service";

describe("auth service", () => {
  const createdUserIds: string[] = [];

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
  });

  describe("phone registration & login (Review Focus #3)", () => {
    it("registers and logs in a student with formatted VN phone 0912.345.678", async () => {
      const reg = await registerStudentWithPhone(db, {
        fullName: "  Nguyễn Minh Anh  ",
        phone: "0912.345.678",
        password: "Password123",
        schoolGrade: "  12A1 ",
      });
      await trackUser(reg.user);

      expect(reg.user).toEqual({
        id: reg.user.id,
        role: UserRole.STUDENT,
        fullName: "Nguyễn Minh Anh",
        phone: "0912345678",
        mustChangePassword: false,
      });
      expect(reg.rawToken).toBeTruthy();
      expect(reg.expiresAt).toBeInstanceOf(Date);

      const session = await validateSessionToken(db, reg.rawToken);
      expect(session?.user.id).toBe(reg.user.id);

      const stored = await db.user.findUnique({ where: { id: reg.user.id } });
      expect(stored?.schoolGrade).toBe("12A1");
      expect(stored?.passwordHash).toBeTruthy();
      expect(await verifyPassword("Password123", stored!.passwordHash!)).toBe(true);

      const login = await loginWithPhone(db, {
        phone: "+84 912 345 678",
        password: "Password123",
      });
      expect(login.user.id).toBe(reg.user.id);
      expect(login.user.phone).toBe("0912345678");
      expect(await validateSessionToken(db, login.rawToken)).not.toBeNull();
    });

    it("rejects invalid password on login with InvalidCredentialsError", async () => {
      const reg = await registerStudentWithPhone(db, {
        fullName: "Trần Văn Bình",
        phone: "0912345679",
        password: "Secret123",
      });
      await trackUser(reg.user);

      await expect(
        loginWithPhone(db, {
          phone: "0912.345.679",
          password: "WrongPassword",
        })
      ).rejects.toBeInstanceOf(InvalidCredentialsError);

      await expect(
        loginWithPhone(db, {
          phone: "0912345670",
          password: "Secret123",
        })
      ).rejects.toBeInstanceOf(InvalidCredentialsError);
    });

    it("rejects duplicate normalized phone registration with PhoneAlreadyRegisteredError", async () => {
      const reg = await registerStudentWithPhone(db, {
        fullName: "Lê Thị Cúc",
        phone: "0912345680",
        password: "Password123",
      });
      await trackUser(reg.user);

      await expect(
        registerStudentWithPhone(db, {
          fullName: "Người Dùng Khác",
          phone: "+84 912-345-680",
          password: "Password456",
        })
      ).rejects.toBeInstanceOf(PhoneAlreadyRegisteredError);
    });

    it("validates fullName, phone, and password strength on registration", async () => {
      await expect(
        registerStudentWithPhone(db, {
          fullName: "A",
          phone: "0912345681",
          password: "Password123",
        })
      ).rejects.toBeInstanceOf(AuthError);

      await expect(
        registerStudentWithPhone(db, {
          fullName: "Nguyễn Văn A",
          phone: "12345",
          password: "Password123",
        })
      ).rejects.toBeInstanceOf(InvalidPhoneError);

      await expect(
        registerStudentWithPhone(db, {
          fullName: "Nguyễn Văn A",
          phone: "0912345682",
          password: "12345",
        })
      ).rejects.toBeInstanceOf(WeakPasswordError);
    });

    it("rejects disabled account on phone login with AccountDisabledError", async () => {
      const user = await trackUser(
        await db.user.create({
          data: {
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
          phone: user.phone!,
          password: "Password123",
        })
      ).rejects.toBeInstanceOf(AccountDisabledError);
    });
  });

  describe("forced password change (Review Focus #3)", () => {
    it("allows teacher-imported phone user (0988111222, mustChangePassword: true) to log in and clear mustChangePassword via changeUserPassword", async () => {
      const imported = await trackUser(
        await db.user.create({
          data: {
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

      await changeUserPassword(db, {
        userId: imported.id,
        currentPassword: "123456",
        newPassword: "NewStrongPassword1",
      });

      const updated = await db.user.findUnique({ where: { id: imported.id } });
      expect(updated?.mustChangePassword).toBe(false);
      expect(await verifyPassword("NewStrongPassword1", updated!.passwordHash!)).toBe(true);
    });
  });

  describe("Google OAuth & profile completion (Review Focus #3)", () => {
    it("creates Google student with phone: null on first sign-in and reuses same user on subsequent sign-in", async () => {
      const first = await authenticateGoogleProfile(db, {
        googleId: "google-sub-1001",
        name: "  Phạm Gia Bảo  ",
      });
      await trackUser(first.user);

      expect(first.user).toEqual({
        id: first.user.id,
        role: UserRole.STUDENT,
        fullName: "Phạm Gia Bảo",
        phone: null,
        mustChangePassword: false,
      });

      const second = await authenticateGoogleProfile(db, {
        googleId: "google-sub-1001",
        name: "Ignored Update Name",
      });
      expect(second.user.id).toBe(first.user.id);
      expect(second.user.phone).toBeNull();
    });

    it("throws AccountDisabledError when disabled Google user signs in", async () => {
      await trackUser(
        await db.user.create({
          data: {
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
          googleId: "google-sub-disabled",
          name: "Disabled Google User",
        })
      ).rejects.toBeInstanceOf(AccountDisabledError);
    });

    it("rejects completeGoogleStudentProfile with PhoneAlreadyRegisteredError when phone belongs to another user and leaves both accounts separate/unmodified", async () => {
      const importedUser = await trackUser(
        await db.user.create({
          data: {
            fullName: "Học Sinh Đã Có Tài Khoản",
            phone: "0988111222",
            passwordHash: await hashPassword("123456"),
            role: UserRole.STUDENT,
            mustChangePassword: true,
          },
        })
      );

      const googleAuth = await authenticateGoogleProfile(db, {
        googleId: "google-sub-conflict",
        name: "Google Student",
      });
      await trackUser(googleAuth.user);

      await expect(
        completeGoogleStudentProfile(db, {
          userId: googleAuth.user.id,
          fullName: "Google Student Updated",
          phone: "0988.111.222",
          schoolGrade: "12A2",
        })
      ).rejects.toBeInstanceOf(PhoneAlreadyRegisteredError);

      // Verify both accounts remain completely separate and unmodified
      const importedAfter = await db.user.findUnique({ where: { id: importedUser.id } });
      const googleAfter = await db.user.findUnique({ where: { id: googleAuth.user.id } });

      expect(importedAfter?.googleId).toBeNull();
      expect(importedAfter?.fullName).toBe("Học Sinh Đã Có Tài Khoản");
      expect(importedAfter?.phone).toBe("0988111222");

      expect(googleAfter?.phone).toBeNull();
      expect(googleAfter?.fullName).toBe("Google Student");
      expect(googleAfter?.schoolGrade).toBeNull();
    });

    it("completes Google student profile when phone is unique", async () => {
      const googleAuth = await authenticateGoogleProfile(db, {
        googleId: "google-sub-success",
        name: "Google New",
      });
      await trackUser(googleAuth.user);

      await completeGoogleStudentProfile(db, {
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
