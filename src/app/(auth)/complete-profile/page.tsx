import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { getCurrentTenantSession } from "@/modules/auth/cookies";
import {
  buildAuthPageHref,
  resolveAccessRedirect,
  resolvePostAuthRedirect,
  sanitizeNextPath,
} from "@/modules/auth/guards";
import { getActiveTenantFromRequest } from "@/modules/tenant/resolve";
import {
  getServerDomainZone,
  triggerServerNotFound,
} from "@/modules/tenant/server-host";
import { AuthShell } from "../_components/AuthShell";
import { CancelGoogleOnboardingButton } from "../_components/CancelGoogleOnboardingButton";
import { CompleteProfileForm } from "../_components/CompleteProfileForm";

export const dynamic = "force-dynamic";

interface CompleteProfilePageProps {
  searchParams?: Promise<{ next?: string }>;
}

export default async function CompleteProfilePage({
  searchParams,
}: CompleteProfilePageProps) {
  const domainZone = await getServerDomainZone();
  if (domainZone.zone === "super_admin") {
    triggerServerNotFound();
  }

  const resolvedParams = searchParams ? await searchParams : undefined;
  const nextPath = sanitizeNextPath(resolvedParams?.next);

  const { tenant } = await getActiveTenantFromRequest();
  if (!tenant || !tenant.isActive) {
    redirect(tenant ? "/login?error=tenant_unavailable" : "/login");
  }

  const session = await getCurrentTenantSession(tenant);
  const redirectTo = resolveAccessRedirect({
    user: session?.user ?? null,
    pathname: "/complete-profile",
  });
  if (redirectTo || !session) {
    if (session?.user) {
      redirect(resolvePostAuthRedirect(session.user, nextPath));
    }
    redirect(buildAuthPageHref(redirectTo ?? "/login", { next: nextPath }));
  }

  const siteSetting = await db.siteSetting.findUnique({
    where: { tenantId: tenant.id },
    select: { brandName: true },
  });
  const brandName = siteSetting?.brandName ?? tenant.name;

  return (
    <AuthShell
      brandLabel={brandName}
      title={`Hoàn tất hồ sơ — ${brandName}`}
      subtitle="Bổ sung họ tên, số điện thoại và lớp học trước khi vào lớp."
      footer={
        <div className="flex flex-wrap items-center justify-center gap-3">
          <span className="text-xs text-[#52525B]">
            Đăng nhập nhầm tài khoản?
          </span>
          <CancelGoogleOnboardingButton nextPath={nextPath} />
        </div>
      }
    >
      <CompleteProfileForm
        initialFullName={session.user.fullName}
        nextPath={nextPath}
      />
    </AuthShell>
  );
}
