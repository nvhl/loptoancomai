"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { BookOpen, Wallet } from "lucide-react";

const STUDENT_NAV_ITEMS = [
  { label: "Lớp học của tôi", href: "/student", icon: BookOpen },
  { label: "Học phí", href: "/student/tuition", icon: Wallet },
] as const;

function isNavActive(pathname: string, href: string): boolean {
  if (href === "/student") {
    return (
      pathname === "/student" ||
      pathname.startsWith("/student/classes/") ||
      pathname.startsWith("/student/exams/")
    );
  }
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function StudentHeaderNav({
  pendingTuitionCount = 0,
}: {
  pendingTuitionCount?: number;
}) {
  const pathname = usePathname();

  return (
    <nav
      aria-label="Điều hướng học sinh"
      className="grid w-full grid-cols-2 gap-1.5 sm:flex sm:w-auto sm:items-center sm:gap-2"
    >
      {STUDENT_NAV_ITEMS.map((item) => {
        const Icon = item.icon;
        const active = isNavActive(pathname, item.href);
        const showTuitionBadge =
          item.href === "/student/tuition" && pendingTuitionCount > 0;
        const badgeText =
          pendingTuitionCount > 99 ? "99+" : String(pendingTuitionCount);

        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            aria-label={
              showTuitionBadge
                ? `${item.label} (${pendingTuitionCount} khoản cần thanh toán)`
                : undefined
            }
            className={`inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium transition-colors duration-150 sm:min-h-[38px] sm:justify-start sm:gap-2 sm:px-3.5 sm:text-sm ${
              active
                ? "bg-[#EFF6FF] font-semibold text-[#1D4ED8] ring-1 ring-inset ring-[#BFDBFE]"
                : "text-[#475569] hover:bg-[#F1F5F9] hover:text-[#0F172A]"
            }`}
          >
            <Icon className="h-4 w-4 shrink-0" />
            <span>{item.label}</span>
            {showTuitionBadge ? (
              <span className="inline-flex min-w-[1.25rem] items-center justify-center rounded-full bg-[#B91C1C] px-1.5 py-0.5 font-sans text-[11px] font-bold leading-none text-white tabular-nums">
                {badgeText}
              </span>
            ) : null}
          </Link>
        );
      })}
    </nav>
  );
}
