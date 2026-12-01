import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { GET as healthGet } from "@/app/api/health/route";
import { GET as caddyAskGet } from "@/app/api/internal/caddy-ask/route";

describe("Phase 6D API routes (/api/health & /api/internal/caddy-ask)", () => {
  const createdTenantIds: string[] = [];
  const originalBaseDomain = process.env.BASE_DOMAIN;
  const originalCaddySecret = process.env.CADDY_ASK_SECRET;

  beforeEach(() => {
    process.env.BASE_DOMAIN = "webchambai.vn";
    delete process.env.CADDY_ASK_SECRET;
  });

  afterEach(async () => {
    if (originalBaseDomain === undefined) delete process.env.BASE_DOMAIN;
    else process.env.BASE_DOMAIN = originalBaseDomain;

    if (originalCaddySecret === undefined) delete process.env.CADDY_ASK_SECRET;
    else process.env.CADDY_ASK_SECRET = originalCaddySecret;

    if (createdTenantIds.length > 0) {
      await db.tenant.deleteMany({ where: { id: { in: createdTenantIds } } });
      createdTenantIds.length = 0;
    }
  });

  it("GET /api/health returns 200 ok:true when database is reachable", async () => {
    const res = await healthGet();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean };
    expect(body.ok).toBe(true);
  });

  it("GET /api/internal/caddy-ask authorizes base domain, active tenant subdomain & customDomain, and blocks unknown/inactive domains", async () => {
    const suffix = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
    const activeSlug = `comai-${suffix}`;
    const inactiveSlug = `paused-${suffix}`;
    const activeCustom = `loptoan-${suffix}.vn`;
    const inactiveCustom = `paused-${suffix}.vn`;

    const tActive = await db.tenant.create({
      data: {
        slug: activeSlug,
        name: "Active Tenant",
        customDomain: activeCustom,
        isActive: true,
      },
    });
    const tInactive = await db.tenant.create({
      data: {
        slug: inactiveSlug,
        name: "Inactive Tenant",
        customDomain: inactiveCustom,
        isActive: false,
      },
    });
    createdTenantIds.push(tActive.id, tInactive.id);

    // Base domain & www allowed
    expect(
      (
        await caddyAskGet(
          new Request("http://web:3000/api/internal/caddy-ask?domain=webchambai.vn")
        )
      ).status
    ).toBe(200);
    expect(
      (
        await caddyAskGet(
          new Request("http://web:3000/api/internal/caddy-ask?domain=www.webchambai.vn")
        )
      ).status
    ).toBe(200);

    // Active tenant subdomain & customDomain allowed
    expect(
      (
        await caddyAskGet(
          new Request(
            `http://web:3000/api/internal/caddy-ask?domain=${activeSlug}.webchambai.vn`
          )
        )
      ).status
    ).toBe(200);
    expect(
      (
        await caddyAskGet(
          new Request(
            `http://web:3000/api/internal/caddy-ask?domain=${activeCustom}`
          )
        )
      ).status
    ).toBe(200);

    // Inactive tenant subdomain & customDomain rejected (403)
    expect(
      (
        await caddyAskGet(
          new Request(
            `http://web:3000/api/internal/caddy-ask?domain=${inactiveSlug}.webchambai.vn`
          )
        )
      ).status
    ).toBe(403);
    expect(
      (
        await caddyAskGet(
          new Request(
            `http://web:3000/api/internal/caddy-ask?domain=${inactiveCustom}`
          )
        )
      ).status
    ).toBe(403);

    // Arbitrary attacker domain rejected (403)
    expect(
      (
        await caddyAskGet(
          new Request("http://web:3000/api/internal/caddy-ask?domain=evil.example.com")
        )
      ).status
    ).toBe(403);

    // Malformed domain rejected (400)
    expect(
      (
        await caddyAskGet(
          new Request("http://web:3000/api/internal/caddy-ask?domain=not_a_domain")
        )
      ).status
    ).toBe(400);

    // Enforces CADDY_ASK_SECRET when set
    process.env.CADDY_ASK_SECRET = "super-secret-token";
    expect(
      (
        await caddyAskGet(
          new Request("http://web:3000/api/internal/caddy-ask?domain=webchambai.vn")
        )
      ).status
    ).toBe(403);
    expect(
      (
        await caddyAskGet(
          new Request("http://web:3000/api/internal/caddy-ask?domain=webchambai.vn", {
            headers: { "x-caddy-ask-secret": "super-secret-token" },
          })
        )
      ).status
    ).toBe(200);
  });
});
