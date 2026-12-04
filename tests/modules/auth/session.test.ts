import { describe, it, expect, afterEach, vi } from "vitest";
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

describe("auth password & multi-tenant session management", () => {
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

  async function createTestUser(overrides: {
    tenantId: string | null;
    role?: UserRole;
    isActive?: boolean;
    mustChangePassword?: boolean;
    phone?: string | null;
    fullName?: string;
  }) {
    const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const user = await db.user.create({
      data: {
        tenantId: overrides.tenantId,
        phone:
          overrides.phone !== undefined
            ? overrides.phone
            : `09${Math.floor(10000000 + Math.random() * 89999999)}`,
        fullName: overrides.fullName ?? `Test User ${suffix}`,
        role: overrides.role ?? UserRole.STUDENT,
        isActive: overrides.isActive ?? true,
        mustChangePassword: overrides.mustChangePassword ?? false,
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
    if (createdTenantIds.length > 0) {
      await db.tenant.deleteMany({
        where: { id: { in: createdTenantIds } },
      });
      createdTenantIds.length = 0;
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
      const tenant = await createTestTenant();
      const student = await createTestUser({
        tenantId: tenant.id,
        role: UserRole.STUDENT,
      });
      const t1 = new Date("2026-01-01T08:00:00.000Z");
      const t2 = new Date("2026-01-01T09:00:00.000Z");
      const t3 = new Date("2026-01-01T10:00:00.000Z");
      const checkTime = new Date("2026-01-01T10:05:00.000Z");

      const s1 = await createSession(db, {
        userId: student.id,
        tenantId: tenant.id,
        role: UserRole.STUDENT,
        deviceLabel: "Device 1",
        now: t1,
      });
      const s2 = await createSession(db, {
        userId: student.id,
        tenantId: tenant.id,
        role: UserRole.STUDENT,
        deviceLabel: "Device 2",
        now: t2,
      });
      const s3 = await createSession(db, {
        userId: student.id,
        tenantId: tenant.id,
        role: UserRole.STUDENT,
        deviceLabel: "Device 3",
        now: t3,
      });

      expect(
        await validateSessionToken(db, s1.rawToken, {
          expectedTenantId: tenant.id,
          now: checkTime,
        })
      ).toBeNull();

      const valid2 = await validateSessionToken(db, s2.rawToken, {
        expectedTenantId: tenant.id,
        now: checkTime,
      });
      const valid3 = await validateSessionToken(db, s3.rawToken, {
        expectedTenantId: tenant.id,
        now: checkTime,
      });
      expect(valid2).not.toBeNull();
      expect(valid2?.user).toEqual({
        id: student.id,
        tenantId: tenant.id,
        role: UserRole.STUDENT,
        fullName: student.fullName,
        phone: student.phone,
        mustChangePassword: false,
      });
      expect(valid3).not.toBeNull();
      expect(valid3?.user.id).toBe(student.id);
    });

    it("evicts device with older lastActiveAt when device 1 is refreshed before device 3 login", async () => {
      const tenant = await createTestTenant();
      const student = await createTestUser({
        tenantId: tenant.id,
        role: UserRole.STUDENT,
      });
      const t1 = new Date("2026-01-01T08:00:00.000Z");
      const t2 = new Date("2026-01-01T09:00:00.000Z");
      const t2_5 = new Date("2026-01-01T09:30:00.000Z");
      const t3 = new Date("2026-01-01T10:00:00.000Z");
      const checkTime = new Date("2026-01-01T10:05:00.000Z");

      const s1 = await createSession(db, {
        userId: student.id,
        tenantId: tenant.id,
        role: UserRole.STUDENT,
        now: t1,
      });
      const s2 = await createSession(db, {
        userId: student.id,
        tenantId: tenant.id,
        role: UserRole.STUDENT,
        now: t2,
      });

      // Refresh s1 at t2_5 so s2 now has the oldest lastActiveAt
      const refreshed1 = await validateSessionToken(db, s1.rawToken, {
        expectedTenantId: tenant.id,
        now: t2_5,
      });
      expect(refreshed1).not.toBeNull();

      const s3 = await createSession(db, {
        userId: student.id,
        tenantId: tenant.id,
        role: UserRole.STUDENT,
        now: t3,
      });

      expect(
        await validateSessionToken(db, s2.rawToken, {
          expectedTenantId: tenant.id,
          now: checkTime,
        })
      ).toBeNull();
      expect(
        await validateSessionToken(db, s1.rawToken, {
          expectedTenantId: tenant.id,
          now: checkTime,
        })
      ).not.toBeNull();
      expect(
        await validateSessionToken(db, s3.rawToken, {
          expectedTenantId: tenant.id,
          now: checkTime,
        })
      ).not.toBeNull();
    });

    it("deletes expired sessions first and does NOT evict an existing valid session", async () => {
      const tenant = await createTestTenant();
      const student = await createTestUser({
        tenantId: tenant.id,
        role: UserRole.STUDENT,
      });
      const tExpiredCreate = new Date("2026-01-01T00:00:00.000Z");
      const tValidCreate = new Date("2026-01-21T00:00:00.000Z");
      const tNewLogin = new Date("2026-02-05T00:00:00.000Z");
      const checkTime = new Date("2026-02-05T00:05:00.000Z");

      const sExpired = await createSession(db, {
        userId: student.id,
        tenantId: tenant.id,
        role: UserRole.STUDENT,
        now: tExpiredCreate,
      });
      const sValid = await createSession(db, {
        userId: student.id,
        tenantId: tenant.id,
        role: UserRole.STUDENT,
        now: tValidCreate,
      });

      const sNew = await createSession(db, {
        userId: student.id,
        tenantId: tenant.id,
        role: UserRole.STUDENT,
        now: tNewLogin,
      });

      expect(
        await validateSessionToken(db, sExpired.rawToken, {
          expectedTenantId: tenant.id,
          now: checkTime,
        })
      ).toBeNull();
      expect(
        await validateSessionToken(db, sValid.rawToken, {
          expectedTenantId: tenant.id,
          now: checkTime,
        })
      ).not.toBeNull();
      expect(
        await validateSessionToken(db, sNew.rawToken, {
          expectedTenantId: tenant.id,
          now: checkTime,
        })
      ).not.toBeNull();

      const count = await db.session.count({ where: { userId: student.id } });
      expect(count).toBe(2);
    });

    it("does NOT cap TEACHER sessions across 4 devices", async () => {
      const tenant = await createTestTenant();
      const teacher = await createTestUser({
        tenantId: tenant.id,
        role: UserRole.TEACHER,
      });
      const base = new Date("2026-01-01T08:00:00.000Z").getTime();

      const tokens: string[] = [];
      for (let i = 0; i < 4; i++) {
        const s = await createSession(db, {
          userId: teacher.id,
          tenantId: tenant.id,
          role: UserRole.TEACHER,
          now: new Date(base + i * 60_000),
        });
        tokens.push(s.rawToken);
      }

      const checkTime = new Date(base + 10 * 60_000);
      for (const token of tokens) {
        const res = await validateSessionToken(db, token, {
          expectedTenantId: tenant.id,
          now: checkTime,
        });
        expect(res).not.toBeNull();
        expect(res?.user.role).toBe(UserRole.TEACHER);
        expect(res?.user.tenantId).toBe(tenant.id);
      }
    });

    it("isolates 2-device session limits between same-phone students on different tenants", async () => {
      const tenantA = await createTestTenant();
      const tenantB = await createTestTenant();
      const studentA = await createTestUser({
        tenantId: tenantA.id,
        phone: "0912345678",
        role: UserRole.STUDENT,
      });
      const studentB = await createTestUser({
        tenantId: tenantB.id,
        phone: "0912345678",
        role: UserRole.STUDENT,
      });

      const t0 = new Date("2026-01-01T08:00:00.000Z");
      const a1 = await createSession(db, {
        userId: studentA.id,
        tenantId: tenantA.id,
        role: UserRole.STUDENT,
        now: t0,
      });
      const a2 = await createSession(db, {
        userId: studentA.id,
        tenantId: tenantA.id,
        role: UserRole.STUDENT,
        now: t0,
      });
      const b1 = await createSession(db, {
        userId: studentB.id,
        tenantId: tenantB.id,
        role: UserRole.STUDENT,
        now: t0,
      });
      const b2 = await createSession(db, {
        userId: studentB.id,
        tenantId: tenantB.id,
        role: UserRole.STUDENT,
        now: t0,
      });

      expect(
        await validateSessionToken(db, a1.rawToken, {
          expectedTenantId: tenantA.id,
          now: t0,
        })
      ).not.toBeNull();
      expect(
        await validateSessionToken(db, a2.rawToken, {
          expectedTenantId: tenantA.id,
          now: t0,
        })
      ).not.toBeNull();
      expect(
        await validateSessionToken(db, b1.rawToken, {
          expectedTenantId: tenantB.id,
          now: t0,
        })
      ).not.toBeNull();
      expect(
        await validateSessionToken(db, b2.rawToken, {
          expectedTenantId: tenantB.id,
          now: t0,
        })
      ).not.toBeNull();
    });
  });

  describe("multi-tenant & SUPER_ADMIN isolation (Review Focus #1 & #3)", () => {
    it("rejects cross-tenant session replay while keeping original tenant session valid (Review Focus #1)", async () => {
      const tenantA = await createTestTenant({ slug: "co-a-session" });
      const tenantB = await createTestTenant({ slug: "co-b-session" });
      const userA = await createTestUser({
        tenantId: tenantA.id,
        role: UserRole.STUDENT,
      });

      const t0 = new Date("2026-01-01T08:00:00.000Z");
      const tReplay = new Date("2026-01-01T09:00:00.000Z");

      const sA = await createSession(db, {
        userId: userA.id,
        tenantId: tenantA.id,
        role: UserRole.STUDENT,
        now: t0,
      });

      // Replay Tenant A token against Tenant B context -> null
      expect(
        await validateSessionToken(db, sA.rawToken, {
          expectedTenantId: tenantB.id,
          now: tReplay,
        })
      ).toBeNull();

      // Replay Tenant A token against SUPER_ADMIN context (expectedTenantId: null) -> null
      expect(
        await validateSessionToken(db, sA.rawToken, {
          expectedTenantId: null,
          now: tReplay,
        })
      ).toBeNull();

      // Cross-tenant replay must not have bumped lastActiveAt
      const storedSession = await db.session.findUnique({
        where: { tokenHash: hashSessionToken(sA.rawToken) },
      });
      expect(storedSession?.lastActiveAt).toEqual(t0);

      // Validating against Tenant A still works
      const validA = await validateSessionToken(db, sA.rawToken, {
        expectedTenantId: tenantA.id,
        now: tReplay,
      });
      expect(validA?.user.id).toBe(userA.id);
      expect(validA?.user.tenantId).toBe(tenantA.id);
    });

    it("returns null when tenant is disabled (isActive: false) for both TEACHER and STUDENT (Review Focus #3)", async () => {
      const tenantA = await createTestTenant({
        slug: "co-active-toggle",
        isActive: true,
      });
      const tenantB = await createTestTenant({
        slug: "co-other-active",
        isActive: true,
      });

      const studentA = await createTestUser({
        tenantId: tenantA.id,
        role: UserRole.STUDENT,
      });
      const teacherA = await createTestUser({
        tenantId: tenantA.id,
        role: UserRole.TEACHER,
      });
      const studentB = await createTestUser({
        tenantId: tenantB.id,
        role: UserRole.STUDENT,
      });
      const superAdmin = await createTestUser({
        tenantId: null,
        role: UserRole.SUPER_ADMIN,
      });

      const t0 = new Date("2026-01-01T08:00:00.000Z");
      const sStudentA = await createSession(db, {
        userId: studentA.id,
        tenantId: tenantA.id,
        role: UserRole.STUDENT,
        now: t0,
      });
      const sTeacherA = await createSession(db, {
        userId: teacherA.id,
        tenantId: tenantA.id,
        role: UserRole.TEACHER,
        now: t0,
      });
      const sStudentB = await createSession(db, {
        userId: studentB.id,
        tenantId: tenantB.id,
        role: UserRole.STUDENT,
        now: t0,
      });
      const sSuper = await createSession(db, {
        userId: superAdmin.id,
        tenantId: null,
        role: UserRole.SUPER_ADMIN,
        now: t0,
      });

      await db.tenant.update({
        where: { id: tenantA.id },
        data: { isActive: false },
      });

      expect(
        await validateSessionToken(db, sStudentA.rawToken, {
          expectedTenantId: tenantA.id,
          now: t0,
        })
      ).toBeNull();
      expect(
        await validateSessionToken(db, sTeacherA.rawToken, {
          expectedTenantId: tenantA.id,
          now: t0,
        })
      ).toBeNull();

      // Tenant B and SUPER_ADMIN remain unaffected
      expect(
        await validateSessionToken(db, sStudentB.rawToken, {
          expectedTenantId: tenantB.id,
          now: t0,
        })
      ).not.toBeNull();
      expect(
        await validateSessionToken(db, sSuper.rawToken, {
          expectedTenantId: null,
          now: t0,
        })
      ).not.toBeNull();
    });

    it("validates SUPER_ADMIN sessions ONLY with expectedTenantId: null and allows unlimited devices", async () => {
      const tenantA = await createTestTenant();
      const superAdmin = await createTestUser({
        tenantId: null,
        role: UserRole.SUPER_ADMIN,
      });

      const t0 = new Date("2026-01-01T08:00:00.000Z");
      const tokens: string[] = [];
      for (let i = 0; i < 3; i++) {
        const s = await createSession(db, {
          userId: superAdmin.id,
          tenantId: null,
          role: UserRole.SUPER_ADMIN,
          now: new Date(t0.getTime() + i * 1000),
        });
        tokens.push(s.rawToken);
      }

      for (const token of tokens) {
        const valid = await validateSessionToken(db, token, {
          expectedTenantId: null,
          now: t0,
        });
        expect(valid?.user).toEqual({
          id: superAdmin.id,
          tenantId: null,
          role: UserRole.SUPER_ADMIN,
          fullName: superAdmin.fullName,
          phone: superAdmin.phone,
          mustChangePassword: false,
        });

        expect(
          await validateSessionToken(db, token, {
            expectedTenantId: tenantA.id,
            now: t0,
          })
        ).toBeNull();
      }
    });
  });

  describe("session validation & revocation edge cases", () => {
    it("returns null for empty, unknown, expired, or inactive-user tokens", async () => {
      const tenant = await createTestTenant();
      const user = await createTestUser({
        tenantId: tenant.id,
        role: UserRole.STUDENT,
        isActive: false,
      });
      const t0 = new Date("2026-01-01T00:00:00.000Z");
      const s = await createSession(db, {
        userId: user.id,
        tenantId: tenant.id,
        role: UserRole.STUDENT,
        now: t0,
      });

      expect(
        await validateSessionToken(db, "", {
          expectedTenantId: tenant.id,
          now: t0,
        })
      ).toBeNull();
      expect(
        await validateSessionToken(db, "non-existent-token", {
          expectedTenantId: tenant.id,
          now: t0,
        })
      ).toBeNull();
      expect(
        await validateSessionToken(db, s.rawToken, {
          expectedTenantId: tenant.id,
          now: t0,
        })
      ).toBeNull();

      // Active user with expired token
      const activeUser = await createTestUser({
        tenantId: tenant.id,
        role: UserRole.STUDENT,
        isActive: true,
      });
      const s2 = await createSession(db, {
        userId: activeUser.id,
        tenantId: tenant.id,
        role: UserRole.STUDENT,
        now: t0,
      });
      expect(
        await validateSessionToken(db, s2.rawToken, {
          expectedTenantId: tenant.id,
          now: s2.expiresAt,
        })
      ).toBeNull();
    });

    it("revokes an active session and ignores missing tokens", async () => {
      const tenant = await createTestTenant();
      const user = await createTestUser({
        tenantId: tenant.id,
        role: UserRole.STUDENT,
      });
      const t0 = new Date("2026-01-01T00:00:00.000Z");
      const s = await createSession(db, {
        userId: user.id,
        tenantId: tenant.id,
        role: UserRole.STUDENT,
        now: t0,
      });

      expect(
        await validateSessionToken(db, s.rawToken, {
          expectedTenantId: tenant.id,
          now: t0,
        })
      ).not.toBeNull();
      await revokeSession(db, s.rawToken);
      expect(
        await validateSessionToken(db, s.rawToken, {
          expectedTenantId: tenant.id,
          now: t0,
        })
      ).toBeNull();

      await expect(revokeSession(db, s.rawToken)).resolves.toBeUndefined();
      await expect(revokeSession(db, "")).resolves.toBeUndefined();
    });

    it("returns null without throwing P2025 when session is concurrently evicted before lastActiveAt update", async () => {
      const tenant = await createTestTenant();
      const student = await createTestUser({
        tenantId: tenant.id,
        role: UserRole.STUDENT,
      });
      const t0 = new Date("2026-01-01T08:00:00.000Z");
      const tTouch = new Date("2026-01-01T08:05:00.000Z");

      const s = await createSession(db, {
        userId: student.id,
        tenantId: tenant.id,
        role: UserRole.STUDENT,
        now: t0,
      });

      const realQueryRaw = db.$queryRaw.bind(db);
      const querySpy = vi
        .spyOn(db, "$queryRaw")
        .mockImplementationOnce((async (
          ...args: Parameters<typeof db.$queryRaw>
        ) => {
          const rows = await realQueryRaw(...args);
          await db.session.deleteMany({ where: { userId: student.id } });
          return rows;
        }) as typeof db.$queryRaw);

      try {
        await expect(
          validateSessionToken(db, s.rawToken, {
            expectedTenantId: tenant.id,
            now: tTouch,
          })
        ).resolves.toBeNull();
      } finally {
        querySpy.mockRestore();
      }
    });
  });
});
