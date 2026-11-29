import type { ReactNode } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { BookOpen, ClipboardList, GraduationCap, Wallet } from "lucide-react";
import { LogoutButton } from "@/app/(auth)/_components/LogoutButton";
import { getCurrentSession } from "@/modules/auth/cookies";
import { resolveAccessRedirect } from "@/modules/auth/guards";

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
  const session = await getCurrentSession();
  const redirectPath = resolveAccessRedirect({
    user: session?.user ?? null,
    pathname: "/student",
  });
  if (redirectPath || !session) {
    redirect(redirectPath ?? "/login");
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-6">
            <Link href="/student" className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-600 text-white shadow-sm">
                <GraduationCap className="h-5 w-5" />
              </div>
              <div>
                <p className="text-sm font-bold leading-tight text-slate-900">
                  Web Chấm Bài
                </p>
                <p className="text-xs text-slate-500">Góc học tập</p>
              </div>
            </Link>

            <nav
              aria-label="Điều hướng học sinh"
              className="hidden items-center gap-1 sm:flex"
            >
              {STUDENT_NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                if (item.href) {
                  return (
                    <Link
                      key={item.label}
                      href={item.href}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-blue-50 px-3 py-1.5 text-sm font-semibold text-blue-700"
                    >
                      <Icon className="h-4 w-4" />
                      {item.label}
                    </Link>
                  );
                }
                return (
                  <span
                    key={item.label}
                    aria-disabled="true"
                    className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium text-slate-400"
                  >
                    <Icon className="h-4 w-4" />
                    {item.label}
                  </span>
                );
              })}
            </nav>
          </div>

          <div className="flex items-center gap-3">
            <span className="hidden text-sm font-semibold text-slate-700 sm:inline">
              {session.user.fullName}
            </span>
            <LogoutButton />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 py-6 sm:px-6">{children}</main>
    </div>
  );
}
