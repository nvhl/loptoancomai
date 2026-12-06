import { NextResponse, type NextRequest } from "next/server";
import {
  buildNotFoundHtmlDocument,
  isPathAllowedOnSuperAdminZone,
  isSuperAdminSurfaceBlockedOnHost,
  isTenantPathEntryBlockedOnHost,
  resolveHostDomainZone,
} from "@/modules/tenant/domain-zone";

function respondNotFound(request: NextRequest): NextResponse {
  const { pathname } = request.nextUrl;
  if (pathname === "/api" || pathname.startsWith("/api/")) {
    return NextResponse.json(
      { error: "Không tìm thấy đường dẫn.", code: "NOT_FOUND" },
      { status: 404, headers: { "Cache-Control": "no-store" } }
    );
  }
  return new NextResponse(
    request.method === "HEAD" ? null : buildNotFoundHtmlDocument(),
    {
      status: 404,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
      },
    }
  );
}

export function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const rawHost =
    request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  const baseDomain = process.env.BASE_DOMAIN;
  const superAdminDomain = process.env.SUPER_ADMIN_DOMAIN;

  const domainZone = resolveHostDomainZone({
    host: rawHost,
    baseDomain,
    superAdminDomain,
  });

  if (domainZone.zone === "super_admin") {
    if (!isPathAllowedOnSuperAdminZone(pathname)) {
      return respondNotFound(request);
    }
  } else {
    const modeParam =
      request.nextUrl.searchParams.get("mode")?.trim().toLowerCase() ?? "";
    const isSuperAdminQueryMode =
      modeParam === "super-admin" || modeParam === "super_admin";
    const isSuperAdminPath =
      pathname === "/super-admin" ||
      pathname.startsWith("/super-admin/") ||
      pathname === "/api/super-admin" ||
      pathname.startsWith("/api/super-admin/") ||
      ((pathname === "/login" || pathname === "/change-password") &&
        isSuperAdminQueryMode);

    if (
      isSuperAdminPath &&
      isSuperAdminSurfaceBlockedOnHost({
        host: rawHost,
        baseDomain,
        superAdminDomain,
      })
    ) {
      return respondNotFound(request);
    }

    const isTenantPathEntry = pathname === "/t" || pathname.startsWith("/t/");
    if (
      isTenantPathEntry &&
      isTenantPathEntryBlockedOnHost({
        host: rawHost,
        baseDomain,
        superAdminDomain,
      })
    ) {
      return respondNotFound(request);
    }
  }

  if (
    pathname === "/student" ||
    pathname.startsWith("/student/") ||
    pathname === "/admin" ||
    pathname.startsWith("/admin/")
  ) {
    const requestHeaders = new Headers(request.headers);
    const fullPath = `${pathname}${request.nextUrl.search}`;
    requestHeaders.set("x-wdh-pathname", fullPath);

    return NextResponse.next({
      request: {
        headers: requestHeaders,
      },
    });
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon\\.ico|icon(?:\\..*)?).*)"],
};
