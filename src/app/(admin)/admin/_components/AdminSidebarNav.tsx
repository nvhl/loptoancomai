"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  BarChart3,
  BookOpen,
  CalendarCheck2,
  ChevronDown,
  FileCheck2,
  Globe,
  LayoutDashboard,
  Wallet,
} from "lucide-react";

const ADMIN_NAV_GROUPS = [
  {
    title: "Vận hành lớp học",
    items: [
      { label: "Tổng quan", href: "/admin", icon: LayoutDashboard },
      { label: "Khóa & Lớp học", href: "/admin/courses", icon: BookOpen },
      { label: "Điểm danh", href: "/admin/attendance", icon: CalendarCheck2 },
      { label: "Học phí", href: "/admin/tuition", icon: Wallet },
    ],
  },
  {
    title: "Khảo thí & Đánh giá",
    items: [
      { label: "Đề & Chấm bài", href: "/admin/exams", icon: FileCheck2 },
      { label: "Báo cáo & Thi thử", href: "/admin/reports", icon: BarChart3 },
    ],
  },
  {
    title: "Cổng tuyển sinh",
    items: [{ label: "Thương hiệu", href: "/admin/branding", icon: Globe }],
  },
] as const;

const ALL_ADMIN_NAV_ITEMS = ADMIN_NAV_GROUPS.flatMap((g) => [...g.items]);

function isRouteActive(pathname: string, href: string): boolean {
  if (href === "/admin") {
    return pathname === "/admin";
  }
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function AdminSidebarNav({
  variant = "sidebar",
}: {
  variant?: "sidebar" | "horizontal";
}) {
  const pathname = usePathname() ?? "";
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    setMobileMenuOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMobileMenuOpen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [mobileMenuOpen]);

  if (variant === "horizontal") {
    const activeItem =
      ALL_ADMIN_NAV_ITEMS.find((item) => isRouteActive(pathname, item.href)) ??
      ALL_ADMIN_NAV_ITEMS[0];
    const ActiveIcon = activeItem.icon;

    return (
      <>
        {/* Mobile (< md): compact zero-scroll Active Section Switcher + 2-column grouped sheet */}
        <div className="relative md:hidden">
          <button
            type="button"
            aria-expanded={mobileMenuOpen}
            aria-controls="admin-mobile-nav-panel"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            className="flex min-h-[44px] w-full cursor-pointer items-center justify-between gap-2 rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-semibold text-[#0F172A] shadow-2xs transition-colors hover:bg-[#F8FAFC]"
          >
            <span className="flex min-w-0 items-center gap-2">
              <ActiveIcon className="h-4 w-4 shrink-0 text-[#1D4ED8]" />
              <span className="shrink-0 font-medium text-[#475569]">
                Danh mục:
              </span>
              <span className="truncate font-semibold text-[#1D4ED8]">
                {activeItem.label}
              </span>
            </span>
            <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-[#EFF6FF] px-2 py-1 text-[11px] font-semibold text-[#1D4ED8]">
              <span>Đổi mục</span>
              <ChevronDown
                className={`h-3.5 w-3.5 transition-transform duration-150 ${
                  mobileMenuOpen ? "rotate-180" : ""
                }`}
              />
            </span>
          </button>

          {mobileMenuOpen ? (
            <>
              <div
                aria-hidden="true"
                onClick={() => setMobileMenuOpen(false)}
                className="fixed inset-0 top-[108px] z-20 bg-[#0F172A]/25"
              />
              <nav
                id="admin-mobile-nav-panel"
                aria-label="Điều hướng giáo viên"
                className="relative z-30 mt-2 space-y-2.5 rounded-xl border border-[#CBD5E1] bg-white p-3 shadow-lg"
              >
                {ADMIN_NAV_GROUPS.map((group) => (
                  <div key={group.title} className="space-y-1.5">
                    <p className="px-1 text-[11px] font-semibold uppercase tracking-[0.05em] text-[#475569]">
                      {group.title}
                    </p>
                    <div className="grid grid-cols-2 gap-1.5">
                      {group.items.map((item) => {
                        const Icon = item.icon;
                        const active = isRouteActive(pathname, item.href);
                        const spanFull = group.items.length === 1;
                        return (
                          <Link
                            key={item.href}
                            href={item.href}
                            aria-current={active ? "page" : undefined}
                            onClick={() => setMobileMenuOpen(false)}
                            className={`flex min-h-[44px] items-center gap-2 rounded-lg px-2.5 py-2 text-xs leading-tight transition-colors duration-150 ${
                              spanFull ? "col-span-2" : ""
                            } ${
                              active
                                ? "bg-[#EFF6FF] font-semibold text-[#1D4ED8] ring-1 ring-inset ring-[#BFDBFE]"
                                : "border border-[#E2E8F0] bg-[#F8FAFC]/70 font-medium text-[#334155] hover:bg-[#F1F5F9] hover:text-[#0F172A]"
                            }`}
                          >
                            <Icon
                              className={`h-4 w-4 shrink-0 ${
                                active ? "text-[#1D4ED8]" : "text-[#475569]"
                              }`}
                            />
                            <span className="min-w-0">{item.label}</span>
                          </Link>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </nav>
            </>
          ) : null}
        </div>

        {/* Tablet (md..lg): wrapped zero-scroll navigation bar */}
        <nav
          aria-label="Điều hướng giáo viên"
          className="hidden md:flex md:flex-wrap md:items-center md:gap-1"
        >
          {ALL_ADMIN_NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = isRouteActive(pathname, item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={`inline-flex min-h-[40px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs transition-colors duration-150 ${
                  active
                    ? "bg-[#EFF6FF] font-semibold text-[#1D4ED8] ring-1 ring-inset ring-[#BFDBFE]"
                    : "font-medium text-[#334155] hover:bg-white hover:text-[#0F172A]"
                }`}
              >
                <Icon
                  className={`h-4 w-4 shrink-0 ${
                    active ? "text-[#1D4ED8]" : "text-[#475569]"
                  }`}
                />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>
      </>
    );
  }

  return (
    <nav aria-label="Điều hướng giáo viên" className="space-y-5">
      {ADMIN_NAV_GROUPS.map((group) => (
        <div key={group.title}>
          <p className="mb-1.5 px-3 text-[11px] font-semibold uppercase tracking-[0.06em] text-[#475569]">
            {group.title}
          </p>
          <div className="space-y-0.5">
            {group.items.map((item) => {
              const Icon = item.icon;
              const active = isRouteActive(pathname, item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={`flex min-h-[40px] w-full items-center gap-2.5 whitespace-nowrap rounded-lg px-3 py-2 text-sm transition-colors duration-150 ${
                    active
                      ? "bg-[#EFF6FF] font-semibold text-[#1D4ED8] ring-1 ring-inset ring-[#BFDBFE]"
                      : "font-medium text-[#334155] hover:bg-[#F1F5F9] hover:text-[#0F172A]"
                  }`}
                >
                  <Icon
                    className={`h-4 w-4 shrink-0 ${
                      active ? "text-[#1D4ED8]" : "text-[#475569]"
                    }`}
                  />
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </div>
        </div>
      ))}
    </nav>
  );
}
