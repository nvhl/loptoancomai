"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  BookOpen,
  KeyRound,
  Loader2,
  Lock,
  Phone,
  User,
} from "lucide-react";
import { PasswordInput } from "./PasswordInput";

interface RegisterFormProps {
  initialJoinCode?: string | null;
  nextPath?: string | null;
}

export function RegisterForm({
  initialJoinCode = null,
  nextPath = null,
}: RegisterFormProps) {
  const router = useRouter();
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [schoolGrade, setSchoolGrade] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    if (password.length < 6) {
      setError("Mật khẩu phải có ít nhất 6 ký tự.");
      return;
    }

    setLoading(true);
    try {
      const response = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fullName,
          phone,
          schoolGrade: schoolGrade.trim() || undefined,
          password,
          ...(initialJoinCode ? { joinCode: initialJoinCode } : {}),
          ...(nextPath ? { next: nextPath } : {}),
        }),
      });
      const data = (await response.json()) as {
        error?: string;
        redirectTo?: string;
      };

      if (!response.ok) {
        setError(data.error ?? "Đăng ký không thành công.");
        return;
      }

      router.push(data.redirectTo ?? "/student");
      router.refresh();
    } catch {
      setError("Không thể kết nối máy chủ. Vui lòng thử lại.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {initialJoinCode ? (
        <div className="flex items-start gap-2.5 rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] px-3.5 py-2.5 text-xs text-[#18181B]">
          <KeyRound
            className="mt-0.5 h-4 w-4 shrink-0 text-[#1D4ED8]"
            aria-hidden="true"
          />
          <span>
            Mã lớp đã chọn:{" "}
            <strong className="font-mono text-[#1D4ED8]">
              {initialJoinCode}
            </strong>{" "}
            — Sẽ tự động điền sẵn sau khi tạo tài khoản.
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

      <div>
        <label
          htmlFor="register-fullname"
          className="mb-1.5 block text-sm font-medium text-[#18181B]"
        >
          Họ và tên <span className="text-[#B91C1C]">*</span>
        </label>
        <div className="relative">
          <User className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#52525B]" />
          <input
            id="register-fullname"
            name="fullName"
            type="text"
            autoComplete="name"
            required
            minLength={2}
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            placeholder="Nguyễn Văn An"
            className="min-h-[44px] w-full rounded-xl border border-[#C2CDD9] bg-white py-2.5 pl-9 pr-3.5 text-sm text-[#0F172A] placeholder:text-[#52525B]/80 hover:border-[#94A3B8] focus:border-[#1D4ED8] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/15"
          />
        </div>
      </div>

      <div>
        <label
          htmlFor="register-phone"
          className="mb-1.5 block text-sm font-medium text-[#18181B]"
        >
          Số điện thoại phụ huynh (đăng nhập &amp; Zalo){" "}
          <span className="text-[#B91C1C]">*</span>
        </label>
        <div className="relative">
          <Phone className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#52525B]" />
          <input
            id="register-phone"
            name="phone"
            type="tel"
            autoComplete="tel"
            required
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="0912 345 678"
            className="min-h-[44px] w-full rounded-xl border border-[#C2CDD9] bg-white py-2.5 pl-9 pr-3.5 text-sm text-[#0F172A] tabular-nums placeholder:text-[#52525B]/80 hover:border-[#94A3B8] focus:border-[#1D4ED8] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/15"
          />
        </div>
        <p className="mt-1 text-xs text-[#52525B]">
          Dùng chung SĐT phụ huynh nếu học sinh chưa có điện thoại riêng để nhận
          báo vắng và phiếu điểm Zalo.
        </p>
      </div>

      <div>
        <label
          htmlFor="register-grade"
          className="mb-1.5 block text-sm font-medium text-[#18181B]"
        >
          Lớp / Trường{" "}
          <span className="text-xs font-normal text-[#52525B]">
            (không bắt buộc)
          </span>
        </label>
        <div className="relative">
          <BookOpen className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#52525B]" />
          <input
            id="register-grade"
            name="schoolGrade"
            type="text"
            value={schoolGrade}
            onChange={(e) => setSchoolGrade(e.target.value)}
            placeholder="VD: 12A1 - THPT Chu Văn An"
            className="min-h-[44px] w-full rounded-xl border border-[#C2CDD9] bg-white py-2.5 pl-9 pr-3.5 text-sm text-[#0F172A] placeholder:text-[#52525B]/80 hover:border-[#94A3B8] focus:border-[#1D4ED8] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/15"
          />
        </div>
      </div>

      <div>
        <label
          htmlFor="register-password"
          className="mb-1.5 block text-sm font-medium text-[#18181B]"
        >
          Mật khẩu <span className="text-[#B91C1C]">*</span>
        </label>
        <PasswordInput
          id="register-password"
          name="password"
          autoComplete="new-password"
          required
          minLength={6}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="Ít nhất 6 ký tự"
          leadingIcon={<Lock className="h-4 w-4" />}
        />
      </div>

      <button
        type="submit"
        disabled={loading}
        className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#1D4ED8] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[#1E40AF] disabled:cursor-not-allowed disabled:opacity-60"
      >
        {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
        <span>{loading ? "Đang tạo tài khoản..." : "Đăng ký tài khoản"}</span>
      </button>
    </form>
  );
}
