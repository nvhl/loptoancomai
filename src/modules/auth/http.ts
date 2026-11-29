import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { getEnv } from "@/lib/env";
import { InvalidPhoneError } from "@/modules/auth/phone";
import { AuthError } from "@/modules/auth/service";

export interface OAuthRuntimeConfig {
  appUrl: string;
  baseDomain?: string;
  clientId?: string;
  clientSecret?: string;
  sessionSecret?: string;
}

export function extractRequestMeta(request: Request): {
  userAgent?: string;
  ipAddress?: string;
} {
  const userAgent = request.headers.get("user-agent") ?? undefined;
  const forwardedFor = request.headers.get("x-forwarded-for");
  const realIp = request.headers.get("x-real-ip");
  const ipAddress =
    forwardedFor?.split(",")[0]?.trim() || realIp?.trim() || undefined;

  return { userAgent, ipAddress };
}

export function resolveRequestOrigin(request: Request): string {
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

export function isSecureOrigin(origin: string): boolean {
  return (
    process.env.NODE_ENV === "production" && origin.startsWith("https://")
  );
}

export function readCookieFromHeader(
  cookieHeader: string | null,
  cookieName: string
): string | null {
  if (!cookieHeader) {
    return null;
  }

  const prefix = `${cookieName}=`;
  for (const part of cookieHeader.split(";")) {
    const trimmed = part.trim();
    if (!trimmed.startsWith(prefix)) {
      continue;
    }

    const rawValue = trimmed.slice(prefix.length).trim();
    if (!rawValue) {
      return null;
    }

    try {
      return decodeURIComponent(rawValue);
    } catch {
      return rawValue;
    }
  }

  return null;
}

export function getOAuthRuntimeConfig(request: Request): OAuthRuntimeConfig {
  const fallbackAppOrigin = new URL(request.url).origin;

  try {
    const env = getEnv();
    return {
      appUrl: new URL(env.APP_URL).origin,
      baseDomain: env.BASE_DOMAIN,
      clientId: env.GOOGLE_CLIENT_ID,
      clientSecret: env.GOOGLE_CLIENT_SECRET,
      sessionSecret: env.SESSION_SECRET,
    };
  } catch {
    const rawAppUrl = process.env.APP_URL?.trim();
    let appUrl = fallbackAppOrigin;
    if (rawAppUrl) {
      try {
        appUrl = new URL(rawAppUrl).origin;
      } catch {
        appUrl = fallbackAppOrigin;
      }
    }

    const rawBaseDomain = process.env.BASE_DOMAIN?.trim()
      .toLowerCase()
      .replace(/\.+$/, "");

    return {
      appUrl,
      baseDomain: rawBaseDomain || undefined,
      clientId: process.env.GOOGLE_CLIENT_ID?.trim() || undefined,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET?.trim() || undefined,
      sessionSecret: process.env.SESSION_SECRET?.trim() || undefined,
    };
  }
}

export async function parseJsonBody(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

export function authErrorResponse(error: unknown): NextResponse {
  if (error instanceof ZodError) {
    const firstMessage =
      error.issues[0]?.message ?? "Dữ liệu gửi lên không hợp lệ.";
    return NextResponse.json(
      { error: firstMessage, code: "VALIDATION_ERROR" },
      { status: 400 }
    );
  }

  if (error instanceof InvalidPhoneError) {
    return NextResponse.json(
      { error: error.message, code: "INVALID_PHONE" },
      { status: 400 }
    );
  }

  if (error instanceof AuthError) {
    return NextResponse.json(
      { error: error.message, code: error.code },
      { status: error.status }
    );
  }

  console.error("Unexpected auth error:", error);
  return NextResponse.json(
    {
      error: "Đã xảy ra lỗi hệ thống. Vui lòng thử lại.",
      code: "INTERNAL_ERROR",
    },
    { status: 500 }
  );
}
