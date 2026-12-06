import type { ReactNode } from "react";
import Link from "next/link";
import { InvoiceStatus, UserRole } from "@prisma/client";
import { GraduationCap, KeyRound } from "lucide-react";
import { db } from "@/lib/db";
import { LogoutButton } from "@/app/(auth)/_components/LogoutButton";
import { StudentHeaderNav } from "@/app/(student)/student/_components/StudentHeaderNav";
import { requireActiveTenantShell } from "@/modules/tenant/context";
import { ensureStudentTuitionInvoices } from "@/modules/tuition/service";

export const dynamic = "force-dynamic";

export default async function StudentLayout({
  children,
}: {
  children: ReactNode;
}) {
  const { tenant, session, brandName } = await requireActiveTenantShell("/student");

  let pendingTuitionCount = 0;
  if (session.user.role === UserRole.STUDENT) {
    try {
      await ensureStudentTuitionInvoices(db, {
        tenantId: tenant.id,
        userId: session.user.id,
      });
    } catch {
      // Never crash layout on transient DB or advisory-lock contention
    }
    pendingTuitionCount = await db.tuitionInvoice.count({
      where: {
        tenantId: tenant.id,
        userId: session.user.id,
        status: { in: [InvoiceStatus.UNPAID, InvoiceStatus.REJECTED] },
      },
    });
  }

  return (
    <div className="min-h-screen bg-[#EEF2F7] text-[#0F172A]">
      <header className="sticky top-0 z-20 border-b border-[#D5DDE8] bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-2 gap-y-1.5 px-3 py-2 sm:gap-x-4 sm:gap-y-2 sm:px-6 sm:py-2.5">
          <Link
            href="/student"
            className="order-1 flex min-h-[44px] min-w-0 flex-1 items-center gap-2 sm:min-h-[36px] sm:gap-2.5 lg:flex-initial"
          >
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#1D4ED8] text-white shadow-xs">
              <GraduationCap className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <p className="truncate text-sm font-bold leading-tight text-[#0F172A]">
                {brandName}
              </p>
              <p className="truncate text-[11px] font-medium text-[#475569]">Góc học tập</p>
            </div>
          </Link>

          <div className="order-3 w-full border-t border-[#E2E8F0] pt-1.5 lg:order-2 lg:w-auto lg:border-t-0 lg:pt-0">
            <StudentHeaderNav pendingTuitionCount={pendingTuitionCount} />
          </div>

          <div className="order-2 flex shrink-0 items-center gap-1.5 sm:gap-3 lg:order-3">
            <div className="hidden border-r border-[#E2E8F0] pr-3 text-right sm:block">
              <p className="text-sm font-semibold leading-tight text-[#0F172A]">
                {session.user.fullName}
              </p>
              <p className="text-[11px] text-[#475569]">Học sinh</p>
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
      </header>

      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6">{children}</main>
    </div>
  );
}
