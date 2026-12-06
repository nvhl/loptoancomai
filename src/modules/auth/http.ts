import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { getEnv } from "@/lib/env";
import { InvalidPhoneError } from "@/modules/auth/phone";
import { AuthError } from "@/modules/auth/service";
import { readTrustedHostFromHeaders } from "@/modules/tenant/domain-zone";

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
  const cfIp = request.headers.get("cf-connecting-ip")?.trim();
  const forwardedFor = request.headers.get("x-forwarded-for");
  const realIp = request.headers.get("x-real-ip");
  const ipAddress =
    cfIp ||
    forwardedFor?.split(",")[0]?.trim() ||
    realIp?.trim() ||
    undefined;

  return { userAgent, ipAddress };
}

function parseCfVisitorScheme(rawCfVisitor: string | null): string | null {
  if (!rawCfVisitor) {
    return null;
  }
  try {
    const parsed = JSON.parse(rawCfVisitor) as { scheme?: unknown };
    const scheme =
      typeof parsed?.scheme === "string"
        ? parsed.scheme.trim().toLowerCase()
        : "";
    return scheme === "http" || scheme === "https" ? scheme : null;
  } catch {
    return null;
  }
}

export function resolveRequestOrigin(request: Request): string {
  const requestUrl = new URL(request.url);
  const trustedHost = readTrustedHostFromHeaders(request.headers)
    ?.split(",")[0]
    ?.trim();
  const forwardedProto = request.headers
    .get("x-forwarded-proto")
    ?.split(",")[0]
    ?.trim()
    .toLowerCase();
  const cfScheme = parseCfVisitorScheme(request.headers.get("cf-visitor"));
  const proto =
    forwardedProto === "http" || forwardedProto === "https"
      ? forwardedProto
      : cfScheme ?? requestUrl.protocol.replace(/:$/, "");

  if (trustedHost) {
    try {
      return new URL(`${proto}://${trustedHost}`).origin;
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
