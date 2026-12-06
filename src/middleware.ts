import { NextResponse, type NextRequest } from "next/server";
import {
  DIRECT_RESPONSE_SECURITY_HEADERS,
  buildNotFoundHtmlDocument,
  isPathAllowedOnSuperAdminZone,
  isSuperAdminModeParam,
  isSuperAdminSurfaceBlockedOnHost,
  isTenantPathEntryBlockedOnHost,
  normalizeRoutePathname,
  readTrustedHostFromHeaders,
  resolveHostDomainZone,
} from "@/modules/tenant/domain-zone";

function respondNotFound(request: NextRequest): NextResponse {
  const cleanPath = normalizeRoutePathname(request.nextUrl.pathname);
  if (cleanPath === "/api" || cleanPath.startsWith("/api/")) {
    return NextResponse.json(
      { error: "Không tìm thấy đường dẫn.", code: "NOT_FOUND" },
      {
        status: 404,
        headers: {
          ...DIRECT_RESPONSE_SECURITY_HEADERS,
          "Cache-Control": "no-store",
        },
      }
    );
  }
  return new NextResponse(
    request.method === "HEAD" ? null : buildNotFoundHtmlDocument(),
    {
      status: 404,
      headers: {
        ...DIRECT_RESPONSE_SECURITY_HEADERS,
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
      },
    }
  );
}

export function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const cleanPath = normalizeRoutePathname(pathname);
  const rawHost = readTrustedHostFromHeaders(request.headers);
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
    const isSuperAdminQueryMode = isSuperAdminModeParam(
      request.nextUrl.searchParams.get("mode")
    );
    const isSuperAdminPath =
      cleanPath === "/super-admin" ||
      cleanPath.startsWith("/super-admin/") ||
      cleanPath === "/api/super-admin" ||
      cleanPath.startsWith("/api/super-admin/") ||
      ((cleanPath === "/login" || cleanPath === "/change-password") &&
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

    const isTenantPathEntry =
      cleanPath === "/t" || cleanPath.startsWith("/t/");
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
    cleanPath === "/student" ||
    cleanPath.startsWith("/student/") ||
    cleanPath === "/admin" ||
    cleanPath.startsWith("/admin/")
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
