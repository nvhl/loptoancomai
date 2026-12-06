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
  brandLabel = "Web Dạy Học",
  children,
  footer,
}: AuthShellProps) {
  const showBrandSubtitle =
    Boolean(brandLabel) &&
    !title.toLowerCase().includes(brandLabel.toLowerCase());

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-[#EEF2F7] px-4 py-10 sm:py-16">
      <div className="w-full max-w-[440px]">
        <div className="mb-6 flex flex-col items-center text-center">
          <div className="mb-3.5 flex h-12 w-12 items-center justify-center rounded-xl bg-[#1D4ED8] text-white shadow-[0_6px_18px_-4px_rgba(29,78,216,0.45)]">
            <GraduationCap className="h-6 w-6" />
          </div>
          <h1 className="text-2xl font-bold tracking-[-0.02em] text-[#0F172A]">
            {title}
          </h1>
          {showBrandSubtitle ? (
            <p className="mt-1 text-xs font-semibold text-[#1D4ED8]">
              {brandLabel}
            </p>
          ) : null}
          <p className="mt-1.5 text-sm text-[#475569]">{subtitle}</p>
        </div>

        <div className="rounded-2xl border border-[#CBD5E1] bg-white p-5 shadow-[0_12px_36px_-12px_rgba(15,23,42,0.10)] sm:p-7">
          {children}
        </div>

        {footer ? (
          <div className="mt-5 text-center text-sm text-[#475569]">
            {footer}
          </div>
        ) : null}
      </div>
    </main>
  );
}
