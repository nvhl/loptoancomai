import { NextResponse, type NextRequest } from "next/server";

export function middleware(request: NextRequest) {
  const requestHeaders = new Headers(request.headers);
  const fullPath = `${request.nextUrl.pathname}${request.nextUrl.search}`;
  requestHeaders.set("x-wdh-pathname", fullPath);

  return NextResponse.next({
    request: {
      headers: requestHeaders,
    },
  });
}

export const config = {
  matcher: ["/student/:path*", "/admin/:path*"],
};
