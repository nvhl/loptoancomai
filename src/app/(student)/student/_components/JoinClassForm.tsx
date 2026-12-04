"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, CheckCircle2, Clock, KeyRound, Loader2 } from "lucide-react";

const JOIN_CODE_PATTERN = /^[A-Z0-9_-]{1,32}$/;

function sanitizeJoinCodeParam(raw: string | null): string | null {
  if (!raw) return null;
  const normalized = raw.trim().toUpperCase();
  return JOIN_CODE_PATTERN.test(normalized) ? normalized : null;
}

interface JoinClassResponse {
  id: string;
  classGroupId: string;
  status: "ACTIVE" | "PENDING" | "SUSPENDED";
  created: boolean;
  classGroup: {
    id: string;
    name: string;
    joinCode: string;
    course: {
      id: string;
      title: string;
    };
  };
}

export function JoinClassForm() {
  const router = useRouter();
  const [joinCode, setJoinCode] = useState("");
  const [prefilledNotice, setPrefilledNotice] = useState<string | null>(null);
  const prefilledFromUrlRef = useRef(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [result, setResult] = useState<JoinClassResponse | null>(null);

  useEffect(() => {
    if (prefilledFromUrlRef.current) return;
    prefilledFromUrlRef.current = true;
    const rawParam = new URLSearchParams(window.location.search).get(
      "joinCode"
    );
    const safeCode = sanitizeJoinCodeParam(rawParam);
    if (safeCode) {
      setJoinCode((prev) => (prev.trim() ? prev : safeCode));
      setPrefilledNotice(safeCode);
    }
  }, []);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage(null);
    setResult(null);

    const trimmed = joinCode.trim();
    if (!trimmed) {
      setErrorMessage("Vui lòng nhập mã lớp do giáo viên cung cấp.");
      return;
    }

    setSubmitting(true);
    try {
      const response = await fetch("/api/student/join-class", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ joinCode: trimmed }),
      });

      const payload = (await response.json().catch(() => null)) as
        | (JoinClassResponse & { error?: string })
        | { error?: string }
        | null;

      if (!response.ok) {
        setErrorMessage(
          payload && typeof payload.error === "string" && payload.error.trim()
            ? payload.error
            : "Không thể tham gia lớp học. Vui lòng kiểm tra lại mã lớp."
        );
        return;
      }

      if (payload && "classGroupId" in payload) {
        setResult(payload);
      }
      setJoinCode("");
      setPrefilledNotice(null);
      const currentUrl = new URL(window.location.href);
      if (currentUrl.searchParams.has("joinCode")) {
        currentUrl.searchParams.delete("joinCode");
        const nextSearch = currentUrl.searchParams.toString();
        window.history.replaceState(
          null,
          "",
          `${currentUrl.pathname}${nextSearch ? `?${nextSearch}` : ""}${currentUrl.hash}`
        );
      }
      router.refresh();
    } catch {
      setErrorMessage("Không thể kết nối máy chủ. Vui lòng thử lại.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section
      aria-labelledby="join-class-heading"
      className="rounded-xl border border-[#E4E3DD] bg-white p-5"
    >
      <div className="flex items-start gap-3">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#E4E3DD] bg-[#F8F7F4] text-[#1D4ED8]">
          <KeyRound className="h-4 w-4" />
        </div>
        <div className="min-w-0 flex-1">
          <h2
            id="join-class-heading"
            className="text-base font-semibold tracking-[-0.01em] text-[#18181B]"
          >
            Tham gia lớp bằng mã lớp
          </h2>
          <p className="mt-0.5 text-sm text-[#52525B]">
            Nhập mã lớp từ giáo viên để đăng ký vào ca học và mở danh sách bài giảng.
          </p>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="mt-4 space-y-3" noValidate>
        <div>
          <label
            htmlFor="joinCodeInput"
            className="block text-sm font-medium text-[#18181B]"
          >
            Mã lớp học
          </label>
          <div className="mt-1.5 flex flex-col gap-2 sm:flex-row sm:items-center">
            <input
              id="joinCodeInput"
              name="joinCode"
              type="text"
              value={joinCode}
              onChange={(event) => setJoinCode(event.target.value)}
              placeholder="Ví dụ: TOAN12A"
              autoComplete="off"
              spellCheck={false}
              disabled={submitting}
              className="min-h-[44px] w-full rounded-lg border border-[#E4E3DD] bg-white px-3.5 py-2 font-mono text-sm uppercase tracking-wide text-[#18181B] placeholder:normal-case placeholder:tracking-normal placeholder:text-[#52525B] focus:border-[#1D4ED8] focus:outline-none disabled:bg-[#F8F7F4] sm:max-w-xs"
            />
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-lg bg-[#1D4ED8] px-4 py-2 text-sm font-medium text-white transition-colors duration-150 hover:bg-[#1E40AF] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {submitting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <KeyRound className="h-4 w-4" />
              )}
              <span>{submitting ? "Đang xử lý..." : "Tham gia lớp"}</span>
            </button>
          </div>
        </div>

        {prefilledNotice && !result ? (
          <p className="text-xs font-medium text-[#1D4ED8]">
            Mã lớp <span className="font-mono font-bold">{prefilledNotice}</span> đã được điền sẵn — nhấn &ldquo;Tham gia lớp&rdquo; để xác nhận.
          </p>
        ) : null}

        {errorMessage && (
          <div
            role="alert"
            className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-sm text-[#B91C1C]"
          >
            {errorMessage}
          </div>
        )}

        {result && result.status === "ACTIVE" && (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#A7F3D0] bg-[#ECFDF5] px-3.5 py-2.5 text-sm text-[#047857]"
          >
            <span className="flex items-center gap-2 font-medium">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>
                {result.created
                  ? `Đã tham gia lớp ${result.classGroup.name} thuộc khóa ${result.classGroup.course.title}.`
                  : `Bạn đang theo học lớp ${result.classGroup.name} thuộc khóa ${result.classGroup.course.title}.`}
              </span>
            </span>
            <Link
              href={`/student/classes/${result.classGroupId}`}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-[#047857] px-3.5 py-2 text-sm font-medium text-white transition-colors duration-150 hover:bg-[#065F46] sm:min-h-[36px]"
            >
              <span>Vào học</span>
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        )}

        {result && result.status === "PENDING" && (
          <div
            role="status"
            className="flex items-center gap-2 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-3.5 py-2.5 text-sm font-medium text-[#B45309]"
          >
            <Clock className="h-4 w-4 shrink-0" />
            <span>
              {result.created
                ? `Đã gửi yêu cầu tham gia lớp ${result.classGroup.name}. Vui lòng chờ giáo viên duyệt.`
                : `Yêu cầu tham gia lớp ${result.classGroup.name} đang chờ giáo viên duyệt.`}
            </span>
          </div>
        )}
      </form>
    </section>
  );
}
