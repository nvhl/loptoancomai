import type { Metadata } from "next";
import Link from "next/link";
import { UserRole } from "@prisma/client";
import {
  ArrowLeft,
  ArrowRight,
  GraduationCap,
  LogIn,
  MapPin,
  MessageCircle,
  Phone,
  UserPlus,
} from "lucide-react";
import { LogoutButton } from "@/app/(auth)/_components/LogoutButton";
import { WeeklyScheduleTable } from "@/components/schedule/WeeklyScheduleTable";
import { db } from "@/lib/db";
import { getCurrentTenantSession } from "@/modules/auth/cookies";
import { getDefaultHome, resolveAccessRedirect } from "@/modules/auth/guards";
import { getAccessibleForegroundColor } from "@/modules/branding/sanitize";
import { getPublicTenantSchedulePageData } from "@/modules/branding/service";
import { getActiveTenantFromRequest } from "@/modules/tenant/resolve";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const { tenant } = await getActiveTenantFromRequest();
  if (!tenant || !tenant.isActive) {
    return {
      title: "Thời khóa biểu các lớp — Web Dạy Học",
      description: "Lịch học cố định theo từng khối và lớp học.",
    };
  }

  const setting = await db.siteSetting.findUnique({
    where: { tenantId: tenant.id },
    select: {
      brandName: true,
      scheduleTitle: true,
      scheduleSubtitle: true,
    },
  });

  const brandName = setting?.brandName || tenant.name;
  const scheduleTitle = setting?.scheduleTitle || "Lịch học các lớp";
  return {
    title: `${scheduleTitle} — ${brandName}`,
    description:
      setting?.scheduleSubtitle ||
      `Thời khóa biểu chính thức các lớp tại ${brandName}.`,
  };
}

export default async function PublicWeeklySchedulePage() {
  const { tenant } = await getActiveTenantFromRequest();

  if (!tenant || !tenant.isActive) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#F8F7F4] px-4 py-16">
        <div className="w-full max-w-lg rounded-2xl border border-[#E4E3DD] bg-white p-8 text-center">
          <h1 className="text-xl font-bold tracking-tight text-[#18181B]">
            Chưa chọn không gian lớp học
          </h1>
          <p className="mt-2 text-sm text-[#52525B]">
            Vui lòng truy cập qua tên miền hoặc đường dẫn riêng của giáo viên để xem thời khóa biểu các lớp.
          </p>
          <div className="mt-6">
            <Link
              href="/"
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#1D4ED8] px-5 text-sm font-semibold text-white hover:bg-[#1E40AF]"
            >
              <ArrowLeft className="h-4 w-4" />
              <span>Về trang chủ</span>
            </Link>
          </div>
        </div>
      </main>
    );
  }

  const [scheduleData, session] = await Promise.all([
    getPublicTenantSchedulePageData(db, tenant.id),
    getCurrentTenantSession(tenant),
  ]);

  const { branding, classes } = scheduleData;
  const accentColor = /^#[0-9A-Fa-f]{6}$/.test(branding.primaryColor?.trim() ?? "")
    ? branding.primaryColor.trim()
    : "#1d4ed8";
  const accentForeground = getAccessibleForegroundColor(accentColor);
  const isTeacherView = session?.user?.role === UserRole.TEACHER;

  let dashboardHref: string | null = null;
  let dashboardLabel = "Vào lớp học";

  if (session?.user) {
    const onboardingRedirect = resolveAccessRedirect({
      user: session.user,
      pathname: "/lich-hoc",
    });
    if (onboardingRedirect) {
      dashboardHref = onboardingRedirect;
      dashboardLabel = session.user.mustChangePassword
        ? "Đổi mật khẩu"
        : "Hoàn tất hồ sơ";
    } else {
      dashboardHref = getDefaultHome(session.user.role);
      dashboardLabel =
        session.user.role === UserRole.TEACHER
          ? "Trang quản trị"
          : "Vào lớp học";
    }
  }

  return (
    <div className="min-h-screen bg-[#F8F7F4] text-[#18181B]">
      <header className="sticky top-0 z-30 border-b border-[#E4E3DD] bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <Link
            href="/"
            className="flex min-h-[44px] min-w-0 items-center gap-2.5 sm:min-h-[36px]"
          >
            {branding.logoUrl ? (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img
                src={branding.logoUrl}
                alt={branding.brandName}
                className="h-9 w-9 shrink-0 rounded-lg border border-[#E4E3DD] object-cover"
              />
            ) : (
              <div
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg"
                style={{ backgroundColor: accentColor, color: accentForeground }}
              >
                <GraduationCap className="h-5 w-5" />
              </div>
            )}
            <div className="min-w-0">
              <p className="truncate text-sm font-bold text-[#18181B]">
                {branding.brandName}
              </p>
              <p className="truncate text-xs text-[#52525B]">
                {branding.teacherName}
              </p>
            </div>
          </Link>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <Link
              href="/"
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[#E4E3DD] bg-white px-2.5 py-2 text-xs font-medium text-[#18181B] hover:bg-[#F2F0EA] sm:min-h-[40px] sm:px-3 sm:text-sm"
            >
              <ArrowLeft className="hidden h-4 w-4 sm:inline-block" aria-hidden="true" />
              <span>Trang chủ</span>
            </Link>

            {session && dashboardHref ? (
              <>
                <Link
                  href={dashboardHref}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition-opacity hover:opacity-90 sm:min-h-[40px] sm:px-3.5 sm:text-sm"
                  style={{ backgroundColor: accentColor, color: accentForeground }}
                >
                  <span>{dashboardLabel}</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
                <LogoutButton scope="tenant" />
              </>
            ) : (
              <>
                <Link
                  href="/login"
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-semibold transition-opacity hover:opacity-90 sm:min-h-[40px] sm:px-3.5 sm:text-sm"
                  style={{ backgroundColor: accentColor, color: accentForeground }}
                >
                  <LogIn className="hidden h-4 w-4 sm:inline-block" aria-hidden="true" />
                  <span>Đăng nhập</span>
                </Link>
                <Link
                  href="/register"
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[#E4E3DD] bg-white px-2.5 py-2 text-xs font-medium text-[#18181B] hover:bg-[#F2F0EA] sm:min-h-[40px] sm:px-3.5 sm:text-sm"
                >
                  <UserPlus className="hidden h-4 w-4 sm:inline-block" aria-hidden="true" />
                  <span>Đăng ký</span>
                </Link>
              </>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-8 px-4 py-8 sm:px-6 sm:py-10">
        {classes.length > 0 ? (
          <WeeklyScheduleTable
            title={branding.scheduleTitle}
            subtitle={branding.scheduleSubtitle}
            classes={classes}
            accentColor={accentColor}
            registerHref={dashboardHref ?? "/register"}
            showJoinCodes={true}
            isTeacherView={isTeacherView}
          />
        ) : (
          <section className="rounded-2xl border border-[#E4E3DD] bg-white p-8 text-center">
            <h1 className="text-xl font-bold text-[#18181B]">
              {branding.scheduleTitle || "Lịch học các lớp"}
            </h1>
            <p className="mt-2 text-sm text-[#52525B]">
              Giáo viên đang cập nhật lịch học chi tiết cho các lớp. Phụ huynh và học sinh vui lòng liên hệ trực tiếp để được tư vấn xếp ca.
            </p>
          </section>
        )}

        {(branding.addressText || branding.hotlinePhone || branding.zaloPhone) && (
          <section className="rounded-2xl border border-[#E4E3DD] bg-white p-6">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-1.5">
                <h2 className="text-base font-bold text-[#18181B]">
                  Thông tin liên hệ &amp; Địa điểm học trực tiếp
                </h2>
                {branding.addressText && (
                  <p className="flex items-start gap-2 text-sm text-[#52525B]">
                    <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-[#1D4ED8]" />
                    <span>{branding.addressText}</span>
                  </p>
                )}
              </div>

              <div className="flex flex-wrap gap-2.5">
                {branding.hotlinePhone && (
                  <a
                    href={`tel:${branding.hotlinePhone.replace(/[^0-9+]/g, "")}`}
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#047857] px-4 py-2 text-sm font-semibold text-white hover:bg-[#065F46]"
                  >
                    <Phone className="h-4 w-4" />
                    <span>Gọi {branding.hotlinePhone}</span>
                  </a>
                )}
                {branding.zaloPhone && (
                  <a
                    href={`https://zalo.me/${branding.zaloPhone.replace(/[^0-9]/g, "")}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#1D4ED8] px-4 py-2 text-sm font-semibold text-white hover:bg-[#1E40AF]"
                  >
                    <MessageCircle className="h-4 w-4" />
                    <span>Nhắn Zalo tư vấn</span>
                  </a>
                )}
              </div>
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
