import Link from "next/link";
import { redirect } from "next/navigation";
import { AlertCircle, Globe } from "lucide-react";
import { db } from "@/lib/db";
import { getCurrentTenantSession } from "@/modules/auth/cookies";
import { resolveAccessRedirect } from "@/modules/auth/guards";
import { getActiveTenantFromRequest } from "@/modules/tenant/resolve";
import { AuthShell } from "../_components/AuthShell";
import { RegisterForm } from "../_components/RegisterForm";

export const dynamic = "force-dynamic";

export default async function RegisterPage() {
  const { tenant } = await getActiveTenantFromRequest();

  if (!tenant) {
    return (
      <AuthShell
        title="Đăng ký tài khoản"
        subtitle="Vui lòng truy cập đúng đường dẫn của giáo viên để tạo tài khoản."
        footer={
          <Link
            href="/login"
            className="inline-flex min-h-[44px] items-center px-1 font-semibold text-blue-700 hover:text-blue-800 hover:underline"
          >
            Quay lại trang đăng nhập
          </Link>
        }
      >
        <div className="flex items-start gap-3 rounded-xl border border-blue-100 bg-blue-50/70 px-4 py-3.5 text-sm text-slate-700">
          <Globe className="mt-0.5 h-5 w-5 shrink-0 text-blue-600" />
          <p className="leading-relaxed">
            Bạn cần mở liên kết lớp học riêng của cô giáo (tên miền riêng,
            tên miền phụ, hoặc{" "}
            <code className="rounded bg-white px-1.5 py-0.5 text-xs font-semibold text-blue-700">
              /t/ten-giao-vien
            </code>
            ) trước khi đăng ký tài khoản học sinh.
          </p>
        </div>
      </AuthShell>
    );
  }

  if (!tenant.isActive) {
    return (
      <AuthShell
        brandLabel={tenant.name}
        title="Không gian đang tạm ngưng"
        subtitle="Hiện không thể đăng ký tài khoản mới vào lớp học này."
        footer={
          <Link
            href="/login"
            className="inline-flex min-h-[44px] items-center px-1 font-semibold text-blue-700 hover:text-blue-800 hover:underline"
          >
            Quay lại trang đăng nhập
          </Link>
        }
      >
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3.5 text-sm text-amber-900"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
          <p>
            Không gian lớp học <strong>{tenant.name}</strong> hiện đang tạm
            ngưng hoạt động. Vui lòng liên hệ giáo viên để được hỗ trợ.
          </p>
        </div>
      </AuthShell>
    );
  }

  const session = await getCurrentTenantSession(tenant);
  const redirectTo = resolveAccessRedirect({
    user: session?.user ?? null,
    pathname: "/register",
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
      title={`Đăng ký — ${brandName}`}
      subtitle="Đăng ký tài khoản học sinh bằng số điện thoại phụ huynh (Zalo liên hệ)."
      footer={
        <>
          Đã có tài khoản?{" "}
          <Link
            href="/login"
            className="inline-flex min-h-[44px] items-center px-1 font-semibold text-blue-700 hover:text-blue-800 hover:underline"
          >
            Đăng nhập ngay
          </Link>
        </>
      }
    >
      <RegisterForm />
    </AuthShell>
  );
}
