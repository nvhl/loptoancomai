import { UserRole } from "@prisma/client";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import {
  getCurrentSuperSession,
  getCurrentTenantSession,
} from "@/modules/auth/cookies";
import { resolveAccessRedirect } from "@/modules/auth/guards";
import { getActiveTenantFromRequest } from "@/modules/tenant/resolve";
import { AuthShell } from "../_components/AuthShell";
import { ChangePasswordForm } from "../_components/ChangePasswordForm";
import { LogoutButton } from "../_components/LogoutButton";

export const dynamic = "force-dynamic";

export default async function ChangePasswordPage() {
  const { tenant } = await getActiveTenantFromRequest();
  const tenantSession =
    tenant && tenant.isActive ? await getCurrentTenantSession(tenant) : null;
  const superSession = tenantSession ? null : await getCurrentSuperSession();
  const session = tenantSession ?? superSession;

  const redirectTo = resolveAccessRedirect({
    user: session?.user ?? null,
    pathname: "/change-password",
  });
  if (redirectTo || !session) {
    redirect(redirectTo ?? "/login");
  }

  const isSuperAdmin = session.user.role === UserRole.SUPER_ADMIN;
  let brandLabel = isSuperAdmin ? "Quản trị Nền tảng" : "Web Chấm Bài";

  if (!isSuperAdmin && tenant) {
    const siteSetting = await db.siteSetting.findUnique({
      where: { tenantId: tenant.id },
      select: { brandName: true },
    });
    brandLabel = siteSetting?.brandName ?? tenant.name;
  }

  const scope = isSuperAdmin ? "super_admin" : "tenant";

  return (
    <AuthShell
      brandLabel={brandLabel}
      title="Đổi mật khẩu"
      subtitle={
        session.user.mustChangePassword
          ? "Vui lòng đặt mật khẩu cá nhân mới trước khi tiếp tục."
          : "Cập nhật mật khẩu mới cho tài khoản của bạn."
      }
      footer={
        <div className="flex items-center justify-center gap-3">
          <span className="text-xs text-slate-500">
            Đang đăng nhập: <strong>{session.user.fullName}</strong>
          </span>
          <LogoutButton scope={scope} />
        </div>
      }
    >
      <ChangePasswordForm
        mustChangePassword={session.user.mustChangePassword}
        scope={scope}
      />
    </AuthShell>
  );
}
