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
import LoginPage from "@/app/(auth)/login/page";
import { POST as loginPost } from "@/app/api/auth/login/route";
import { POST as logoutPost } from "@/app/api/auth/logout/route";
import { GET as caddyAskGet } from "@/app/api/internal/caddy-ask/route";
import { GET as tenantsGet } from "@/app/api/super-admin/tenants/route";
import { GET as tenantEntryGet } from "@/app/t/[slug]/route";
import { middleware } from "@/middleware";
import { createTeacherTenant } from "@/modules/super-admin/service";
import {
  isPathAllowedOnSuperAdminZone,
  isSuperAdminSurfaceBlockedOnHost,
  isTenantPathEntryBlockedOnHost,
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

  it("enforces edge middleware 404 rewrites/JSON across all 3 real domain zones while keeping localhost open", () => {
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
      expect(res.headers.get("x-middleware-rewrite")).toBeNull();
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
      expect(res.headers.get("x-middleware-rewrite")).toContain(
        "/__wdh_not_found__"
      );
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
      expect(res.headers.get("x-middleware-rewrite")).toContain(
        "/__wdh_not_found__"
      );
    }
    expect(
      runMw(
        "https://wdh.nvhl.id.vn/api/super-admin/tenants",
        "wdh.nvhl.id.vn"
      ).status
    ).toBe(404);
    expect(
      runMw("https://wdh.nvhl.id.vn/t/co-moi", "wdh.nvhl.id.vn").headers.get(
        "x-middleware-rewrite"
      )
    ).toBeNull();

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
      expect(res.headers.get("x-middleware-rewrite")).toContain(
        "/__wdh_not_found__"
      );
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
      expect(res.headers.get("x-middleware-rewrite")).toBeNull();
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
});
