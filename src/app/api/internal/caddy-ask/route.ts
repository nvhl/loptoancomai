import { NextResponse } from "next/server";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

const DOMAIN_REGEX =
  /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/**
 * Internal endpoint polled by Caddy On-Demand TLS (`ask http://web:3000/api/internal/caddy-ask`)
 * before issuing an HTTPS certificate. Returns 200 ONLY for:
 *  - configured `BASE_DOMAIN` or `www.<BASE_DOMAIN>`
 *  - `<active-tenant-slug>.<BASE_DOMAIN>`
 *  - an active `Tenant.customDomain`
 */
export async function GET(request: Request) {
  const expectedSecret = process.env.CADDY_ASK_SECRET?.trim();
  if (expectedSecret) {
    const provided = request.headers.get("x-caddy-ask-secret")?.trim();
    if (provided !== expectedSecret) {
      return new NextResponse("Forbidden", { status: 403 });
    }
  }

  const url = new URL(request.url);
  const rawDomain = url.searchParams.get("domain")?.trim().toLowerCase() ?? "";

  if (!rawDomain || !DOMAIN_REGEX.test(rawDomain)) {
    return new NextResponse("Invalid domain", { status: 400 });
  }

  const superAdminDomain =
    process.env.SUPER_ADMIN_DOMAIN?.trim().toLowerCase().replace(/\.+$/, "") ||
    "";
  if (superAdminDomain && rawDomain === superAdminDomain) {
    return new NextResponse("OK", { status: 200 });
  }

  const baseDomain =
    process.env.BASE_DOMAIN?.trim().toLowerCase().replace(/\.+$/, "") || "";
  if (baseDomain) {
    if (rawDomain === baseDomain || rawDomain === `www.${baseDomain}`) {
      return new NextResponse("OK", { status: 200 });
    }

    const suffix = `.${baseDomain}`;
    if (rawDomain.endsWith(suffix)) {
      const slug = rawDomain.slice(0, -suffix.length);
      if (slug && !slug.includes(".")) {
        const tenant = await db.tenant.findFirst({
          where: { slug, isActive: true },
          select: { id: true },
        });
        if (tenant) {
          return new NextResponse("OK", { status: 200 });
        }
      }
      return new NextResponse("Tenant subdomain not found", { status: 403 });
    }
  }

  const customTenant = await db.tenant.findFirst({
    where: {
      customDomain: rawDomain,
      isActive: true,
    },
    select: { id: true },
  });

  if (customTenant) {
    return new NextResponse("OK", { status: 200 });
  }

  return new NextResponse("Domain not authorized", { status: 403 });
}
