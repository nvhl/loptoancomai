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
    <div className="min-h-screen bg-[#EEF2F7] text-[#0F172A]">
      <header className="sticky top-0 z-30 border-b border-[#D5DDE8] bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
        <div
          className={`mx-auto flex items-center justify-between gap-3 px-3 py-2 sm:gap-4 sm:px-6 sm:py-2.5 ${
            isGradingWorkspace ? "max-w-[1640px]" : "max-w-[1440px]"
          }`}
        >
          <Link
            href="/admin"
            className="flex min-h-[44px] min-w-0 items-center gap-2.5 sm:min-h-[38px]"
          >
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#1D4ED8] text-white shadow-xs">
              <GraduationCap className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <p className="truncate text-sm font-bold leading-tight text-[#0F172A]">
                {brandName}
              </p>
              <p className="text-[11px] font-medium text-[#475569]">
                Không gian quản trị giáo viên
              </p>
            </div>
          </Link>

          <div className="flex items-center gap-2 sm:gap-3">
            <div className="hidden border-r border-[#E2E8F0] pr-3 text-right sm:block">
              <p className="text-sm font-semibold leading-tight text-[#0F172A]">
                {teacherFullName}
              </p>
              <p className="text-[11px] text-[#475569]">Giáo viên quản trị</p>
            </div>
            <Link
              href="/change-password"
              title="Đổi mật khẩu"
              aria-label="Đổi mật khẩu"
              className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs font-medium text-[#334155] transition-colors hover:border-[#94A3B8] hover:bg-[#F8FAFC] hover:text-[#0F172A] sm:min-h-[36px] sm:min-w-0 sm:px-3"
            >
              <KeyRound className="h-3.5 w-3.5 text-[#475569]" />
              <span className="hidden sm:inline">Đổi MK</span>
            </Link>
            <LogoutButton scope="tenant" />
          </div>
        </div>

        {/* Compact horizontal navigation strip on mobile/tablet so content stays above the fold */}
        {!isGradingWorkspace && (
          <div className="border-t border-[#E2E8F0] bg-[#F8FAFC] px-3 py-1.5 lg:hidden">
            <AdminSidebarNav variant="horizontal" />
          </div>
        )}
      </header>

      {isGradingWorkspace ? (
        <main className="mx-auto min-w-0 max-w-[1640px] px-4 py-4 sm:px-6">
          {children}
        </main>
      ) : (
        <div className="mx-auto flex max-w-[1440px] min-w-0">
          <aside className="hidden w-[240px] shrink-0 border-r border-[#D5DDE8] bg-white lg:sticky lg:top-[57px] lg:block lg:h-[calc(100vh-57px)] lg:overflow-y-auto">
            <div className="p-3">
              <AdminSidebarNav variant="sidebar" />
            </div>
          </aside>

          <main className="min-w-0 flex-1 px-4 py-5 sm:px-6 sm:py-6 lg:px-8">
            <div className="mx-auto max-w-[1120px] min-w-0">{children}</div>
          </main>
        </div>
      )}
    </div>
  );
}
