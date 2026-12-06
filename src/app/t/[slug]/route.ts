import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { sanitizeNextPath } from "@/modules/auth/guards";
import {
  buildNotFoundHtmlDocument,
  isLocalOrInternalHost,
  isTenantPathEntryBlockedOnHost,
  normalizeHostHeader,
} from "@/modules/tenant/domain-zone";
import { TENANT_COOKIE_NAME } from "@/modules/tenant/resolve";

const TENANT_COOKIE_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;

function buildHtmlNotFoundResponse(clearCookieSecure?: boolean): NextResponse {
  const response = new NextResponse(buildNotFoundHtmlDocument(), {
    status: 404,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
  if (clearCookieSecure !== undefined) {
    response.cookies.set(TENANT_COOKIE_NAME, "", {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: 0,
      secure: clearCookieSecure,
    });
  }
  return response;
}

function resolveRequestOrigin(request: Request): string {
  const requestUrl = new URL(request.url);
  const forwardedHost = request.headers
    .get("x-forwarded-host")
    ?.split(",")[0]
    ?.trim();
  const hostHeader =
    forwardedHost || request.headers.get("host")?.split(",")[0]?.trim();
  const forwardedProto = request.headers
    .get("x-forwarded-proto")
    ?.split(",")[0]
    ?.trim()
    .toLowerCase();
  const proto =
    forwardedProto === "http" || forwardedProto === "https"
      ? forwardedProto
      : requestUrl.protocol.replace(/:$/, "");

  if (hostHeader) {
    try {
      return new URL(`${proto}://${hostHeader}`).origin;
    } catch {
      return requestUrl.origin;
    }
  }

  return requestUrl.origin;
}

export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string }> }
) {
  const { slug: rawSlug } = await context.params;
  const normalizedSlug = rawSlug.trim().toLowerCase();
  const requestUrl = new URL(request.url);
  const safeNext =
    sanitizeNextPath(requestUrl.searchParams.get("next"), {
      allowAuthPaths: true,
    }) ?? "/";
  const rawHost =
    request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  const normalizedHost = normalizeHostHeader(rawHost);
  const isLocalHost = isLocalOrInternalHost(normalizedHost);
  const origin = resolveRequestOrigin(request);
  const isSecure =
    process.env.NODE_ENV === "production" && origin.startsWith("https://");

  if (
    isTenantPathEntryBlockedOnHost({
      host: rawHost,
      baseDomain: process.env.BASE_DOMAIN,
      superAdminDomain: process.env.SUPER_ADMIN_DOMAIN,
    })
  ) {
    return buildHtmlNotFoundResponse();
  }

  if (!isLocalHost && normalizedHost) {
    const hostCustomTenant = await db.tenant.findFirst({
      where: { customDomain: normalizedHost },
      select: { id: true },
    });
    if (hostCustomTenant) {
      return buildHtmlNotFoundResponse();
    }
  }

  const tenant = normalizedSlug
    ? await db.tenant.findUnique({
        where: { slug: normalizedSlug },
        select: { id: true, slug: true, customDomain: true, isActive: true },
      })
    : null;

  if (!isLocalHost && Boolean(tenant?.customDomain?.trim())) {
    return buildHtmlNotFoundResponse(isSecure);
  }

  if (!tenant || !tenant.isActive) {
    const response = NextResponse.redirect(
      new URL("/login?error=tenant_unavailable", origin)
    );
    response.cookies.set(TENANT_COOKIE_NAME, "", {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: 0,
      secure: isSecure,
    });
    return response;
  }

  const response = NextResponse.redirect(new URL(safeNext, origin));
  response.cookies.set(TENANT_COOKIE_NAME, tenant.slug, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: TENANT_COOKIE_MAX_AGE_SECONDS,
    secure: isSecure,
  });
  return response;
}
