import { cookies } from "next/headers";
import { db } from "@/lib/db";
import {
  AuthenticatedSession,
  validateSessionToken,
} from "@/modules/auth/session";
import type { ResolvedTenant } from "@/modules/tenant/resolve";

export const SUPER_SESSION_COOKIE_NAME = "wcb_super_session";
export const OAUTH_STATE_COOKIE_NAME = "wcb_google_state";

export function getTenantSessionCookieName(tenantSlug: string): string {
  return `wcb_session_${tenantSlug.trim().toLowerCase()}`;
}

export function buildSessionCookieOptions(
  expiresAt: Date,
  secure?: boolean
) {
  const isHttpsProd =
    process.env.NODE_ENV === "production" &&
    (process.env.APP_URL ?? "").startsWith("https://");

  return {
    httpOnly: true,
    sameSite: "lax" as const,
    path: "/",
    secure: secure ?? isHttpsProd,
    expires: expiresAt,
  };
}

export async function setTenantSessionCookie(
  tenantSlug: string,
  rawToken: string,
  expiresAt: Date
): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.set(
    getTenantSessionCookieName(tenantSlug),
    rawToken,
    buildSessionCookieOptions(expiresAt)
  );
}

export async function clearTenantSessionCookie(
  tenantSlug: string
): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.set(getTenantSessionCookieName(tenantSlug), "", {
    ...buildSessionCookieOptions(new Date(0)),
    maxAge: 0,
  });
}

export async function getTenantSessionCookieToken(
  tenantSlug: string
): Promise<string | null> {
  const cookieStore = await cookies();
  return (
    cookieStore.get(getTenantSessionCookieName(tenantSlug))?.value ?? null
  );
}

export async function getCurrentTenantSession(
  tenant: ResolvedTenant | null
): Promise<AuthenticatedSession | null> {
  if (!tenant || !tenant.isActive) {
    return null;
  }

  const token = await getTenantSessionCookieToken(tenant.slug);
  if (!token) {
    return null;
  }

  return validateSessionToken(db, token, { expectedTenantId: tenant.id });
}

export async function setSuperSessionCookie(
  rawToken: string,
  expiresAt: Date
): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.set(
    SUPER_SESSION_COOKIE_NAME,
    rawToken,
    buildSessionCookieOptions(expiresAt)
  );
}

export async function clearSuperSessionCookie(): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.set(SUPER_SESSION_COOKIE_NAME, "", {
    ...buildSessionCookieOptions(new Date(0)),
    maxAge: 0,
  });
}

export async function getSuperSessionCookieToken(): Promise<string | null> {
  const cookieStore = await cookies();
  return cookieStore.get(SUPER_SESSION_COOKIE_NAME)?.value ?? null;
}

export async function getCurrentSuperSession(): Promise<AuthenticatedSession | null> {
  const token = await getSuperSessionCookieToken();
  if (!token) {
    return null;
  }

  return validateSessionToken(db, token, { expectedTenantId: null });
}
