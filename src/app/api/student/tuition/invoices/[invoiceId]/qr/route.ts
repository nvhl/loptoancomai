import { UserRole } from "@prisma/client";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireTenantApiSession } from "@/modules/tenant/api-auth";
import { tuitionErrorResponse } from "@/modules/tuition/errors";
import { getStudentInvoiceQr } from "@/modules/tuition/service";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

export async function POST(
  request: Request,
  context: { params: Promise<{ invoiceId: string }> }
) {
  const auth = await requireTenantApiSession(request);
  if (auth instanceof NextResponse) return auth;

  if (auth.session.user.role !== UserRole.STUDENT) {
    return NextResponse.json(
      {
        error: "Chỉ học sinh mới có quyền lấy mã VietQR thanh toán.",
        code: "FORBIDDEN",
      },
      { status: 403 }
    );
  }

  try {
    const { invoiceId } = await context.params;
    const result = await getStudentInvoiceQr(db, {
      tenantId: auth.tenant.id,
      userId: auth.session.user.id,
      invoiceId,
    });
    return NextResponse.json(result, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return tuitionErrorResponse(error);
  }
}
