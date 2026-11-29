import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { TENANT_COOKIE_NAME } from "@/modules/tenant/resolve";

const TENANT_COOKIE_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;

function sanitizeNextPath(rawNext: string | null): string {
  if (!rawNext) {
    return "/";
  }

  if (
    !rawNext.startsWith("/") ||
    rawNext.startsWith("//") ||
    rawNext.includes("\\") ||
    /[\r\n\0]/.test(rawNext)
  ) {
    return "/";
  }

  try {
    const parsed = new URL(rawNext, "http://placeholder.local");
    if (parsed.origin !== "http://placeholder.local") {
      return "/";
    }
    return rawNext;
  } catch {
    return "/";
  }
}

function resolveRequestOrigin(request: Request): string {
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

export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string }> }
) {
  const { slug: rawSlug } = await context.params;
  const normalizedSlug = rawSlug.trim().toLowerCase();
  const requestUrl = new URL(request.url);
  const safeNext = sanitizeNextPath(requestUrl.searchParams.get("next"));
  const origin = resolveRequestOrigin(request);
  const isSecure =
    process.env.NODE_ENV === "production" && origin.startsWith("https://");

  const tenant = normalizedSlug
    ? await db.tenant.findUnique({
        where: { slug: normalizedSlug },
        select: { id: true, slug: true, isActive: true },
      })
    : null;

  if (!tenant || !tenant.isActive) {
    const response = NextResponse.redirect(
      new URL("/login?error=tenant_unavailable", origin)
    );
    response.cookies.set(TENANT_COOKIE_NAME, "", {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: 0,
      secure: isSecure,
    });
    return response;
  }

  const response = NextResponse.redirect(new URL(safeNext, origin));
  response.cookies.set(TENANT_COOKIE_NAME, tenant.slug, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: TENANT_COOKIE_MAX_AGE_SECONDS,
    secure: isSecure,
  });
  return response;
}
