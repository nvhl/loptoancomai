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
    <div className="min-h-screen bg-[#F8F7F4] text-[#18181B]">
      <header className="sticky top-0 z-20 border-b border-[#E4E3DD] bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-2.5 sm:px-6">
          <div className="flex min-w-0 items-center gap-3 sm:gap-5">
            <Link
              href="/student"
              className="flex min-h-[44px] min-w-0 items-center gap-2.5 sm:min-h-[36px]"
            >
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#1D4ED8] text-white">
                <GraduationCap className="h-5 w-5" />
              </div>
              <div className="hidden min-w-0 sm:block">
                <p className="truncate text-sm font-semibold leading-tight text-[#18181B]">
                  {brandName}
                </p>
                <p className="text-xs text-[#52525B]">Góc học tập</p>
              </div>
            </Link>

            <StudentHeaderNav pendingTuitionCount={pendingTuitionCount} />
          </div>

          <div className="flex shrink-0 items-center gap-3">
            <div className="hidden text-right sm:block">
              <p className="text-sm font-medium text-[#18181B]">
                {session.user.fullName}
              </p>
              <p className="text-xs text-[#52525B]">Học sinh</p>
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

      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6">{children}</main>
    </div>
  );
}
