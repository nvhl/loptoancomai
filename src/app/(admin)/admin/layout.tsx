import type { ReactNode } from "react";
import Link from "next/link";
import { GraduationCap } from "lucide-react";
import { LogoutButton } from "@/app/(auth)/_components/LogoutButton";
import { AdminSidebarNav } from "@/app/(admin)/admin/_components/AdminSidebarNav";
import { requireActiveTenantShell } from "@/modules/tenant/context";

export const dynamic = "force-dynamic";

export default async function AdminLayout({
  children,
}: {
  children: ReactNode;
}) {
  const { session, brandName } = await requireActiveTenantShell("/admin");

  return (
    <div className="min-h-screen bg-[#F8F7F4] text-[#18181B]">
      <header className="sticky top-0 z-20 border-b border-[#E4E3DD] bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <Link href="/admin" className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#1D4ED8] text-white">
              <GraduationCap className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold leading-tight text-[#18181B]">
                {brandName}
              </p>
              <p className="text-xs text-[#52525B]">Khu vực giáo viên</p>
            </div>
          </Link>

          <div className="flex items-center gap-3">
            <div className="hidden text-right sm:block">
              <p className="text-sm font-medium text-[#18181B]">
                {session.user.fullName}
              </p>
              <p className="text-xs text-[#52525B]">Giáo viên quản trị</p>
            </div>
            <LogoutButton scope="tenant" />
          </div>
        </div>
      </header>

      <div className="mx-auto grid max-w-6xl gap-6 px-4 py-6 sm:px-6 md:grid-cols-[232px_1fr]">
        <aside className="h-fit rounded-xl border border-[#E4E3DD] bg-[#F2F0EA] p-2">
          <AdminSidebarNav />
        </aside>

        <main className="min-w-0">{children}</main>
      </div>
    </div>
  );
}
