import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import {
  OAUTH_STATE_COOKIE_NAME,
  buildSessionCookieOptions,
  getTenantSessionCookieName,
} from "@/modules/auth/cookies";
import { getDefaultHome, resolveAccessRedirect } from "@/modules/auth/guards";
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
  verifyOAuthHandoff,
} from "@/modules/auth/oauth-state";
import {
  AccountDisabledError,
  TenantDisabledError,
  authenticateGoogleProfile,
} from "@/modules/auth/service";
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
  const reqUrl = new URL(request.url);
  const origin = resolveRequestOrigin(request);
  const { appUrl, baseDomain, sessionSecret } = getOAuthRuntimeConfig(request);

  if (!sessionSecret) {
    return buildHandoffErrorRedirect(origin, "google_not_configured");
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
    return buildHandoffErrorRedirect(origin, "google_invalid_state");
  }

  const { tenant } = await resolveTenantFromRequest(request);
  if (
    !tenant ||
    !tenant.isActive ||
    tenant.id !== payload.tenantId ||
    !isAllowedReturnOrigin(origin, tenant, appUrl, baseDomain)
  ) {
    return buildHandoffErrorRedirect(origin, "tenant_unavailable");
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

    const redirectTo =
      resolveAccessRedirect({ user: result.user, pathname: "/login" }) ??
      getDefaultHome(result.user.role);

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
      return buildHandoffErrorRedirect(origin, "tenant_unavailable");
    }
    if (error instanceof AccountDisabledError) {
      return buildHandoffErrorRedirect(origin, "account_disabled");
    }
    console.error("Google OAuth handoff error:", error);
    return buildHandoffErrorRedirect(origin, "google_auth_failed");
  }
}
