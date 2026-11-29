import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UserRole } from "@prisma/client";
import { db } from "@/lib/db";
import { hashPassword } from "@/modules/auth/password";
import {
  OAUTH_STATE_COOKIE_NAME,
  SUPER_SESSION_COOKIE_NAME,
  getTenantSessionCookieName,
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
  });
});
