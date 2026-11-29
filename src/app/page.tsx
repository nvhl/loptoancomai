import Link from "next/link";
import { UserRole } from "@prisma/client";
import {
  AlertCircle,
  ArrowRight,
  Globe,
  GraduationCap,
  LogIn,
  ShieldCheck,
  UserPlus,
} from "lucide-react";
import { LogoutButton } from "@/app/(auth)/_components/LogoutButton";
import { db } from "@/lib/db";
import {
  getCurrentSuperSession,
  getCurrentTenantSession,
} from "@/modules/auth/cookies";
import { getDefaultHome, resolveAccessRedirect } from "@/modules/auth/guards";
import { getActiveTenantFromRequest } from "@/modules/tenant/resolve";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const { tenant } = await getActiveTenantFromRequest();

  if (tenant && !tenant.isActive) {
    return (
      <main className="min-h-screen bg-gradient-to-b from-amber-50/60 via-slate-50 to-white px-4 py-16 flex items-center justify-center">
        <div className="w-full max-w-xl rounded-2xl border border-slate-200 bg-white p-8 sm:p-10 text-center shadow-sm">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-100 text-amber-700 shadow-sm">
            <AlertCircle className="h-7 w-7" />
          </div>

          <p className="text-xs font-semibold uppercase tracking-wider text-amber-700">
            {tenant.name}
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">
            Không gian lớp học đang tạm ngưng
          </h1>
          <p className="mt-3 text-sm leading-relaxed text-slate-600">
            Không gian học tập <strong>{tenant.name}</strong> hiện tạm thời
            ngừng hoạt động. Vui lòng liên hệ giáo viên phụ trách hoặc quản trị
            viên để được hỗ trợ.
          </p>

          <div className="mt-8 flex justify-center">
            <Link
              href="/login?mode=super-admin"
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-5 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
            >
              <ShieldCheck className="h-4 w-4 text-blue-600" />
              <span>Đăng nhập Super Admin</span>
            </Link>
          </div>
        </div>
      </main>
    );
  }

  if (tenant && tenant.isActive) {
    const [siteSetting, session] = await Promise.all([
      db.siteSetting.findUnique({
        where: { tenantId: tenant.id },
        select: {
          brandName: true,
          teacherName: true,
          enrollmentBanner: true,
        },
      }),
      getCurrentTenantSession(tenant),
    ]);

    const brandName = siteSetting?.brandName || tenant.name;
    const teacherName = siteSetting?.teacherName;
    const user = session?.user ?? null;

    let dashboardHref = "/student";
    let dashboardLabel = "Vào góc học tập";

    if (user) {
      const onboardingRedirect = resolveAccessRedirect({
        user,
        pathname: "/",
      });
      if (onboardingRedirect) {
        dashboardHref = onboardingRedirect;
        dashboardLabel = user.mustChangePassword
          ? "Đổi mật khẩu để tiếp tục"
          : "Hoàn tất hồ sơ";
      } else {
        dashboardHref = getDefaultHome(user.role);
        dashboardLabel =
          user.role === UserRole.TEACHER
            ? "Vào trang quản trị"
            : "Vào góc học tập";
      }
    }

    return (
      <main className="min-h-screen bg-gradient-to-b from-blue-50/70 via-slate-50 to-white px-4 py-16 flex items-center justify-center">
        <div className="w-full max-w-xl rounded-2xl border border-slate-200 bg-white p-8 sm:p-10 text-center shadow-sm">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-blue-600 text-white shadow-sm">
            <GraduationCap className="h-7 w-7" />
          </div>

          <h1 className="text-3xl font-bold tracking-tight text-slate-900">
            {brandName}
          </h1>
          {teacherName ? (
            <p className="mt-1.5 text-sm font-medium text-blue-700">
              Giáo viên phụ trách: {teacherName}
            </p>
          ) : null}
          <p className="mt-3 text-base text-slate-600">
            Nền tảng dạy học, thi trực tuyến chuẩn GDPT 2018, chấm tự luận và
            quản lý lớp học.
          </p>

          {siteSetting?.enrollmentBanner ? (
            <div className="mt-5 rounded-xl border border-blue-100 bg-blue-50/70 px-4 py-3 text-sm text-blue-900">
              {siteSetting.enrollmentBanner}
            </div>
          ) : null}

          {user ? (
            <div className="mt-8 space-y-3">
              <p className="text-sm text-slate-600">
                Đang đăng nhập với tài khoản{" "}
                <span className="font-semibold text-slate-900">
                  {user.fullName}
                </span>
              </p>
              <div className="flex flex-wrap items-center justify-center gap-3">
                <Link
                  href={dashboardHref}
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-5 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-blue-700"
                >
                  <span>{dashboardLabel}</span>
                  <ArrowRight className="h-4 w-4" />
                </Link>
                <LogoutButton scope="tenant" />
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

  const superSession = await getCurrentSuperSession();
  const superUser = superSession?.user ?? null;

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
          Nền tảng dạy học, thi trực tuyến chuẩn GDPT 2018, chấm tự luận và
          quản lý lớp học dành riêng cho từng giáo viên.
        </p>

        {superUser ? (
          <div className="mt-8 space-y-3">
            <p className="text-sm text-slate-600">
              Đang đăng nhập Super Admin{" "}
              <span className="font-semibold text-slate-900">
                {superUser.fullName}
              </span>
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3">
              <Link
                href={
                  superUser.mustChangePassword
                    ? "/change-password?mode=super-admin"
                    : "/super-admin"
                }
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 px-5 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-slate-800"
              >
                <ShieldCheck className="h-4 w-4" />
                <span>
                  {superUser.mustChangePassword
                    ? "Đổi mật khẩu Super Admin"
                    : "Vào cổng Super Admin"}
                </span>
                <ArrowRight className="h-4 w-4" />
              </Link>
              <LogoutButton scope="super_admin" />
            </div>
          </div>
        ) : (
          <div className="mt-8 space-y-4 text-left">
            <div className="flex items-start gap-3 rounded-xl border border-blue-100 bg-blue-50/70 px-4 py-3.5 text-sm text-slate-700">
              <Globe className="mt-0.5 h-5 w-5 shrink-0 text-blue-600" />
              <div className="space-y-1">
                <p className="font-semibold text-slate-900">
                  Truy cập lớp học qua đường dẫn riêng của giáo viên
                </p>
                <p className="leading-relaxed text-slate-600">
                  Học sinh và giáo viên vui lòng mở đúng tên miền riêng, tên
                  miền phụ hoặc liên kết{" "}
                  <code className="rounded bg-white px-1.5 py-0.5 text-xs font-semibold text-blue-700">
                    /t/ten-giao-vien
                  </code>{" "}
                  do giáo viên cung cấp.
                </p>
              </div>
            </div>

            <div className="flex justify-center">
              <Link
                href="/login?mode=super-admin"
                className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-5 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
              >
                <ShieldCheck className="h-4 w-4 text-blue-600" />
                <span>Đăng nhập Super Admin</span>
              </Link>
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
