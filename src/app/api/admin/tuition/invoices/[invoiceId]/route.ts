import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { parseRequiredJson } from "@/modules/courses/admin-http";
import { requireTeacherApiSession } from "@/modules/tenant/api-auth";
import { tuitionErrorResponse } from "@/modules/tuition/errors";
import {
  adjustTuitionInvoice,
  approveTuitionInvoices,
  deferOrRecordPartialTuitionInvoice,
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
      .refine((v) => v === 0 || (v >= 1000 && v <= 100_000_000), {
        message: "Số tiền phải là 0 đ hoặc từ 1.000 đ đến 100.000.000 đ.",
      }),
    adjustmentNote: z
      .string()
      .max(300, "Ghi chú điều chỉnh tối đa 300 ký tự.")
      .nullable()
      .optional(),
    applyToFutureMonths: z.boolean().optional(),
  }),
  z.object({
    action: z.literal("DEFER_DEBT"),
    isDeferred: z.boolean(),
    debtDueDate: z.string().datetime().nullable().optional(),
    debtNote: z
      .string()
      .max(300, "Ghi chú ghi nợ tối đa 300 ký tự.")
      .nullable()
      .optional(),
    paidAmount: z
      .number({ invalid_type_error: "Số tiền đã đóng một phần không hợp lệ." })
      .int("Số tiền đã đóng một phần phải là số nguyên.")
      .min(0, "Số tiền đã đóng một phần không được âm.")
      .optional(),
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
          adjustmentNote: body.adjustmentNote ?? null,
          applyToFutureMonths: body.applyToFutureMonths,
        });
        return NextResponse.json({ invoice }, { headers: NO_STORE_HEADERS });
      }
      case "DEFER_DEBT": {
        const invoice = await deferOrRecordPartialTuitionInvoice(db, {
          tenantId: auth.tenant.id,
          invoiceId,
          isDeferred: body.isDeferred,
          debtDueDate: body.debtDueDate ? new Date(body.debtDueDate) : null,
          debtNote: body.debtNote,
          paidAmount: body.paidAmount,
        });
        return NextResponse.json({ invoice }, { headers: NO_STORE_HEADERS });
      }
    }
  } catch (error) {
    return tuitionErrorResponse(error);
  }
}
