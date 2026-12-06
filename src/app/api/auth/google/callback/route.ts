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
} from "@/modules/auth/http";
import {
  constantTimeStringEqual,
  isAllowedReturnOrigin,
  signOAuthHandoff,
  verifyOAuthState,
} from "@/modules/auth/oauth-state";
import {
  AccountDisabledError,
  TenantDisabledError,
  authenticateGoogleProfile,
} from "@/modules/auth/service";
import {
  isLocalOrInternalHost,
  normalizeHostHeader,
  readTrustedHostFromHeaders,
  resolveHostDomainZone,
} from "@/modules/tenant/domain-zone";
import { TENANT_COOKIE_NAME } from "@/modules/tenant/resolve";

function buildErrorRedirect(
  targetOrigin: string,
  code: string,
  clearStateCookie: boolean
): NextResponse {
  const response = NextResponse.redirect(
    new URL(`/login?error=${encodeURIComponent(code)}`, targetOrigin)
  );
  if (clearStateCookie) {
    response.cookies.set(OAUTH_STATE_COOKIE_NAME, "", {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      secure: isSecureOrigin(targetOrigin),
      maxAge: 0,
    });
  }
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
  const { appUrl, baseDomain, clientId, clientSecret, sessionSecret } =
    getOAuthRuntimeConfig(request);

  if (!clientId || !clientSecret || !sessionSecret) {
    return buildErrorRedirect(appUrl, "google_not_configured", true);
  }

  const rawState = reqUrl.searchParams.get("state");
  const statePayload = rawState ? verifyOAuthState(rawState, sessionSecret) : null;
  if (!statePayload) {
    return buildErrorRedirect(appUrl, "google_invalid_state", true);
  }

  const tenant = await db.tenant.findUnique({
    where: { id: statePayload.tenantId },
    select: {
      id: true,
      slug: true,
      name: true,
      customDomain: true,
      isActive: true,
    },
  });

  if (
    !tenant ||
    !isAllowedReturnOrigin(statePayload.returnOrigin, tenant, appUrl, baseDomain)
  ) {
    return buildErrorRedirect(appUrl, "tenant_unavailable", true);
  }

  const returnOrigin = statePayload.returnOrigin;
  const isSameOrigin =
    new URL(returnOrigin).origin === new URL(appUrl).origin;
  const normalizedReturnHost = normalizeHostHeader(new URL(returnOrigin).host);
  const normalizedTenantCustomDomain = normalizeHostHeader(tenant.customDomain);

  if (
    isSameOrigin &&
    !isLocalOrInternalHost(normalizedReturnHost) &&
    Boolean(normalizedTenantCustomDomain) &&
    normalizedTenantCustomDomain !== normalizedReturnHost
  ) {
    return buildErrorRedirect(appUrl, "tenant_unavailable", true);
  }

  if (!tenant.isActive) {
    return buildErrorRedirect(returnOrigin, "tenant_unavailable", isSameOrigin);
  }

  const oauthError = reqUrl.searchParams.get("error");
  if (oauthError) {
    return buildErrorRedirect(returnOrigin, "google_denied", isSameOrigin);
  }

  const code = reqUrl.searchParams.get("code");
  if (!code) {
    return buildErrorRedirect(returnOrigin, "google_invalid_state", isSameOrigin);
  }

  if (isSameOrigin) {
    const savedNonce = readCookieFromHeader(
      request.headers.get("cookie"),
      OAUTH_STATE_COOKIE_NAME
    );
    if (!savedNonce || !constantTimeStringEqual(savedNonce, statePayload.nonce)) {
      return buildErrorRedirect(returnOrigin, "google_invalid_state", true);
    }
  }

  try {
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: `${appUrl}/api/auth/google/callback`,
        grant_type: "authorization_code",
      }),
    });

    if (!tokenRes.ok) {
      return buildErrorRedirect(returnOrigin, "google_token_failed", isSameOrigin);
    }

    const tokenJson = (await tokenRes.json()) as { access_token?: string };
    if (!tokenJson.access_token) {
      return buildErrorRedirect(returnOrigin, "google_token_failed", isSameOrigin);
    }

    const userInfoRes = await fetch(
      "https://www.googleapis.com/oauth2/v3/userinfo",
      {
        headers: {
          Authorization: `Bearer ${tokenJson.access_token}`,
        },
      }
    );

    if (!userInfoRes.ok) {
      return buildErrorRedirect(
        returnOrigin,
        "google_userinfo_failed",
        isSameOrigin
      );
    }

    const userInfo = (await userInfoRes.json()) as {
      sub?: string;
      name?: string;
    };

    if (!userInfo.sub) {
      return buildErrorRedirect(
        returnOrigin,
        "google_userinfo_failed",
        isSameOrigin
      );
    }

    if (!isSameOrigin) {
      const handoffToken = signOAuthHandoff(
        {
          nonce: statePayload.nonce,
          tenantId: tenant.id,
          googleId: userInfo.sub,
          name: userInfo.name ?? "",
          ...(statePayload.nextPath ? { nextPath: statePayload.nextPath } : {}),
        },
        sessionSecret
      );
      const handoffUrl = new URL("/api/auth/google/handoff", returnOrigin);
      handoffUrl.searchParams.set("token", handoffToken);
      return NextResponse.redirect(handoffUrl);
    }

    const meta = extractRequestMeta(request);
    const result = await authenticateGoogleProfile(db, {
      tenantId: tenant.id,
      googleId: userInfo.sub,
      name: userInfo.name ?? "",
      userAgent: meta.userAgent,
      ipAddress: meta.ipAddress,
    });

    const redirectTo = resolvePostAuthRedirect(
      result.user,
      statePayload.nextPath
    );

    const isReturnSecure = isSecureOrigin(returnOrigin);
    const response = NextResponse.redirect(new URL(redirectTo, returnOrigin));
    response.cookies.set(OAUTH_STATE_COOKIE_NAME, "", {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      secure: isReturnSecure,
      maxAge: 0,
    });
    if (!normalizedTenantCustomDomain) {
      response.cookies.set(TENANT_COOKIE_NAME, tenant.slug, {
        httpOnly: true,
        sameSite: "lax",
        path: "/",
        secure: isReturnSecure,
        maxAge: 30 * 24 * 60 * 60,
      });
    }
    response.cookies.set(
      getTenantSessionCookieName(tenant.slug),
      result.rawToken,
      buildSessionCookieOptions(result.expiresAt, isReturnSecure)
    );

    return response;
  } catch (error) {
    if (error instanceof TenantDisabledError) {
      return buildErrorRedirect(returnOrigin, "tenant_unavailable", isSameOrigin);
    }
    if (error instanceof AccountDisabledError) {
      return buildErrorRedirect(returnOrigin, "account_disabled", isSameOrigin);
    }
    console.error("Google OAuth callback error:", error);
    return buildErrorRedirect(returnOrigin, "google_auth_failed", isSameOrigin);
  }
}
