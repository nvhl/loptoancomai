import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { getCurrentTenantSession } from "@/modules/auth/cookies";
import { resolveAccessRedirect } from "@/modules/auth/guards";
import { getActiveTenantFromRequest } from "@/modules/tenant/resolve";
import { AuthShell } from "../_components/AuthShell";
import { CompleteProfileForm } from "../_components/CompleteProfileForm";
import { LogoutButton } from "../_components/LogoutButton";

export const dynamic = "force-dynamic";

export default async function CompleteProfilePage() {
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
    redirect(redirectTo ?? "/login");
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
        <div className="flex items-center justify-center gap-3">
          <span className="text-xs text-slate-500">
            Đăng nhập nhầm tài khoản?
          </span>
          <LogoutButton scope="tenant" />
        </div>
      }
    >
      <CompleteProfileForm initialFullName={session.user.fullName} />
    </AuthShell>
  );
}
