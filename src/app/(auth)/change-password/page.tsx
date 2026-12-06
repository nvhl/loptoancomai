import Link from "next/link";
import { UserRole } from "@prisma/client";
import { redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { db } from "@/lib/db";
import { resolveChangePasswordSession } from "@/modules/auth/cookies";
import {
  buildAuthPageHref,
  resolvePostAuthRedirect,
  sanitizeNextPath,
} from "@/modules/auth/guards";
import {
  isSuperAdminModeParam,
  isSuperAdminSurfaceBlockedOnHost,
} from "@/modules/tenant/domain-zone";
import { getActiveTenantFromRequest } from "@/modules/tenant/resolve";
import {
  getServerDomainZone,
  triggerServerNotFound,
} from "@/modules/tenant/server-host";
import { AuthShell } from "../_components/AuthShell";
import { ChangePasswordForm } from "../_components/ChangePasswordForm";
import { LogoutButton } from "../_components/LogoutButton";

export const dynamic = "force-dynamic";

interface ChangePasswordPageProps {
  searchParams?: Promise<{ mode?: string; next?: string }>;
}

export default async function ChangePasswordPage({
  searchParams,
}: ChangePasswordPageProps) {
  const resolvedParams = searchParams ? await searchParams : undefined;
  const nextPath = sanitizeNextPath(resolvedParams?.next);
  const domainZone = await getServerDomainZone();
  const isSuperAdminDomain = domainZone.zone === "super_admin";
  const superAdminBlocked = isSuperAdminSurfaceBlockedOnHost({
    host: domainZone.normalizedHost,
    baseDomain: process.env.BASE_DOMAIN,
    superAdminDomain: process.env.SUPER_ADMIN_DOMAIN,
  });
  const isSuperAdminMode = isSuperAdminModeParam(resolvedParams?.mode);

  if (!isSuperAdminDomain && isSuperAdminMode && superAdminBlocked) {
    triggerServerNotFound();
  }

  const { tenant } = isSuperAdminDomain
    ? { tenant: null }
    : await getActiveTenantFromRequest();
  const { session, scope, redirectTo } = await resolveChangePasswordSession({
    mode: resolvedParams?.mode,
    tenant,
    isSuperAdminDomain,
    superAdminBlocked,
  });

  if (redirectTo || !session) {
    if (nextPath) {
      if (redirectTo === "/login" || !redirectTo) {
        redirect(buildAuthPageHref("/login", { next: nextPath }));
      }
      if (redirectTo === "/login?mode=super-admin") {
        redirect(
          buildAuthPageHref("/login", { mode: "super-admin", next: nextPath })
        );
      }
    }
    redirect(redirectTo ?? "/login");
  }

  const isSuperAdmin =
    scope === "super_admin" || session.user.role === UserRole.SUPER_ADMIN;
  let brandLabel = isSuperAdmin ? "Quản trị Nền tảng" : "Web Dạy Học";

  if (!isSuperAdmin && tenant) {
    const siteSetting = await db.siteSetting.findUnique({
      where: { tenantId: tenant.id },
      select: { brandName: true },
    });
    brandLabel = siteSetting?.brandName ?? tenant.name;
  }

  const dbUser = await db.user.findUnique({
    where: { id: session.user.id },
    select: { passwordHash: true },
  });
  const hasExistingPassword = Boolean(dbUser?.passwordHash);
  const backHref = !session.user.mustChangePassword
    ? resolvePostAuthRedirect(session.user, nextPath, {
        cleanSuperAdminUrls: isSuperAdminDomain,
      })
    : null;

  return (
    <AuthShell
      brandLabel={brandLabel}
      title={hasExistingPassword ? "Đổi mật khẩu" : "Thiết lập mật khẩu"}
      subtitle={
        session.user.mustChangePassword
          ? "Vui lòng đặt mật khẩu cá nhân mới trước khi tiếp tục."
          : hasExistingPassword
            ? "Cập nhật mật khẩu mới cho tài khoản của bạn."
            : "Tạo mật khẩu để có thể đăng nhập bằng SĐT ngoài Google."
      }
      footer={
        <div className="space-y-2.5 text-center">
          <div className="flex flex-wrap items-center justify-center gap-2.5">
            {backHref ? (
              <Link
                href={backHref}
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-3.5 py-1.5 text-xs font-semibold text-[#334155] transition hover:border-[#94A3B8] hover:bg-[#F8FAFC] hover:text-[#0F172A] sm:min-h-[36px]"
              >
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Quay lại</span>
              </Link>
            ) : null}
            <LogoutButton
              scope={scope}
              fallbackRedirectTo={isSuperAdminDomain ? "/login" : undefined}
            />
          </div>
          <p className="text-xs text-[#475569]">
            Đang đăng nhập:{" "}
            <strong className="font-semibold text-[#0F172A]">
              {session.user.fullName}
            </strong>
          </p>
        </div>
      }
    >
      <ChangePasswordForm
        mustChangePassword={session.user.mustChangePassword}
        hasExistingPassword={hasExistingPassword}
        scope={scope}
        nextPath={nextPath}
      />
    </AuthShell>
  );
}
