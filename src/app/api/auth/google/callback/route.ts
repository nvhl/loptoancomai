import { UserRole } from "@prisma/client";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getEnv } from "@/lib/env";
import {
  OAUTH_STATE_COOKIE_NAME,
  setSessionCookie,
} from "@/modules/auth/cookies";
import { resolveAccessRedirect } from "@/modules/auth/guards";
import { extractRequestMeta } from "@/modules/auth/http";
import {
  AccountDisabledError,
  authenticateGoogleProfile,
} from "@/modules/auth/service";

function getBaseUrl(request: Request): string {
  const configured = process.env.APP_URL?.trim();
  if (configured) {
    return configured.replace(/\/+$/, "");
  }
  return new URL(request.url).origin;
}

export async function GET(request: Request) {
  const reqUrl = new URL(request.url);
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

  const cookieStore = await cookies();
  const savedState = cookieStore.get(OAUTH_STATE_COOKIE_NAME)?.value;
  cookieStore.delete(OAUTH_STATE_COOKIE_NAME);

  const loginErrorRedirect = (code: string) =>
    NextResponse.redirect(new URL(`/login?error=${encodeURIComponent(code)}`, appUrl));

  if (!clientId || !clientSecret) {
    return loginErrorRedirect("google_not_configured");
  }

  const oauthError = reqUrl.searchParams.get("error");
  if (oauthError) {
    return loginErrorRedirect("google_denied");
  }

  const code = reqUrl.searchParams.get("code");
  const state = reqUrl.searchParams.get("state");

  if (!code || !state || !savedState || state !== savedState) {
    return loginErrorRedirect("google_invalid_state");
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
      return loginErrorRedirect("google_token_failed");
    }

    const tokenJson = (await tokenRes.json()) as { access_token?: string };
    if (!tokenJson.access_token) {
      return loginErrorRedirect("google_token_failed");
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
      return loginErrorRedirect("google_userinfo_failed");
    }

    const userInfo = (await userInfoRes.json()) as {
      sub?: string;
      name?: string;
    };

    if (!userInfo.sub) {
      return loginErrorRedirect("google_userinfo_failed");
    }

    const meta = extractRequestMeta(request);
    const result = await authenticateGoogleProfile(db, {
      googleId: userInfo.sub,
      name: userInfo.name ?? "",
      userAgent: meta.userAgent,
      ipAddress: meta.ipAddress,
    });

    await setSessionCookie(result.rawToken, result.expiresAt);

    const defaultTarget =
      result.user.role === UserRole.TEACHER ? "/admin" : "/student";
    const redirectTo =
      resolveAccessRedirect({ user: result.user, pathname: "/login" }) ??
      defaultTarget;

    return NextResponse.redirect(new URL(redirectTo, appUrl));
  } catch (error) {
    if (error instanceof AccountDisabledError) {
      return loginErrorRedirect("account_disabled");
    }
    console.error("Google OAuth callback error:", error);
    return loginErrorRedirect("google_auth_failed");
  }
}
