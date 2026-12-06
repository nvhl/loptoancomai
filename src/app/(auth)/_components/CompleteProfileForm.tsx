"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  BookOpen,
  Info,
  Link2,
  Loader2,
  Lock,
  Phone,
  User,
} from "lucide-react";
import { PasswordInput } from "./PasswordInput";

interface CompleteProfileFormProps {
  initialFullName: string;
  nextPath?: string | null;
}

export function CompleteProfileForm({
  initialFullName,
  nextPath = null,
}: CompleteProfileFormProps) {
  const router = useRouter();
  const [fullName, setFullName] = useState(initialFullName);
  const [phone, setPhone] = useState("");
  const [schoolGrade, setSchoolGrade] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  // Account linking state when entered phone already belongs to another account in this tenant
  const [linkMode, setLinkMode] = useState(false);
  const [linkPassword, setLinkPassword] = useState("");
  const [linkError, setLinkError] = useState<string | null>(null);
  const [linkLoading, setLinkLoading] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setLinkError(null);

    if (fullName.trim().length < 2) {
      setError("Họ và tên phải có ít nhất 2 ký tự.");
      return;
    }

    setLoading(true);
    try {
      const response = await fetch("/api/auth/complete-profile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fullName: fullName.trim(),
          phone,
          schoolGrade: schoolGrade.trim() || undefined,
          ...(nextPath ? { next: nextPath } : {}),
        }),
      });
      const data = (await response.json()) as {
        error?: string;
        code?: string;
        redirectTo?: string;
      };

      if (!response.ok) {
        if (response.status === 409 && data.code === "PHONE_ALREADY_REGISTERED") {
          setLinkMode(true);
          setLinkPassword("");
          setError(null);
          return;
        }
        setError(data.error ?? "Cập nhật hồ sơ không thành công.");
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

  async function handleLinkSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLinkError(null);

    if (!linkPassword) {
      setLinkError("Vui lòng nhập mật khẩu của tài khoản hiện có.");
      return;
    }

    setLinkLoading(true);
    try {
      const response = await fetch("/api/auth/complete-profile/link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          phone,
          password: linkPassword,
          schoolGrade: schoolGrade.trim() || undefined,
          ...(nextPath ? { next: nextPath } : {}),
        }),
      });
      const data = (await response.json()) as {
        error?: string;
        redirectTo?: string;
      };

      if (!response.ok) {
        setLinkError(
          data.error ?? "Không thể liên kết tài khoản. Vui lòng thử lại."
        );
        return;
      }

      router.push(data.redirectTo ?? "/student");
      router.refresh();
    } catch {
      setLinkError("Không thể kết nối máy chủ. Vui lòng thử lại.");
    } finally {
      setLinkLoading(false);
    }
  }

  if (linkMode) {
    return (
      <div className="space-y-4">
        <div className="rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] p-4 text-sm text-[#18181B]">
          <div className="flex items-start gap-2.5">
            <Link2
              className="mt-0.5 h-5 w-5 shrink-0 text-[#1D4ED8]"
              aria-hidden="true"
            />
            <div className="space-y-1.5">
              <p className="font-semibold text-[#18181B]">
                Số điện thoại này đã có tài khoản trong lớp học
              </p>
              <p className="text-xs leading-relaxed text-[#52525B]">
                Số điện thoại{" "}
                <strong className="font-sans tabular-nums text-[#18181B]">
                  {phone}
                </strong>{" "}
                đã được đăng ký trước đó hoặc do giáo viên tạo sẵn từ danh sách
                lớp. Nhập mật khẩu tài khoản đó để liên kết với Google hiện tại.
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-start gap-2 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-3.5 py-2.5 text-xs text-[#92400E]">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#B45309]" />
          <span>
            Nếu tài khoản được giáo viên nhập từ danh sách lớp và bạn chưa đổi
            mật khẩu, mật khẩu mặc định thường là <strong>123456</strong>.
          </span>
        </div>

        {linkError ? (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-3 text-sm text-[#B91C1C]"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{linkError}</span>
          </div>
        ) : null}

        <form onSubmit={handleLinkSubmit} className="space-y-4">
          <div>
            <label
              htmlFor="link-password"
              className="mb-1.5 block text-sm font-medium text-[#18181B]"
            >
              Mật khẩu tài khoản SĐT{" "}
              <span className="tabular-nums">{phone}</span>
            </label>
            <PasswordInput
              id="link-password"
              name="password"
              autoComplete="current-password"
              required
              value={linkPassword}
              onChange={(e) => setLinkPassword(e.target.value)}
              placeholder="Nhập mật khẩu hiện có"
              leadingIcon={<Lock className="h-4 w-4" />}
            />
          </div>

          <button
            type="submit"
            disabled={linkLoading}
            className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#1D4ED8] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[#1E40AF] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {linkLoading ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Link2 className="h-4 w-4" />
            )}
            <span>
              {linkLoading
                ? "Đang liên kết..."
                : "Xác nhận & liên kết tài khoản"}
            </span>
          </button>
        </form>

        <div className="pt-1">
          <button
            type="button"
            onClick={() => {
              setLinkMode(false);
              setLinkError(null);
              setLinkPassword("");
            }}
            className="inline-flex min-h-[44px] w-full items-center justify-center rounded-xl border border-[#D5DDE8] bg-white px-4 py-2 text-sm font-medium text-[#18181B] transition hover:border-[#94A3B8] hover:bg-[#F1F5F9]"
          >
            Đổi số điện thoại khác
          </button>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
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
          htmlFor="profile-fullname"
          className="mb-1.5 block text-sm font-medium text-[#18181B]"
        >
          Họ và tên <span className="text-[#B91C1C]">*</span>
        </label>
        <div className="relative">
          <User className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#52525B]" />
          <input
            id="profile-fullname"
            name="fullName"
            type="text"
            autoComplete="name"
            required
            minLength={2}
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            placeholder="Nguyễn Văn An"
            className="min-h-[44px] w-full rounded-xl border border-[#D5DDE8] bg-white py-2.5 pl-9 pr-3.5 text-sm text-[#18181B] placeholder:text-[#52525B]/80 hover:border-[#94A3B8] focus:border-[#1D4ED8] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/15"
          />
        </div>
      </div>

      <div>
        <label
          htmlFor="profile-phone"
          className="mb-1.5 block text-sm font-medium text-[#18181B]"
        >
          Số điện thoại phụ huynh <span className="text-[#B91C1C]">*</span>
        </label>
        <div className="relative">
          <Phone className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#52525B]" />
          <input
            id="profile-phone"
            name="phone"
            type="tel"
            autoComplete="tel"
            required
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="0912 345 678"
            className="min-h-[44px] w-full rounded-xl border border-[#D5DDE8] bg-white py-2.5 pl-9 pr-3.5 text-sm text-[#18181B] tabular-nums placeholder:text-[#52525B]/80 hover:border-[#94A3B8] focus:border-[#1D4ED8] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/15"
          />
        </div>
        <p className="mt-1 text-xs text-[#52525B]">
          Ưu tiên nhập SĐT phụ huynh dùng Zalo để giáo viên xác nhận lớp, báo
          chuyên cần và đối chiếu học phí.
        </p>
      </div>

      <div>
        <label
          htmlFor="profile-grade"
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
            id="profile-grade"
            name="schoolGrade"
            type="text"
            value={schoolGrade}
            onChange={(e) => setSchoolGrade(e.target.value)}
            placeholder="VD: 12A1 - THPT Chu Văn An"
            className="min-h-[44px] w-full rounded-xl border border-[#D5DDE8] bg-white py-2.5 pl-9 pr-3.5 text-sm text-[#18181B] placeholder:text-[#52525B]/80 hover:border-[#94A3B8] focus:border-[#1D4ED8] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/15"
          />
        </div>
      </div>

      <button
        type="submit"
        disabled={loading}
        className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#1D4ED8] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[#1E40AF] disabled:cursor-not-allowed disabled:opacity-60"
      >
        {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
        <span>{loading ? "Đang lưu hồ sơ..." : "Hoàn tất và vào học"}</span>
      </button>
    </form>
  );
}
