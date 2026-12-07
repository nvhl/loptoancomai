import { UserRole } from "@prisma/client";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { parseRequiredJson } from "@/modules/courses/admin-http";
import { requireTenantApiSession } from "@/modules/tenant/api-auth";
import { tuitionErrorResponse } from "@/modules/tuition/errors";
import { submitStudentPaymentBatchReceipt } from "@/modules/tuition/service";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

const submitBatchReceiptSchema = z.object({
  receiptImageKey: z
    .string()
    .trim()
    .min(1, "Vui lòng tải ảnh minh chứng chuyển khoản."),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ batchId: string }> }
) {
  const auth = await requireTenantApiSession(request);
  if (auth instanceof NextResponse) return auth;

  if (auth.session.user.role !== UserRole.STUDENT) {
    return NextResponse.json(
      {
        error: "Chỉ học sinh mới có quyền gửi ảnh minh chứng nộp gộp.",
        code: "FORBIDDEN",
      },
      { status: 403 }
    );
  }

  try {
    const { batchId } = await context.params;
    const body = await parseRequiredJson(request, submitBatchReceiptSchema);
    const result = await submitStudentPaymentBatchReceipt(db, {
      tenantId: auth.tenant.id,
      userId: auth.session.user.id,
      batchId,
      receiptImageKey: body.receiptImageKey,
    });
    return NextResponse.json(result, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return tuitionErrorResponse(error);
  }
}
