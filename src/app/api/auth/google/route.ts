import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { OAUTH_STATE_COOKIE_NAME } from "@/modules/auth/cookies";
import { sanitizeNextPath } from "@/modules/auth/guards";
import {
  getOAuthRuntimeConfig,
  isSecureOrigin,
  resolveRequestOrigin,
} from "@/modules/auth/http";
import {
  OAUTH_STATE_TTL_SECONDS,
  isAllowedReturnOrigin,
  resolveSafeErrorOrigin,
  signOAuthState,
} from "@/modules/auth/oauth-state";
import {
  readTrustedHostFromHeaders,
  resolveHostDomainZone,
} from "@/modules/tenant/domain-zone";
import { resolveTenantFromRequest } from "@/modules/tenant/resolve";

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

  const returnOrigin = resolveRequestOrigin(request);
  const { appUrl, baseDomain, clientId, clientSecret, sessionSecret } =
    getOAuthRuntimeConfig(request);

  const { tenant } = await resolveTenantFromRequest(request);
  const safeErrorOrigin = resolveSafeErrorOrigin(
    returnOrigin,
    tenant,
    appUrl,
    baseDomain
  );

  if (!tenant || !tenant.isActive) {
    return NextResponse.redirect(
      new URL("/login?error=tenant_unavailable", safeErrorOrigin)
    );
  }

  if (!clientId || !clientSecret || !sessionSecret) {
    return NextResponse.redirect(
      new URL("/login?error=google_not_configured", safeErrorOrigin)
    );
  }

  if (!isAllowedReturnOrigin(returnOrigin, tenant, appUrl, baseDomain)) {
    return NextResponse.redirect(
      new URL("/login?error=tenant_unavailable", safeErrorOrigin)
    );
  }

  const reqUrl = new URL(request.url);
  const nextPath = sanitizeNextPath(reqUrl.searchParams.get("next"));
  const nonce = randomBytes(24).toString("hex");
  const signedState = signOAuthState(
    {
      nonce,
      tenantId: tenant.id,
      returnOrigin,
      ...(nextPath ? { nextPath } : {}),
    },
    sessionSecret
  );

  const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  authUrl.searchParams.set("client_id", clientId);
  authUrl.searchParams.set("redirect_uri", `${appUrl}/api/auth/google/callback`);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("scope", "openid profile");
  authUrl.searchParams.set("state", signedState);
  authUrl.searchParams.set("prompt", "select_account");

  const response = NextResponse.redirect(authUrl);
  response.cookies.set(OAUTH_STATE_COOKIE_NAME, nonce, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: isSecureOrigin(returnOrigin),
    maxAge: OAUTH_STATE_TTL_SECONDS,
  });

  return response;
}
