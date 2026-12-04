"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Loader2 } from "lucide-react";

interface CancelGoogleOnboardingButtonProps {
  nextPath?: string | null;
  variant?: "footer" | "inline";
}

export function CancelGoogleOnboardingButton({
  nextPath = null,
  variant = "footer",
}: CancelGoogleOnboardingButtonProps) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);

  async function handleCancel() {
    if (loading) return;
    setLoading(true);
    try {
      const response = await fetch("/api/auth/complete-profile/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(nextPath ? { next: nextPath } : {}),
        }),
      });
      const data = (await response.json().catch(() => null)) as {
        redirectTo?: string;
      } | null;

      router.push(data?.redirectTo ?? "/login");
      router.refresh();
    } finally {
      setLoading(false);
    }
  }

  return (
    <button
      type="button"
      onClick={handleCancel}
      disabled={loading}
      className={
        variant === "inline"
          ? "inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-60"
          : "inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 hover:text-slate-900 disabled:opacity-60"
      }
    >
      {loading ? (
        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
      ) : (
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
      )}
      <span>Hủy &amp; đăng nhập bằng SĐT</span>
    </button>
  );
}
