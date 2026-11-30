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

export function StudentHeaderNav() {
  const pathname = usePathname();

  return (
    <nav
      aria-label="Điều hướng học sinh"
      className="flex items-center gap-1.5 sm:gap-2"
    >
      {STUDENT_NAV_ITEMS.map((item) => {
        const Icon = item.icon;
        const active = isNavActive(pathname, item.href);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors duration-150 sm:min-h-[36px] sm:gap-2 sm:px-3 sm:text-sm ${
              active
                ? "bg-[#EFF6FF] font-semibold text-[#1D4ED8]"
                : "text-[#52525B] hover:bg-[#F2F0EA] hover:text-[#18181B]"
            }`}
          >
            <Icon className="h-4 w-4 shrink-0" />
            <span>{item.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}
