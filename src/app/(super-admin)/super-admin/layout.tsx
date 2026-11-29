import type { ReactNode } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ShieldCheck } from "lucide-react";
import { LogoutButton } from "@/app/(auth)/_components/LogoutButton";
import { getCurrentSuperSession } from "@/modules/auth/cookies";
import { resolveAccessRedirect } from "@/modules/auth/guards";

export const dynamic = "force-dynamic";

export default async function SuperAdminLayout({
  children,
}: {
  children: ReactNode;
}) {
  const session = await getCurrentSuperSession();
  const redirectPath = resolveAccessRedirect({
    user: session?.user ?? null,
    pathname: "/super-admin",
  });

  if (redirectPath || !session) {
    redirect(redirectPath ?? "/login?mode=super-admin");
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <Link href="/super-admin" className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-900 text-white shadow-sm">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <p className="text-sm font-bold leading-tight text-slate-900">
                Web Chấm Bài — Super Admin
              </p>
              <p className="text-xs text-slate-500">
                Quản trị Không gian Đa giáo viên
              </p>
            </div>
          </Link>

          <div className="flex items-center gap-3">
            <div className="hidden text-right sm:block">
              <p className="text-sm font-semibold text-slate-800">
                {session.user.fullName}
              </p>
              <p className="text-xs font-medium text-blue-700">
                Quản trị nền tảng
              </p>
            </div>
            <LogoutButton scope="super_admin" />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6">{children}</main>
    </div>
  );
}
