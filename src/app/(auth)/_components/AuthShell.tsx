import type { ReactNode } from "react";
import { GraduationCap } from "lucide-react";

interface AuthShellProps {
  title: string;
  subtitle: string;
  brandLabel?: string;
  children: ReactNode;
  footer?: ReactNode;
}

export function AuthShell({
  title,
  subtitle,
  brandLabel = "Web Chấm Bài",
  children,
  footer,
}: AuthShellProps) {
  return (
    <main className="min-h-screen bg-gradient-to-b from-blue-50/70 via-slate-50 to-white px-4 py-10 sm:py-16 flex flex-col items-center justify-center">
      <div className="w-full max-w-md">
        <div className="mb-6 flex flex-col items-center text-center">
          <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-blue-600 text-white shadow-sm">
            <GraduationCap className="h-6 w-6" />
          </div>
          <span className="text-xs font-semibold uppercase tracking-wider text-blue-700">
            {brandLabel}
          </span>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">
            {title}
          </h1>
          <p className="mt-1.5 text-sm text-slate-600">{subtitle}</p>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-7 shadow-sm">
          {children}
        </div>

        {footer ? (
          <div className="mt-5 text-center text-sm text-slate-600">
            {footer}
          </div>
        ) : null}
      </div>
    </main>
  );
}
