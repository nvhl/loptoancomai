import { cookies } from "next/headers";
import { db } from "@/lib/db";
import {
  AuthenticatedSession,
  validateSessionToken,
} from "@/modules/auth/session";

export const SESSION_COOKIE_NAME = "wcb_session";
export const OAUTH_STATE_COOKIE_NAME = "wcb_google_state";

export function buildSessionCookieOptions(expiresAt: Date) {
  const isHttpsProd =
    process.env.NODE_ENV === "production" &&
    (process.env.APP_URL ?? "").startsWith("https://");

  return {
    httpOnly: true,
    sameSite: "lax" as const,
    path: "/",
    secure: isHttpsProd,
    expires: expiresAt,
  };
}

export async function setSessionCookie(
  rawToken: string,
  expiresAt: Date
): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.set(
    SESSION_COOKIE_NAME,
    rawToken,
    buildSessionCookieOptions(expiresAt)
  );
}

export async function clearSessionCookie(): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE_NAME, "", {
    ...buildSessionCookieOptions(new Date(0)),
    maxAge: 0,
  });
}

export async function getSessionCookieToken(): Promise<string | null> {
  const cookieStore = await cookies();
  return cookieStore.get(SESSION_COOKIE_NAME)?.value ?? null;
}

export async function getCurrentSession(): Promise<AuthenticatedSession | null> {
  const token = await getSessionCookieToken();
  if (!token) {
    return null;
  }
  return validateSessionToken(db, token);
}
