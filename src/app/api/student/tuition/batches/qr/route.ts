import { UserRole } from "@prisma/client";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { parseRequiredJson } from "@/modules/courses/admin-http";
import { requireTenantApiSession } from "@/modules/tenant/api-auth";
import { tuitionErrorResponse } from "@/modules/tuition/errors";
import { createOrGetStudentPaymentBatchQr } from "@/modules/tuition/service";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

const createBatchQrSchema = z.object({
  invoiceIds: z
    .array(z.string().trim().min(1))
    .min(2, "Vui lòng chọn ít nhất 2 khoản học phí để nộp gộp.")
    .max(24, "Chỉ có thể nộp gộp tối đa 24 khoản học phí."),
});

export async function POST(request: Request) {
  const auth = await requireTenantApiSession(request);
  if (auth instanceof NextResponse) return auth;

  if (auth.session.user.role !== UserRole.STUDENT) {
    return NextResponse.json(
      {
        error: "Chỉ học sinh mới có quyền tạo mã VietQR nộp gộp học phí.",
        code: "FORBIDDEN",
      },
      { status: 403 }
    );
  }

  try {
    const body = await parseRequiredJson(request, createBatchQrSchema);
    const result = await createOrGetStudentPaymentBatchQr(db, {
      tenantId: auth.tenant.id,
      userId: auth.session.user.id,
      invoiceIds: body.invoiceIds,
    });
    return NextResponse.json(result, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return tuitionErrorResponse(error);
  }
}
