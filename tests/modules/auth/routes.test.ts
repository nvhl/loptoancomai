import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UserRole } from "@prisma/client";
import { db } from "@/lib/db";
import { hashPassword } from "@/modules/auth/password";
import {
  OAUTH_STATE_COOKIE_NAME,
  SUPER_SESSION_COOKIE_NAME,
  getTenantSessionCookieName,
  resolveChangePasswordSession,
} from "@/modules/auth/cookies";
import {
  createSession,
  validateSessionToken,
} from "@/modules/auth/session";
import { TENANT_COOKIE_NAME } from "@/modules/tenant/resolve";

const { mockCookies, mockHeaders } = vi.hoisted(() => ({
  mockCookies: vi.fn(),
  mockHeaders: vi.fn(),
}));

vi.mock("next/headers", () => ({
  cookies: mockCookies,
  headers: mockHeaders,
}));

import { POST as registerPost } from "@/app/api/auth/register/route";
import { POST as loginPost } from "@/app/api/auth/login/route";
import { POST as logoutPost } from "@/app/api/auth/logout/route";
import { POST as changePasswordPost } from "@/app/api/auth/change-password/route";
import { POST as completeProfilePost } from "@/app/api/auth/complete-profile/route";
import { POST as completeProfileLinkPost } from "@/app/api/auth/complete-profile/link/route";
import { POST as completeProfileCancelPost } from "@/app/api/auth/complete-profile/cancel/route";
import { GET as googleStartGet } from "@/app/api/auth/google/route";
import { GET as googleCallbackGet } from "@/app/api/auth/google/callback/route";
import { GET as googleHandoffGet } from "@/app/api/auth/google/handoff/route";

function extractCookieValueFromSetCookie(
  setCookieHeader: string | null,
  cookieName: string
): string | null {
  if (!setCookieHeader) return null;
  const escaped = cookieName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = setCookieHeader.match(new RegExp(`(?:^|,\\s*)${escaped}=([^;]+)`));
  return match ? decodeURIComponent(match[1]) : null;
}

describe("auth API routes & multi-domain Google OAuth", () => {
  const createdTenantIds: string[] = [];
  const createdUserIds: string[] = [];
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;

  async function createTenant(input: {
    slug: string;
    name: string;
    customDomain?: string | null;
    isActive?: boolean;
  }) {
    const tenant = await db.tenant.create({
      data: {
        slug: input.slug,
        name: input.name,
        customDomain: input.customDomain ?? null,
        isActive: input.isActive ?? true,
      },
    });
    createdTenantIds.push(tenant.id);
    return tenant;
  }

  beforeEach(() => {
    mockCookies.mockReset();
    mockHeaders.mockReset();
    process.env.APP_URL = "https://webchambai.vn";
    process.env.BASE_DOMAIN = "webchambai.vn";
    process.env.SESSION_SECRET =
      "test-session-secret-that-is-at-least-32-chars-long";
    process.env.GOOGLE_CLIENT_ID = "google-client-id";
    process.env.GOOGLE_CLIENT_SECRET = "google-client-secret";
  });

  afterEach(async () => {
    process.env = { ...originalEnv };
    globalThis.fetch = originalFetch;

    if (createdUserIds.length > 0) {
      await db.user.deleteMany({ where: { id: { in: createdUserIds } } });
      createdUserIds.length = 0;
    }
    if (createdTenantIds.length > 0) {
      await db.tenant.deleteMany({ where: { id: { in: createdTenantIds } } });
      createdTenantIds.length = 0;
    }
    await db.publicRateLimitBucket.deleteMany({});
  });

  describe("POST /api/auth/register & POST /api/auth/login", () => {
    it("rejects register and tenant login with 400 TENANT_REQUIRED when no tenant is resolved", async () => {
      const regRes = await registerPost(
        new Request("https://webchambai.vn/api/auth/register", {
          method: "POST",
          headers: {
            host: "webchambai.vn",
            "content-type": "application/json",
          },
          body: JSON.stringify({
            fullName: "Nguyễn Văn An",
            phone: "0912345678",
            password: "Password123",
          }),
        })
      );
      expect(regRes.status).toBe(400);
      expect(await regRes.json()).toMatchObject({ code: "TENANT_REQUIRED" });

      const loginRes = await loginPost(
        new Request("https://webchambai.vn/api/auth/login", {
          method: "POST",
          headers: {
            host: "webchambai.vn",
            "content-type": "application/json",
          },
          body: JSON.stringify({
            phone: "0912345678",
            password: "Password123",
          }),
        })
      );
      expect(loginRes.status).toBe(400);
      expect(await loginRes.json()).toMatchObject({ code: "TENANT_REQUIRED" });
    });

    it("rejects register and tenant login with 403 TENANT_DISABLED when tenant is inactive", async () => {
      await createTenant({
        slug: "co-tam-ngung",
        name: "Cô Tạm Ngưng",
        isActive: false,
      });

      const regRes = await registerPost(
        new Request("https://co-tam-ngung.webchambai.vn/api/auth/register", {
          method: "POST",
          headers: {
            host: "co-tam-ngung.webchambai.vn",
            "content-type": "application/json",
          },
          body: JSON.stringify({
            fullName: "Nguyễn Văn An",
            phone: "0912345678",
            password: "Password123",
          }),
        })
      );
      expect(regRes.status).toBe(403);
      expect(await regRes.json()).toMatchObject({ code: "TENANT_DISABLED" });

      const loginRes = await loginPost(
        new Request("https://co-tam-ngung.webchambai.vn/api/auth/login", {
          method: "POST",
          headers: {
            host: "co-tam-ngung.webchambai.vn",
            "content-type": "application/json",
          },
          body: JSON.stringify({
            phone: "0912345678",
            password: "Password123",
          }),
        })
      );
      expect(loginRes.status).toBe(403);
      expect(await loginRes.json()).toMatchObject({ code: "TENANT_DISABLED" });
    });

    it("sets wcb_session_<slug> on register/login and wcb_super_session on super_admin login", async () => {
      const tenant = await createTenant({
        slug: "co-huong",
        name: "Lớp Cô Hương",
      });

      const regRes = await registerPost(
        new Request("https://co-huong.webchambai.vn/api/auth/register", {
          method: "POST",
          headers: {
            host: "co-huong.webchambai.vn",
            "content-type": "application/json",
          },
          body: JSON.stringify({
            fullName: "Nguyễn Minh Anh",
            phone: "0912345678",
            password: "Password123",
          }),
        })
      );
      expect(regRes.status).toBe(201);
      const regBody = (await regRes.json()) as {
        user: { id: string; tenantId: string };
        redirectTo: string;
      };
      createdUserIds.push(regBody.user.id);
      expect(regBody.user.tenantId).toBe(tenant.id);
      expect(regBody.redirectTo).toBe("/student");

      const regCookie = extractCookieValueFromSetCookie(
        regRes.headers.get("set-cookie"),
        getTenantSessionCookieName("co-huong")
      );
      expect(regCookie).toBeTruthy();
      expect(
        await validateSessionToken(db, regCookie!, {
          expectedTenantId: tenant.id,
        })
      ).not.toBeNull();

      // Super Admin login works even on root domain
      const superAdmin = await db.user.create({
        data: {
          tenantId: null,
          phone: "0900000099",
          passwordHash: await hashPassword("SuperPass123"),
          fullName: "Super Admin",
          role: UserRole.SUPER_ADMIN,
        },
      });
      createdUserIds.push(superAdmin.id);

      const superRes = await loginPost(
        new Request("https://webchambai.vn/api/auth/login", {
          method: "POST",
          headers: {
            host: "webchambai.vn",
            "content-type": "application/json",
          },
          body: JSON.stringify({
            phone: "0900000099",
            password: "SuperPass123",
            scope: "super_admin",
          }),
        })
      );
      expect(superRes.status).toBe(200);
      const superBody = (await superRes.json()) as {
        user: { id: string; tenantId: string | null; role: UserRole };
        redirectTo: string;
      };
      expect(superBody.user.id).toBe(superAdmin.id);
      expect(superBody.user.tenantId).toBeNull();
      expect(superBody.redirectTo).toBe("/super-admin");

      const superCookie = extractCookieValueFromSetCookie(
        superRes.headers.get("set-cookie"),
        SUPER_SESSION_COOKIE_NAME
      );
      expect(superCookie).toBeTruthy();
      expect(
        await validateSessionToken(db, superCookie!, {
          expectedTenantId: null,
        })
      ).not.toBeNull();
    });
  });

  describe("POST /api/auth/logout, change-password & complete-profile", () => {
    it("revokes only the targeted scope cookie on logout", async () => {
      const tenant = await createTenant({ slug: "co-huong", name: "Cô Hương" });
      const student = await db.user.create({
        data: {
          tenantId: tenant.id,
          phone: "0912345001",
          fullName: "HS Logout",
          role: UserRole.STUDENT,
        },
      });
      const superAdmin = await db.user.create({
        data: {
          tenantId: null,
          phone: "0900000088",
          fullName: "SA Logout",
          role: UserRole.SUPER_ADMIN,
        },
      });
      createdUserIds.push(student.id, superAdmin.id);

      const sStudent = await createSession(db, {
        userId: student.id,
        tenantId: tenant.id,
        role: UserRole.STUDENT,
      });
      const sSuper = await createSession(db, {
        userId: superAdmin.id,
        tenantId: null,
        role: UserRole.SUPER_ADMIN,
      });

      const cookieHeader = `${getTenantSessionCookieName("co-huong")}=${sStudent.rawToken}; ${SUPER_SESSION_COOKIE_NAME}=${sSuper.rawToken}`;

      // Logout super_admin -> student session remains valid
      const saLogoutRes = await logoutPost(
        new Request("https://co-huong.webchambai.vn/api/auth/logout", {
          method: "POST",
          headers: {
            host: "co-huong.webchambai.vn",
            cookie: cookieHeader,
            "content-type": "application/json",
          },
          body: JSON.stringify({ scope: "super_admin" }),
        })
      );
      expect(saLogoutRes.status).toBe(200);
      expect(saLogoutRes.headers.get("set-cookie")).toContain(
        `${SUPER_SESSION_COOKIE_NAME}=`
      );
      expect(
        await validateSessionToken(db, sSuper.rawToken, { expectedTenantId: null })
      ).toBeNull();
      expect(
        await validateSessionToken(db, sStudent.rawToken, {
          expectedTenantId: tenant.id,
        })
      ).not.toBeNull();

      // Logout tenant -> student session revoked
      const tenantLogoutRes = await logoutPost(
        new Request("https://co-huong.webchambai.vn/api/auth/logout", {
          method: "POST",
          headers: {
            host: "co-huong.webchambai.vn",
            cookie: cookieHeader,
            "content-type": "application/json",
          },
          body: JSON.stringify({ scope: "tenant" }),
        })
      );
      expect(tenantLogoutRes.status).toBe(200);
      expect(tenantLogoutRes.headers.get("set-cookie")).toContain(
        `${getTenantSessionCookieName("co-huong")}=`
      );
      expect(
        await validateSessionToken(db, sStudent.rawToken, {
          expectedTenantId: tenant.id,
        })
      ).toBeNull();
    });

    it("supports SUPER_ADMIN fallback in change-password and tenant isolation in complete-profile", async () => {
      const tenant = await createTenant({ slug: "co-huong", name: "Cô Hương" });
      const superAdmin = await db.user.create({
        data: {
          tenantId: null,
          phone: "0900000077",
          passwordHash: await hashPassword("OldSuper123"),
          fullName: "SA Change",
          role: UserRole.SUPER_ADMIN,
          mustChangePassword: true,
        },
      });
      const googleStudent = await db.user.create({
        data: {
          tenantId: tenant.id,
          googleId: "google-route-student",
          fullName: "Google Student",
          phone: null,
          role: UserRole.STUDENT,
        },
      });
      createdUserIds.push(superAdmin.id, googleStudent.id);

      const sSuper = await createSession(db, {
        userId: superAdmin.id,
        tenantId: null,
        role: UserRole.SUPER_ADMIN,
      });
      const sGoogle = await createSession(db, {
        userId: googleStudent.id,
        tenantId: tenant.id,
        role: UserRole.STUDENT,
      });

      mockCookies.mockResolvedValue({
        get: (name: string) => {
          if (name === SUPER_SESSION_COOKIE_NAME) {
            return { value: sSuper.rawToken };
          }
          if (name === getTenantSessionCookieName("co-huong")) {
            return { value: sGoogle.rawToken };
          }
          return undefined;
        },
      });

      const cpRes = await changePasswordPost(
        new Request("https://webchambai.vn/api/auth/change-password", {
          method: "POST",
          headers: {
            host: "webchambai.vn",
            "content-type": "application/json",
          },
          body: JSON.stringify({
            currentPassword: "OldSuper123",
            newPassword: "NewSuper123",
          }),
        })
      );
      expect(cpRes.status).toBe(200);
      expect(await cpRes.json()).toEqual({ ok: true, redirectTo: "/super-admin" });

      const completeRes = await completeProfilePost(
        new Request("https://co-huong.webchambai.vn/api/auth/complete-profile", {
          method: "POST",
          headers: {
            host: "co-huong.webchambai.vn",
            "content-type": "application/json",
          },
          body: JSON.stringify({
            fullName: "Nguyễn Hoàn Tất",
            phone: "0912345600",
            schoolGrade: "12A1",
          }),
        })
      );
      expect(completeRes.status).toBe(200);
      const completeBody = (await completeRes.json()) as {
        user: { phone: string; tenantId: string };
        redirectTo: string;
      };
      expect(completeBody.user.phone).toBe("0912345600");
      expect(completeBody.user.tenantId).toBe(tenant.id);
      expect(completeBody.redirectTo).toBe("/student");
    });

    it("prevents forced password-change deadlock/misrouting when both tenant and SUPER_ADMIN cookies exist", async () => {
      const activeTenant = await createTenant({
        slug: "co-huong",
        name: "Cô Hương",
        isActive: true,
      });
      const disabledTenant = await createTenant({
        slug: "co-locked-cp",
        name: "Cô Locked",
        isActive: false,
      });

      const student = await db.user.create({
        data: {
          tenantId: activeTenant.id,
          phone: "0912345777",
          passwordHash: await hashPassword("StudentPass1"),
          fullName: "HS Dual Cookie",
          role: UserRole.STUDENT,
          mustChangePassword: true,
        },
      });
      const superAdmin = await db.user.create({
        data: {
          tenantId: null,
          phone: "0900000777",
          passwordHash: await hashPassword("SuperPass1"),
          fullName: "SA Must Change",
          role: UserRole.SUPER_ADMIN,
          mustChangePassword: true,
        },
      });
      createdUserIds.push(student.id, superAdmin.id);

      // Login as SUPER_ADMIN with mustChangePassword: true -> redirects to /change-password?mode=super-admin
      const superLoginRes = await loginPost(
        new Request("https://webchambai.vn/api/auth/login", {
          method: "POST",
          headers: {
            host: "webchambai.vn",
            cookie: `${TENANT_COOKIE_NAME}=co-huong`,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            phone: "0900000777",
            password: "SuperPass1",
            scope: "super_admin",
          }),
        })
      );
      expect(superLoginRes.status).toBe(200);
      const superLoginBody = (await superLoginRes.json()) as {
        redirectTo: string;
      };
      expect(superLoginBody.redirectTo).toBe("/change-password?mode=super-admin");

      const sStudent = await createSession(db, {
        userId: student.id,
        tenantId: activeTenant.id,
        role: UserRole.STUDENT,
      });
      const sSuper = await createSession(db, {
        userId: superAdmin.id,
        tenantId: null,
        role: UserRole.SUPER_ADMIN,
      });

      mockCookies.mockResolvedValue({
        get: (name: string) => {
          if (name === SUPER_SESSION_COOKIE_NAME) {
            return { value: sSuper.rawToken };
          }
          if (name === getTenantSessionCookieName("co-huong")) {
            return { value: sStudent.rawToken };
          }
          return undefined;
        },
      });

      // Page session resolution with ?mode=super-admin MUST select SUPER_ADMIN even when active tenant + student cookie exist
      const saCtx = await resolveChangePasswordSession({
        mode: "super-admin",
        tenant: activeTenant,
      });
      expect(saCtx.scope).toBe("super_admin");
      expect(saCtx.redirectTo).toBeNull();
      expect(saCtx.session?.user.id).toBe(superAdmin.id);

      // Page session resolution WITHOUT mode on active tenant selects student (NOT superAdmin)
      const studentCtx = await resolveChangePasswordSession({
        mode: undefined,
        tenant: activeTenant,
      });
      expect(studentCtx.scope).toBe("tenant");
      expect(studentCtx.redirectTo).toBeNull();
      expect(studentCtx.session?.user.id).toBe(student.id);

      // Disabled tenant WITHOUT mode=super-admin MUST NOT fall back to superSession
      const disabledCtx = await resolveChangePasswordSession({
        mode: undefined,
        tenant: disabledTenant,
      });
      expect(disabledCtx.session).toBeNull();
      expect(disabledCtx.redirectTo).toBe("/login?error=tenant_unavailable");

      // Disabled tenant WITH mode=super-admin still lets SUPER_ADMIN change password
      const disabledSaCtx = await resolveChangePasswordSession({
        mode: "super-admin",
        tenant: disabledTenant,
      });
      expect(disabledSaCtx.scope).toBe("super_admin");
      expect(disabledSaCtx.redirectTo).toBeNull();
      expect(disabledSaCtx.session?.user.id).toBe(superAdmin.id);

      // API change-password WITHOUT scope on disabled tenant MUST NOT fall back to wcb_super_session
      const disabledApiRes = await changePasswordPost(
        new Request("https://co-locked-cp.webchambai.vn/api/auth/change-password", {
          method: "POST",
          headers: {
            host: "co-locked-cp.webchambai.vn",
            "content-type": "application/json",
          },
          body: JSON.stringify({
            currentPassword: "SuperPass1",
            newPassword: "NewSuperPass2",
          }),
        })
      );
      expect(disabledApiRes.status).toBe(403);
      expect(await disabledApiRes.json()).toMatchObject({
        code: "TENANT_DISABLED",
      });

      // API change-password WITHOUT scope on active tenant with ONLY super session cookie MUST NOT fall back to wcb_super_session
      mockCookies.mockResolvedValue({
        get: (name: string) =>
          name === SUPER_SESSION_COOKIE_NAME ? { value: sSuper.rawToken } : undefined,
      });
      const activeTenantNoStudentRes = await changePasswordPost(
        new Request("https://co-huong.webchambai.vn/api/auth/change-password", {
          method: "POST",
          headers: {
            host: "co-huong.webchambai.vn",
            "content-type": "application/json",
          },
          body: JSON.stringify({
            currentPassword: "SuperPass1",
            newPassword: "NewSuperPass2",
          }),
        })
      );
      expect(activeTenantNoStudentRes.status).toBe(401);

      // API change-password WITH scope: "super_admin" updates SUPER_ADMIN password even with dual cookies & active tenant host
      mockCookies.mockResolvedValue({
        get: (name: string) => {
          if (name === SUPER_SESSION_COOKIE_NAME) {
            return { value: sSuper.rawToken };
          }
          if (name === getTenantSessionCookieName("co-huong")) {
            return { value: sStudent.rawToken };
          }
          return undefined;
        },
      });
      const superApiRes = await changePasswordPost(
        new Request("https://webchambai.vn/api/auth/change-password", {
          method: "POST",
          headers: {
            host: "webchambai.vn",
            cookie: `${TENANT_COOKIE_NAME}=co-huong`,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            currentPassword: "SuperPass1",
            newPassword: "NewSuperPass2",
            scope: "super_admin",
          }),
        })
      );
      expect(superApiRes.status).toBe(200);
      expect(await superApiRes.json()).toEqual({
        ok: true,
        redirectTo: "/super-admin",
      });

      // Confirm student's mustChangePassword was untouched while SUPER_ADMIN's was cleared
      const studentAfter = await db.user.findUnique({ where: { id: student.id } });
      const superAfter = await db.user.findUnique({ where: { id: superAdmin.id } });
      expect(studentAfter?.mustChangePassword).toBe(true);
      expect(superAfter?.mustChangePassword).toBe(false);
    });
  });

  describe("Multi-domain Google OAuth (/google -> /google/callback -> /google/handoff)", () => {
    it("redirects to /login?error=tenant_unavailable when tenant is missing or inactive", async () => {
      await createTenant({
        slug: "co-locked",
        name: "Cô Locked",
        isActive: false,
      });

      const missingRes = await googleStartGet(
        new Request("https://webchambai.vn/api/auth/google", {
          headers: { host: "webchambai.vn" },
        })
      );
      expect(missingRes.status).toBe(307);
      expect(missingRes.headers.get("location")).toBe(
        "https://webchambai.vn/login?error=tenant_unavailable"
      );

      const inactiveRes = await googleStartGet(
        new Request("https://co-locked.webchambai.vn/api/auth/google", {
          headers: { host: "co-locked.webchambai.vn" },
        })
      );
      expect(inactiveRes.status).toBe(307);
      expect(inactiveRes.headers.get("location")).toBe(
        "https://co-locked.webchambai.vn/login?error=tenant_unavailable"
      );
    });

    it("completes same-origin Google OAuth via wcb_tenant cookie on APP_URL", async () => {
      const tenant = await createTenant({
        slug: "co-huong",
        name: "Lớp Cô Hương",
      });

      // 1. Start OAuth on APP_URL with wcb_tenant cookie
      const startRes = await googleStartGet(
        new Request("https://webchambai.vn/api/auth/google", {
          headers: {
            host: "webchambai.vn",
            cookie: `${TENANT_COOKIE_NAME}=co-huong`,
          },
        })
      );
      expect(startRes.status).toBe(307);

      const authLocation = new URL(startRes.headers.get("location")!);
      expect(authLocation.origin).toBe("https://accounts.google.com");
      expect(authLocation.searchParams.get("redirect_uri")).toBe(
        "https://webchambai.vn/api/auth/google/callback"
      );
      const signedState = authLocation.searchParams.get("state")!;
      const nonceCookie = extractCookieValueFromSetCookie(
        startRes.headers.get("set-cookie"),
        OAUTH_STATE_COOKIE_NAME
      );
      expect(nonceCookie).toBeTruthy();

      // 2. Callback on APP_URL exchanges code and sets wcb_session_co-huong directly
      globalThis.fetch = vi.fn(async (input) => {
        const url = String(input);
        if (url === "https://oauth2.googleapis.com/token") {
          return new Response(JSON.stringify({ access_token: "access-123" }), {
            status: 200,
          });
        }
        if (url === "https://www.googleapis.com/oauth2/v3/userinfo") {
          return new Response(
            JSON.stringify({ sub: "google-same-origin-1", name: "HS Same Origin" }),
            { status: 200 }
          );
        }
        throw new Error(`Unexpected fetch URL: ${url}`);
      }) as typeof fetch;

      const cbRes = await googleCallbackGet(
        new Request(
          `https://webchambai.vn/api/auth/google/callback?code=auth-code&state=${encodeURIComponent(signedState)}`,
          {
            headers: {
              host: "webchambai.vn",
              cookie: `${OAUTH_STATE_COOKIE_NAME}=${nonceCookie}`,
            },
          }
        )
      );
      expect(cbRes.status).toBe(307);
      expect(cbRes.headers.get("location")).toBe(
        "https://webchambai.vn/complete-profile"
      );

      const sessionToken = extractCookieValueFromSetCookie(
        cbRes.headers.get("set-cookie"),
        getTenantSessionCookieName("co-huong")
      );
      expect(sessionToken).toBeTruthy();

      const validated = await validateSessionToken(db, sessionToken!, {
        expectedTenantId: tenant.id,
      });
      expect(validated?.user.tenantId).toBe(tenant.id);
      if (validated) createdUserIds.push(validated.user.id);
    });

    it("completes cross-domain Google OAuth via 60s signed handoff to custom domain and sets HTTP-only cookie on target domain", async () => {
      const tenant = await createTenant({
        slug: "co-huong",
        name: "Lớp Cô Hương",
        customDomain: "luyenthicohuong.vn",
      });
      await createTenant({
        slug: "co-lan",
        name: "Lớp Cô Lan",
      });

      // 1. Start OAuth on custom domain
      const startRes = await googleStartGet(
        new Request("https://luyenthicohuong.vn/api/auth/google", {
          headers: {
            "x-forwarded-host": "luyenthicohuong.vn",
            "x-forwarded-proto": "https",
          },
        })
      );
      expect(startRes.status).toBe(307);

      const authLocation = new URL(startRes.headers.get("location")!);
      expect(authLocation.searchParams.get("redirect_uri")).toBe(
        "https://webchambai.vn/api/auth/google/callback"
      );
      const signedState = authLocation.searchParams.get("state")!;
      const nonceCookie = extractCookieValueFromSetCookie(
        startRes.headers.get("set-cookie"),
        OAUTH_STATE_COOKIE_NAME
      );
      expect(nonceCookie).toBeTruthy();

      // 2. Callback on centralized APP_URL issues handoff redirect to custom domain
      globalThis.fetch = vi.fn(async (input) => {
        const url = String(input);
        if (url === "https://oauth2.googleapis.com/token") {
          return new Response(JSON.stringify({ access_token: "access-custom" }), {
            status: 200,
          });
        }
        if (url === "https://www.googleapis.com/oauth2/v3/userinfo") {
          return new Response(
            JSON.stringify({
              sub: "google-custom-domain-1",
              name: "HS Custom Domain",
            }),
            { status: 200 }
          );
        }
        throw new Error(`Unexpected fetch URL: ${url}`);
      }) as typeof fetch;

      const cbRes = await googleCallbackGet(
        new Request(
          `https://webchambai.vn/api/auth/google/callback?code=auth-code&state=${encodeURIComponent(signedState)}`,
          {
            headers: {
              "x-forwarded-host": "webchambai.vn",
              "x-forwarded-proto": "https",
            },
          }
        )
      );
      expect(cbRes.status).toBe(307);

      const handoffLocation = new URL(cbRes.headers.get("location")!);
      expect(handoffLocation.origin).toBe("https://luyenthicohuong.vn");
      expect(handoffLocation.pathname).toBe("/api/auth/google/handoff");
      const handoffToken = handoffLocation.searchParams.get("token")!;
      expect(handoffToken).toBeTruthy();

      // 3a. Replaying handoff token on wrong tenant fails
      const wrongTenantRes = await googleHandoffGet(
        new Request(
          `https://co-lan.webchambai.vn/api/auth/google/handoff?token=${encodeURIComponent(handoffToken)}`,
          {
            headers: {
              "x-forwarded-host": "co-lan.webchambai.vn",
              "x-forwarded-proto": "https",
              cookie: `${OAUTH_STATE_COOKIE_NAME}=${nonceCookie}`,
            },
          }
        )
      );
      expect(wrongTenantRes.status).toBe(307);
      expect(wrongTenantRes.headers.get("location")).toBe(
        "https://co-lan.webchambai.vn/login?error=tenant_unavailable"
      );

      // 3b. Replaying handoff without matching wcb_google_state cookie fails
      const missingCookieRes = await googleHandoffGet(
        new Request(handoffLocation.toString(), {
          headers: {
            "x-forwarded-host": "luyenthicohuong.vn",
            "x-forwarded-proto": "https",
          },
        })
      );
      expect(missingCookieRes.status).toBe(307);
      expect(missingCookieRes.headers.get("location")).toBe(
        "https://luyenthicohuong.vn/login?error=google_invalid_state"
      );

      // 3c. Valid handoff on custom domain sets wcb_session_co-huong cookie and clears state cookie
      const handoffRes = await googleHandoffGet(
        new Request(handoffLocation.toString(), {
          headers: {
            "x-forwarded-host": "luyenthicohuong.vn",
            "x-forwarded-proto": "https",
            cookie: `${OAUTH_STATE_COOKIE_NAME}=${nonceCookie}`,
          },
        })
      );
      expect(handoffRes.status).toBe(307);
      expect(handoffRes.headers.get("location")).toBe(
        "https://luyenthicohuong.vn/complete-profile"
      );

      const setCookie = handoffRes.headers.get("set-cookie") ?? "";
      const sessionToken = extractCookieValueFromSetCookie(
        setCookie,
        getTenantSessionCookieName("co-huong")
      );
      expect(sessionToken).toBeTruthy();

      const validated = await validateSessionToken(db, sessionToken!, {
        expectedTenantId: tenant.id,
      });
      expect(validated?.user.tenantId).toBe(tenant.id);
      expect(validated?.user.fullName).toBe("HS Custom Domain");
      if (validated) createdUserIds.push(validated.user.id);
    });

    it("prevents Open Redirect via untrusted X-Forwarded-Host / Host on /api/auth/google and /api/auth/google/handoff error paths", async () => {
      await createTenant({
        slug: "co-huong",
        name: "Cô Hương",
        isActive: true,
      });

      // 1. /api/auth/google without tenant cookie + spoofed X-Forwarded-Host -> must redirect to APP_URL, not evil.com
      const noTenantEvilRes = await googleStartGet(
        new Request("https://internal:3000/api/auth/google", {
          headers: {
            "x-forwarded-host": "evil.com",
            "x-forwarded-proto": "https",
          },
        })
      );
      expect(noTenantEvilRes.status).toBe(307);
      expect(noTenantEvilRes.headers.get("location")).toBe(
        "https://webchambai.vn/login?error=tenant_unavailable"
      );

      // 2. /api/auth/google with wcb_tenant cookie + spoofed X-Forwarded-Host -> must redirect to APP_URL, not evil.com
      const withTenantEvilRes = await googleStartGet(
        new Request("https://internal:3000/api/auth/google", {
          headers: {
            "x-forwarded-host": "evil.com",
            "x-forwarded-proto": "https",
            cookie: `${TENANT_COOKIE_NAME}=co-huong`,
          },
        })
      );
      expect(withTenantEvilRes.status).toBe(307);
      expect(withTenantEvilRes.headers.get("location")).toBe(
        "https://webchambai.vn/login?error=tenant_unavailable"
      );

      // 3. /api/auth/google missing config + spoofed X-Forwarded-Host -> must redirect to APP_URL, not evil.com
      delete process.env.GOOGLE_CLIENT_ID;
      const missingConfigEvilRes = await googleStartGet(
        new Request("https://internal:3000/api/auth/google", {
          headers: {
            "x-forwarded-host": "evil.com",
            "x-forwarded-proto": "https",
            cookie: `${TENANT_COOKIE_NAME}=co-huong`,
          },
        })
      );
      expect(missingConfigEvilRes.status).toBe(307);
      expect(missingConfigEvilRes.headers.get("location")).toBe(
        "https://webchambai.vn/login?error=google_not_configured"
      );
      process.env.GOOGLE_CLIENT_ID = "google-client-id";

      // 4. /api/auth/google/handoff with invalid token + spoofed X-Forwarded-Host -> must redirect to APP_URL
      const handoffInvalidEvilRes = await googleHandoffGet(
        new Request(
          "https://internal:3000/api/auth/google/handoff?token=bad-token",
          {
            headers: {
              "x-forwarded-host": "evil.com",
              "x-forwarded-proto": "https",
              cookie: `${TENANT_COOKIE_NAME}=co-huong`,
            },
          }
        )
      );
      expect(handoffInvalidEvilRes.status).toBe(307);
      expect(handoffInvalidEvilRes.headers.get("location")).toBe(
        "https://webchambai.vn/login?error=google_invalid_state"
      );

      // 5. /api/auth/google/handoff missing sessionSecret + spoofed X-Forwarded-Host -> must redirect to APP_URL
      delete process.env.SESSION_SECRET;
      const handoffNoSecretEvilRes = await googleHandoffGet(
        new Request(
          "https://internal:3000/api/auth/google/handoff?token=bad-token",
          {
            headers: {
              "x-forwarded-host": "evil.com",
              "x-forwarded-proto": "https",
            },
          }
        )
      );
      expect(handoffNoSecretEvilRes.status).toBe(307);
      expect(handoffNoSecretEvilRes.headers.get("location")).toBe(
        "https://webchambai.vn/login?error=google_not_configured"
      );
    });

    it("rate limits excessive POST /api/auth/login attempts with 429 RATE_LIMITED and Retry-After", async () => {
      const tenant = await createTenant({
        slug: "rate-limit-co-mai",
        name: "Cô Mai Rate Limit",
        isActive: true,
      });

      const makeLoginReq = () =>
        loginPost(
          new Request(`https://${tenant.slug}.webchambai.vn/api/auth/login`, {
            method: "POST",
            headers: {
              host: `${tenant.slug}.webchambai.vn`,
              "x-forwarded-for": "203.0.113.55",
              "content-type": "application/json",
            },
            body: JSON.stringify({
              phone: "0988777666",
              password: "wrong-password",
            }),
          })
        );

      for (let i = 0; i < 20; i++) {
        const res = await makeLoginReq();
        expect(res.status).toBe(401);
      }

      const blocked = await makeLoginReq();
      expect(blocked.status).toBe(429);
      expect(Number(blocked.headers.get("Retry-After"))).toBeGreaterThan(0);
      expect(await blocked.json()).toMatchObject({ code: "RATE_LIMITED" });
    });

    it("supports POST /api/auth/complete-profile/link (including 429 rate limit) and /cancel orphan cleanup", async () => {
      const tenant = await createTenant({
        slug: "link-route-co-mai",
        name: "Cô Mai Link",
        isActive: true,
      });

      const importedStudent = await db.user.create({
        data: {
          tenantId: tenant.id,
          phone: "0988111333",
          passwordHash: await hashPassword("123456"),
          fullName: "HS Excel Link Route",
          role: UserRole.STUDENT,
          mustChangePassword: true,
        },
      });
      const orphanGoogle = await db.user.create({
        data: {
          tenantId: tenant.id,
          googleId: "google-route-link-1",
          fullName: "Google Orphan",
          phone: null,
          role: UserRole.STUDENT,
        },
      });
      const orphanCancel = await db.user.create({
        data: {
          tenantId: tenant.id,
          googleId: "google-route-cancel-1",
          fullName: "Google Cancel",
          phone: null,
          role: UserRole.STUDENT,
        },
      });
      createdUserIds.push(importedStudent.id, orphanGoogle.id, orphanCancel.id);

      const sOrphanLink = await createSession(db, {
        userId: orphanGoogle.id,
        tenantId: tenant.id,
        role: UserRole.STUDENT,
      });
      const sOrphanCancel = await createSession(db, {
        userId: orphanCancel.id,
        tenantId: tenant.id,
        role: UserRole.STUDENT,
      });

      // 1. Wrong password returns 401 and does not link
      mockCookies.mockResolvedValue({
        get: (name: string) =>
          name === getTenantSessionCookieName(tenant.slug)
            ? { value: sOrphanLink.rawToken }
            : undefined,
      });

      const badLinkRes = await completeProfileLinkPost(
        new Request(
          `https://${tenant.slug}.webchambai.vn/api/auth/complete-profile/link`,
          {
            method: "POST",
            headers: {
              host: `${tenant.slug}.webchambai.vn`,
              "x-forwarded-for": "198.51.100.10",
              "content-type": "application/json",
            },
            body: JSON.stringify({
              phone: "0988111333",
              password: "wrong-password",
              next: "/student/exams/e1",
            }),
          }
        )
      );
      expect(badLinkRes.status).toBe(401);

      // 2. Correct password links, rotates cookie, and redirects to /change-password?next=...
      const goodLinkRes = await completeProfileLinkPost(
        new Request(
          `https://${tenant.slug}.webchambai.vn/api/auth/complete-profile/link`,
          {
            method: "POST",
            headers: {
              host: `${tenant.slug}.webchambai.vn`,
              "x-forwarded-for": "198.51.100.10",
              "content-type": "application/json",
            },
            body: JSON.stringify({
              phone: "0988.111.333",
              password: "123456",
              next: "/student/exams/e1",
            }),
          }
        )
      );
      expect(goodLinkRes.status).toBe(200);
      const linkBody = (await goodLinkRes.json()) as {
        user: { id: string; mustChangePassword: boolean };
        redirectTo: string;
      };
      expect(linkBody.user.id).toBe(importedStudent.id);
      expect(linkBody.user.mustChangePassword).toBe(true);
      expect(linkBody.redirectTo).toBe(
        "/change-password?next=%2Fstudent%2Fexams%2Fe1"
      );

      const rotatedToken = extractCookieValueFromSetCookie(
        goodLinkRes.headers.get("set-cookie"),
        getTenantSessionCookieName(tenant.slug)
      );
      expect(rotatedToken).toBeTruthy();
      const rotatedSession = await validateSessionToken(db, rotatedToken!, {
        expectedTenantId: tenant.id,
      });
      expect(rotatedSession?.user.id).toBe(importedStudent.id);
      expect(
        await db.user.findUnique({ where: { id: orphanGoogle.id } })
      ).toBeNull();

      // 3. Cancel endpoint deletes orphan user and clears cookie
      mockCookies.mockResolvedValue({
        get: (name: string) =>
          name === getTenantSessionCookieName(tenant.slug)
            ? { value: sOrphanCancel.rawToken }
            : undefined,
      });
      const cancelRes = await completeProfileCancelPost(
        new Request(
          `https://${tenant.slug}.webchambai.vn/api/auth/complete-profile/cancel`,
          {
            method: "POST",
            headers: {
              host: `${tenant.slug}.webchambai.vn`,
              "content-type": "application/json",
            },
            body: JSON.stringify({ next: "/student/tuition" }),
          }
        )
      );
      expect(cancelRes.status).toBe(200);
      expect(await cancelRes.json()).toEqual({
        ok: true,
        deletedOrphanUser: true,
        redirectTo: "/login?next=%2Fstudent%2Ftuition",
      });
      expect(
        await db.user.findUnique({ where: { id: orphanCancel.id } })
      ).toBeNull();

      // 4. Rate limit on /complete-profile/link (10 / 300s)
      const orphanRl = await db.user.create({
        data: {
          tenantId: tenant.id,
          googleId: "google-route-rl",
          fullName: "Google RL",
          phone: null,
          role: UserRole.STUDENT,
        },
      });
      createdUserIds.push(orphanRl.id);
      const sOrphanRl = await createSession(db, {
        userId: orphanRl.id,
        tenantId: tenant.id,
        role: UserRole.STUDENT,
      });
      mockCookies.mockResolvedValue({
        get: (name: string) =>
          name === getTenantSessionCookieName(tenant.slug)
            ? { value: sOrphanRl.rawToken }
            : undefined,
      });
      const makeRlReq = () =>
        completeProfileLinkPost(
          new Request(
            `https://${tenant.slug}.webchambai.vn/api/auth/complete-profile/link`,
            {
              method: "POST",
              headers: {
                host: `${tenant.slug}.webchambai.vn`,
                "x-forwarded-for": "198.51.100.77",
                "content-type": "application/json",
              },
              body: JSON.stringify({
                phone: "0988111333",
                password: "wrong",
              }),
            }
          )
        );
      for (let i = 0; i < 10; i++) {
        expect((await makeRlReq()).status).toBe(401);
      }
      const rateBlocked = await makeRlReq();
      expect(rateBlocked.status).toBe(429);

      // 5. Rate limit on POST /api/auth/complete-profile (10 / 300s)
      const orphanCpRl = await db.user.create({
        data: {
          tenantId: tenant.id,
          googleId: "google-route-cp-rl",
          fullName: "Google CP RL",
          phone: null,
          role: UserRole.STUDENT,
        },
      });
      createdUserIds.push(orphanCpRl.id);
      const sOrphanCpRl = await createSession(db, {
        userId: orphanCpRl.id,
        tenantId: tenant.id,
        role: UserRole.STUDENT,
      });
      mockCookies.mockResolvedValue({
        get: (name: string) =>
          name === getTenantSessionCookieName(tenant.slug)
            ? { value: sOrphanCpRl.rawToken }
            : undefined,
      });

      const makeCompleteProfileRlReq = (index: number) =>
        completeProfilePost(
          new Request(
            `https://${tenant.slug}.webchambai.vn/api/auth/complete-profile`,
            {
              method: "POST",
              headers: {
                host: `${tenant.slug}.webchambai.vn`,
                "x-forwarded-for": "198.51.100.88",
                "content-type": "application/json",
              },
              body: JSON.stringify({
                fullName: "Google CP RL",
                phone: `0988000${String(index).padStart(3, "0")}`,
              }),
            }
          )
        );

      // Submit invalid phone or conflict-free payload up to limit 10 (invalid phone triggers 400 after rate limit passes)
      for (let i = 0; i < 10; i++) {
        const res = await completeProfilePost(
          new Request(
            `https://${tenant.slug}.webchambai.vn/api/auth/complete-profile`,
            {
              method: "POST",
              headers: {
                host: `${tenant.slug}.webchambai.vn`,
                "x-forwarded-for": "198.51.100.88",
                "content-type": "application/json",
              },
              body: JSON.stringify({
                fullName: "Google CP RL",
                phone: "123",
              }),
            }
          )
        );
        expect(res.status).toBe(400);
      }

      const cpBlocked = await makeCompleteProfileRlReq(999);
      expect(cpBlocked.status).toBe(429);
      expect(Number(cpBlocked.headers.get("Retry-After"))).toBeGreaterThan(0);
      expect(await cpBlocked.json()).toMatchObject({ code: "RATE_LIMITED" });
    });

    it("preserves sanitized ?next= and ?joinCode= across login, register, and Google OAuth flows", async () => {
      const tenant = await createTenant({
        slug: "next-flow-co-lan",
        name: "Cô Lan Next",
        customDomain: "lopcolan.vn",
        isActive: true,
      });

      // Register with joinCode -> redirects to /student?joinCode=...
      const regRes = await registerPost(
        new Request(`https://${tenant.slug}.webchambai.vn/api/auth/register`, {
          method: "POST",
          headers: {
            host: `${tenant.slug}.webchambai.vn`,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            fullName: "HS Join Code",
            phone: "0912345888",
            password: "Password123",
            joinCode: "toan12a",
          }),
        })
      );
      expect(regRes.status).toBe(201);
      const regJson = (await regRes.json()) as {
        user: { id: string };
        redirectTo: string;
      };
      createdUserIds.push(regJson.user.id);
      expect(regJson.redirectTo).toBe("/student?joinCode=TOAN12A");

      // Login with valid relative next -> returns it; unsafe or cross-role next -> blocked
      const loginOk = await loginPost(
        new Request(`https://${tenant.slug}.webchambai.vn/api/auth/login`, {
          method: "POST",
          headers: {
            host: `${tenant.slug}.webchambai.vn`,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            phone: "0912345888",
            password: "Password123",
            next: "/student/exams/exam-99",
          }),
        })
      );
      expect(loginOk.status).toBe(200);
      expect(((await loginOk.json()) as { redirectTo: string }).redirectTo).toBe(
        "/student/exams/exam-99"
      );

      const loginEvil = await loginPost(
        new Request(`https://${tenant.slug}.webchambai.vn/api/auth/login`, {
          method: "POST",
          headers: {
            host: `${tenant.slug}.webchambai.vn`,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            phone: "0912345888",
            password: "Password123",
            next: "/admin/courses",
          }),
        })
      );
      expect(loginEvil.status).toBe(200);
      expect(
        ((await loginEvil.json()) as { redirectTo: string }).redirectTo
      ).toBe("/student");

      const loginDotBypass = await loginPost(
        new Request(`https://${tenant.slug}.webchambai.vn/api/auth/login`, {
          method: "POST",
          headers: {
            host: `${tenant.slug}.webchambai.vn`,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            phone: "0912345888",
            password: "Password123",
            next: "/.//evil.com",
          }),
        })
      );
      expect(loginDotBypass.status).toBe(200);
      expect(
        ((await loginDotBypass.json()) as { redirectTo: string }).redirectTo
      ).toBe("/student");

      // Google OAuth cross-domain handoff preserves nextPath into /complete-profile?next=...
      const startRes = await googleStartGet(
        new Request(
          "https://lopcolan.vn/api/auth/google?next=%2Fstudent%2Ftuition",
          {
            headers: {
              "x-forwarded-host": "lopcolan.vn",
              "x-forwarded-proto": "https",
            },
          }
        )
      );
      const authUrl = new URL(startRes.headers.get("location")!);
      const signedState = authUrl.searchParams.get("state")!;
      const nonceCookie = extractCookieValueFromSetCookie(
        startRes.headers.get("set-cookie"),
        OAUTH_STATE_COOKIE_NAME
      );

      globalThis.fetch = vi.fn(async (input) => {
        const url = String(input);
        if (url === "https://oauth2.googleapis.com/token") {
          return new Response(JSON.stringify({ access_token: "acc-next" }), {
            status: 200,
          });
        }
        if (url === "https://www.googleapis.com/oauth2/v3/userinfo") {
          return new Response(
            JSON.stringify({ sub: "g-next-handoff", name: "HS Next OAuth" }),
            { status: 200 }
          );
        }
        throw new Error(`Unexpected fetch: ${url}`);
      }) as typeof fetch;

      const cbRes = await googleCallbackGet(
        new Request(
          `https://webchambai.vn/api/auth/google/callback?code=c1&state=${encodeURIComponent(signedState)}`,
          {
            headers: {
              "x-forwarded-host": "webchambai.vn",
              "x-forwarded-proto": "https",
            },
          }
        )
      );
      const handoffUrl = cbRes.headers.get("location")!;
      const handoffRes = await googleHandoffGet(
        new Request(handoffUrl, {
          headers: {
            "x-forwarded-host": "lopcolan.vn",
            "x-forwarded-proto": "https",
            cookie: `${OAUTH_STATE_COOKIE_NAME}=${nonceCookie}`,
          },
        })
      );
      expect(handoffRes.status).toBe(307);
      expect(handoffRes.headers.get("location")).toBe(
        "https://lopcolan.vn/complete-profile?next=%2Fstudent%2Ftuition"
      );

      const sessionToken = extractCookieValueFromSetCookie(
        handoffRes.headers.get("set-cookie"),
        getTenantSessionCookieName(tenant.slug)
      );
      const validated = await validateSessionToken(db, sessionToken!, {
        expectedTenantId: tenant.id,
      });
      if (validated) createdUserIds.push(validated.user.id);
    });
  });
});
