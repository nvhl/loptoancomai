import { cache } from "react";
import { redirect } from "next/navigation";
import { getCurrentSuperSession } from "@/modules/auth/cookies";
import { resolveAccessRedirect } from "@/modules/auth/guards";
import type { AuthenticatedSession } from "@/modules/auth/session";
import { isSuperAdminSurfaceBlockedOnHost } from "@/modules/tenant/domain-zone";
import {
  getServerDomainZone,
  triggerServerNotFound,
} from "@/modules/tenant/server-host";

const getCachedSuperSession = cache(async () => getCurrentSuperSession());

export async function requireSuperAdminPageSession(): Promise<AuthenticatedSession> {
  const domainZone = await getServerDomainZone();
  if (
    isSuperAdminSurfaceBlockedOnHost({
      host: domainZone.normalizedHost,
      baseDomain: process.env.BASE_DOMAIN,
      superAdminDomain: process.env.SUPER_ADMIN_DOMAIN,
    })
  ) {
    triggerServerNotFound();
  }

  const session = await getCachedSuperSession();
  const redirectPath = resolveAccessRedirect({
    user: session?.user ?? null,
    pathname: "/super-admin",
  });

  if (redirectPath || !session) {
    if (domainZone.zone === "super_admin") {
      if (redirectPath === "/change-password?mode=super-admin") {
        redirect("/change-password");
      }
      redirect(redirectPath === "/login?mode=super-admin" || !redirectPath ? "/login" : redirectPath);
    }
    redirect(redirectPath ?? "/login?mode=super-admin");
  }

  return session;
}
