import { describe, it, expect, afterEach } from "vitest";
import { UserRole } from "@prisma/client";
import { db } from "@/lib/db";
import { hashPassword, verifyPassword } from "@/modules/auth/password";
import {
  SESSION_TTL_DAYS,
  MAX_STUDENT_SESSIONS,
  hashSessionToken,
  createSession,
  validateSessionToken,
  revokeSession,
} from "@/modules/auth/session";

describe("auth password & session management", () => {
  const createdUserIds: string[] = [];

  async function createTestUser(overrides?: {
    role?: UserRole;
    isActive?: boolean;
    mustChangePassword?: boolean;
    phone?: string | null;
    fullName?: string;
  }) {
    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const user = await db.user.create({
      data: {
        phone:
          overrides?.phone !== undefined
            ? overrides.phone
            : `09${Math.floor(10000000 + Math.random() * 89999999)}`,
        fullName: overrides?.fullName ?? `Test User ${suffix}`,
        role: overrides?.role ?? UserRole.STUDENT,
        isActive: overrides?.isActive ?? true,
        mustChangePassword: overrides?.mustChangePassword ?? false,
      },
    });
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

  describe("password hashing", () => {
    it("hashes password with bcrypt and verifies matching/non-matching passwords", async () => {
      const hash = await hashPassword("MatKhau123!");
      expect(hash).not.toBe("MatKhau123!");
      expect(hash.startsWith("$2")).toBe(true);

      expect(await verifyPassword("MatKhau123!", hash)).toBe(true);
      expect(await verifyPassword("SaiMatKhau", hash)).toBe(false);
    });
  });

  describe("session constants & token hashing", () => {
    it("exports expected constants and deterministic SHA-256 hex token hashing", () => {
      expect(SESSION_TTL_DAYS).toBe(30);
      expect(MAX_STUDENT_SESSIONS).toBe(2);

      const h1 = hashSessionToken("sample-token");
      const h2 = hashSessionToken("sample-token");
      expect(h1).toBe(h2);
      expect(h1).toMatch(/^[a-f0-9]{64}$/);
      expect(hashSessionToken("other-token")).not.toBe(h1);
    });
  });

  describe("2-device student session eviction", () => {
    it("evicts oldest session when student logs into 3 devices sequentially", async () => {
      const student = await createTestUser({ role: UserRole.STUDENT });
      const t1 = new Date("2026-01-01T08:00:00.000Z");
      const t2 = new Date("2026-01-01T09:00:00.000Z");
      const t3 = new Date("2026-01-01T10:00:00.000Z");
      const checkTime = new Date("2026-01-01T10:05:00.000Z");

      const s1 = await createSession(db, {
        userId: student.id,
        role: UserRole.STUDENT,
        deviceLabel: "Device 1",
        now: t1,
      });
      const s2 = await createSession(db, {
        userId: student.id,
        role: UserRole.STUDENT,
        deviceLabel: "Device 2",
        now: t2,
      });
      const s3 = await createSession(db, {
        userId: student.id,
        role: UserRole.STUDENT,
        deviceLabel: "Device 3",
        now: t3,
      });

      expect(await validateSessionToken(db, s1.rawToken, checkTime)).toBeNull();

      const valid2 = await validateSessionToken(db, s2.rawToken, checkTime);
      const valid3 = await validateSessionToken(db, s3.rawToken, checkTime);
      expect(valid2).not.toBeNull();
      expect(valid2?.user).toEqual({
        id: student.id,
        role: UserRole.STUDENT,
        fullName: student.fullName,
        phone: student.phone,
        mustChangePassword: false,
      });
      expect(valid3).not.toBeNull();
      expect(valid3?.user.id).toBe(student.id);
    });

    it("evicts device with older lastActiveAt when device 1 is refreshed before device 3 login", async () => {
      const student = await createTestUser({ role: UserRole.STUDENT });
      const t1 = new Date("2026-01-01T08:00:00.000Z");
      const t2 = new Date("2026-01-01T09:00:00.000Z");
      const t2_5 = new Date("2026-01-01T09:30:00.000Z");
      const t3 = new Date("2026-01-01T10:00:00.000Z");
      const checkTime = new Date("2026-01-01T10:05:00.000Z");

      const s1 = await createSession(db, {
        userId: student.id,
        role: UserRole.STUDENT,
        now: t1,
      });
      const s2 = await createSession(db, {
        userId: student.id,
        role: UserRole.STUDENT,
        now: t2,
      });

      // Refresh s1 at t2_5 so s2 now has the oldest lastActiveAt
      const refreshed1 = await validateSessionToken(db, s1.rawToken, t2_5);
      expect(refreshed1).not.toBeNull();

      const s3 = await createSession(db, {
        userId: student.id,
        role: UserRole.STUDENT,
        now: t3,
      });

      expect(await validateSessionToken(db, s2.rawToken, checkTime)).toBeNull();
      expect(await validateSessionToken(db, s1.rawToken, checkTime)).not.toBeNull();
      expect(await validateSessionToken(db, s3.rawToken, checkTime)).not.toBeNull();
    });

    it("deletes expired sessions first and does NOT evict an existing valid session", async () => {
      const student = await createTestUser({ role: UserRole.STUDENT });
      const tExpiredCreate = new Date("2026-01-01T00:00:00.000Z");
      // 20 days later: create valid session
      const tValidCreate = new Date("2026-01-21T00:00:00.000Z");
      // 35 days after tExpiredCreate (15 days after tValidCreate): first session is expired, second is valid
      const tNewLogin = new Date("2026-02-05T00:00:00.000Z");
      const checkTime = new Date("2026-02-05T00:05:00.000Z");

      const sExpired = await createSession(db, {
        userId: student.id,
        role: UserRole.STUDENT,
        now: tExpiredCreate,
      });
      const sValid = await createSession(db, {
        userId: student.id,
        role: UserRole.STUDENT,
        now: tValidCreate,
      });

      const sNew = await createSession(db, {
        userId: student.id,
        role: UserRole.STUDENT,
        now: tNewLogin,
      });

      expect(await validateSessionToken(db, sExpired.rawToken, checkTime)).toBeNull();
      expect(await validateSessionToken(db, sValid.rawToken, checkTime)).not.toBeNull();
      expect(await validateSessionToken(db, sNew.rawToken, checkTime)).not.toBeNull();

      const count = await db.session.count({ where: { userId: student.id } });
      expect(count).toBe(2);
    });

    it("does NOT cap TEACHER sessions across 4 devices", async () => {
      const teacher = await createTestUser({ role: UserRole.TEACHER });
      const base = new Date("2026-01-01T08:00:00.000Z").getTime();

      const tokens: string[] = [];
      for (let i = 0; i < 4; i++) {
        const s = await createSession(db, {
          userId: teacher.id,
          role: UserRole.TEACHER,
          now: new Date(base + i * 60_000),
        });
        tokens.push(s.rawToken);
      }

      const checkTime = new Date(base + 10 * 60_000);
      for (const token of tokens) {
        const res = await validateSessionToken(db, token, checkTime);
        expect(res).not.toBeNull();
        expect(res?.user.role).toBe(UserRole.TEACHER);
      }
    });
  });

  describe("session validation & revocation edge cases", () => {
    it("returns null for empty, unknown, expired, or inactive-user tokens", async () => {
      const user = await createTestUser({
        role: UserRole.STUDENT,
        isActive: false,
      });
      const t0 = new Date("2026-01-01T00:00:00.000Z");
      const s = await createSession(db, {
        userId: user.id,
        role: UserRole.STUDENT,
        now: t0,
      });

      expect(await validateSessionToken(db, "", t0)).toBeNull();
      expect(await validateSessionToken(db, "non-existent-token", t0)).toBeNull();
      expect(await validateSessionToken(db, s.rawToken, t0)).toBeNull();

      // Active user with expired token
      const activeUser = await createTestUser({ role: UserRole.STUDENT, isActive: true });
      const s2 = await createSession(db, {
        userId: activeUser.id,
        role: UserRole.STUDENT,
        now: t0,
      });
      expect(await validateSessionToken(db, s2.rawToken, s2.expiresAt)).toBeNull();
    });

    it("revokes an active session and ignores missing tokens", async () => {
      const user = await createTestUser({ role: UserRole.STUDENT });
      const t0 = new Date("2026-01-01T00:00:00.000Z");
      const s = await createSession(db, {
        userId: user.id,
        role: UserRole.STUDENT,
        now: t0,
      });

      expect(await validateSessionToken(db, s.rawToken, t0)).not.toBeNull();
      await revokeSession(db, s.rawToken);
      expect(await validateSessionToken(db, s.rawToken, t0)).toBeNull();

      // Calling again should not throw
      await expect(revokeSession(db, s.rawToken)).resolves.toBeUndefined();
      await expect(revokeSession(db, "")).resolves.toBeUndefined();
    });
  });
});
