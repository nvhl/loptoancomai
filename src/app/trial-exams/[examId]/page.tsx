import Link from "next/link";
import { AlertCircle, ArrowLeft, Globe } from "lucide-react";
import { db } from "@/lib/db";
import { getActiveTenantFromRequest } from "@/modules/tenant/resolve";
import { TrialNotFoundError } from "@/modules/trials/errors";
import { getPublicTrialExam } from "@/modules/trials/service";
import { PublicTrialExamWorkspace } from "./_components/PublicTrialExamWorkspace";

export const dynamic = "force-dynamic";

export default async function PublicTrialExamPage({
  params,
}: {
  params: Promise<{ examId: string }>;
}) {
  const { tenant, source } = await getActiveTenantFromRequest();
  if (!tenant) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#F8F7F4] px-4 py-16">
        <div className="w-full max-w-lg rounded-2xl border border-[#E4E3DD] bg-white p-8 text-center">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#EFF6FF] text-[#1D4ED8]">
            <Globe className="h-6 w-6" aria-hidden="true" />
          </div>
          <h1 className="text-xl font-bold tracking-tight text-[#18181B]">
            Chưa chọn không gian lớp học
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-[#52525B]">
            Vui lòng truy cập qua tên miền riêng, tên miền phụ hoặc đường dẫn{" "}
            <code className="rounded bg-[#F2F0EA] px-1.5 py-0.5 text-xs font-semibold text-[#1D4ED8]">
              /t/ten-giao-vien
            </code>{" "}
            do giáo viên cung cấp để làm đề thi thử.
          </p>
          <div className="mt-6">
            <Link
              href="/"
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#1D4ED8] px-5 text-sm font-semibold text-white hover:bg-[#1E40AF]"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span>Về trang chủ</span>
            </Link>
          </div>
        </div>
      </main>
    );
  }

  if (!tenant.isActive) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#F8F7F4] px-4 py-16">
        <div className="w-full max-w-lg rounded-2xl border border-[#E4E3DD] bg-white p-8 text-center">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#FFFBEB] text-[#B45309] ring-1 ring-[#FDE68A]">
            <AlertCircle className="h-6 w-6" aria-hidden="true" />
          </div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#B45309]">
            {tenant.name}
          </p>
          <h1 className="mt-1 text-xl font-bold tracking-tight text-[#18181B]">
            Không gian lớp học đang tạm ngưng
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-[#52525B]">
            Không gian học tập <strong>{tenant.name}</strong> hiện tạm thời
            ngừng hoạt động nên đề thi thử không khả dụng. Vui lòng liên hệ giáo
            viên phụ trách để được hỗ trợ.
          </p>
          <div className="mt-6">
            <Link
              href="/"
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#E4E3DD] bg-[#F8F7F4] px-5 text-sm font-semibold text-[#18181B] hover:bg-[#F2F0EA]"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span>Về trang chủ</span>
            </Link>
          </div>
        </div>
      </main>
    );
  }

  const { examId } = await params;

  let exam;
  try {
    exam = await getPublicTrialExam(db, {
      tenantId: tenant.id,
      examId,
    });
  } catch (err) {
    if (err instanceof TrialNotFoundError) {
      return (
        <main className="flex min-h-screen items-center justify-center bg-[#F8F7F4] p-6">
          <div className="max-w-md rounded-2xl border border-[#E4E3DD] bg-white p-6 text-center shadow-sm">
            <h1 className="text-lg font-bold text-[#18181B]">
              Đề thi thử không khả dụng
            </h1>
            <p className="mt-2 text-sm text-[#52525B]">
              Đề thi này chưa được giáo viên mở công khai hoặc không tồn tại trong lớp học này.
            </p>
            <Link
              href="/"
              className="mt-5 inline-flex min-h-[44px] items-center justify-center rounded-xl bg-[#1D4ED8] px-5 text-sm font-semibold text-white hover:bg-[#1E40AF]"
            >
              Về trang chủ
            </Link>
          </div>
        </main>
      );
    }
    throw err;
  }

  const setting = await db.siteSetting.findUnique({
    where: { tenantId: tenant.id },
    select: {
      brandName: true,
      teacherName: true,
      primaryColor: true,
      zaloPhone: true,
    },
  });

  return (
    <PublicTrialExamWorkspace
      exam={exam}
      brand={{
        brandName: setting?.brandName || tenant.name,
        teacherName: setting?.teacherName || tenant.name,
        primaryColor: setting?.primaryColor || "#1d4ed8",
        zaloPhone: setting?.zaloPhone ?? null,
      }}
      tenantSlug={tenant.slug}
      isCookieTenant={source === "cookie"}
    />
  );
}
