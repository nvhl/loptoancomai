"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  BarChart3,
  BookOpen,
  CalendarCheck2,
  FileCheck2,
  Globe,
  LayoutDashboard,
  Wallet,
} from "lucide-react";

const ADMIN_NAV_ITEMS = [
  { label: "Tổng quan", href: "/admin", icon: LayoutDashboard },
  { label: "Khóa & Lớp học", href: "/admin/courses", icon: BookOpen },
  { label: "Đề & Chấm bài", href: "/admin/exams", icon: FileCheck2 },
  { label: "Điểm danh", href: "/admin/attendance", icon: CalendarCheck2 },
  { label: "Thương hiệu", href: "/admin/branding", icon: Globe },
  { label: "Báo cáo & Leads", href: "/admin/reports", icon: BarChart3 },
  { label: "Học phí", href: null, icon: Wallet },
] as const;

function isRouteActive(pathname: string, href: string): boolean {
  if (href === "/admin") {
    return pathname === "/admin";
  }
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function AdminSidebarNav() {
  const pathname = usePathname();

  return (
    <nav
      aria-label="Điều hướng giáo viên"
      className="flex gap-2 overflow-x-auto md:flex-col md:overflow-visible"
    >
      {ADMIN_NAV_ITEMS.map((item) => {
        const Icon = item.icon;
        if (item.href) {
          const active = isRouteActive(pathname, item.href);
          return (
            <Link
              key={item.label}
              href={item.href}
              aria-current={active ? "page" : undefined}
              className={`flex min-h-[44px] shrink-0 items-center justify-between gap-2.5 rounded-lg px-3 py-2 text-sm transition-colors duration-150 ${
                active
                  ? "bg-[#EFF6FF] font-semibold text-[#1D4ED8]"
                  : "font-medium text-[#18181B] hover:bg-white/70"
              }`}
            >
              <span className="flex items-center gap-2.5">
                <Icon
                  className={`h-4 w-4 shrink-0 ${
                    active ? "text-[#1D4ED8]" : "text-[#52525B]"
                  }`}
                />
                <span>{item.label}</span>
              </span>
            </Link>
          );
        }

        return (
          <div
            key={item.label}
            aria-disabled="true"
            className="hidden min-h-[44px] items-center justify-between gap-2 rounded-lg px-3 py-2 text-sm font-medium text-[#52525B]/60 md:flex"
          >
            <span className="flex items-center gap-2.5">
              <Icon className="h-4 w-4 shrink-0" />
              <span>{item.label}</span>
            </span>
            <span className="whitespace-nowrap shrink-0 rounded border border-[#E4E3DD] bg-[#F8F7F4] px-1.5 py-0.5 text-[11px] font-medium text-[#52525B]">
              Sắp mở
            </span>
          </div>
        );
      })}
    </nav>
  );
}
