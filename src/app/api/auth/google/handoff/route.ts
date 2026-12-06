import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import {
  OAUTH_STATE_COOKIE_NAME,
  buildSessionCookieOptions,
  getTenantSessionCookieName,
} from "@/modules/auth/cookies";
import { resolvePostAuthRedirect } from "@/modules/auth/guards";
import {
  extractRequestMeta,
  getOAuthRuntimeConfig,
  isSecureOrigin,
  readCookieFromHeader,
  resolveRequestOrigin,
} from "@/modules/auth/http";
import {
  constantTimeStringEqual,
  isAllowedReturnOrigin,
  resolveSafeErrorOrigin,
  verifyOAuthHandoff,
} from "@/modules/auth/oauth-state";
import {
  AccountDisabledError,
  TenantDisabledError,
  authenticateGoogleProfile,
} from "@/modules/auth/service";
import {
  readTrustedHostFromHeaders,
  resolveHostDomainZone,
} from "@/modules/tenant/domain-zone";
import { resolveTenantFromRequest } from "@/modules/tenant/resolve";

function buildHandoffErrorRedirect(origin: string, code: string): NextResponse {
  const response = NextResponse.redirect(
    new URL(`/login?error=${encodeURIComponent(code)}`, origin)
  );
  response.cookies.set(OAUTH_STATE_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: isSecureOrigin(origin),
    maxAge: 0,
  });
  return response;
}

export async function GET(request: Request) {
  const rawHost = readTrustedHostFromHeaders(request.headers);
  if (
    resolveHostDomainZone({
      host: rawHost,
      baseDomain: process.env.BASE_DOMAIN,
      superAdminDomain: process.env.SUPER_ADMIN_DOMAIN,
    }).zone === "super_admin"
  ) {
    return NextResponse.json(
      { error: "Không tìm thấy đường dẫn.", code: "NOT_FOUND" },
      { status: 404, headers: { "Cache-Control": "no-store" } }
    );
  }

  const reqUrl = new URL(request.url);
  const origin = resolveRequestOrigin(request);
  const { appUrl, baseDomain, sessionSecret } = getOAuthRuntimeConfig(request);
  const { tenant } = await resolveTenantFromRequest(request);
  const safeErrorOrigin = resolveSafeErrorOrigin(
    origin,
    tenant,
    appUrl,
    baseDomain
  );

  if (!sessionSecret) {
    return buildHandoffErrorRedirect(safeErrorOrigin, "google_not_configured");
  }

  const rawToken = reqUrl.searchParams.get("token");
  const payload = rawToken ? verifyOAuthHandoff(rawToken, sessionSecret) : null;
  const savedNonce = readCookieFromHeader(
    request.headers.get("cookie"),
    OAUTH_STATE_COOKIE_NAME
  );

  if (
    !payload ||
    !savedNonce ||
    !constantTimeStringEqual(payload.nonce, savedNonce)
  ) {
    return buildHandoffErrorRedirect(safeErrorOrigin, "google_invalid_state");
  }

  if (
    !tenant ||
    !tenant.isActive ||
    tenant.id !== payload.tenantId ||
    !isAllowedReturnOrigin(origin, tenant, appUrl, baseDomain)
  ) {
    return buildHandoffErrorRedirect(safeErrorOrigin, "tenant_unavailable");
  }

  try {
    const meta = extractRequestMeta(request);
    const result = await authenticateGoogleProfile(db, {
      tenantId: tenant.id,
      googleId: payload.googleId,
      name: payload.name,
      userAgent: meta.userAgent,
      ipAddress: meta.ipAddress,
    });

    const redirectTo = resolvePostAuthRedirect(result.user, payload.nextPath);

    const isSecure = isSecureOrigin(origin);
    const response = NextResponse.redirect(new URL(redirectTo, origin));
    response.cookies.set(OAUTH_STATE_COOKIE_NAME, "", {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      secure: isSecure,
      maxAge: 0,
    });
    response.cookies.set(
      getTenantSessionCookieName(tenant.slug),
      result.rawToken,
      buildSessionCookieOptions(result.expiresAt, isSecure)
    );

    return response;
  } catch (error) {
    if (error instanceof TenantDisabledError) {
      return buildHandoffErrorRedirect(safeErrorOrigin, "tenant_unavailable");
    }
    if (error instanceof AccountDisabledError) {
      return buildHandoffErrorRedirect(safeErrorOrigin, "account_disabled");
    }
    console.error("Google OAuth handoff error:", error);
    return buildHandoffErrorRedirect(safeErrorOrigin, "google_auth_failed");
  }
}
