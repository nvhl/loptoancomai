"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  Check,
  Copy,
  ExternalLink,
  Info,
  Loader2,
  Lock,
  Phone,
} from "lucide-react";
import { buildZaloExternalHandoffUrl } from "@/modules/tenant/handoff-url";
import { PasswordInput } from "./PasswordInput";

interface LoginFormProps {
  initialError?: string | null;
  mode?: "tenant" | "super_admin";
  nextPath?: string | null;
  tenantSlug?: string | null;
  isCookieTenant?: boolean;
}

export function LoginForm({
  initialError = null,
  mode = "tenant",
  nextPath = null,
  tenantSlug = null,
  isCookieTenant = false,
}: LoginFormProps) {
  const router = useRouter();
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(initialError);
  const [loading, setLoading] = useState(false);
  const [isZaloWebView, setIsZaloWebView] = useState(false);
  const [externalHandoffHref, setExternalHandoffHref] = useState("");
  const [copiedPageLink, setCopiedPageLink] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);

  const isSuperAdmin = mode === "super_admin";
  const googleHref = nextPath
    ? `/api/auth/google?next=${encodeURIComponent(nextPath)}`
    : "/api/auth/google";

  useEffect(() => {
    setIsZaloWebView(/Zalo/i.test(navigator.userAgent));
    setExternalHandoffHref(
      buildZaloExternalHandoffUrl(window.location.href, {
        tenantSlug,
        isCookieTenant,
      })
    );
  }, [tenantSlug, isCookieTenant]);

  async function handleCopyPageLink() {
    setCopyError(null);
    const targetUrl =
      externalHandoffHref ||
      buildZaloExternalHandoffUrl(window.location.href, {
        tenantSlug,
        isCookieTenant,
      });
    try {
      await navigator.clipboard.writeText(targetUrl);
      setCopiedPageLink(true);
      setTimeout(() => setCopiedPageLink(false), 2000);
    } catch {
      setCopyError(
        "Không thể tự động sao chép. Vui lòng nhấn giữ và sao chép đường dẫn bên dưới."
      );
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setLoading(true);

    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          phone,
          password,
          scope: mode,
          ...(nextPath ? { next: nextPath } : {}),
        }),
      });
      const data = (await response.json()) as {
        error?: string;
        redirectTo?: string;
      };

      if (!response.ok) {
        setError(data.error ?? "Đăng nhập không thành công.");
        return;
      }

      router.push(
        data.redirectTo ?? (isSuperAdmin ? "/super-admin" : "/student")
      );
      router.refresh();
    } catch {
      setError("Không thể kết nối máy chủ. Vui lòng thử lại.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-5">
      {error ? (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-3 text-sm text-[#B91C1C]"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      ) : null}

      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label
            htmlFor="login-phone"
            className="mb-1.5 block text-sm font-medium text-[#18181B]"
          >
            Số điện thoại
          </label>
          <div className="relative">
            <Phone className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#52525B]" />
            <input
              id="login-phone"
              name="phone"
              type="tel"
              autoComplete="tel"
              required
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="0912 345 678"
              className="min-h-[44px] w-full rounded-xl border border-[#C2CDD9] bg-white py-2.5 pl-9 pr-3.5 text-sm text-[#0F172A] tabular-nums placeholder:text-[#64748B] hover:border-[#94A3B8] focus:border-[#1D4ED8] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/15"
            />
          </div>
          {!isSuperAdmin && (
            <p className="mt-1 text-xs text-[#52525B]">
              Học sinh đăng nhập bằng SĐT phụ huynh đã đăng ký.
            </p>
          )}
        </div>

        <div>
          <label
            htmlFor="login-password"
            className="mb-1.5 block text-sm font-medium text-[#18181B]"
          >
            Mật khẩu
          </label>
          <PasswordInput
            id="login-password"
            name="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Nhập mật khẩu"
            leadingIcon={<Lock className="h-4 w-4" />}
          />
          {!isSuperAdmin && (
            <p className="mt-1.5 flex items-start gap-1.5 text-xs leading-relaxed text-[#52525B]">
              <Info
                className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#1D4ED8]"
                aria-hidden="true"
              />
              <span>
                Quên mật khẩu? Liên hệ giáo viên để được cấp lại mật khẩu mặc
                định.
              </span>
            </p>
          )}
        </div>

        <button
          type="submit"
          disabled={loading}
          className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#1D4ED8] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[#1E40AF] disabled:cursor-not-allowed disabled:opacity-60"
        >
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
          <span>{loading ? "Đang đăng nhập..." : "Đăng nhập"}</span>
        </button>
      </form>

      {!isSuperAdmin ? (
        <>
          <div className="relative flex items-center py-1">
            <div className="flex-grow border-t border-[#D5DDE8]" />
            <span className="mx-3 shrink-0 text-xs font-medium text-[#52525B]">
              Hoặc
            </span>
            <div className="flex-grow border-t border-[#D5DDE8]" />
          </div>

          {isZaloWebView ? (
            <div
              role="note"
              className="space-y-3 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-3.5 py-3 text-xs text-[#92400E]"
            >
              <div className="flex items-start gap-2">
                <AlertCircle
                  className="mt-0.5 h-4 w-4 shrink-0 text-[#B45309]"
                  aria-hidden="true"
                />
                <div className="space-y-1">
                  <p className="font-semibold text-[#92400E]">
                    Đăng nhập Google cần mở bằng Safari / Chrome
                  </p>
                  <p className="leading-relaxed text-[#92400E]">
                    Trình duyệt trong Zalo chặn đăng nhập Google (lỗi{" "}
                    <code className="rounded bg-white/80 px-1 py-0.5 font-mono text-xs">
                      403 disallowed_useragent
                    </code>
                    ). Hãy đăng nhập bằng số điện thoại và mật khẩu ở trên, hoặc
                    mở trang này bằng Safari / Chrome để dùng Google.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <a
                  href={externalHandoffHref || "#"}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-[#FDE68A] bg-white px-3 py-2 text-xs font-semibold text-[#92400E] transition hover:bg-[#FEF3C7]/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B45309]/40"
                >
                  <ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>Mở bằng Safari / Chrome</span>
                </a>
                <button
                  type="button"
                  onClick={() => void handleCopyPageLink()}
                  className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-[#FDE68A] bg-white px-3 py-2 text-xs font-semibold text-[#92400E] transition hover:bg-[#FEF3C7]/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B45309]/40"
                >
                  {copiedPageLink ? (
                    <>
                      <Check
                        className="h-3.5 w-3.5 shrink-0 text-[#047857]"
                        aria-hidden="true"
                      />
                      <span>Đã sao chép</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>Sao chép link</span>
                    </>
                  )}
                </button>
              </div>

              {copyError ? (
                <div className="space-y-1.5 pt-0.5">
                  <p className="text-xs font-medium text-[#B91C1C]">
                    {copyError}
                  </p>
                  <input
                    type="text"
                    readOnly
                    value={externalHandoffHref}
                    aria-label="Đường dẫn mở trong trình duyệt ngoài"
                    onFocus={(e) => e.currentTarget.select()}
                    className="min-h-[44px] w-full rounded-lg border border-[#FDE68A] bg-white px-2.5 py-2 font-mono text-xs text-[#18181B] focus:outline-none focus:ring-2 focus:ring-[#B45309]/30 sm:min-h-[36px]"
                  />
                </div>
              ) : null}
            </div>
          ) : (
            <a
              href={googleHref}
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-2.5 rounded-xl border border-[#CBD5E1] bg-white px-4 py-2.5 text-sm font-semibold text-[#0F172A] transition hover:border-[#94A3B8] hover:bg-[#F8FAFC] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8]/20"
            >
              <svg className="h-4 w-4" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="#4285F4"
                  d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z"
                />
                <path
                  fill="#34A853"
                  d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                />
                <path
                  fill="#EA4335"
                  d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                />
              </svg>
              <span>Đăng nhập bằng Google</span>
            </a>
          )}
        </>
      ) : null}
    </div>
  );
}
