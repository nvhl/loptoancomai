import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import {
  SUPER_SESSION_COOKIE_NAME,
  buildSessionCookieOptions,
  getTenantSessionCookieName,
} from "@/modules/auth/cookies";
import {
  isSecureOrigin,
  parseJsonBody,
  readCookieFromHeader,
  resolveRequestOrigin,
} from "@/modules/auth/http";
import { revokeSession } from "@/modules/auth/session";
import { resolveTenantFromRequest } from "@/modules/tenant/resolve";

function clearCookieOnResponse(
  response: NextResponse,
  cookieName: string,
  secure: boolean
) {
  response.cookies.set(cookieName, "", {
    ...buildSessionCookieOptions(new Date(0), secure),
    maxAge: 0,
  });
}

export async function POST(request: Request) {
  const origin = resolveRequestOrigin(request);
  const isSecure = isSecureOrigin(origin);
  const rawBody = await parseJsonBody(request);
  const rawScope =
    rawBody && typeof rawBody === "object" && "scope" in rawBody
      ? (rawBody as { scope?: unknown }).scope
      : undefined;
  const scope =
    rawScope === "super_admin"
      ? "super_admin"
      : rawScope === "tenant"
        ? "tenant"
        : undefined;

  const cookieHeader = request.headers.get("cookie");
  let tenantSlug: string | null = null;

  try {
    if (scope === "super_admin") {
      const superToken = readCookieFromHeader(
        cookieHeader,
        SUPER_SESSION_COOKIE_NAME
      );
      if (superToken) {
        await revokeSession(db, superToken);
      }
      const response = NextResponse.json({ ok: true });
      clearCookieOnResponse(response, SUPER_SESSION_COOKIE_NAME, isSecure);
      return response;
    }

    const { tenant } = await resolveTenantFromRequest(request);
    tenantSlug = tenant?.slug ?? null;

    if (tenant) {
      const cookieName = getTenantSessionCookieName(tenant.slug);
      const token = readCookieFromHeader(cookieHeader, cookieName);
      if (token) {
        await revokeSession(db, token);
      }
      const response = NextResponse.json({ ok: true });
      clearCookieOnResponse(response, cookieName, isSecure);
      return response;
    }

    if (scope === undefined) {
      const superToken = readCookieFromHeader(
        cookieHeader,
        SUPER_SESSION_COOKIE_NAME
      );
      if (superToken) {
        await revokeSession(db, superToken);
      }
      const response = NextResponse.json({ ok: true });
      if (superToken !== null) {
        clearCookieOnResponse(response, SUPER_SESSION_COOKIE_NAME, isSecure);
      }
      return response;
    }

    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Logout error:", error);
    const response = NextResponse.json({ ok: true });
    if (scope === "super_admin") {
      clearCookieOnResponse(response, SUPER_SESSION_COOKIE_NAME, isSecure);
    } else if (tenantSlug) {
      clearCookieOnResponse(
        response,
        getTenantSessionCookieName(tenantSlug),
        isSecure
      );
    } else if (scope === undefined) {
      clearCookieOnResponse(response, SUPER_SESSION_COOKIE_NAME, isSecure);
    }
    return response;
  }
}
