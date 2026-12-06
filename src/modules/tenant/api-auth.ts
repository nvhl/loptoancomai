import { UserRole } from "@prisma/client";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import {
  getCurrentTenantSession,
  getTenantSessionCookieName,
} from "@/modules/auth/cookies";
import { parseJsonBody, readCookieFromHeader } from "@/modules/auth/http";
import {
  type AuthenticatedSession,
  hashSessionToken,
  validateSessionToken,
} from "@/modules/auth/session";
import { courseErrorResponse } from "@/modules/courses/errors";
import {
  isLocalOrInternalHost,
  resolveHostDomainZone,
} from "@/modules/tenant/domain-zone";
import {
  type ResolvedTenant,
  TENANT_COOKIE_NAME,
  isNonCustomDomainHost,
  normalizeHostHeader,
  resolveTenantFromRequest,
} from "@/modules/tenant/resolve";

export { courseErrorResponse, parseJsonBody };

export interface TenantApiSessionContext {
  tenant: ResolvedTenant;
  session: AuthenticatedSession;
}

async function getTenantSessionFromApiRequest(
  request: Request,
  tenant: ResolvedTenant
): Promise<AuthenticatedSession | null> {
  const token = readCookieFromHeader(
    request.headers.get("cookie"),
    getTenantSessionCookieName(tenant.slug)
  );
  if (token) {
    return validateSessionToken(db, token, { expectedTenantId: tenant.id });
  }

  try {
    return await getCurrentTenantSession(tenant);
  } catch (error) {
    const isOutsideRequestScope =
      error instanceof Error &&
      error.message.includes("outside a request scope");
    if (isOutsideRequestScope) {
      return null;
    }
    throw error;
  }
}

export async function requireTenantApiSession(
  request: Request
): Promise<TenantApiSessionContext | NextResponse> {
  // Single-query fast path for non-custom-domain requests with both tenant slug & session token
  const rawHost =
    request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  const normalizedHost = normalizeHostHeader(rawHost);
  const rawBaseDomain = process.env.BASE_DOMAIN?.trim()
    .toLowerCase()
    .replace(/\.+$/, "");
  const baseDomain = rawBaseDomain || undefined;
  const domainZone = resolveHostDomainZone({
    host: rawHost,
    baseDomain,
    superAdminDomain: process.env.SUPER_ADMIN_DOMAIN,
  });
  if (domainZone.zone === "super_admin") {
    return NextResponse.json(
      { error: "Không tìm thấy đường dẫn.", code: "NOT_FOUND" },
      { status: 404, headers: { "Cache-Control": "no-store" } }
    );
  }
  if (isNonCustomDomainHost(normalizedHost, baseDomain)) {
    const cookieHeader = request.headers.get("cookie");
    const cookieSlug = readCookieFromHeader(cookieHeader, TENANT_COOKIE_NAME)
      ?.trim()
      .toLowerCase();
    const expectedSlug = cookieSlug || null;

    if (expectedSlug && cookieHeader) {
      const token = readCookieFromHeader(
        cookieHeader,
        getTenantSessionCookieName(expectedSlug)
      );
      if (token) {
        const now = new Date();
        const rows = await db.$queryRaw<
          Array<{
            sessionId: string;
            tenantId: string | null;
            lastActiveAt: Date;
            expiresAt: Date;
            tId: string;
            tSlug: string;
            tName: string;
            tCustomDomain: string | null;
            tIsActive: boolean;
            uId: string;
            uTenantId: string | null;
            uRole: UserRole;
            uFullName: string;
            uPhone: string | null;
            uMustChangePassword: boolean;
            uIsActive: boolean;
          }>
        >`
          SELECT
            s.id AS "sessionId",
            s."tenantId" AS "tenantId",
            s."lastActiveAt" AS "lastActiveAt",
            s."expiresAt" AS "expiresAt",
            t.id AS "tId",
            t.slug AS "tSlug",
            t.name AS "tName",
            t."customDomain" AS "tCustomDomain",
            t."isActive" AS "tIsActive",
            u.id AS "uId",
            u."tenantId" AS "uTenantId",
            u.role AS "uRole",
            u."fullName" AS "uFullName",
            u.phone AS "uPhone",
            u."mustChangePassword" AS "uMustChangePassword",
            u."isActive" AS "uIsActive"
          FROM "Session" s
          INNER JOIN "Tenant" t ON t.id = s."tenantId"
          INNER JOIN "User" u ON u.id = s."userId"
          WHERE s."tokenHash" = ${hashSessionToken(token)}
          LIMIT 1
        `;

        const sessionRow = rows[0];
        if (
          sessionRow &&
          sessionRow.expiresAt > now &&
          sessionRow.uIsActive &&
          sessionRow.tIsActive &&
          sessionRow.tSlug === expectedSlug &&
          sessionRow.uRole !== UserRole.SUPER_ADMIN &&
          sessionRow.tenantId === sessionRow.tId &&
          sessionRow.uTenantId === sessionRow.tId &&
          !sessionRow.uMustChangePassword &&
          sessionRow.uPhone !== null &&
          (isLocalOrInternalHost(normalizedHost) ||
            !sessionRow.tCustomDomain?.trim())
        ) {
          if (now.getTime() - sessionRow.lastActiveAt.getTime() >= 60_000) {
            const updated = await db.session.updateMany({
              where: {
                id: sessionRow.sessionId,
                expiresAt: { gt: now },
              },
              data: { lastActiveAt: now },
            });
            if (updated.count === 0) {
              return NextResponse.json(
                { error: "Chưa đăng nhập.", code: "UNAUTHORIZED" },
                { status: 401 }
              );
            }
          }

          return {
            tenant: {
              id: sessionRow.tId,
              slug: sessionRow.tSlug,
              name: sessionRow.tName,
              customDomain: sessionRow.tCustomDomain,
              isActive: sessionRow.tIsActive,
            },
            session: {
              sessionId: sessionRow.sessionId,
              expiresAt: sessionRow.expiresAt,
              user: {
                id: sessionRow.uId,
                tenantId: sessionRow.uTenantId,
                role: sessionRow.uRole,
                fullName: sessionRow.uFullName,
                phone: sessionRow.uPhone,
                mustChangePassword: sessionRow.uMustChangePassword,
              },
            },
          };
        }
      }
    }
  }

  const { tenant } = await resolveTenantFromRequest(request);
  if (!tenant) {
    return NextResponse.json(
      {
        error: "Không xác định được không gian lớp học.",
        code: "TENANT_REQUIRED",
      },
      { status: 400 }
    );
  }

  if (!tenant.isActive) {
    return NextResponse.json(
      {
        error: "Không gian lớp học này hiện đang tạm ngưng hoạt động.",
        code: "TENANT_DISABLED",
      },
      { status: 403 }
    );
  }

  const session = await getTenantSessionFromApiRequest(request, tenant);
  if (!session) {
    return NextResponse.json(
      { error: "Chưa đăng nhập.", code: "UNAUTHORIZED" },
      { status: 401 }
    );
  }

  if (session.user.tenantId === null || session.user.tenantId !== tenant.id) {
    return NextResponse.json(
      {
        error: "Bạn không có quyền truy cập không gian lớp học khác.",
        code: "FORBIDDEN",
      },
      { status: 403 }
    );
  }

  if (session.user.mustChangePassword || session.user.phone === null) {
    return NextResponse.json(
      {
        error:
          "Vui lòng hoàn tất đổi mật khẩu và cập nhật số điện thoại trước khi tiếp tục.",
        code: "ONBOARDING_INCOMPLETE",
      },
      { status: 403 }
    );
  }

  return { tenant, session };
}

export async function requireTeacherApiSession(
  request: Request
): Promise<TenantApiSessionContext | NextResponse> {
  const auth = await requireTenantApiSession(request);
  if (auth instanceof NextResponse) {
    return auth;
  }

  if (auth.session.user.role !== UserRole.TEACHER) {
    return NextResponse.json(
      {
        error: "Chỉ giáo viên mới có quyền thực hiện thao tác này.",
        code: "FORBIDDEN",
      },
      { status: 403 }
    );
  }

  return auth;
}
