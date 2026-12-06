import Link from "next/link";
import { redirect } from "next/navigation";
import { AlertCircle, Globe } from "lucide-react";
import { db } from "@/lib/db";
import { getCurrentTenantSession } from "@/modules/auth/cookies";
import {
  buildAuthPageHref,
  resolveAccessRedirect,
  resolvePostAuthRedirect,
  sanitizeJoinCode,
  sanitizeNextPath,
} from "@/modules/auth/guards";
import { getActiveTenantFromRequest } from "@/modules/tenant/resolve";
import {
  getServerDomainZone,
  triggerServerNotFound,
} from "@/modules/tenant/server-host";
import { AuthShell } from "../_components/AuthShell";
import { RegisterForm } from "../_components/RegisterForm";

export const dynamic = "force-dynamic";

interface RegisterPageProps {
  searchParams?: Promise<{ joinCode?: string; next?: string }>;
}

export default async function RegisterPage({ searchParams }: RegisterPageProps) {
  const domainZone = await getServerDomainZone();
  if (domainZone.zone === "super_admin") {
    triggerServerNotFound();
  }

  const resolvedParams = searchParams ? await searchParams : undefined;
  const initialJoinCode = sanitizeJoinCode(resolvedParams?.joinCode);
  const nextPath = sanitizeNextPath(resolvedParams?.next);
  const { tenant } = await getActiveTenantFromRequest();

  if (!tenant) {
    return (
      <AuthShell
        title="Đăng ký tài khoản"
        subtitle="Vui lòng truy cập đúng đường dẫn của giáo viên để tạo tài khoản."
        footer={
          <Link
            href="/login"
            className="inline-flex min-h-[44px] items-center px-1 font-semibold text-[#1D4ED8] hover:text-[#1E40AF] hover:underline"
          >
            Quay lại trang đăng nhập
          </Link>
        }
      >
        <div className="flex items-start gap-3 rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] px-4 py-3.5 text-sm text-[#18181B]">
          <Globe className="mt-0.5 h-5 w-5 shrink-0 text-[#1D4ED8]" />
          <p className="leading-relaxed text-[#52525B]">
            Bạn cần mở liên kết lớp học riêng của giáo viên (tên miền riêng,
            tên miền phụ, hoặc{" "}
            <code className="rounded bg-white px-1.5 py-0.5 font-mono text-xs font-semibold text-[#1D4ED8]">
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
            className="inline-flex min-h-[44px] items-center px-1 font-semibold text-[#1D4ED8] hover:text-[#1E40AF] hover:underline"
          >
            Quay lại trang đăng nhập
          </Link>
        }
      >
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-4 py-3.5 text-sm text-[#92400E]"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#B45309]" />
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
  if (redirectTo && session?.user) {
    const joinFallback = initialJoinCode
      ? `/student?joinCode=${encodeURIComponent(initialJoinCode)}`
      : null;
    const targetNext =
      nextPath && nextPath !== "/student"
        ? nextPath
        : joinFallback ?? nextPath;
    redirect(resolvePostAuthRedirect(session.user, targetNext));
  }
  if (redirectTo) {
    redirect(redirectTo);
  }

  const siteSetting = await db.siteSetting.findUnique({
    where: { tenantId: tenant.id },
    select: { brandName: true },
  });
  const brandName = siteSetting?.brandName ?? tenant.name;
  const loginNext =
    nextPath ??
    (initialJoinCode
      ? `/student?joinCode=${encodeURIComponent(initialJoinCode)}`
      : null);

  return (
    <AuthShell
      brandLabel={brandName}
      title={`Đăng ký — ${brandName}`}
      subtitle="Đăng ký tài khoản học sinh bằng số điện thoại phụ huynh (Zalo liên hệ)."
      footer={
        <>
          Đã có tài khoản?{" "}
          <Link
            href={buildAuthPageHref("/login", { next: loginNext })}
            className="inline-flex min-h-[44px] items-center px-1 font-semibold text-[#1D4ED8] hover:text-[#1E40AF] hover:underline"
          >
            Đăng nhập ngay
          </Link>
        </>
      }
    >
      <RegisterForm initialJoinCode={initialJoinCode} nextPath={nextPath} />
    </AuthShell>
  );
}
