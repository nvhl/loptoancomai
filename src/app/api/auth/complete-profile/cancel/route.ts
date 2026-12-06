import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import {
  buildSessionCookieOptions,
  getCurrentTenantSession,
  getTenantSessionCookieName,
  getTenantSessionCookieToken,
} from "@/modules/auth/cookies";
import { buildAuthPageHref, sanitizeNextPath } from "@/modules/auth/guards";
import {
  authErrorResponse,
  isSecureOrigin,
  parseJsonBody,
  resolveRequestOrigin,
} from "@/modules/auth/http";
import { cancelUnlinkedGoogleOnboarding } from "@/modules/auth/service";
import {
  readTrustedHostFromHeaders,
  resolveHostDomainZone,
} from "@/modules/tenant/domain-zone";
import { resolveTenantFromRequest } from "@/modules/tenant/resolve";

export async function POST(request: Request) {
  try {
    if (
      resolveHostDomainZone({
        host: readTrustedHostFromHeaders(request.headers),
        baseDomain: process.env.BASE_DOMAIN,
        superAdminDomain: process.env.SUPER_ADMIN_DOMAIN,
      }).zone === "super_admin"
    ) {
      return NextResponse.json(
        { error: "Không tìm thấy đường dẫn.", code: "NOT_FOUND" },
        { status: 404, headers: { "Cache-Control": "no-store" } }
      );
    }

    const origin = resolveRequestOrigin(request);
    const isSecure = isSecureOrigin(origin);
    const rawBody = await parseJsonBody(request);
    const rawNext =
      rawBody && typeof rawBody === "object" && "next" in rawBody
        ? (rawBody as { next?: unknown }).next
        : undefined;
    const safeNext = sanitizeNextPath(
      typeof rawNext === "string" ? rawNext : null
    );
    const redirectTo = buildAuthPageHref("/login", { next: safeNext });

    const { tenant } = await resolveTenantFromRequest(request);
    if (!tenant) {
      return NextResponse.json({
        ok: true,
        deletedOrphanUser: false,
        redirectTo,
      });
    }

    const cookieName = getTenantSessionCookieName(tenant.slug);
    const rawSessionToken = await getTenantSessionCookieToken(tenant.slug);
    const session = tenant.isActive
      ? await getCurrentTenantSession(tenant)
      : null;

    let deletedOrphanUser = false;
    if (session) {
      const outcome = await cancelUnlinkedGoogleOnboarding(db, {
        tenantId: tenant.id,
        userId: session.user.id,
        rawSessionToken,
      });
      deletedOrphanUser = outcome.deletedOrphanUser;
    }

    const response = NextResponse.json({
      ok: true,
      deletedOrphanUser,
      redirectTo,
    });
    response.cookies.set(cookieName, "", {
      ...buildSessionCookieOptions(new Date(0), isSecure),
      maxAge: 0,
    });
    return response;
  } catch (error) {
    return authErrorResponse(error);
  }
}
