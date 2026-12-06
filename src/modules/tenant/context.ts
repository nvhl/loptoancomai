import { UserRole } from "@prisma/client";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { db } from "@/lib/db";
import {
  getCurrentTenantSession,
  getTenantSessionCookieName,
} from "@/modules/auth/cookies";
import {
  buildAuthPageHref,
  resolveAccessRedirect,
  sanitizeNextPath,
} from "@/modules/auth/guards";
import {
  type AuthenticatedSession,
  hashSessionToken,
} from "@/modules/auth/session";
import {
  isLocalOrInternalHost,
  readTrustedHostFromHeaders,
  resolveHostDomainZone,
} from "@/modules/tenant/domain-zone";
import {
  getActiveTenantFromRequest,
  isNonCustomDomainHost,
  normalizeHostHeader,
  type ResolvedTenant,
  TENANT_COOKIE_NAME,
  type TenantResolutionSource,
} from "@/modules/tenant/resolve";
import {
  getServerDomainZone,
  triggerServerNotFound,
} from "@/modules/tenant/server-host";

export interface TenantShellContext {
  tenant: ResolvedTenant;
  tenantSource: TenantResolutionSource;
  isCookieTenant: boolean;
  session: AuthenticatedSession;
  brandName: string;
  teacherName: string | null;
}

const getRequestTenantShellSnapshot = cache(async () => {
  const headerStore = await headers();
  const cookieStore = await cookies();
  const rawHost = readTrustedHostFromHeaders(headerStore);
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
    return {
      tenant: null,
      tenantSource: "none" as TenantResolutionSource,
      session: null,
      brandName: "",
      teacherName: null,
    };
  }

  if (isNonCustomDomainHost(normalizedHost, baseDomain)) {
    const cookieSlug =
      cookieStore.get(TENANT_COOKIE_NAME)?.value.trim().toLowerCase() ?? "";
    const expectedSlug = cookieSlug || null;

    if (expectedSlug) {
      const rawToken =
        cookieStore.get(getTenantSessionCookieName(expectedSlug))?.value ?? null;
      const tokenHash = rawToken ? hashSessionToken(rawToken) : null;
      const now = new Date();

      const rows = await db.$queryRaw<
        Array<{
          tId: string;
          tSlug: string;
          tName: string;
          tCustomDomain: string | null;
          tIsActive: boolean;
          ssBrandName: string | null;
          ssTeacherName: string | null;
          sessionId: string | null;
          sTenantId: string | null;
          sLastActiveAt: Date | null;
          sExpiresAt: Date | null;
          uId: string | null;
          uTenantId: string | null;
          uRole: UserRole | null;
          uFullName: string | null;
          uPhone: string | null;
          uMustChangePassword: boolean | null;
          uIsActive: boolean | null;
        }>
      >`
        SELECT
          t.id AS "tId",
          t.slug AS "tSlug",
          t.name AS "tName",
          t."customDomain" AS "tCustomDomain",
          t."isActive" AS "tIsActive",
          ss."brandName" AS "ssBrandName",
          ss."teacherName" AS "ssTeacherName",
          s.id AS "sessionId",
          s."tenantId" AS "sTenantId",
          s."lastActiveAt" AS "sLastActiveAt",
          s."expiresAt" AS "sExpiresAt",
          u.id AS "uId",
          u."tenantId" AS "uTenantId",
          u.role AS "uRole",
          u."fullName" AS "uFullName",
          u.phone AS "uPhone",
          u."mustChangePassword" AS "uMustChangePassword",
          u."isActive" AS "uIsActive"
        FROM "Tenant" t
        LEFT JOIN "SiteSetting" ss ON ss."tenantId" = t.id
        LEFT JOIN "Session" s
          ON s."tokenHash" = ${tokenHash}
          AND s."tenantId" = t.id
        LEFT JOIN "User" u ON u.id = s."userId"
        WHERE t.slug = ${expectedSlug}
        LIMIT 1
      `;

      const row = rows[0];
      if (
        !row ||
        (!isLocalOrInternalHost(normalizedHost) &&
          Boolean(row.tCustomDomain?.trim()))
      ) {
        return {
          tenant: null,
          tenantSource: "none" as TenantResolutionSource,
          session: null,
          brandName: "",
          teacherName: null,
        };
      }

      const tenant: ResolvedTenant = {
        id: row.tId,
        slug: row.tSlug,
        name: row.tName,
        customDomain: row.tCustomDomain,
        isActive: row.tIsActive,
      };

      let session: AuthenticatedSession | null = null;
      if (
        row.tIsActive &&
        row.sessionId &&
        row.sExpiresAt &&
        row.sExpiresAt > now &&
        row.sLastActiveAt &&
        row.uId &&
        row.uIsActive === true &&
        row.uRole &&
        row.uRole !== UserRole.SUPER_ADMIN &&
        row.sTenantId === row.tId &&
        row.uTenantId === row.tId &&
        row.uFullName !== null &&
        row.uMustChangePassword !== null
      ) {
        let stillActive = true;
        if (now.getTime() - row.sLastActiveAt.getTime() >= 60_000) {
          const updated = await db.session.updateMany({
            where: {
              id: row.sessionId,
              expiresAt: { gt: now },
            },
            data: { lastActiveAt: now },
          });
          stillActive = updated.count > 0;
        }
        if (stillActive) {
          session = {
            sessionId: row.sessionId,
            expiresAt: row.sExpiresAt,
            user: {
              id: row.uId,
              tenantId: row.uTenantId,
              role: row.uRole,
              fullName: row.uFullName,
              phone: row.uPhone,
              mustChangePassword: row.uMustChangePassword,
            },
          };
        }
      }

      return {
        tenant,
        tenantSource: "cookie" as TenantResolutionSource,
        session,
        brandName: row.ssBrandName || row.tName,
        teacherName: row.ssTeacherName ?? null,
      };
    }
  }

  const { tenant, source } = await getActiveTenantFromRequest();
  if (!tenant) {
    return {
      tenant: null,
      tenantSource: "none" as TenantResolutionSource,
      session: null,
      brandName: "",
      teacherName: null,
    };
  }

  const [session, siteSetting] = await Promise.all([
    tenant.isActive ? getCurrentTenantSession(tenant) : Promise.resolve(null),
    db.siteSetting.findUnique({
      where: { tenantId: tenant.id },
      select: { brandName: true, teacherName: true },
    }),
  ]);

  return {
    tenant,
    tenantSource: source,
    session,
    brandName: siteSetting?.brandName || tenant.name,
    teacherName: siteSetting?.teacherName ?? null,
  };
});

export async function requireActiveTenantShell(
  pathname: string
): Promise<TenantShellContext> {
  const domainZone = await getServerDomainZone();
  if (domainZone.zone === "super_admin") {
    triggerServerNotFound();
  }

  const { tenant, tenantSource, session, brandName, teacherName } =
    await getRequestTenantShellSnapshot();

  if (!tenant) {
    redirect("/login");
  }
  if (!tenant.isActive) {
    redirect("/login?error=tenant_unavailable");
  }

  const redirectPath = resolveAccessRedirect({
    user: session?.user ?? null,
    pathname,
  });
  if (redirectPath || !session) {
    const headerStore = await headers();
    const effectiveNext =
      sanitizeNextPath(headerStore.get("x-wdh-pathname")) ??
      sanitizeNextPath(pathname);

    if (!redirectPath || redirectPath === "/login") {
      redirect(buildAuthPageHref("/login", { next: effectiveNext }));
    }
    if (
      redirectPath === "/change-password" ||
      redirectPath === "/complete-profile"
    ) {
      redirect(buildAuthPageHref(redirectPath, { next: effectiveNext }));
    }
    redirect(redirectPath);
  }

  return {
    tenant,
    tenantSource,
    isCookieTenant: tenantSource === "cookie",
    session,
    brandName,
    teacherName,
  };
}
