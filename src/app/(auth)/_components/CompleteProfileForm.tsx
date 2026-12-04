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
        <div className="rounded-xl border border-blue-200 bg-blue-50/70 p-4 text-sm text-slate-800">
          <div className="flex items-start gap-2.5">
            <Link2
              className="mt-0.5 h-5 w-5 shrink-0 text-blue-700"
              aria-hidden="true"
            />
            <div className="space-y-1.5">
              <p className="font-semibold text-slate-900">
                Số điện thoại này đã có tài khoản trong lớp học
              </p>
              <p className="text-xs leading-relaxed text-slate-600">
                Số điện thoại <strong className="font-mono">{phone}</strong> đã
                được đăng ký trước đó hoặc do giáo viên tạo sẵn từ danh sách
                lớp. Nhập mật khẩu tài khoản đó để liên kết với Google hiện tại.
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          <span>
            Nếu tài khoản được giáo viên nhập từ danh sách lớp và bạn chưa đổi
            mật khẩu, mật khẩu mặc định thường là <strong>123456</strong>.
          </span>
        </div>

        {linkError ? (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-700"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{linkError}</span>
          </div>
        ) : null}

        <form onSubmit={handleLinkSubmit} className="space-y-4">
          <div>
            <label
              htmlFor="link-password"
              className="mb-1.5 block text-sm font-medium text-slate-700"
            >
              Mật khẩu tài khoản SĐT {phone}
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
            className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60"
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
            className="inline-flex min-h-[44px] w-full items-center justify-center rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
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
          className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-700"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      ) : null}

      <div>
        <label
          htmlFor="profile-fullname"
          className="mb-1.5 block text-sm font-medium text-slate-700"
        >
          Họ và tên <span className="text-red-500">*</span>
        </label>
        <div className="relative">
          <User className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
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
            className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white py-2.5 pl-9 pr-3.5 text-sm text-slate-900 placeholder:text-slate-500 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
          />
        </div>
      </div>

      <div>
        <label
          htmlFor="profile-phone"
          className="mb-1.5 block text-sm font-medium text-slate-700"
        >
          Số điện thoại phụ huynh <span className="text-red-500">*</span>
        </label>
        <div className="relative">
          <Phone className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            id="profile-phone"
            name="phone"
            type="tel"
            autoComplete="tel"
            required
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="0912 345 678"
            className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white py-2.5 pl-9 pr-3.5 text-sm text-slate-900 placeholder:text-slate-500 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
          />
        </div>
        <p className="mt-1 text-xs text-slate-500">
          Ưu tiên nhập SĐT phụ huynh dùng Zalo để giáo viên xác nhận lớp, báo
          chuyên cần và đối chiếu học phí.
        </p>
      </div>

      <div>
        <label
          htmlFor="profile-grade"
          className="mb-1.5 block text-sm font-medium text-slate-700"
        >
          Lớp / Trường{" "}
          <span className="text-xs font-normal text-[#52525B]">
            (không bắt buộc)
          </span>
        </label>
        <div className="relative">
          <BookOpen className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            id="profile-grade"
            name="schoolGrade"
            type="text"
            value={schoolGrade}
            onChange={(e) => setSchoolGrade(e.target.value)}
            placeholder="VD: 12A1 - THPT Chu Văn An"
            className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white py-2.5 pl-9 pr-3.5 text-sm text-slate-900 placeholder:text-slate-500 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
          />
        </div>
      </div>

      <button
        type="submit"
        disabled={loading}
        className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60"
      >
        {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
        <span>{loading ? "Đang lưu hồ sơ..." : "Hoàn tất và vào học"}</span>
      </button>
    </form>
  );
}
