import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UserRole } from "@prisma/client";
import { db } from "@/lib/db";
import { SUPER_SESSION_COOKIE_NAME } from "@/modules/auth/cookies";
import { hashPassword } from "@/modules/auth/password";
import { createSession } from "@/modules/auth/session";

(globalThis as { React?: typeof React }).React = React;

const { mockHeaders, mockCookies, mockRedirect, mockNotFound } = vi.hoisted(
  () => ({
    mockHeaders: vi.fn(),
    mockCookies: vi.fn(),
    mockRedirect: vi.fn((url: string): never => {
      throw Object.assign(new Error(`NEXT_REDIRECT:${url}`), { url });
    }),
    mockNotFound: vi.fn((): never => {
      throw new Error("NEXT_NOT_FOUND");
    }),
  })
);

vi.mock("next/headers", () => ({
  headers: mockHeaders,
  cookies: mockCookies,
}));

vi.mock("next/navigation", () => ({
  redirect: mockRedirect,
  notFound: mockNotFound,
  useRouter: () => ({
    push: vi.fn(),
    refresh: vi.fn(),
  }),
}));

import HomePage from "@/app/page";
import LoginPage, {
  generateMetadata as generateLoginMetadata,
} from "@/app/(auth)/login/page";
import ChangePasswordPage from "@/app/(auth)/change-password/page";
import SuperAdminPage from "@/app/(super-admin)/super-admin/page";
import { POST as loginPost } from "@/app/api/auth/login/route";
import { POST as logoutPost } from "@/app/api/auth/logout/route";
import { POST as changePasswordPost } from "@/app/api/auth/change-password/route";
import { POST as completeProfileCancelPost } from "@/app/api/auth/complete-profile/cancel/route";
import { GET as googleCallbackGet } from "@/app/api/auth/google/callback/route";
import { POST as storagePresignPost } from "@/app/api/storage/presign/route";
import { GET as caddyAskGet } from "@/app/api/internal/caddy-ask/route";
import { GET as tenantsGet } from "@/app/api/super-admin/tenants/route";
import { GET as tenantEntryGet } from "@/app/t/[slug]/route";
import { middleware } from "@/middleware";
import {
  OAUTH_STATE_COOKIE_NAME,
  getTenantSessionCookieName,
} from "@/modules/auth/cookies";
import { signOAuthState } from "@/modules/auth/oauth-state";
import { requireSuperAdminPageSession } from "@/modules/super-admin/page-auth";
import { createTeacherTenant } from "@/modules/super-admin/service";
import { requireTenantApiSession } from "@/modules/tenant/api-auth";
import {
  isPathAllowedOnSuperAdminZone,
  isSuperAdminSurfaceBlockedOnHost,
  isTenantPathEntryBlockedOnHost,
  readTrustedHostFromHeaders,
  resolveHostDomainZone,
} from "@/modules/tenant/domain-zone";
import {
  TENANT_COOKIE_NAME,
  resolveTenantByContext,
} from "@/modules/tenant/resolve";

describe("3-zone domain isolation (SUPER_ADMIN_DOMAIN, BASE_DOMAIN, customDomain, localhost)", () => {
  const originalAppUrl = process.env.APP_URL;
  const originalBaseDomain = process.env.BASE_DOMAIN;
  const originalSuperAdminDomain = process.env.SUPER_ADMIN_DOMAIN;
  const originalSessionSecret = process.env.SESSION_SECRET;
  const createdTenantIds: string[] = [];
  const createdUserIds: string[] = [];

  function restoreEnvKey(key: string, value: string | undefined) {
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }

  function mockServerContext(input: {
    host?: string;
    cookies?: Record<string, string | undefined>;
  }) {
    const headerMap = new Headers();
    if (input.host) {
      headerMap.set("host", input.host);
    }
    mockHeaders.mockResolvedValue(headerMap);
    mockCookies.mockResolvedValue({
      get: (name: string) =>
        input.cookies?.[name] !== undefined
          ? { value: input.cookies[name] }
          : undefined,
    });
  }

  beforeEach(() => {
    mockHeaders.mockReset();
    mockCookies.mockReset();
    mockRedirect.mockClear();
    mockNotFound.mockClear();

    process.env.APP_URL = "https://wdh.nvhl.id.vn";
    process.env.BASE_DOMAIN = "wdh.nvhl.id.vn";
    process.env.SUPER_ADMIN_DOMAIN = "wdh-admin.nvhl.id.vn";
    process.env.SESSION_SECRET =
      "test-session-secret-that-is-at-least-32-chars-long";
  });

  afterEach(async () => {
    restoreEnvKey("APP_URL", originalAppUrl);
    restoreEnvKey("BASE_DOMAIN", originalBaseDomain);
    restoreEnvKey("SUPER_ADMIN_DOMAIN", originalSuperAdminDomain);
    restoreEnvKey("SESSION_SECRET", originalSessionSecret);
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

  it("classifies local, super_admin, base, and custom hosts accurately", () => {
    const cfg = {
      baseDomain: "wdh.nvhl.id.vn",
      superAdminDomain: "wdh-admin.nvhl.id.vn",
    };

    expect(resolveHostDomainZone({ host: "localhost:3000", ...cfg }).zone).toBe(
      "local"
    );
    expect(resolveHostDomainZone({ host: "127.0.0.1:3100", ...cfg }).zone).toBe(
      "local"
    );
    expect(
      resolveHostDomainZone({ host: "WDH-ADMIN.NVHL.ID.VN.", ...cfg }).zone
    ).toBe("super_admin");
    expect(resolveHostDomainZone({ host: "wdh.nvhl.id.vn", ...cfg }).zone).toBe(
      "base"
    );
    expect(
      resolveHostDomainZone({ host: "loptoancomai.io.vn", ...cfg }).zone
    ).toBe("custom");

    expect(isPathAllowedOnSuperAdminZone("/")).toBe(true);
    expect(isPathAllowedOnSuperAdminZone("/login")).toBe(true);
    expect(isPathAllowedOnSuperAdminZone("/super-admin")).toBe(true);
    expect(isPathAllowedOnSuperAdminZone("/api/super-admin/tenants")).toBe(true);
    expect(isPathAllowedOnSuperAdminZone("/student")).toBe(false);
    expect(isPathAllowedOnSuperAdminZone("/admin")).toBe(false);
    expect(isPathAllowedOnSuperAdminZone("/t/loptoancomai")).toBe(false);
    expect(isPathAllowedOnSuperAdminZone("/lich-hoc")).toBe(false);
    expect(isPathAllowedOnSuperAdminZone("/register")).toBe(false);
    expect(isPathAllowedOnSuperAdminZone("/trial-exams/ex1")).toBe(false);

    expect(
      isSuperAdminSurfaceBlockedOnHost({
        host: "wdh-admin.nvhl.id.vn",
        ...cfg,
      })
    ).toBe(false);
    expect(
      isSuperAdminSurfaceBlockedOnHost({ host: "127.0.0.1:3000", ...cfg })
    ).toBe(false);
    expect(
      isSuperAdminSurfaceBlockedOnHost({ host: "wdh.nvhl.id.vn", ...cfg })
    ).toBe(true);
    expect(
      isSuperAdminSurfaceBlockedOnHost({ host: "loptoancomai.io.vn", ...cfg })
    ).toBe(true);

    expect(
      isTenantPathEntryBlockedOnHost({
        host: "wdh-admin.nvhl.id.vn",
        ...cfg,
      })
    ).toBe(true);
    expect(
      isTenantPathEntryBlockedOnHost({ host: "loptoancomai.io.vn", ...cfg })
    ).toBe(true);
    expect(
      isTenantPathEntryBlockedOnHost({ host: "wdh.nvhl.id.vn", ...cfg })
    ).toBe(false);
    expect(
      isTenantPathEntryBlockedOnHost({ host: "localhost:3000", ...cfg })
    ).toBe(false);
  });

  it("enforces edge middleware HTTP 404 across all 3 real domain zones while keeping localhost open", async () => {
    function runMw(url: string, host: string) {
      const req = new NextRequest(url, { headers: { host } });
      return middleware(req);
    }

    // 1. SUPER_ADMIN_DOMAIN (wdh-admin.nvhl.id.vn)
    for (const allowedPath of ["/", "/login", "/change-password", "/super-admin"]) {
      const res = runMw(
        `https://wdh-admin.nvhl.id.vn${allowedPath}`,
        "wdh-admin.nvhl.id.vn"
      );
      expect(res.status).toBe(200);
    }

    for (const blockedPage of [
      "/t/loptoancomai",
      "/student",
      "/admin",
      "/lich-hoc",
      "/register",
      "/complete-profile",
      "/trial-exams/exam-1",
    ]) {
      const res = runMw(
        `https://wdh-admin.nvhl.id.vn${blockedPage}`,
        "wdh-admin.nvhl.id.vn"
      );
      expect(res.status).toBe(404);
      expect(res.headers.get("content-type")).toContain("text/html");
      expect(await res.text()).toContain("Không tìm thấy trang");
    }

    for (const blockedApi of [
      "/api/admin/courses",
      "/api/student/attendance",
      "/api/auth/register",
      "/api/auth/google",
      "/api/auth/google/callback",
    ]) {
      const res = runMw(
        `https://wdh-admin.nvhl.id.vn${blockedApi}`,
        "wdh-admin.nvhl.id.vn"
      );
      expect(res.status).toBe(404);
      expect(res.headers.get("content-type")).toContain("application/json");
    }

    // 2. BASE_DOMAIN (wdh.nvhl.id.vn)
    for (const blockedSa of [
      "/super-admin",
      "/login?mode=super-admin",
      "/change-password?mode=super-admin",
    ]) {
      const res = runMw(
        `https://wdh.nvhl.id.vn${blockedSa}`,
        "wdh.nvhl.id.vn"
      );
      expect(res.status).toBe(404);
    }
    expect(
      runMw(
        "https://wdh.nvhl.id.vn/api/super-admin/tenants",
        "wdh.nvhl.id.vn"
      ).status
    ).toBe(404);
    expect(
      runMw("https://wdh.nvhl.id.vn/t/co-moi", "wdh.nvhl.id.vn").status
    ).toBe(200);

    // 3. Tenant customDomain (loptoancomai.io.vn)
    for (const blockedOnCustom of [
      "/t/loptoancomai",
      "/t/loptoancokimnga",
      "/super-admin",
      "/login?mode=super-admin",
    ]) {
      const res = runMw(
        `https://loptoancomai.io.vn${blockedOnCustom}`,
        "loptoancomai.io.vn"
      );
      expect(res.status).toBe(404);
    }

    // 4. Localhost dev/test fallback
    for (const localPath of [
      "/super-admin",
      "/login?mode=super-admin",
      "/t/loptoancomai",
      "/student",
      "/admin",
    ]) {
      const res = runMw(`http://127.0.0.1:3100${localPath}`, "127.0.0.1:3100");
      expect(res.status).toBe(200);
    }
  });

  it("blocks /t/<slug> with 404 on real domains when tenant has customDomain, while allowing new teachers on BASE_DOMAIN and localhost", async () => {
    const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
    const customSlug = `comai-${suffix}`;
    const customHost = `comai-${suffix}.io.vn`;
    const newTeacherSlug = `cogiaomoi-${suffix}`;

    const customTenant = await db.tenant.create({
      data: {
        slug: customSlug,
        name: "Cô Mai Custom",
        customDomain: customHost,
        isActive: true,
      },
    });
    const newTenant = await db.tenant.create({
      data: {
        slug: newTeacherSlug,
        name: "Cô Giáo Mới",
        customDomain: null,
        isActive: true,
      },
    });
    createdTenantIds.push(customTenant.id, newTenant.id);

    // Real BASE_DOMAIN + tenant WITH customDomain -> 404
    const blockedCustomOnBase = await tenantEntryGet(
      new Request(`https://wdh.nvhl.id.vn/t/${customSlug}`, {
        headers: { host: "wdh.nvhl.id.vn" },
      }),
      { params: Promise.resolve({ slug: customSlug }) }
    );
    expect(blockedCustomOnBase.status).toBe(404);

    // Real BASE_DOMAIN + stale wdh_tenant cookie for customDomain tenant -> ignored
    const staleCookieRes = await resolveTenantByContext(db, {
      host: "wdh.nvhl.id.vn",
      cookieSlug: customSlug,
      baseDomain: "wdh.nvhl.id.vn",
    });
    expect(staleCookieRes).toEqual({ tenant: null, source: "none" });

    // Real BASE_DOMAIN + tenant WITHOUT customDomain -> 307 + wdh_tenant cookie
    const allowedNewOnBase = await tenantEntryGet(
      new Request(`https://wdh.nvhl.id.vn/t/${newTeacherSlug}`, {
        headers: { host: "wdh.nvhl.id.vn" },
      }),
      { params: Promise.resolve({ slug: newTeacherSlug }) }
    );
    expect(allowedNewOnBase.status).toBe(307);
    expect(allowedNewOnBase.headers.get("set-cookie")).toContain(
      `${TENANT_COOKIE_NAME}=${newTeacherSlug}`
    );

    // Custom domain + /t/<any> -> 404
    const blockedOnCustomHost = await tenantEntryGet(
      new Request(`https://${customHost}/t/${newTeacherSlug}`, {
        headers: { host: customHost },
      }),
      { params: Promise.resolve({ slug: newTeacherSlug }) }
    );
    expect(blockedOnCustomHost.status).toBe(404);

    // SUPER_ADMIN_DOMAIN + /t/<any> -> 404
    const blockedOnSuperHost = await tenantEntryGet(
      new Request(`https://wdh-admin.nvhl.id.vn/t/${newTeacherSlug}`, {
        headers: { host: "wdh-admin.nvhl.id.vn" },
      }),
      { params: Promise.resolve({ slug: newTeacherSlug }) }
    );
    expect(blockedOnSuperHost.status).toBe(404);

    // Localhost + tenant WITH customDomain -> 307 preserved for E2E/dev
    const allowedOnLocal = await tenantEntryGet(
      new Request(`http://127.0.0.1:3100/t/${customSlug}`, {
        headers: { host: "127.0.0.1:3100" },
      }),
      { params: Promise.resolve({ slug: customSlug }) }
    );
    expect(allowedOnLocal.status).toBe(307);
  });

  it("serves clean Super Admin login on / and /login of SUPER_ADMIN_DOMAIN and blocks Super Admin APIs on other real domains", async () => {
    const sa = await db.user.create({
      data: {
        tenantId: null,
        phone: "0900888777",
        passwordHash: await hashPassword("SuperSecret2026"),
        fullName: "SA Zone Test",
        role: UserRole.SUPER_ADMIN,
        mustChangePassword: false,
      },
    });
    createdUserIds.push(sa.id);

    // Unauthenticated GET / and /login on wdh-admin.nvhl.id.vn render Super Admin Login without back-to-classroom link
    mockServerContext({ host: "wdh-admin.nvhl.id.vn", cookies: {} });
    const homeHtml = renderToStaticMarkup(await HomePage());
    expect(homeHtml).toContain("Đăng nhập Super Admin");
    expect(homeHtml).not.toContain("Quay lại trang đăng nhập lớp học");

    const loginHtml = renderToStaticMarkup(await LoginPage({}));
    expect(loginHtml).toContain("Đăng nhập Super Admin");
    expect(loginHtml).not.toContain("Quay lại trang đăng nhập lớp học");

    // Authenticated GET / on wdh-admin.nvhl.id.vn redirects straight to /super-admin
    const saSession = await createSession(db, {
      userId: sa.id,
      tenantId: null,
      role: UserRole.SUPER_ADMIN,
    });
    mockServerContext({
      host: "wdh-admin.nvhl.id.vn",
      cookies: { [SUPER_SESSION_COOKIE_NAME]: saSession.rawToken },
    });
    await expect(HomePage()).rejects.toThrow("NEXT_REDIRECT:/super-admin");

    // GET /login?mode=super-admin on wdh.nvhl.id.vn -> 404
    mockServerContext({ host: "wdh.nvhl.id.vn", cookies: {} });
    await expect(
      LoginPage({ searchParams: Promise.resolve({ mode: "super-admin" }) })
    ).rejects.toThrow("NEXT_NOT_FOUND");

    // POST /api/auth/login on wdh-admin.nvhl.id.vn works without scope and rejects scope="tenant" with 404
    const okSaLogin = await loginPost(
      new Request("https://wdh-admin.nvhl.id.vn/api/auth/login", {
        method: "POST",
        headers: {
          host: "wdh-admin.nvhl.id.vn",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          phone: "0900888777",
          password: "SuperSecret2026",
        }),
      })
    );
    expect(okSaLogin.status).toBe(200);
    expect(await okSaLogin.json()).toMatchObject({
      redirectTo: "/super-admin",
    });

    const tenantScopeOnSaDomain = await loginPost(
      new Request("https://wdh-admin.nvhl.id.vn/api/auth/login", {
        method: "POST",
        headers: {
          host: "wdh-admin.nvhl.id.vn",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          phone: "0900888777",
          password: "SuperSecret2026",
          scope: "tenant",
        }),
      })
    );
    expect(tenantScopeOnSaDomain.status).toBe(404);

    // POST /api/auth/login with scope="super_admin" on wdh.nvhl.id.vn or custom domain -> 404
    for (const nonSaHost of ["wdh.nvhl.id.vn", "loptoancomai.io.vn"]) {
      const blockedSaLogin = await loginPost(
        new Request(`https://${nonSaHost}/api/auth/login`, {
          method: "POST",
          headers: {
            host: nonSaHost,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            phone: "0900888777",
            password: "SuperSecret2026",
            scope: "super_admin",
          }),
        })
      );
      expect(blockedSaLogin.status).toBe(404);

      mockServerContext({
        host: nonSaHost,
        cookies: { [SUPER_SESSION_COOKIE_NAME]: saSession.rawToken },
      });
      const blockedSaApi = await tenantsGet();
      expect(blockedSaApi.status).toBe(404);
    }

    // POST /api/auth/logout on wdh-admin.nvhl.id.vn returns clean redirectTo: "/login"
    const saLogout = await logoutPost(
      new Request("https://wdh-admin.nvhl.id.vn/api/auth/logout", {
        method: "POST",
        headers: {
          host: "wdh-admin.nvhl.id.vn",
          "content-type": "application/json",
          cookie: `${SUPER_SESSION_COOKIE_NAME}=${saSession.rawToken}`,
        },
        body: JSON.stringify({ scope: "super_admin" }),
      })
    );
    expect(saLogout.status).toBe(200);
    expect(await saLogout.json()).toEqual({ ok: true, redirectTo: "/login" });
  });

  it("rejects SUPER_ADMIN_DOMAIN as tenant customDomain and authorizes SUPER_ADMIN_DOMAIN in caddy-ask", async () => {
    const suffix = `${Date.now().toString(36)}`;
    await expect(
      createTeacherTenant(db, {
        slug: `bad-sa-dom-${suffix}`,
        name: "Bad SA Domain",
        teacherFullName: "Cô Test",
        teacherPhone: "0912345601",
        customDomain: "wdh-admin.nvhl.id.vn",
      })
    ).rejects.toMatchObject({ status: 400, code: "INVALID_CUSTOM_DOMAIN" });

    const caddyRes = await caddyAskGet(
      new Request(
        "http://web:3000/api/internal/caddy-ask?domain=wdh-admin.nvhl.id.vn"
      )
    );
    expect(caddyRes.status).toBe(200);
  });

  it("defends against X-Forwarded-Host spoofing (Cloudflare Tunnel, direct HTTP, comma lists), trailing slashes, and uppercase mode params", async () => {
    // 1. Cloudflare Tunnel request to loptoancomai.io.vn with spoofed X-Forwarded-Host -> MUST stay in custom zone (404 on /super-admin)
    for (const spoofedXfh of [
      "wdh-admin.nvhl.id.vn",
      "wdh-admin.nvhl.id.vn, loptoancomai.io.vn",
      "127.0.0.1:3000",
      "localhost:3000",
    ]) {
      const cfHeaders = new Headers({
        host: "loptoancomai.io.vn",
        "x-forwarded-host": spoofedXfh,
        "cf-ray": "8abcdef012345678-SGN",
        "cf-connecting-ip": "203.113.10.20",
      });
      expect(readTrustedHostFromHeaders(cfHeaders)).toBe("loptoancomai.io.vn");

      const mwRes = middleware(
        new NextRequest("https://loptoancomai.io.vn/super-admin", {
          headers: cfHeaders,
        })
      );
      expect(mwRes.status).toBe(404);
      expect(mwRes.headers.get("x-content-type-options")).toBe("nosniff");
      expect(mwRes.headers.get("x-frame-options")).toBe("SAMEORIGIN");
    }

    // 2. Direct public Host wdh.nvhl.id.vn + spoofed X-Forwarded-Host: 127.0.0.1:3000 -> MUST still 404 on /t/loptoancomai
    const suffix = `${Date.now().toString(36)}xfh`;
    const customTenant = await db.tenant.create({
      data: {
        slug: `comai-${suffix}`,
        name: "Cô Mai XFH",
        customDomain: `comai-${suffix}.io.vn`,
        isActive: true,
      },
    });
    createdTenantIds.push(customTenant.id);

    const spoofedEntryRes = await tenantEntryGet(
      new Request(`https://wdh.nvhl.id.vn/t/${customTenant.slug}`, {
        headers: {
          host: "wdh.nvhl.id.vn",
          "x-forwarded-host": "127.0.0.1:3000",
        },
      }),
      { params: Promise.resolve({ slug: customTenant.slug }) }
    );
    expect(spoofedEntryRes.status).toBe(404);
    expect(spoofedEntryRes.headers.get("x-content-type-options")).toBe(
      "nosniff"
    );

    // 3. Direct public Host wdh-admin.nvhl.id.vn + spoofed X-Forwarded-Host: loptoancomai.io.vn -> 404 on classroom pages & APIs
    for (const blockedPath of ["/student", "/admin", "/t/loptoancomai"]) {
      const mwRes = middleware(
        new NextRequest(`https://wdh-admin.nvhl.id.vn${blockedPath}`, {
          headers: {
            host: "wdh-admin.nvhl.id.vn",
            "x-forwarded-host": "loptoancomai.io.vn",
          },
        })
      );
      expect(mwRes.status).toBe(404);
    }

    const presignOnSa = await storagePresignPost(
      new Request("https://wdh-admin.nvhl.id.vn/api/storage/presign", {
        method: "POST",
        headers: {
          host: "wdh-admin.nvhl.id.vn",
          "x-forwarded-host": "loptoancomai.io.vn",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          purpose: "ESSAY_PHOTO",
          contentType: "image/png",
          contentLength: 512,
        }),
      })
    );
    expect(presignOnSa.status).toBe(404);

    const cancelOnSa = await completeProfileCancelPost(
      new Request(
        "https://wdh-admin.nvhl.id.vn/api/auth/complete-profile/cancel",
        {
          method: "POST",
          headers: {
            host: "wdh-admin.nvhl.id.vn",
            "x-forwarded-host": "loptoancomai.io.vn",
          },
        }
      )
    );
    expect(cancelOnSa.status).toBe(404);

    // 4. Trailing-slash & uppercase ?mode=SUPER-ADMIN blocked on BASE_DOMAIN and customDomain
    for (const trickyUrl of [
      "https://wdh.nvhl.id.vn/login/?mode=SUPER-ADMIN",
      "https://wdh.nvhl.id.vn/change-password/?mode=Super_Admin",
      "https://loptoancomai.io.vn/login?mode=SUPER-ADMIN",
      "https://loptoancomai.io.vn/t/",
    ]) {
      const parsed = new URL(trickyUrl);
      const res = middleware(
        new NextRequest(trickyUrl, { headers: { host: parsed.host } })
      );
      expect(res.status).toBe(404);
    }

    mockServerContext({ host: "loptoancomai.io.vn", cookies: {} });
    await expect(
      LoginPage({ searchParams: Promise.resolve({ mode: "SUPER-ADMIN" }) })
    ).rejects.toThrow("NEXT_NOT_FOUND");
  });

  it("blocks stale wdh_tenant cookie + valid session token for customDomain tenant on wdh.nvhl.id.vn APIs and OAuth callback while allowing new teachers", async () => {
    const suffix = `${Date.now().toString(36)}api`;
    const customTenant = await db.tenant.create({
      data: {
        slug: `comai-${suffix}`,
        name: "Cô Mai API",
        customDomain: `comai-${suffix}.io.vn`,
        isActive: true,
      },
    });
    const newTenant = await db.tenant.create({
      data: {
        slug: `comoi-${suffix}`,
        name: "Cô Mới API",
        customDomain: null,
        isActive: true,
      },
    });
    createdTenantIds.push(customTenant.id, newTenant.id);

    const customStudent = await db.user.create({
      data: {
        tenantId: customTenant.id,
        phone: "0912000111",
        fullName: "HS Custom",
        role: UserRole.STUDENT,
        mustChangePassword: false,
      },
    });
    const newStudent = await db.user.create({
      data: {
        tenantId: newTenant.id,
        phone: "0912000222",
        fullName: "HS New Teacher",
        role: UserRole.STUDENT,
        mustChangePassword: false,
      },
    });
    createdUserIds.push(customStudent.id, newStudent.id);

    const customSess = await createSession(db, {
      userId: customStudent.id,
      tenantId: customTenant.id,
      role: UserRole.STUDENT,
    });
    const newSess = await createSession(db, {
      userId: newStudent.id,
      tenantId: newTenant.id,
      role: UserRole.STUDENT,
    });

    // Stale wdh_tenant + valid session cookie of customDomain tenant sent to wdh.nvhl.id.vn -> rejected (400 TENANT_REQUIRED)
    const blockedCustomApi = await requireTenantApiSession(
      new Request("https://wdh.nvhl.id.vn/api/student/attendance", {
        headers: {
          host: "wdh.nvhl.id.vn",
          cookie: `${TENANT_COOKIE_NAME}=${customTenant.slug}; ${getTenantSessionCookieName(customTenant.slug)}=${customSess.rawToken}`,
        },
      })
    );
    expect("status" in blockedCustomApi).toBe(true);
    if ("status" in blockedCustomApi) {
      expect(blockedCustomApi.status).toBe(400);
      expect(await blockedCustomApi.json()).toMatchObject({
        code: "TENANT_REQUIRED",
      });
    }

    // New teacher without customDomain works cleanly on wdh.nvhl.id.vn
    const allowedNewApi = await requireTenantApiSession(
      new Request("https://wdh.nvhl.id.vn/api/student/attendance", {
        headers: {
          host: "wdh.nvhl.id.vn",
          cookie: `${TENANT_COOKIE_NAME}=${newTenant.slug}; ${getTenantSessionCookieName(newTenant.slug)}=${newSess.rawToken}`,
        },
      })
    );
    expect("tenant" in allowedNewApi).toBe(true);
    if ("tenant" in allowedNewApi) {
      expect(allowedNewApi.tenant.id).toBe(newTenant.id);
    }

    // Same-origin OAuth callback on wdh.nvhl.id.vn rejects customDomain tenant
    process.env.GOOGLE_CLIENT_ID = "gid-test";
    process.env.GOOGLE_CLIENT_SECRET = "gsecret-test";
    try {
      const forgedSameOriginState = signOAuthState(
        {
          nonce: "nonce-custom-on-base",
          tenantId: customTenant.id,
          returnOrigin: "https://wdh.nvhl.id.vn",
        },
        process.env.SESSION_SECRET!
      );
      const cbBlocked = await googleCallbackGet(
        new Request(
          `https://wdh.nvhl.id.vn/api/auth/google/callback?code=c1&state=${encodeURIComponent(forgedSameOriginState)}`,
          {
            headers: {
              host: "wdh.nvhl.id.vn",
              cookie: `${OAUTH_STATE_COOKIE_NAME}=nonce-custom-on-base`,
            },
          }
        )
      );
      expect(cbBlocked.status).toBe(307);
      expect(cbBlocked.headers.get("location")).toBe(
        "https://wdh.nvhl.id.vn/login?error=tenant_unavailable"
      );
    } finally {
      delete process.env.GOOGLE_CLIENT_ID;
      delete process.env.GOOGLE_CLIENT_SECRET;
    }
  });

  it("supports clean forced password-change flow (mustChangePassword=true) and card link rendering on SUPER_ADMIN_DOMAIN", async () => {
    const suffix = `${Date.now().toString(36)}mcp`;
    const customTenant = await db.tenant.create({
      data: {
        slug: `loptoancomai-${suffix}`,
        name: "Lớp Toán Cô Mai",
        customDomain: `loptoancomai-${suffix}.io.vn`,
        isActive: true,
      },
    });
    const newTenant = await db.tenant.create({
      data: {
        slug: `cothuhien-${suffix}`,
        name: "Lớp Cô Thu Hiền",
        customDomain: null,
        isActive: true,
      },
    });
    createdTenantIds.push(customTenant.id, newTenant.id);

    const saPending = await db.user.create({
      data: {
        tenantId: null,
        phone: "0900777666",
        passwordHash: await hashPassword("123456"),
        fullName: "SA Must Change",
        role: UserRole.SUPER_ADMIN,
        mustChangePassword: true,
      },
    });
    createdUserIds.push(saPending.id);

    // 1. Login on wdh-admin.nvhl.id.vn returns clean /change-password (no ?mode=super-admin)
    const loginRes = await loginPost(
      new Request("https://wdh-admin.nvhl.id.vn/api/auth/login", {
        method: "POST",
        headers: {
          host: "wdh-admin.nvhl.id.vn",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          phone: "0900777666",
          password: "123456",
        }),
      })
    );
    expect(loginRes.status).toBe(200);
    expect(await loginRes.json()).toMatchObject({
      redirectTo: "/change-password",
    });

    const pendingSess = await createSession(db, {
      userId: saPending.id,
      tenantId: null,
      role: UserRole.SUPER_ADMIN,
    });

    // 2. Visiting /super-admin while mustChangePassword=true redirects to clean /change-password
    mockServerContext({
      host: "wdh-admin.nvhl.id.vn",
      cookies: { [SUPER_SESSION_COOKIE_NAME]: pendingSess.rawToken },
    });
    await expect(requireSuperAdminPageSession()).rejects.toThrow(
      "NEXT_REDIRECT:/change-password"
    );

    // 3. GET /change-password on wdh-admin.nvhl.id.vn renders Super Admin change-password page cleanly
    const cpHtml = renderToStaticMarkup(await ChangePasswordPage({}));
    expect(cpHtml).toContain("Đổi mật khẩu");
    expect(cpHtml).toContain("Quản trị Nền tảng");

    const loginMeta = await generateLoginMetadata({});
    expect(loginMeta.title).toBe("Đăng nhập Super Admin — Web Dạy Học");

    // 4. POST /api/auth/change-password with Cookie header directly (no next/headers needed) clears mustChangePassword & redirects to /super-admin
    mockCookies.mockReset();
    mockCookies.mockImplementation(() => {
      throw new Error("cookies was called outside a request scope");
    });
    const cpApiRes = await changePasswordPost(
      new Request("https://wdh-admin.nvhl.id.vn/api/auth/change-password", {
        method: "POST",
        headers: {
          host: "wdh-admin.nvhl.id.vn",
          "content-type": "application/json",
          cookie: `${SUPER_SESSION_COOKIE_NAME}=${pendingSess.rawToken}`,
        },
        body: JSON.stringify({
          currentPassword: "123456",
          newPassword: "NewSuperPassword2026",
        }),
      })
    );
    expect(cpApiRes.status).toBe(200);
    expect(mockCookies).not.toHaveBeenCalled();
    expect(await cpApiRes.json()).toEqual({
      ok: true,
      redirectTo: "/super-admin",
    });

    // 5. SuperAdminPage + TenantManager card markup: customDomain shows ONLY https://<customDomain>; new teacher shows https://wdh.nvhl.id.vn/t/<slug> even if APP_URL was misconfigured to wdh-admin
    mockCookies.mockReset();
    process.env.APP_URL = "https://wdh-admin.nvhl.id.vn";
    mockServerContext({
      host: "wdh-admin.nvhl.id.vn",
      cookies: { [SUPER_SESSION_COOKIE_NAME]: pendingSess.rawToken },
    });
    const saPageHtml = renderToStaticMarkup(await SuperAdminPage());
    expect(saPageHtml).toContain(`https://${customTenant.customDomain}`);
    expect(saPageHtml).not.toContain(`/t/${customTenant.slug}`);
    expect(saPageHtml).not.toContain("Subdomain:");
    expect(saPageHtml).toContain(`https://wdh.nvhl.id.vn/t/${newTenant.slug}`);
    expect(saPageHtml).not.toContain(
      `https://wdh-admin.nvhl.id.vn/t/${newTenant.slug}`
    );
  });
});
