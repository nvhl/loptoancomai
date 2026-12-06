export const DIRECT_RESPONSE_SECURITY_HEADERS: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "X-Frame-Options": "SAMEORIGIN",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
};

function stripTrailingDots(value: string): string {
  return value.replace(/\.+$/, "");
}

export function normalizeRoutePathname(pathname: string): string {
  if (!pathname || pathname === "/") {
    return "/";
  }
  return pathname.replace(/\/+$/, "") || "/";
}

export function isSuperAdminModeParam(mode?: string | null): boolean {
  const normalized = mode?.trim().toLowerCase() ?? "";
  return normalized === "super-admin" || normalized === "super_admin";
}

export function normalizeDomainOption(
  rawDomain?: string | null
): string | undefined {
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

/**
 * Returns true when the host is missing, localhost/*.localhost, an IPv4/IPv6 literal,
 * or a single-label internal hostname (e.g. Docker `web` / `internal`).
 */
export function isLocalOrInternalHost(
  normalizedHost: string | null | undefined
): boolean {
  if (!normalizedHost) {
    return true;
  }
  if (
    normalizedHost === "localhost" ||
    normalizedHost.endsWith(".localhost") ||
    /^\d{1,3}(?:\.\d{1,3}){3}$/.test(normalizedHost) ||
    normalizedHost.startsWith("[") ||
    normalizedHost.includes(":") ||
    !normalizedHost.includes(".")
  ) {
    return true;
  }
  return false;
}

/**
 * Extract the authoritative request host while defending against client-spoofed
 * `X-Forwarded-Host` headers behind Cloudflare Tunnel (`cloudflared`) or direct HTTP:
 * 1. When Cloudflare proxy headers (`CF-Ray` / `CF-Connecting-IP`) are present,
 *    Cloudflare places the verified public hostname in `Host` and passes client
 *    `X-Forwarded-Host` untouched — always trust `Host`.
 * 2. When `Host` itself is already a non-local external domain (e.g. Caddy `{host}`
 *    or `cloudflared` default ingress), trust `Host` directly so a spoofed
 *    `X-Forwarded-Host` (`127.0.0.1` or another zone's domain) cannot cross zones.
 * 3. Fall back to `X-Forwarded-Host` only when `Host` is missing or local/internal
 *    (e.g. upstream reverse proxy targeting `http://127.0.0.1:3000` or `http://web:3000`).
 */
export function readTrustedHostFromHeaders(
  headers: Pick<Headers, "get">
): string | null {
  const directHost = headers.get("host");
  const forwardedHost = headers.get("x-forwarded-host");
  const isCloudflareProxy = Boolean(
    headers.get("cf-ray")?.trim() || headers.get("cf-connecting-ip")?.trim()
  );

  if (isCloudflareProxy && directHost?.trim()) {
    return directHost;
  }

  const normalizedDirect = normalizeHostHeader(directHost);
  if (normalizedDirect && !isLocalOrInternalHost(normalizedDirect)) {
    return directHost;
  }

  return forwardedHost ?? directHost;
}

export type HostDomainZone = "local" | "super_admin" | "base" | "custom";

export interface ResolvedHostDomainZone {
  zone: HostDomainZone;
  normalizedHost: string | null;
  baseDomain: string | undefined;
  superAdminDomain: string | undefined;
  isDedicatedSuperAdminConfigured: boolean;
}

export function resolveHostDomainZone(input: {
  host?: string | null;
  baseDomain?: string | null;
  superAdminDomain?: string | null;
}): ResolvedHostDomainZone {
  const normalizedHost = normalizeHostHeader(input.host);
  const baseDomain = normalizeDomainOption(input.baseDomain);
  const superAdminDomain = normalizeDomainOption(input.superAdminDomain);
  const isDedicatedSuperAdminConfigured = Boolean(superAdminDomain);

  if (isLocalOrInternalHost(normalizedHost)) {
    return {
      zone: "local",
      normalizedHost,
      baseDomain,
      superAdminDomain,
      isDedicatedSuperAdminConfigured,
    };
  }

  if (superAdminDomain && normalizedHost === superAdminDomain) {
    return {
      zone: "super_admin",
      normalizedHost,
      baseDomain,
      superAdminDomain,
      isDedicatedSuperAdminConfigured: true,
    };
  }

  if (
    baseDomain &&
    (normalizedHost === baseDomain || normalizedHost === `www.${baseDomain}`)
  ) {
    return {
      zone: "base",
      normalizedHost,
      baseDomain,
      superAdminDomain,
      isDedicatedSuperAdminConfigured,
    };
  }

  return {
    zone: "custom",
    normalizedHost,
    baseDomain,
    superAdminDomain,
    isDedicatedSuperAdminConfigured,
  };
}

function matchesPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

/**
 * Strict allowlist of paths permitted on `SUPER_ADMIN_DOMAIN` (e.g. `wdh-admin.nvhl.id.vn`).
 * Every classroom/student/teacher/public-trial/OAuth path returns 404.
 */
export function isPathAllowedOnSuperAdminZone(pathname: string): boolean {
  if (pathname.startsWith("/_next/")) {
    return true;
  }
  const cleanPath = normalizeRoutePathname(pathname);
  if (
    cleanPath === "/" ||
    cleanPath === "/login" ||
    cleanPath === "/change-password" ||
    matchesPrefix(cleanPath, "/super-admin") ||
    matchesPrefix(cleanPath, "/api/super-admin") ||
    cleanPath === "/api/auth/login" ||
    cleanPath === "/api/auth/logout" ||
    cleanPath === "/api/auth/change-password" ||
    cleanPath === "/api/health" ||
    cleanPath === "/icon" ||
    cleanPath === "/favicon.ico"
  ) {
    return true;
  }

  return false;
}

/**
 * Returns true when Super Admin pages (`/super-admin`, `?mode=super-admin`) and
 * Super Admin APIs (`/api/super-admin/*`, `scope: "super_admin"`) MUST return 404:
 * - Never blocked on `local` (`localhost` / `127.0.0.1`) or on `super_admin` (`SUPER_ADMIN_DOMAIN`).
 * - Blocked on ALL other hosts (`BASE_DOMAIN` and custom domains) once `SUPER_ADMIN_DOMAIN` is configured.
 * - Preserves legacy single-domain behavior when `SUPER_ADMIN_DOMAIN` is not configured.
 */
export function isSuperAdminSurfaceBlockedOnHost(input: {
  host?: string | null;
  baseDomain?: string | null;
  superAdminDomain?: string | null;
}): boolean {
  const resolved = resolveHostDomainZone(input);
  if (resolved.zone === "local" || resolved.zone === "super_admin") {
    return false;
  }
  return resolved.isDedicatedSuperAdminConfigured;
}

/**
 * Returns true when `/t/[slug]` MUST return 404 based on the host header alone:
 * - Blocked on `SUPER_ADMIN_DOMAIN`.
 * - Blocked on custom domains (`zone === "custom"` when `BASE_DOMAIN` is configured).
 */
export function isTenantPathEntryBlockedOnHost(input: {
  host?: string | null;
  baseDomain?: string | null;
  superAdminDomain?: string | null;
}): boolean {
  const resolved = resolveHostDomainZone(input);
  if (resolved.zone === "local" || resolved.zone === "base") {
    return false;
  }
  if (resolved.zone === "super_admin") {
    return true;
  }
  return Boolean(resolved.baseDomain);
}

export function buildNotFoundHtmlDocument(): string {
  return `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>404 — Không tìm thấy trang</title>
  <style>
    body { margin: 0; font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #EEF2F7; color: #0F172A; display: flex; min-height: 100vh; align-items: center; justify-content: center; padding: 24px; box-sizing: border-box; }
    main { max-width: 440px; width: 100%; background: #FFFFFF; border: 1px solid #D5DDE8; border-radius: 16px; padding: 32px 28px; text-align: center; box-shadow: 0 1px 2px rgba(15, 23, 42, 0.05); }
    .code { display: inline-block; font-size: 12px; font-weight: 700; color: #1D4ED8; background: #EFF6FF; border: 1px solid #BFDBFE; border-radius: 999px; padding: 4px 12px; }
    h1 { margin: 14px 0 8px; font-size: 22px; font-weight: 700; letter-spacing: -0.02em; color: #0F172A; }
    p { margin: 0 0 22px; font-size: 14px; line-height: 1.6; color: #475569; }
    a { display: inline-flex; min-height: 44px; align-items: center; justify-content: center; padding: 0 20px; border-radius: 12px; background: #1D4ED8; color: #FFFFFF; font-size: 14px; font-weight: 600; text-decoration: none; }
    a:hover { background: #1E40AF; }
  </style>
</head>
<body>
  <main>
    <span class="code">Lỗi 404</span>
    <h1>Không tìm thấy trang</h1>
    <p>Đường dẫn bạn truy cập không tồn tại hoặc không thuộc tên miền hiện tại.</p>
    <a href="/">Về trang chủ</a>
  </main>
</body>
</html>`;
}
