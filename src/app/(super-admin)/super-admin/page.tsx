import { db } from "@/lib/db";
import { requireSuperAdminPageSession } from "@/modules/super-admin/page-auth";
import { listTenants } from "@/modules/super-admin/service";
import {
  isLocalOrInternalHost,
  normalizeHostHeader,
} from "@/modules/tenant/domain-zone";
import { getServerDomainZone } from "@/modules/tenant/server-host";
import {
  TenantManager,
  type SerializedTenantItem,
} from "./_components/TenantManager";

export const dynamic = "force-dynamic";

function resolveClassroomBaseUrl(input: {
  rawAppUrl?: string;
  baseDomain: string | null;
  superAdminDomain?: string;
  isLocalZone: boolean;
}): string {
  const fallback =
    input.rawAppUrl?.trim().replace(/\/+$/, "") || "http://localhost:3000";
  if (input.isLocalZone || !input.baseDomain) {
    return fallback;
  }
  try {
    const parsed = new URL(fallback);
    const appHost = normalizeHostHeader(parsed.host);
    if (
      !appHost ||
      isLocalOrInternalHost(appHost) ||
      (input.superAdminDomain && appHost === input.superAdminDomain)
    ) {
      return `https://${input.baseDomain}`;
    }
    return parsed.origin;
  } catch {
    return `https://${input.baseDomain}`;
  }
}

export default async function SuperAdminPage() {
  await requireSuperAdminPageSession();
  const [tenants, domainZone] = await Promise.all([
    listTenants(db),
    getServerDomainZone(),
  ]);

  const serializedTenants: SerializedTenantItem[] = tenants.map((tenant) => ({
    id: tenant.id,
    slug: tenant.slug,
    name: tenant.name,
    customDomain: tenant.customDomain,
    isActive: tenant.isActive,
    createdAt: tenant.createdAt.toISOString(),
    updatedAt: tenant.updatedAt.toISOString(),
    siteSetting: tenant.siteSetting,
    teachers: tenant.teachers.map((teacher) => ({
      ...teacher,
      createdAt: teacher.createdAt.toISOString(),
    })),
    _count: tenant._count,
  }));

  const baseDomain = domainZone.baseDomain ?? null;
  const appUrl = resolveClassroomBaseUrl({
    rawAppUrl: process.env.APP_URL,
    baseDomain,
    superAdminDomain: domainZone.superAdminDomain,
    isLocalZone: domainZone.zone === "local",
  });

  return <TenantManager initialTenants={serializedTenants} appUrl={appUrl} />;
}
