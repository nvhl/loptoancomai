"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { GraduationCap, KeyRound } from "lucide-react";
import { LogoutButton } from "@/app/(auth)/_components/LogoutButton";
import { AdminSidebarNav } from "@/app/(admin)/admin/_components/AdminSidebarNav";

const GRADING_WORKSPACE_PATH_REGEX = /^\/admin\/exams\/[^/]+\/grading(?:\/|$)/;

interface AdminShellFrameProps {
  brandName: string;
  teacherFullName: string;
  children: ReactNode;
}

export function AdminShellFrame({
  brandName,
  teacherFullName,
  children,
}: AdminShellFrameProps) {
  const pathname = usePathname() ?? "";
  const isGradingWorkspace = GRADING_WORKSPACE_PATH_REGEX.test(pathname);

  return (
    <div className="min-h-screen bg-[#F8F7F4] text-[#18181B]">
      <header className="sticky top-0 z-20 border-b border-[#E4E3DD] bg-white">
        <div
          className={`mx-auto flex items-center justify-between gap-4 px-4 py-3 sm:px-6 ${
            isGradingWorkspace ? "max-w-[1600px]" : "max-w-6xl"
          }`}
        >
          <Link
            href="/admin"
            className="flex min-h-[44px] min-w-0 items-center gap-2.5 sm:min-h-[36px]"
          >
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
                {teacherFullName}
              </p>
              <p className="text-xs text-[#52525B]">Giáo viên quản trị</p>
            </div>
            <Link
              href="/change-password"
              title="Đổi mật khẩu"
              aria-label="Đổi mật khẩu"
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-lg border border-[#E4E3DD] bg-white px-2.5 py-1.5 text-xs font-medium text-[#52525B] transition-colors hover:bg-[#F8F7F4] hover:text-[#18181B] sm:min-h-[36px] sm:min-w-0"
            >
              <KeyRound className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Đổi MK</span>
            </Link>
            <LogoutButton scope="tenant" />
          </div>
        </div>
      </header>

      {isGradingWorkspace ? (
        <main className="mx-auto min-w-0 max-w-[1600px] px-4 py-4 sm:px-6">
          {children}
        </main>
      ) : (
        <div className="mx-auto grid max-w-6xl grid-cols-1 gap-6 px-4 py-6 sm:px-6 md:grid-cols-[232px_minmax(0,1fr)]">
          <aside className="min-w-0 h-fit rounded-xl border border-[#E4E3DD] bg-[#F2F0EA] p-2">
            <AdminSidebarNav />
          </aside>

          <main className="min-w-0">{children}</main>
        </div>
      )}
    </div>
  );
}
