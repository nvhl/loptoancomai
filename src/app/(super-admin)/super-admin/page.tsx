import { db } from "@/lib/db";
import { requireSuperAdminPageSession } from "@/modules/super-admin/page-auth";
import { listTenants } from "@/modules/super-admin/service";
import {
  TenantManager,
  type SerializedTenantItem,
} from "./_components/TenantManager";

export const dynamic = "force-dynamic";

export default async function SuperAdminPage() {
  await requireSuperAdminPageSession();
  const tenants = await listTenants(db);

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

  const appUrl =
    process.env.APP_URL?.trim().replace(/\/+$/, "") || "http://localhost:3000";
  const baseDomain =
    process.env.BASE_DOMAIN?.trim().toLowerCase().replace(/\.+$/, "") || null;

  return (
    <TenantManager
      initialTenants={serializedTenants}
      appUrl={appUrl}
      baseDomain={baseDomain}
    />
  );
}
