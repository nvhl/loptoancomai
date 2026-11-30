import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { parseRequiredJson } from "@/modules/courses/admin-http";
import { requireTeacherApiSession } from "@/modules/tenant/api-auth";
import { tuitionErrorResponse } from "@/modules/tuition/errors";
import {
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
    }
  } catch (error) {
    return tuitionErrorResponse(error);
  }
}
