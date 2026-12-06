import type { ReactNode } from "react";
import Link from "next/link";
import { KeyRound, ShieldCheck } from "lucide-react";
import { LogoutButton } from "@/app/(auth)/_components/LogoutButton";
import { requireSuperAdminPageSession } from "@/modules/super-admin/page-auth";
import { getServerDomainZone } from "@/modules/tenant/server-host";

export const dynamic = "force-dynamic";

export default async function SuperAdminLayout({
  children,
}: {
  children: ReactNode;
}) {
  const [session, domainZone] = await Promise.all([
    requireSuperAdminPageSession(),
    getServerDomainZone(),
  ]);
  const changePasswordHref =
    domainZone.zone === "super_admin"
      ? "/change-password"
      : "/change-password?mode=super-admin";

  return (
    <div className="min-h-screen bg-[#EEF2F7] text-[#0F172A]">
      <header className="sticky top-0 z-20 border-b border-[#D5DDE8] bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-2 px-3 py-2.5 sm:gap-4 sm:px-6">
          <Link
            href="/super-admin"
            className="flex min-h-[44px] min-w-0 flex-1 items-center gap-2.5 sm:min-h-[36px]"
          >
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#0F172A] text-white shadow-xs">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <p className="truncate text-sm font-bold leading-tight text-[#0F172A]">
                <span className="sm:hidden">Super Admin</span>
                <span className="hidden sm:inline">Web Dạy Học — Super Admin</span>
              </p>
              <p className="truncate text-[11px] font-medium text-[#475569]">
                <span className="sm:hidden">Web Dạy Học</span>
                <span className="hidden sm:inline">
                  Quản trị không gian đa giáo viên
                </span>
              </p>
            </div>
          </Link>

          <div className="flex shrink-0 items-center gap-2 sm:gap-3">
            <div className="hidden border-r border-[#E2E8F0] pr-3 text-right sm:block">
              <p className="text-sm font-semibold leading-tight text-[#0F172A]">
                {session.user.fullName}
              </p>
              <p className="text-[11px] font-semibold text-[#1D4ED8]">
                Quản trị nền tảng
              </p>
            </div>
            <Link
              href={changePasswordHref}
              title="Đổi mật khẩu"
              aria-label="Đổi mật khẩu"
              className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs font-medium text-[#334155] transition-colors hover:border-[#94A3B8] hover:bg-[#F8FAFC] hover:text-[#0F172A] sm:min-h-[36px] sm:min-w-0 sm:px-3"
            >
              <KeyRound className="h-3.5 w-3.5 shrink-0 text-[#475569]" />
              <span className="hidden sm:inline">Đổi MK</span>
            </Link>
            <LogoutButton
              scope="super_admin"
              fallbackRedirectTo={
                domainZone.zone === "super_admin" ? "/login" : undefined
              }
            />
          </div>
        </div>
      </header>

      <main className="mx-auto min-w-0 max-w-6xl px-4 py-6 sm:px-6">{children}</main>
    </div>
  );
}
