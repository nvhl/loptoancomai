import Link from "next/link";
import { notFound } from "next/navigation";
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
  const { tenant } = await getActiveTenantFromRequest();
  if (!tenant || !tenant.isActive) {
    notFound();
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
    />
  );
}
