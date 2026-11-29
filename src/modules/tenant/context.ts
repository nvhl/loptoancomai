import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { getCurrentTenantSession } from "@/modules/auth/cookies";
import { resolveAccessRedirect } from "@/modules/auth/guards";
import type { AuthenticatedSession } from "@/modules/auth/session";
import {
  getActiveTenantFromRequest,
  type ResolvedTenant,
} from "@/modules/tenant/resolve";

export interface TenantShellContext {
  tenant: ResolvedTenant;
  session: AuthenticatedSession;
  brandName: string;
  teacherName: string | null;
}

export async function requireActiveTenantShell(
  pathname: string
): Promise<TenantShellContext> {
  const { tenant } = await getActiveTenantFromRequest();
  if (!tenant) {
    redirect("/login");
  }
  if (!tenant.isActive) {
    redirect("/login?error=tenant_unavailable");
  }

  const session = await getCurrentTenantSession(tenant);
  const redirectPath = resolveAccessRedirect({
    user: session?.user ?? null,
    pathname,
  });
  if (redirectPath || !session) {
    redirect(redirectPath ?? "/login");
  }

  const siteSetting = await db.siteSetting.findUnique({
    where: { tenantId: tenant.id },
    select: { brandName: true, teacherName: true },
  });

  return {
    tenant,
    session,
    brandName: siteSetting?.brandName || tenant.name,
    teacherName: siteSetting?.teacherName ?? null,
  };
}
