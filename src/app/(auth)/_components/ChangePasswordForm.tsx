"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, Info, KeyRound, Loader2, Lock } from "lucide-react";
import { PasswordInput } from "./PasswordInput";

interface ChangePasswordFormProps {
  mustChangePassword: boolean;
  hasExistingPassword?: boolean;
  scope?: "tenant" | "super_admin";
  nextPath?: string | null;
}

export function ChangePasswordForm({
  mustChangePassword,
  hasExistingPassword = true,
  scope,
  nextPath = null,
}: ChangePasswordFormProps) {
  const router = useRouter();
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    if (newPassword.length < 6) {
      setError("Mật khẩu mới phải có ít nhất 6 ký tự.");
      return;
    }

    if (newPassword !== confirmPassword) {
      setError("Mật khẩu xác nhận không khớp.");
      return;
    }

    setLoading(true);
    try {
      const response = await fetch("/api/auth/change-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          currentPassword,
          newPassword,
          ...(scope ? { scope } : {}),
          ...(nextPath ? { next: nextPath } : {}),
        }),
      });
      const data = (await response.json()) as {
        error?: string;
        redirectTo?: string;
      };

      if (!response.ok) {
        setError(data.error ?? "Đổi mật khẩu không thành công.");
        return;
      }

      router.push(
        data.redirectTo ?? (scope === "super_admin" ? "/super-admin" : "/student")
      );
      router.refresh();
    } catch {
      setError("Không thể kết nối máy chủ. Vui lòng thử lại.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {mustChangePassword ? (
        <div className="flex items-start gap-2.5 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-3.5 py-3 text-sm text-[#92400E]">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#B45309]" />
          <span>
            Nếu đây là tài khoản vừa được tạo hoặc cấp lại mật khẩu, mật khẩu
            mặc định hiện tại thường là <strong>123456</strong>. Vui lòng đổi
            sang mật khẩu mới để tiếp tục.
          </span>
        </div>
      ) : null}

      {error ? (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-3 text-sm text-[#B91C1C]"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      ) : null}

      {hasExistingPassword ? (
        <div>
          <label
            htmlFor="current-password"
            className="mb-1.5 block text-sm font-medium text-[#18181B]"
          >
            Mật khẩu hiện tại
          </label>
          <PasswordInput
            id="current-password"
            name="currentPassword"
            autoComplete="current-password"
            required
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            placeholder="Nhập mật khẩu hiện tại"
            leadingIcon={<KeyRound className="h-4 w-4" />}
          />
        </div>
      ) : null}

      <div>
        <label
          htmlFor="new-password"
          className="mb-1.5 block text-sm font-medium text-[#18181B]"
        >
          Mật khẩu mới
        </label>
        <PasswordInput
          id="new-password"
          name="newPassword"
          autoComplete="new-password"
          required
          minLength={6}
          value={newPassword}
          onChange={(e) => setNewPassword(e.target.value)}
          placeholder="Ít nhất 6 ký tự"
          leadingIcon={<Lock className="h-4 w-4" />}
        />
      </div>

      <div>
        <label
          htmlFor="confirm-password"
          className="mb-1.5 block text-sm font-medium text-[#18181B]"
        >
          Xác nhận mật khẩu mới
        </label>
        <PasswordInput
          id="confirm-password"
          name="confirmPassword"
          autoComplete="new-password"
          required
          minLength={6}
          value={confirmPassword}
          onChange={(e) => setConfirmPassword(e.target.value)}
          placeholder="Nhập lại mật khẩu mới"
          leadingIcon={<Lock className="h-4 w-4" />}
        />
      </div>

      <button
        type="submit"
        disabled={loading}
        className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#1D4ED8] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[#1E40AF] disabled:cursor-not-allowed disabled:opacity-60"
      >
        {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
        <span>{loading ? "Đang cập nhật..." : "Cập nhật mật khẩu"}</span>
      </button>
    </form>
  );
}
