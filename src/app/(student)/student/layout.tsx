import type { ReactNode } from "react";
import Link from "next/link";
import { BookOpen, ClipboardList, GraduationCap, Wallet } from "lucide-react";
import { LogoutButton } from "@/app/(auth)/_components/LogoutButton";
import { requireActiveTenantShell } from "@/modules/tenant/context";

export const dynamic = "force-dynamic";

const STUDENT_NAV_ITEMS = [
  { label: "Lớp học của tôi", href: "/student", icon: BookOpen },
  { label: "Phòng thi", href: null, icon: ClipboardList },
  { label: "Học phí", href: null, icon: Wallet },
] as const;

export default async function StudentLayout({
  children,
}: {
  children: ReactNode;
}) {
  const { session, brandName } = await requireActiveTenantShell("/student");

  return (
    <div className="min-h-screen bg-[#F8F7F4] text-[#18181B]">
      <header className="sticky top-0 z-20 border-b border-[#E4E3DD] bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-2.5 sm:px-6">
          <div className="flex min-w-0 items-center gap-5">
            <Link
              href="/student"
              className="flex min-h-[44px] min-w-0 items-center gap-2.5 sm:min-h-[36px]"
            >
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#1D4ED8] text-white">
                <GraduationCap className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold leading-tight text-[#18181B]">
                  {brandName}
                </p>
                <p className="text-xs text-[#52525B]">Góc học tập</p>
              </div>
            </Link>

            <nav
              aria-label="Điều hướng học sinh"
              className="hidden items-center gap-2 sm:flex"
            >
              {STUDENT_NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                if (item.href) {
                  return (
                    <Link
                      key={item.label}
                      href={item.href}
                      aria-current="page"
                      className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-[#EFF6FF] px-3 py-1.5 text-sm font-semibold text-[#1D4ED8] transition-colors duration-150 hover:bg-[#DBEAFE] sm:min-h-[36px]"
                    >
                      <Icon className="h-4 w-4 shrink-0" />
                      <span>{item.label}</span>
                    </Link>
                  );
                }
                return (
                  <span
                    key={item.label}
                    aria-disabled="true"
                    className="inline-flex min-h-[36px] items-center gap-2 rounded-lg px-3 py-1.5 text-sm font-medium text-[#52525B]/60"
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span>{item.label}</span>
                  </span>
                );
              })}
            </nav>
          </div>

          <div className="flex shrink-0 items-center gap-3">
            <div className="hidden text-right sm:block">
              <p className="text-sm font-medium text-[#18181B]">
                {session.user.fullName}
              </p>
              <p className="text-xs text-[#52525B]">Học sinh</p>
            </div>
            <LogoutButton scope="tenant" />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6">{children}</main>
    </div>
  );
}
