import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { parseRequiredJson } from "@/modules/courses/admin-http";
import { requireTeacherApiSession } from "@/modules/tenant/api-auth";
import { tuitionErrorResponse } from "@/modules/tuition/errors";
import {
  adjustTuitionInvoice,
  approveTuitionInvoices,
  rejectTuitionInvoice,
  reopenTuitionInvoice,
  settleTuitionInvoiceManually,
} from "@/modules/tuition/service";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

const patchInvoiceSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("APPROVE"),
  }),
  z.object({
    action: z.literal("REJECT"),
    rejectReason: z
      .string()
      .trim()
      .min(2, "Vui lòng nhập lý do từ chối minh chứng."),
  }),
  z.object({
    action: z.literal("PAID_OFFLINE"),
  }),
  z.object({
    action: z.literal("WAIVED"),
  }),
  z.object({
    action: z.literal("REOPEN"),
    reason: z
      .string()
      .trim()
      .min(2, "Vui lòng nhập lý do điều chỉnh trạng thái hóa đơn."),
  }),
  z.object({
    action: z.literal("ADJUST"),
    amount: z
      .number({ invalid_type_error: "Số tiền học phí không hợp lệ." })
      .int("Số tiền học phí phải là số nguyên.")
      .min(1000, "Số tiền tối thiểu là 1.000 đ.")
      .max(100_000_000, "Số tiền vượt quá giới hạn cho phép."),
    adjustmentNote: z
      .string()
      .trim()
      .min(2, "Vui lòng nhập ghi chú điều chỉnh (2–300 ký tự).")
      .max(300, "Ghi chú điều chỉnh tối đa 300 ký tự."),
  }),
]);

export async function PATCH(
  request: Request,
  context: { params: Promise<{ invoiceId: string }> }
) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const { invoiceId } = await context.params;
    const body = await parseRequiredJson(request, patchInvoiceSchema);

    switch (body.action) {
      case "APPROVE": {
        const result = await approveTuitionInvoices(db, {
          tenantId: auth.tenant.id,
          invoiceIds: [invoiceId],
        });
        if (result.approvedCount === 0) {
          return NextResponse.json(
            {
              error:
                "Hóa đơn này đã được xác nhận hoặc trạng thái đã thay đổi, vui lòng tải lại.",
              code: "INVOICE_STATUS_CONFLICT",
            },
            { status: 409, headers: NO_STORE_HEADERS }
          );
        }
        return NextResponse.json(result, { headers: NO_STORE_HEADERS });
      }
      case "REJECT": {
        const invoice = await rejectTuitionInvoice(db, {
          tenantId: auth.tenant.id,
          invoiceId,
          rejectReason: body.rejectReason,
        });
        return NextResponse.json({ invoice }, { headers: NO_STORE_HEADERS });
      }
      case "PAID_OFFLINE":
      case "WAIVED": {
        const invoice = await settleTuitionInvoiceManually(db, {
          tenantId: auth.tenant.id,
          invoiceId,
          status: body.action,
        });
        return NextResponse.json({ invoice }, { headers: NO_STORE_HEADERS });
      }
      case "REOPEN": {
        const invoice = await reopenTuitionInvoice(db, {
          tenantId: auth.tenant.id,
          invoiceId,
          reason: body.reason,
        });
        return NextResponse.json({ invoice }, { headers: NO_STORE_HEADERS });
      }
      case "ADJUST": {
        const invoice = await adjustTuitionInvoice(db, {
          tenantId: auth.tenant.id,
          invoiceId,
          amount: body.amount,
          adjustmentNote: body.adjustmentNote,
        });
        return NextResponse.json({ invoice }, { headers: NO_STORE_HEADERS });
      }
    }
  } catch (error) {
    return tuitionErrorResponse(error);
  }
}
