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
          ? "inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl border border-[#D5DDE8] bg-white px-4 py-2 text-sm font-medium text-[#18181B] transition hover:border-[#94A3B8] hover:bg-[#F1F5F9] disabled:opacity-60"
          : "inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-[#D5DDE8] bg-white px-3 py-1.5 text-xs font-medium text-[#52525B] transition hover:border-[#94A3B8] hover:bg-[#F1F5F9] hover:text-[#18181B] disabled:opacity-60 sm:min-h-[36px]"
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
