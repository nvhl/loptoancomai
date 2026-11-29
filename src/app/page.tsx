import Link from "next/link";
import { UserRole } from "@prisma/client";
import { ArrowRight, GraduationCap, LogIn, UserPlus } from "lucide-react";
import { getCurrentSession } from "@/modules/auth/cookies";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const session = await getCurrentSession();
  const user = session?.user ?? null;

  const isTeacherOrAssistant =
    user?.role === UserRole.TEACHER || user?.role === UserRole.ASSISTANT;
  const dashboardHref = isTeacherOrAssistant ? "/admin" : "/student";
  const dashboardLabel = isTeacherOrAssistant
    ? "Vào trang quản trị"
    : "Vào góc học tập";

  return (
    <main className="min-h-screen bg-gradient-to-b from-blue-50/70 via-slate-50 to-white px-4 py-16 flex items-center justify-center">
      <div className="w-full max-w-xl rounded-2xl border border-slate-200 bg-white p-8 sm:p-10 text-center shadow-sm">
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-blue-600 text-white shadow-sm">
          <GraduationCap className="h-7 w-7" />
        </div>

        <h1 className="text-3xl font-bold tracking-tight text-slate-900">
          Web Chấm Bài
        </h1>
        <p className="mt-3 text-base text-slate-600">
          Nền tảng dạy học, thi trực tuyến chuẩn GDPT 2018, chấm tự luận và quản
          lý lớp học dành cho giáo viên và học sinh.
        </p>

        {user ? (
          <div className="mt-8 space-y-3">
            <p className="text-sm text-slate-600">
              Đang đăng nhập với tài khoản{" "}
              <span className="font-semibold text-slate-900">
                {user.fullName}
              </span>
            </p>
            <div className="flex justify-center">
              <Link
                href={dashboardHref}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-blue-700"
              >
                <span>{dashboardLabel}</span>
                <ArrowRight className="h-4 w-4" />
              </Link>
            </div>
          </div>
        ) : (
          <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
            <Link
              href="/login"
              className="inline-flex w-full sm:w-auto items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-blue-700"
            >
              <LogIn className="h-4 w-4" />
              <span>Đăng nhập</span>
            </Link>
            <Link
              href="/register"
              className="inline-flex w-full sm:w-auto items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-5 py-3 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 hover:text-slate-900"
            >
              <UserPlus className="h-4 w-4" />
              <span>Đăng ký học sinh</span>
            </Link>
          </div>
        )}
      </div>
    </main>
  );
}
