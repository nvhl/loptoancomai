import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";

const { mockHeaders, mockCookies } = vi.hoisted(() => ({
  mockHeaders: vi.fn(),
  mockCookies: vi.fn(),
}));

vi.mock("next/headers", () => ({
  headers: mockHeaders,
  cookies: mockCookies,
}));

import {
  TENANT_COOKIE_NAME,
  extractSubdomainSlug,
  getActiveTenantFromRequest,
  normalizeHostHeader,
  resolveTenantByContext,
  resolveTenantFromRequest,
} from "@/modules/tenant/resolve";
import { GET as tenantEntryGet } from "@/app/t/[slug]/route";

describe("3-tier tenant resolution and /t/[slug] entry route", () => {
  const createdTenantIds: string[] = [];
  const originalBaseDomain = process.env.BASE_DOMAIN;
  const originalNodeEnv = process.env.NODE_ENV;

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
    mockHeaders.mockReset();
    mockCookies.mockReset();
    delete process.env.BASE_DOMAIN;
  });

  afterEach(async () => {
    if (originalBaseDomain === undefined) {
      delete process.env.BASE_DOMAIN;
    } else {
      process.env.BASE_DOMAIN = originalBaseDomain;
    }
    vi.stubEnv("NODE_ENV", originalNodeEnv ?? "test");

    if (createdTenantIds.length > 0) {
      await db.tenant.deleteMany({
        where: { id: { in: createdTenantIds } },
      });
      createdTenantIds.length = 0;
    }
  });

  describe("normalizeHostHeader", () => {
    it("normalizes forwarded lists, case, ports, trailing dots, and IPv6 hosts", () => {
      expect(normalizeHostHeader(null)).toBeNull();
      expect(normalizeHostHeader(undefined)).toBeNull();
      expect(normalizeHostHeader("   ")).toBeNull();
      expect(normalizeHostHeader("LuyenThiCoHuong.VN:3000")).toBe(
        "luyenthicohuong.vn"
      );
      expect(normalizeHostHeader("co-lan.webchambai.vn., 10.0.0.1")).toBe(
        "co-lan.webchambai.vn"
      );
      expect(normalizeHostHeader("  [::1]:3000  ")).toBe("[::1]");
      expect(normalizeHostHeader("::1")).toBe("::1");
      expect(normalizeHostHeader("localhost:3000")).toBe("localhost");
    });
  });

  describe("extractSubdomainSlug", () => {
    it("extracts single-label subdomains from .localhost and .<baseDomain> and ignores www/bare hosts", () => {
      expect(extractSubdomainSlug("co-lan.localhost")).toBe("co-lan");
      expect(extractSubdomainSlug("co-lan.localhost:3000")).toBe("co-lan");
      expect(
        extractSubdomainSlug("co-lan.webchambai.vn", "webchambai.vn")
      ).toBe("co-lan");
      expect(
        extractSubdomainSlug("CO-HUONG.WebChamBai.VN.:8443", "WebChamBai.VN.")
      ).toBe("co-huong");

      expect(extractSubdomainSlug("localhost")).toBeNull();
      expect(extractSubdomainSlug("localhost:3000")).toBeNull();
      expect(extractSubdomainSlug("www.localhost")).toBeNull();
      expect(extractSubdomainSlug("www.webchambai.vn", "webchambai.vn")).toBeNull();
      expect(extractSubdomainSlug("webchambai.vn", "webchambai.vn")).toBeNull();
      expect(
        extractSubdomainSlug("a.b.webchambai.vn", "webchambai.vn")
      ).toBeNull();
      expect(extractSubdomainSlug("a.b.localhost")).toBeNull();
      expect(extractSubdomainSlug("127.0.0.1")).toBeNull();
      expect(
        extractSubdomainSlug("luyenthicohuong.vn", "webchambai.vn")
      ).toBeNull();
    });
  });

  describe("resolveTenantByContext (PGlite)", () => {
    it("prioritizes custom domain over cookieSlug", async () => {
      const coHuong = await createTenant({
        slug: "co-huong",
        name: "Lớp Cô Hương",
        customDomain: "luyenthicohuong.vn",
      });
      await createTenant({
        slug: "co-lan",
        name: "Lớp Cô Lan",
      });

      const result = await resolveTenantByContext(db, {
        host: "LuyenThiCoHuong.VN:3000",
        cookieSlug: "co-lan",
        baseDomain: "webchambai.vn",
      });

      expect(result.source).toBe("custom_domain");
      expect(result.tenant).toEqual({
        id: coHuong.id,
        slug: "co-huong",
        name: "Lớp Cô Hương",
        customDomain: "luyenthicohuong.vn",
        isActive: true,
      });
    });

    it("resolves subdomain on BASE_DOMAIN and .localhost while ignoring www and bare hosts", async () => {
      const coLan = await createTenant({
        slug: "co-lan",
        name: "Lớp Cô Lan",
      });
      await createTenant({
        slug: "www",
        name: "Should Not Match WWW",
      });
      await createTenant({
        slug: "localhost",
        name: "Should Not Match Localhost",
      });

      const byBaseDomain = await resolveTenantByContext(db, {
        host: "co-lan.webchambai.vn",
        baseDomain: "webchambai.vn",
      });
      expect(byBaseDomain.source).toBe("subdomain");
      expect(byBaseDomain.tenant?.id).toBe(coLan.id);

      const byLocalhost = await resolveTenantByContext(db, {
        host: "co-lan.localhost:3000",
      });
      expect(byLocalhost.source).toBe("subdomain");
      expect(byLocalhost.tenant?.id).toBe(coLan.id);

      const wwwWithoutCookie = await resolveTenantByContext(db, {
        host: "www.webchambai.vn",
        baseDomain: "webchambai.vn",
      });
      expect(wwwWithoutCookie).toEqual({ tenant: null, source: "none" });

      const bareLocalhostWithoutCookie = await resolveTenantByContext(db, {
        host: "localhost:3000",
        baseDomain: "webchambai.vn",
      });
      expect(bareLocalhostWithoutCookie).toEqual({
        tenant: null,
        source: "none",
      });
    });

    it("does NOT fall back to cookieSlug when an explicit subdomain does not exist", async () => {
      await createTenant({
        slug: "co-huong",
        name: "Lớp Cô Hương",
      });

      const result = await resolveTenantByContext(db, {
        host: "khong-ton-tai.webchambai.vn",
        cookieSlug: "co-huong",
        baseDomain: "webchambai.vn",
      });

      expect(result).toEqual({ tenant: null, source: "none" });
    });

    it("falls back to cookieSlug when host is an IP or bare/www root domain", async () => {
      const coHuong = await createTenant({
        slug: "co-huong",
        name: "Lớp Cô Hương",
      });

      const fromIp = await resolveTenantByContext(db, {
        host: "127.0.0.1:3000",
        cookieSlug: "  CO-HUONG ",
        baseDomain: "webchambai.vn",
      });
      expect(fromIp.source).toBe("cookie");
      expect(fromIp.tenant?.id).toBe(coHuong.id);

      const fromWww = await resolveTenantByContext(db, {
        host: "www.webchambai.vn",
        cookieSlug: "co-huong",
        baseDomain: "webchambai.vn",
      });
      expect(fromWww.source).toBe("cookie");
      expect(fromWww.tenant?.id).toBe(coHuong.id);
    });

    it("returns inactive tenant with isActive: false so callers distinguish unavailable vs nonexistent", async () => {
      const suspended = await createTenant({
        slug: "co-tam-ngung",
        name: "Lớp Cô Tạm Ngưng",
        customDomain: "tamngung.vn",
        isActive: false,
      });

      const byDomain = await resolveTenantByContext(db, {
        host: "tamngung.vn",
      });
      expect(byDomain.source).toBe("custom_domain");
      expect(byDomain.tenant).toMatchObject({
        id: suspended.id,
        slug: "co-tam-ngung",
        isActive: false,
      });

      const bySubdomain = await resolveTenantByContext(db, {
        host: "co-tam-ngung.localhost:3000",
      });
      expect(bySubdomain.source).toBe("subdomain");
      expect(bySubdomain.tenant?.isActive).toBe(false);

      const byCookie = await resolveTenantByContext(db, {
        host: "localhost:3000",
        cookieSlug: "co-tam-ngung",
      });
      expect(byCookie.source).toBe("cookie");
      expect(byCookie.tenant?.isActive).toBe(false);
    });
  });

  describe("getActiveTenantFromRequest & resolveTenantFromRequest", () => {
    it("reads x-forwarded-host falling back to host, cookie, and process.env.BASE_DOMAIN", async () => {
      const coLan = await createTenant({
        slug: "co-lan",
        name: "Lớp Cô Lan",
      });
      process.env.BASE_DOMAIN = "webchambai.vn";

      mockHeaders.mockResolvedValue(
        new Headers({
          "x-forwarded-host": "co-lan.webchambai.vn",
          host: "127.0.0.1:3000",
        })
      );
      mockCookies.mockResolvedValue({
        get: () => undefined,
      });

      const resolved = await getActiveTenantFromRequest();
      expect(resolved.source).toBe("subdomain");
      expect(resolved.tenant?.id).toBe(coLan.id);

      const fromReq = await resolveTenantFromRequest(
        new Request("http://localhost:3000/login", {
          headers: {
            host: "localhost:3000",
            cookie: `${TENANT_COOKIE_NAME}=co-lan; other=1`,
          },
        })
      );
      expect(fromReq.source).toBe("cookie");
      expect(fromReq.tenant?.id).toBe(coLan.id);
    });
  });

  describe("GET /t/[slug]", () => {
    it("sets wdh_tenant cookie and redirects to safe next path for active tenant", async () => {
      await createTenant({
        slug: "co-huong",
        name: "Lớp Cô Hương",
        isActive: true,
      });

      const req = new Request(
        "http://internal:3000/t/CO-HUONG?next=%2Flogin%3Ffrom%3Dqr",
        {
          headers: {
            "x-forwarded-host": "webchambai.vn",
            "x-forwarded-proto": "https",
          },
        }
      );

      vi.stubEnv("NODE_ENV", "production");
      const res = await tenantEntryGet(req, {
        params: Promise.resolve({ slug: "CO-HUONG" }),
      });

      expect(res.status).toBe(307);
      expect(res.headers.get("location")).toBe(
        "https://webchambai.vn/login?from=qr"
      );

      const setCookie = res.headers.get("set-cookie") ?? "";
      expect(setCookie).toContain(`${TENANT_COOKIE_NAME}=co-huong`);
      expect(setCookie.toLowerCase()).toContain("httponly");
      expect(setCookie.toLowerCase()).toContain("samesite=lax");
      expect(setCookie.toLowerCase()).toContain("path=/");
      expect(setCookie.toLowerCase()).toContain("max-age=2592000");
      expect(setCookie.toLowerCase()).toContain("secure");
    });

    it("prevents open redirects by falling back to '/' for unsafe next values", async () => {
      await createTenant({
        slug: "co-huong",
        name: "Lớp Cô Hương",
        isActive: true,
      });

      const unsafeNexts = [
        "//evil.com",
        "https://evil.com/phish",
        "/\\evil.com",
        "javascript:alert(1)",
      ];

      for (const nextValue of unsafeNexts) {
        const req = new Request(
          `http://localhost:3000/t/co-huong?next=${encodeURIComponent(nextValue)}`
        );
        const res = await tenantEntryGet(req, {
          params: Promise.resolve({ slug: "co-huong" }),
        });

        expect(res.headers.get("location")).toBe("http://localhost:3000/");
      }
    });

    it("clears wdh_tenant cookie and redirects to /login?error=tenant_unavailable when tenant is missing or inactive", async () => {
      await createTenant({
        slug: "co-locked",
        name: "Lớp Cô Locked",
        isActive: false,
      });

      for (const slug of ["khong-ton-tai", "co-locked"]) {
        const req = new Request(`http://localhost:3000/t/${slug}?next=/admin`);
        const res = await tenantEntryGet(req, {
          params: Promise.resolve({ slug }),
        });

        expect(res.status).toBe(307);
        expect(res.headers.get("location")).toBe(
          "http://localhost:3000/login?error=tenant_unavailable"
        );
        const setCookie = res.headers.get("set-cookie") ?? "";
        expect(setCookie).toContain(`${TENANT_COOKIE_NAME}=`);
        expect(setCookie.toLowerCase()).toContain("max-age=0");
      }
    });
  });
});
