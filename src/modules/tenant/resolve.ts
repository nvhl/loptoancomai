import type { PrismaClient } from "@prisma/client";
import { cookies, headers } from "next/headers";
import { db } from "@/lib/db";

export const TENANT_COOKIE_NAME = "wdh_tenant";

export type TenantResolutionSource =
  | "custom_domain"
  | "subdomain"
  | "cookie"
  | "none";

export interface ResolvedTenant {
  id: string;
  slug: string;
  name: string;
  customDomain: string | null;
  isActive: boolean;
}

export interface TenantResolutionResult {
  tenant: ResolvedTenant | null;
  source: TenantResolutionSource;
}

const TENANT_SELECT = {
  id: true,
  slug: true,
  name: true,
  customDomain: true,
  isActive: true,
} as const;

function stripTrailingDots(value: string): string {
  return value.replace(/\.+$/, "");
}

function normalizeDomainValue(rawDomain?: string | null): string | undefined {
  if (!rawDomain) {
    return undefined;
  }
  const normalized = stripTrailingDots(rawDomain.trim().toLowerCase());
  return normalized || undefined;
}

/**
 * Normalize an HTTP `Host` / `X-Forwarded-Host` header value:
 * take the first comma-separated entry, lowercase, trim, strip `:port`
 * (preserving bracketed or bare IPv6 literals), and drop trailing dots.
 */
export function normalizeHostHeader(
  rawHost: string | null | undefined
): string | null {
  if (!rawHost) {
    return null;
  }

  const firstEntry = rawHost.split(",")[0]?.trim().toLowerCase() ?? "";
  if (!firstEntry) {
    return null;
  }

  let withoutPort = firstEntry;
  if (firstEntry.startsWith("[")) {
    const bracketedMatch = firstEntry.match(/^(\[[^\]]+\])(?::\d+)?$/);
    if (!bracketedMatch) {
      return null;
    }
    withoutPort = bracketedMatch[1];
  } else {
    const colonCount = firstEntry.match(/:/g)?.length ?? 0;
    if (colonCount === 1) {
      withoutPort = firstEntry.replace(/:\d+$/, "");
    }
  }

  const normalized = stripTrailingDots(withoutPort.trim());
  return normalized || null;
}

function extractSingleLabelPrefix(
  host: string,
  suffixDomain: string
): string | null {
  if (host === suffixDomain) {
    return null;
  }

  const suffix = `.${suffixDomain}`;
  if (!host.endsWith(suffix)) {
    return null;
  }

  const candidate = host.slice(0, -suffix.length);
  if (
    !candidate ||
    candidate === "www" ||
    candidate.includes(".") ||
    /\s/.test(candidate)
  ) {
    return null;
  }

  return candidate;
}

/**
 * Extract a single-label tenant slug from `<slug>.localhost` or `<slug>.<baseDomain>`.
 * Ignores `www`, bare hosts (`localhost`, `<baseDomain>`), multi-label prefixes, and IPs.
 */
export function extractSubdomainSlug(
  host: string | null,
  baseDomain?: string
): string | null {
  const normalizedHost = normalizeHostHeader(host);
  if (!normalizedHost) {
    return null;
  }

  const localhostSlug = extractSingleLabelPrefix(normalizedHost, "localhost");
  if (localhostSlug) {
    return localhostSlug;
  }

  const normalizedBaseDomain = normalizeDomainValue(baseDomain);
  if (normalizedBaseDomain) {
    return extractSingleLabelPrefix(normalizedHost, normalizedBaseDomain);
  }

  return null;
}

/**
 * Resolve tenant using 3-tier precedence:
 * 1. Custom domain match (`Tenant.customDomain`)
 * 2. Subdomain slug (`<slug>.localhost` or `<slug>.<baseDomain>`) — never falls back to cookie if an explicit subdomain was present
 * 3. Cookie slug (`wdh_tenant`)
 *
 * Returns inactive tenants (`isActive: false`) so callers can distinguish
 * unavailable workspaces from nonexistent ones.
 */
export function isNonCustomDomainHost(
  normalizedHost: string | null,
  baseDomain?: string
): boolean {
  if (!normalizedHost) {
    return true;
  }
  if (
    normalizedHost === "localhost" ||
    /^\d{1,3}(?:\.\d{1,3}){3}$/.test(normalizedHost) ||
    normalizedHost.startsWith("[") ||
    normalizedHost.includes(":")
  ) {
    return true;
  }
  const normalizedBase = normalizeDomainValue(baseDomain);
  if (
    normalizedBase &&
    (normalizedHost === normalizedBase ||
      normalizedHost === `www.${normalizedBase}`)
  ) {
    return true;
  }
  return false;
}

export async function resolveTenantByContext(
  database: PrismaClient,
  input: {
    host?: string | null;
    cookieSlug?: string | null;
    baseDomain?: string;
  }
): Promise<TenantResolutionResult> {
  const normalizedHost = normalizeHostHeader(input.host);
  const normalizedCookieSlug = input.cookieSlug?.trim().toLowerCase() ?? "";
  const subdomainSlug = normalizedHost
    ? extractSubdomainSlug(normalizedHost, input.baseDomain)
    : null;
  // Explicit subdomain never falls back to cookieSlug
  const slugToLookup = subdomainSlug ?? (normalizedCookieSlug || null);

  if (isNonCustomDomainHost(normalizedHost, input.baseDomain)) {
    if (!slugToLookup) {
      return { tenant: null, source: "none" };
    }
    const bySlug = await database.tenant.findUnique({
      where: { slug: slugToLookup },
      select: TENANT_SELECT,
    });
    return {
      tenant: bySlug,
      source: bySlug ? (subdomainSlug ? "subdomain" : "cookie") : "none",
    };
  }

  const orClauses: Array<{ customDomain?: string; slug?: string }> = [];
  if (normalizedHost) {
    orClauses.push({ customDomain: normalizedHost });
  }
  if (slugToLookup) {
    orClauses.push({ slug: slugToLookup });
  }
  if (orClauses.length === 0) {
    return { tenant: null, source: "none" };
  }

  const matches = await database.tenant.findMany({
    where: { OR: orClauses },
    select: TENANT_SELECT,
    take: 2,
  });

  const byCustomDomain = normalizedHost
    ? (matches.find((t) => t.customDomain === normalizedHost) ?? null)
    : null;
  if (byCustomDomain) {
    return { tenant: byCustomDomain, source: "custom_domain" };
  }

  if (subdomainSlug) {
    const bySubdomain = matches.find((t) => t.slug === subdomainSlug) ?? null;
    return {
      tenant: bySubdomain,
      source: bySubdomain ? "subdomain" : "none",
    };
  }

  if (normalizedCookieSlug) {
    const byCookie =
      matches.find((t) => t.slug === normalizedCookieSlug) ?? null;
    return {
      tenant: byCookie,
      source: byCookie ? "cookie" : "none",
    };
  }

  return { tenant: null, source: "none" };
}

function readCookieFromHeader(
  cookieHeader: string | null,
  cookieName: string
): string | null {
  if (!cookieHeader) {
    return null;
  }

  const prefix = `${cookieName}=`;
  for (const part of cookieHeader.split(";")) {
    const trimmed = part.trim();
    if (!trimmed.startsWith(prefix)) {
      continue;
    }

    const rawValue = trimmed.slice(prefix.length).trim();
    if (!rawValue) {
      return null;
    }

    try {
      return decodeURIComponent(rawValue);
    } catch {
      return rawValue;
    }
  }

  return null;
}

export async function getActiveTenantFromRequest(): Promise<TenantResolutionResult> {
  const headerStore = await headers();
  const cookieStore = await cookies();
  const host = headerStore.get("x-forwarded-host") ?? headerStore.get("host");
  const cookieSlug = cookieStore.get(TENANT_COOKIE_NAME)?.value ?? null;
  const baseDomain = normalizeDomainValue(process.env.BASE_DOMAIN);

  return resolveTenantByContext(db, { host, cookieSlug, baseDomain });
}

export async function resolveTenantFromRequest(
  request?: Request,
  database: PrismaClient = db
): Promise<TenantResolutionResult> {
  if (!request) {
    return getActiveTenantFromRequest();
  }

  const host =
    request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  const cookieSlug = readCookieFromHeader(
    request.headers.get("cookie"),
    TENANT_COOKIE_NAME
  );
  const baseDomain = normalizeDomainValue(process.env.BASE_DOMAIN);

  return resolveTenantByContext(database, { host, cookieSlug, baseDomain });
}
