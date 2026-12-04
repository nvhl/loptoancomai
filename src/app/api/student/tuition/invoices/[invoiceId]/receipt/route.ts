import { UserRole } from "@prisma/client";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { parseRequiredJson } from "@/modules/courses/admin-http";
import { requireTenantApiSession } from "@/modules/tenant/api-auth";
import { tuitionErrorResponse } from "@/modules/tuition/errors";
import {
  cleanupOrphanedTuitionReceiptKey,
  getStudentTuitionReceiptUrl,
  submitTuitionReceipt,
} from "@/modules/tuition/service";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

const receiptKeyBodySchema = z.object({
  receiptImageKey: z
    .string()
    .trim()
    .min(1, "Vui lòng tải ảnh minh chứng chuyển khoản lên trước khi gửi."),
});

export async function GET(
  request: Request,
  context: { params: Promise<{ invoiceId: string }> }
) {
  const auth = await requireTenantApiSession(request);
  if (auth instanceof NextResponse) return auth;

  if (auth.session.user.role !== UserRole.STUDENT) {
    return NextResponse.json(
      {
        error: "Chỉ học sinh mới có quyền xem ảnh minh chứng thanh toán.",
        code: "FORBIDDEN",
      },
      { status: 403 }
    );
  }

  try {
    const { invoiceId } = await context.params;
    const result = await getStudentTuitionReceiptUrl(db, {
      tenantId: auth.tenant.id,
      userId: auth.session.user.id,
      invoiceId,
    });
    return NextResponse.json(result, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return tuitionErrorResponse(error);
  }
}

export async function POST(
  request: Request,
  context: { params: Promise<{ invoiceId: string }> }
) {
  const auth = await requireTenantApiSession(request);
  if (auth instanceof NextResponse) return auth;

  if (auth.session.user.role !== UserRole.STUDENT) {
    return NextResponse.json(
      {
        error: "Chỉ học sinh mới có quyền gửi ảnh minh chứng thanh toán.",
        code: "FORBIDDEN",
      },
      { status: 403 }
    );
  }

  try {
    const { invoiceId } = await context.params;
    const body = await parseRequiredJson(request, receiptKeyBodySchema);
    const invoice = await submitTuitionReceipt(db, {
      tenantId: auth.tenant.id,
      userId: auth.session.user.id,
      invoiceId,
      receiptImageKey: body.receiptImageKey,
    });
    return NextResponse.json({ invoice }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return tuitionErrorResponse(error);
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ invoiceId: string }> }
) {
  const auth = await requireTenantApiSession(request);
  if (auth instanceof NextResponse) return auth;

  if (auth.session.user.role !== UserRole.STUDENT) {
    return NextResponse.json(
      {
        error: "Chỉ học sinh mới có quyền xóa ảnh minh chứng tạm.",
        code: "FORBIDDEN",
      },
      { status: 403 }
    );
  }

  try {
    const { invoiceId } = await context.params;
    const body = await parseRequiredJson(request, receiptKeyBodySchema);
    const result = await cleanupOrphanedTuitionReceiptKey(db, {
      tenantId: auth.tenant.id,
      userId: auth.session.user.id,
      invoiceId,
      receiptImageKey: body.receiptImageKey,
    });
    return NextResponse.json(result, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return tuitionErrorResponse(error);
  }
}
