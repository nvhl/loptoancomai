import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { UserRole } from "@prisma/client";
import {
  AlertCircle,
  ArrowRight,
  Globe,
  GraduationCap,
  ShieldCheck,
} from "lucide-react";
import { AuthShell } from "@/app/(auth)/_components/AuthShell";
import { LoginForm } from "@/app/(auth)/_components/LoginForm";
import { LogoutButton } from "@/app/(auth)/_components/LogoutButton";
import { PublicTenantLanding } from "@/app/_components/PublicTenantLanding";
import { db } from "@/lib/db";
import {
  getCurrentSuperSession,
  getCurrentTenantSession,
} from "@/modules/auth/cookies";
import {
  getDefaultHome,
  resolveAccessRedirect,
  resolvePostAuthRedirect,
} from "@/modules/auth/guards";
import { getPublicTenantHomepageData } from "@/modules/branding/service";
import { isSuperAdminSurfaceBlockedOnHost } from "@/modules/tenant/domain-zone";
import { getActiveTenantFromRequest } from "@/modules/tenant/resolve";
import { getServerDomainZone } from "@/modules/tenant/server-host";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const domainZone = await getServerDomainZone();
  if (domainZone.zone === "super_admin") {
    return {
      title: "Đăng nhập Super Admin — Web Dạy Học",
      description:
        "Cổng quản trị không gian giáo viên, tên miền và tài khoản hệ thống Web Dạy Học.",
    };
  }

  const { tenant } = await getActiveTenantFromRequest();
  if (!tenant || !tenant.isActive) {
    return {
      title: "Web Dạy Học — Nền tảng dạy học & khảo thí trực tuyến",
      description:
        "Nền tảng dạy học, thi trực tuyến chuẩn GDPT 2018, chấm tự luận và quản lý lớp học dành riêng cho từng giáo viên.",
    };
  }

  const setting = await db.siteSetting.findUnique({
    where: { tenantId: tenant.id },
    select: {
      brandName: true,
      teacherName: true,
      teacherBio: true,
      enrollmentBanner: true,
    },
  });

  const title = setting?.brandName || tenant.name;
  const description =
    setting?.enrollmentBanner ||
    setting?.teacherBio?.slice(0, 160) ||
    `Lớp học ${title} — ${setting?.teacherName ?? tenant.name}. Thi thử miễn phí, luyện đề chuẩn GDPT 2018 và theo dõi tiến bộ học tập.`;

  return {
    title,
    description,
    openGraph: {
      title,
      description,
      type: "website",
      locale: "vi_VN",
    },
  };
}

export default async function HomePage() {
  const domainZone = await getServerDomainZone();
  if (domainZone.zone === "super_admin") {
    const superSession = await getCurrentSuperSession();
    if (superSession?.user) {
      redirect(
        resolvePostAuthRedirect(superSession.user, null, {
          cleanSuperAdminUrls: true,
        })
      );
    }

    return (
      <AuthShell
        brandLabel="Quản trị Nền tảng"
        title="Đăng nhập Super Admin"
        subtitle="Quản lý các không gian giáo viên, tên miền và tài khoản quản trị."
      >
        <LoginForm mode="super_admin" />
      </AuthShell>
    );
  }

  const { tenant } = await getActiveTenantFromRequest();

  if (tenant && !tenant.isActive) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#EEF2F7] px-4 py-16">
        <div className="wdh-card w-full max-w-xl p-8 text-center sm:p-10">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-[#FFFBEB] text-[#B45309] ring-1 ring-[#FDE68A]">
            <AlertCircle className="h-7 w-7" />
          </div>
          <p className="text-xs font-semibold text-[#B45309]">
            {tenant.name}
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-[#18181B]">
            Không gian lớp học đang tạm ngưng
          </h1>
          <p className="mt-3 text-sm leading-relaxed text-[#52525B]">
            Không gian học tập <strong>{tenant.name}</strong> hiện tạm thời
            ngừng hoạt động. Vui lòng liên hệ giáo viên phụ trách hoặc quản trị
            viên để được hỗ trợ.
          </p>
        </div>
      </main>
    );
  }

  if (tenant && tenant.isActive) {
    const [homepageData, session] = await Promise.all([
      getPublicTenantHomepageData(db, tenant.id),
      getCurrentTenantSession(tenant),
    ]);

    let loggedInUser: {
      fullName: string;
      dashboardHref: string;
      dashboardLabel: string;
    } | null = null;

    if (session?.user) {
      const user = session.user;
      const onboardingRedirect = resolveAccessRedirect({
        user,
        pathname: "/",
      });
      if (onboardingRedirect) {
        loggedInUser = {
          fullName: user.fullName,
          dashboardHref: onboardingRedirect,
          dashboardLabel: user.mustChangePassword
            ? "Đổi mật khẩu"
            : "Hoàn tất hồ sơ",
        };
      } else {
        loggedInUser = {
          fullName: user.fullName,
          dashboardHref: getDefaultHome(user.role),
          dashboardLabel:
            user.role === UserRole.TEACHER
              ? "Trang quản trị"
              : "Góc học tập",
        };
      }
    }

    return (
      <PublicTenantLanding data={homepageData} loggedInUser={loggedInUser} />
    );
  }

  const superAdminBlocked = isSuperAdminSurfaceBlockedOnHost({
    host: domainZone.normalizedHost,
    baseDomain: process.env.BASE_DOMAIN,
    superAdminDomain: process.env.SUPER_ADMIN_DOMAIN,
  });
  const superSession = superAdminBlocked
    ? null
    : await getCurrentSuperSession();
  const superUser = superSession?.user ?? null;

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#EEF2F7] px-4 py-16">
      <div className="wdh-card w-full max-w-xl p-8 text-center sm:p-10">
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-[#1D4ED8] text-white shadow-xs">
          <GraduationCap className="h-7 w-7" />
        </div>
        <h1 className="text-3xl font-bold tracking-[-0.03em] text-[#0F172A]">
          Web Dạy Học
        </h1>
        <p className="mt-3 text-base text-[#475569]">
          Nền tảng dạy học, thi trực tuyến chuẩn GDPT 2018, chấm tự luận và
          quản lý lớp học dành riêng cho từng giáo viên.
        </p>

        {superUser ? (
          <div className="mt-8 space-y-3">
            <p className="text-sm text-[#52525B]">
              Đang đăng nhập Super Admin{" "}
              <span className="font-semibold text-[#18181B]">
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
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#18181B] px-5 py-3 text-sm font-semibold text-white hover:bg-[#27272A]"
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
            <div className="flex items-start gap-3 rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] px-4 py-3.5 text-sm text-[#18181B]">
              <Globe className="mt-0.5 h-5 w-5 shrink-0 text-[#1D4ED8]" />
              <div className="space-y-1">
                <p className="font-semibold">
                  Truy cập lớp học qua đường dẫn riêng của giáo viên
                </p>
                <p className="leading-relaxed text-[#52525B]">
                  Học sinh và giáo viên vui lòng mở đúng tên miền riêng, tên
                  miền phụ hoặc liên kết{" "}
                  <code className="rounded bg-white px-1.5 py-0.5 font-mono text-xs font-semibold text-[#1D4ED8]">
                    /t/ten-giao-vien
                  </code>{" "}
                  do giáo viên cung cấp.
                </p>
              </div>
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
