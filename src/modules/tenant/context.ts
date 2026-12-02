import { UserRole } from "@prisma/client";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { db } from "@/lib/db";
import {
  getCurrentTenantSession,
  getTenantSessionCookieName,
} from "@/modules/auth/cookies";
import { resolveAccessRedirect } from "@/modules/auth/guards";
import {
  type AuthenticatedSession,
  hashSessionToken,
} from "@/modules/auth/session";
import {
  extractSubdomainSlug,
  getActiveTenantFromRequest,
  isNonCustomDomainHost,
  normalizeHostHeader,
  type ResolvedTenant,
  TENANT_COOKIE_NAME,
} from "@/modules/tenant/resolve";

export interface TenantShellContext {
  tenant: ResolvedTenant;
  session: AuthenticatedSession;
  brandName: string;
  teacherName: string | null;
}

const getRequestTenantShellSnapshot = cache(async () => {
  const headerStore = await headers();
  const cookieStore = await cookies();
  const rawHost =
    headerStore.get("x-forwarded-host") ?? headerStore.get("host");
  const normalizedHost = normalizeHostHeader(rawHost);
  const rawBaseDomain = process.env.BASE_DOMAIN?.trim()
    .toLowerCase()
    .replace(/\.+$/, "");
  const baseDomain = rawBaseDomain || undefined;

  if (isNonCustomDomainHost(normalizedHost, baseDomain)) {
    const subdomainSlug = normalizedHost
      ? extractSubdomainSlug(normalizedHost, baseDomain)
      : null;
    const cookieSlug =
      cookieStore.get(TENANT_COOKIE_NAME)?.value.trim().toLowerCase() ?? "";
    const expectedSlug = subdomainSlug ?? (cookieSlug || null);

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
      if (!row) {
        return {
          tenant: null,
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
        if (now.getTime() - row.sLastActiveAt.getTime() >= 60_000) {
          await db.session.update({
            where: { id: row.sessionId },
            data: { lastActiveAt: now },
          });
        }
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

      return {
        tenant,
        session,
        brandName: row.ssBrandName || row.tName,
        teacherName: row.ssTeacherName ?? null,
      };
    }
  }

  const { tenant } = await getActiveTenantFromRequest();
  if (!tenant) {
    return {
      tenant: null,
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
    session,
    brandName: siteSetting?.brandName || tenant.name,
    teacherName: siteSetting?.teacherName ?? null,
  };
});

export async function requireActiveTenantShell(
  pathname: string
): Promise<TenantShellContext> {
  const { tenant, session, brandName, teacherName } =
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
    redirect(redirectPath ?? "/login");
  }

  return {
    tenant,
    session,
    brandName,
    teacherName,
  };
}
