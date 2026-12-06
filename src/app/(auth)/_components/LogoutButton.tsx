"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, LogOut } from "lucide-react";

interface LogoutButtonProps {
  scope?: "tenant" | "super_admin";
  fallbackRedirectTo?: string;
}

export function LogoutButton({
  scope,
  fallbackRedirectTo,
}: LogoutButtonProps) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const defaultRedirectTo =
    fallbackRedirectTo ??
    (scope === "super_admin" ? "/login?mode=super-admin" : "/login");

  async function handleLogout() {
    setLoading(true);
    try {
      const response = await fetch("/api/auth/logout", {
        method: "POST",
        headers: scope ? { "Content-Type": "application/json" } : undefined,
        body: scope ? JSON.stringify({ scope }) : undefined,
      });
      const data = (await response.json().catch(() => null)) as {
        redirectTo?: string;
      } | null;
      const targetHref =
        typeof data?.redirectTo === "string" && data.redirectTo.startsWith("/")
          ? data.redirectTo
          : defaultRedirectTo;
      router.push(targetHref);
      router.refresh();
    } catch {
      router.push(defaultRedirectTo);
      router.refresh();
    } finally {
      setLoading(false);
    }
  }

  return (
    <button
      type="button"
      onClick={handleLogout}
      disabled={loading}
      className="inline-flex min-h-[44px] shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs font-medium text-[#334155] transition hover:border-[#94A3B8] hover:bg-[#F8FAFC] hover:text-[#0F172A] disabled:opacity-60 sm:min-h-[36px] sm:px-3"
    >
      {loading ? (
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
      ) : (
        <LogOut className="h-3.5 w-3.5" />
      )}
      <span>Đăng xuất</span>
    </button>
  );
}
