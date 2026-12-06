import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AlertCircle, Globe } from "lucide-react";
import { db } from "@/lib/db";
import {
  getCurrentSuperSession,
  getCurrentTenantSession,
} from "@/modules/auth/cookies";
import {
  buildAuthPageHref,
  resolveAccessRedirect,
  resolvePostAuthRedirect,
  sanitizeNextPath,
} from "@/modules/auth/guards";
import {
  isSuperAdminModeParam,
  isSuperAdminSurfaceBlockedOnHost,
} from "@/modules/tenant/domain-zone";
import { getActiveTenantFromRequest } from "@/modules/tenant/resolve";
import {
  getServerDomainZone,
  triggerServerNotFound,
} from "@/modules/tenant/server-host";
import { AuthShell } from "../_components/AuthShell";
import { LoginForm } from "../_components/LoginForm";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  searchParams,
}: LoginPageProps): Promise<Metadata> {
  const resolvedParams = searchParams ? await searchParams : undefined;
  const domainZone = await getServerDomainZone();
  if (
    domainZone.zone === "super_admin" ||
    (isSuperAdminModeParam(resolvedParams?.mode) &&
      !isSuperAdminSurfaceBlockedOnHost({
        host: domainZone.normalizedHost,
        baseDomain: process.env.BASE_DOMAIN,
        superAdminDomain: process.env.SUPER_ADMIN_DOMAIN,
      }))
  ) {
    return {
      title: "Đăng nhập Super Admin — Web Dạy Học",
      description:
        "Cổng quản trị không gian giáo viên, tên miền và tài khoản hệ thống Web Dạy Học.",
    };
  }

  const { tenant } = await getActiveTenantFromRequest();
  if (tenant && tenant.isActive) {
    const setting = await db.siteSetting.findUnique({
      where: { tenantId: tenant.id },
      select: { brandName: true },
    });
    const brandName = setting?.brandName ?? tenant.name;
    return {
      title: `Đăng nhập — ${brandName}`,
    };
  }

  return {
    title: "Đăng nhập — Web Dạy Học",
  };
}

const LOGIN_ERROR_MESSAGES: Record<string, string> = {
  tenant_unavailable:
    "Không gian lớp học không tồn tại hoặc đang tạm ngưng hoạt động. Vui lòng kiểm tra lại đường dẫn hoặc liên hệ giáo viên.",
  google_not_configured:
    "Đăng nhập bằng Google hiện chưa được cấu hình trên hệ thống.",
  google_denied: "Bạn đã hủy đăng nhập bằng Google.",
  disallowed_useragent:
    "Google không hỗ trợ đăng nhập bên trong trình duyệt Zalo/ứng dụng. Vui lòng đăng nhập bằng số điện thoại hoặc mở trang bằng Safari / Chrome.",
  google_invalid_state:
    "Phiên xác thực Google đã hết hạn. Vui lòng thử lại.",
  account_disabled:
    "Tài khoản của bạn đã bị tạm khóa. Vui lòng liên hệ giáo viên.",
  google_token_failed: "Không thể xác thực với Google. Vui lòng thử lại.",
  google_userinfo_failed:
    "Không lấy được thông tin tài khoản Google. Vui lòng thử lại.",
  google_auth_failed: "Không thể đăng nhập bằng Google. Vui lòng thử lại.",
};

interface LoginPageProps {
  searchParams?: Promise<{ error?: string; mode?: string; next?: string }>;
}

export default async function LoginPage({ searchParams }: LoginPageProps) {
  const resolvedParams = searchParams ? await searchParams : undefined;
  const errorCode = resolvedParams?.error;
  const initialError = errorCode
    ? (LOGIN_ERROR_MESSAGES[errorCode] ??
      "Đăng nhập không thành công. Vui lòng thử lại.")
    : null;
  const isSuperAdminMode = isSuperAdminModeParam(resolvedParams?.mode);
  const nextPath = sanitizeNextPath(resolvedParams?.next);
  const domainZone = await getServerDomainZone();
  const isSuperAdminDomain = domainZone.zone === "super_admin";

  if (!isSuperAdminDomain && isSuperAdminMode) {
    if (
      isSuperAdminSurfaceBlockedOnHost({
        host: domainZone.normalizedHost,
        baseDomain: process.env.BASE_DOMAIN,
        superAdminDomain: process.env.SUPER_ADMIN_DOMAIN,
      })
    ) {
      triggerServerNotFound();
    }
  }

  if (isSuperAdminDomain || isSuperAdminMode) {
    const superSession = await getCurrentSuperSession();
    const redirectTo = resolveAccessRedirect({
      user: superSession?.user ?? null,
      pathname: "/login",
    });
    if (redirectTo && superSession?.user) {
      redirect(
        resolvePostAuthRedirect(superSession.user, nextPath, {
          cleanSuperAdminUrls: isSuperAdminDomain,
        })
      );
    }
    if (redirectTo) {
      redirect(redirectTo);
    }

    return (
      <AuthShell
        brandLabel="Quản trị Nền tảng"
        title="Đăng nhập Super Admin"
        subtitle="Quản lý các không gian giáo viên, tên miền và tài khoản quản trị."
        footer={
          isSuperAdminDomain ? undefined : (
            <Link
              href="/login"
              className="inline-flex min-h-[44px] items-center px-1 font-semibold text-[#1D4ED8] hover:text-[#1E40AF] hover:underline"
            >
              Quay lại trang đăng nhập lớp học
            </Link>
          )
        }
      >
        <LoginForm
          initialError={initialError}
          mode="super_admin"
          nextPath={nextPath}
        />
      </AuthShell>
    );
  }

  const { tenant, source: tenantSource } = await getActiveTenantFromRequest();

  if (!tenant) {
    return (
      <AuthShell
        title="Chọn không gian lớp học"
        subtitle="Mỗi giáo viên có một đường dẫn lớp học riêng biệt."
      >
        <div className="space-y-4">
          {initialError ? (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-3 text-sm text-[#B91C1C]"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{initialError}</span>
            </div>
          ) : null}

          <div className="flex items-start gap-3 rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] px-4 py-3.5 text-sm text-[#18181B]">
            <Globe className="mt-0.5 h-5 w-5 shrink-0 text-[#1D4ED8]" />
            <div className="space-y-1.5">
              <p className="font-semibold text-[#18181B]">
                Bạn đang ở trang chung của hệ thống
              </p>
              <p className="leading-relaxed text-[#52525B]">
                Vui lòng mở đúng <strong>đường dẫn riêng của giáo viên</strong>{" "}
                (tên miền riêng, tên miền phụ, hoặc liên kết dạng{" "}
                <code className="rounded bg-white px-1.5 py-0.5 font-mono text-xs font-semibold text-[#1D4ED8]">
                  /t/ten-giao-vien
                </code>
                ) để đăng nhập hoặc đăng ký vào lớp.
              </p>
            </div>
          </div>
        </div>
      </AuthShell>
    );
  }

  if (!tenant.isActive) {
    return (
      <AuthShell
        brandLabel={tenant.name}
        title="Không gian đang tạm ngưng"
        subtitle="Lớp học này hiện tạm thời ngừng truy cập."
        footer={
          <Link
            href="/"
            className="inline-flex min-h-[44px] items-center px-1 font-semibold text-[#1D4ED8] hover:text-[#1E40AF] hover:underline"
          >
            Quay lại trang chủ
          </Link>
        }
      >
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-4 py-3.5 text-sm text-[#92400E]"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#B45309]" />
          <p className="leading-relaxed">
            Không gian lớp học <strong>{tenant.name}</strong> hiện đang tạm
            ngưng hoạt động. Vui lòng liên hệ giáo viên phụ trách hoặc quản trị
            viên để được mở lại.
          </p>
        </div>
      </AuthShell>
    );
  }

  const session = await getCurrentTenantSession(tenant);
  const redirectTo = resolveAccessRedirect({
    user: session?.user ?? null,
    pathname: "/login",
  });
  if (redirectTo && session?.user) {
    redirect(resolvePostAuthRedirect(session.user, nextPath));
  }
  if (redirectTo) {
    redirect(redirectTo);
  }

  const siteSetting = await db.siteSetting.findUnique({
    where: { tenantId: tenant.id },
    select: { brandName: true },
  });
  const brandName = siteSetting?.brandName ?? tenant.name;

  return (
    <AuthShell
      brandLabel={brandName}
      title={`Đăng nhập — ${brandName}`}
      subtitle="Vào lớp học, làm bài kiểm tra và xem kết quả chấm bài."
      footer={
        <div>
          Chưa có tài khoản?{" "}
          <Link
            href={buildAuthPageHref("/register", { next: nextPath })}
            className="inline-flex min-h-[44px] items-center px-1 font-semibold text-[#1D4ED8] hover:text-[#1E40AF] hover:underline"
          >
            Đăng ký học sinh mới
          </Link>
        </div>
      }
    >
      <LoginForm
        initialError={initialError}
        mode="tenant"
        nextPath={nextPath}
        tenantSlug={tenant.slug}
        isCookieTenant={tenantSource === "cookie"}
      />
    </AuthShell>
  );
}
