import { randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { getEnv } from "@/lib/env";
import { OAUTH_STATE_COOKIE_NAME } from "@/modules/auth/cookies";

function getBaseUrl(request: Request): string {
  const configured = process.env.APP_URL?.trim();
  if (configured) {
    return configured.replace(/\/+$/, "");
  }
  return new URL(request.url).origin;
}

export async function GET(request: Request) {
  const baseUrl = getBaseUrl(request);

  let clientId: string | undefined;
  let clientSecret: string | undefined;
  let appUrl = baseUrl;

  try {
    const env = getEnv();
    clientId = env.GOOGLE_CLIENT_ID;
    clientSecret = env.GOOGLE_CLIENT_SECRET;
    appUrl = env.APP_URL.replace(/\/+$/, "");
  } catch {
    clientId = process.env.GOOGLE_CLIENT_ID?.trim() || undefined;
    clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim() || undefined;
  }

  if (!clientId || !clientSecret) {
    return NextResponse.redirect(
      new URL("/login?error=google_not_configured", appUrl)
    );
  }

  const state = randomBytes(24).toString("hex");
  const cookieStore = await cookies();
  const isHttpsProd =
    process.env.NODE_ENV === "production" && appUrl.startsWith("https://");

  cookieStore.set(OAUTH_STATE_COOKIE_NAME, state, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: isHttpsProd,
    maxAge: 600,
  });

  const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  authUrl.searchParams.set("client_id", clientId);
  authUrl.searchParams.set("redirect_uri", `${appUrl}/api/auth/google/callback`);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("scope", "openid profile");
  authUrl.searchParams.set("state", state);
  authUrl.searchParams.set("prompt", "select_account");

  return NextResponse.redirect(authUrl);
}
