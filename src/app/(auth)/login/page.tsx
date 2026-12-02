import Link from "next/link";
import { redirect } from "next/navigation";
import { AlertCircle, Globe, ShieldCheck } from "lucide-react";
import { db } from "@/lib/db";
import {
  getCurrentSuperSession,
  getCurrentTenantSession,
} from "@/modules/auth/cookies";
import { resolveAccessRedirect } from "@/modules/auth/guards";
import { getActiveTenantFromRequest } from "@/modules/tenant/resolve";
import { AuthShell } from "../_components/AuthShell";
import { LoginForm } from "../_components/LoginForm";

export const dynamic = "force-dynamic";

const LOGIN_ERROR_MESSAGES: Record<string, string> = {
  tenant_unavailable:
    "Không gian lớp học không tồn tại hoặc đang tạm ngưng hoạt động. Vui lòng kiểm tra lại đường dẫn hoặc liên hệ giáo viên.",
  google_not_configured:
    "Đăng nhập bằng Google hiện chưa được cấu hình trên hệ thống.",
  google_denied: "Bạn đã hủy đăng nhập bằng Google.",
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
  searchParams?: Promise<{ error?: string; mode?: string }>;
}

export default async function LoginPage({ searchParams }: LoginPageProps) {
  const resolvedParams = searchParams ? await searchParams : undefined;
  const errorCode = resolvedParams?.error;
  const initialError = errorCode
    ? (LOGIN_ERROR_MESSAGES[errorCode] ??
      "Đăng nhập không thành công. Vui lòng thử lại.")
    : null;
  const isSuperAdminMode = resolvedParams?.mode === "super-admin";

  if (isSuperAdminMode) {
    const superSession = await getCurrentSuperSession();
    const redirectTo = resolveAccessRedirect({
      user: superSession?.user ?? null,
      pathname: "/login",
    });
    if (redirectTo) {
      redirect(redirectTo);
    }

    return (
      <AuthShell
        brandLabel="Quản trị Nền tảng"
        title="Đăng nhập Super Admin"
        subtitle="Quản lý các không gian giáo viên, tên miền và tài khoản quản trị."
        footer={
          <Link
            href="/login"
            className="inline-flex min-h-[44px] items-center px-1 font-semibold text-blue-700 hover:text-blue-800 hover:underline"
          >
            Quay lại trang đăng nhập lớp học
          </Link>
        }
      >
        <LoginForm initialError={initialError} mode="super_admin" />
      </AuthShell>
    );
  }

  const { tenant } = await getActiveTenantFromRequest();

  if (!tenant) {
    return (
      <AuthShell
        title="Chọn không gian lớp học"
        subtitle="Mỗi giáo viên có một đường dẫn lớp học riêng biệt."
        footer={
          <Link
            href="/login?mode=super-admin"
            className="inline-flex min-h-[44px] items-center gap-1.5 px-1 font-semibold text-slate-700 hover:text-blue-700 hover:underline"
          >
            <ShieldCheck className="h-4 w-4" />
            <span>Đăng nhập Super Admin</span>
          </Link>
        }
      >
        <div className="space-y-4">
          {initialError ? (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-700"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{initialError}</span>
            </div>
          ) : null}

          <div className="flex items-start gap-3 rounded-xl border border-blue-100 bg-blue-50/70 px-4 py-3.5 text-sm text-slate-700">
            <Globe className="mt-0.5 h-5 w-5 shrink-0 text-blue-600" />
            <div className="space-y-1.5">
              <p className="font-semibold text-slate-900">
                Bạn đang ở trang chung của hệ thống
              </p>
              <p className="leading-relaxed text-slate-600">
                Vui lòng mở đúng <strong>đường dẫn riêng của giáo viên</strong>{" "}
                (tên miền riêng, tên miền phụ, hoặc liên kết dạng{" "}
                <code className="rounded bg-white px-1.5 py-0.5 text-xs font-semibold text-blue-700">
                  /t/ten-giao-vien
                </code>
                ) để đăng nhập hoặc đăng ký vào lớp.
              </p>
            </div>
          </div>

          <Link
            href="/login?mode=super-admin"
            className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
          >
            <ShieldCheck className="h-4 w-4 text-blue-600" />
            <span>Đăng nhập dành cho Super Admin</span>
          </Link>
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
            href="/login?mode=super-admin"
            className="inline-flex min-h-[44px] items-center px-1 font-semibold text-slate-700 hover:text-blue-700 hover:underline"
          >
            Đăng nhập Super Admin
          </Link>
        }
      >
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3.5 text-sm text-amber-900"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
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
        <div className="space-y-1">
          <div>
            Chưa có tài khoản?{" "}
            <Link
              href="/register"
              className="inline-flex min-h-[44px] items-center px-1 font-semibold text-blue-700 hover:text-blue-800 hover:underline"
            >
              Đăng ký học sinh mới
            </Link>
          </div>
          <div>
            <Link
              href="/login?mode=super-admin"
              className="inline-flex min-h-[44px] items-center px-2 text-xs font-medium text-[#52525B] hover:text-slate-800 hover:underline"
            >
              Quản trị nền tảng (Super Admin)
            </Link>
          </div>
        </div>
      }
    >
      <LoginForm initialError={initialError} mode="tenant" />
    </AuthShell>
  );
}
