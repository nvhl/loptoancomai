import type { ReactNode } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import {
  BarChart3,
  BookOpen,
  FileCheck2,
  GraduationCap,
  LayoutDashboard,
  Wallet,
} from "lucide-react";
import { LogoutButton } from "@/app/(auth)/_components/LogoutButton";
import { getCurrentSession } from "@/modules/auth/cookies";
import { resolveAccessRedirect } from "@/modules/auth/guards";

export const dynamic = "force-dynamic";

const ADMIN_NAV_ITEMS = [
  { label: "Tổng quan", href: "/admin", icon: LayoutDashboard, active: true },
  { label: "Khóa & Lớp học", href: null, icon: BookOpen, active: false },
  { label: "Đề & Chấm bài", href: null, icon: FileCheck2, active: false },
  { label: "Học phí", href: null, icon: Wallet, active: false },
  { label: "Thương hiệu & Báo cáo", href: null, icon: BarChart3, active: false },
] as const;

export default async function AdminLayout({
  children,
}: {
  children: ReactNode;
}) {
  const session = await getCurrentSession();
  const redirectPath = resolveAccessRedirect({
    user: session?.user ?? null,
    pathname: "/admin",
  });
  if (redirectPath || !session) {
    redirect(redirectPath ?? "/login");
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-600 text-white shadow-sm">
              <GraduationCap className="h-5 w-5" />
            </div>
            <div>
              <p className="text-sm font-bold leading-tight text-slate-900">
                Web Chấm Bài
              </p>
              <p className="text-xs text-slate-500">Khu vực Giáo viên</p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <div className="hidden text-right sm:block">
              <p className="text-sm font-semibold text-slate-800">
                {session.user.fullName}
              </p>
              <p className="text-xs text-blue-700">Giáo viên quản trị</p>
            </div>
            <LogoutButton />
          </div>
        </div>
      </header>

      <div className="mx-auto grid max-w-6xl gap-6 px-4 py-6 sm:px-6 md:grid-cols-[240px_1fr]">
        <aside className="rounded-2xl border border-slate-200 bg-white p-3 shadow-sm h-fit">
          <nav aria-label="Điều hướng giáo viên" className="space-y-1">
            {ADMIN_NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              if (item.href) {
                return (
                  <Link
                    key={item.label}
                    href={item.href}
                    className="flex items-center justify-between rounded-xl bg-blue-50 px-3 py-2.5 text-sm font-semibold text-blue-700"
                  >
                    <span className="flex items-center gap-2.5">
                      <Icon className="h-4 w-4" />
                      {item.label}
                    </span>
                  </Link>
                );
              }
              return (
                <div
                  key={item.label}
                  aria-disabled="true"
                  className="flex items-center justify-between rounded-xl px-3 py-2.5 text-sm font-medium text-slate-400"
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className="h-4 w-4" />
                    {item.label}
                  </span>
                  <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-500">
                    Sắp có
                  </span>
                </div>
              );
            })}
          </nav>
        </aside>

        <main className="min-w-0">{children}</main>
      </div>
    </div>
  );
}
