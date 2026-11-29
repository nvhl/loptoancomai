import { cache } from "react";
import { redirect } from "next/navigation";
import { getCurrentSuperSession } from "@/modules/auth/cookies";
import { resolveAccessRedirect } from "@/modules/auth/guards";
import type { AuthenticatedSession } from "@/modules/auth/session";

const getCachedSuperSession = cache(async () => getCurrentSuperSession());

export async function requireSuperAdminPageSession(): Promise<AuthenticatedSession> {
  const session = await getCachedSuperSession();
  const redirectPath = resolveAccessRedirect({
    user: session?.user ?? null,
    pathname: "/super-admin",
  });

  if (redirectPath || !session) {
    redirect(redirectPath ?? "/login?mode=super-admin");
  }

  return session;
}
