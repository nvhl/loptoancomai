import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { parseRequiredJson } from "@/modules/courses/admin-http";
import { requireTeacherApiSession } from "@/modules/tenant/api-auth";
import { tuitionErrorResponse } from "@/modules/tuition/errors";
import {
  approveTuitionPaymentBatch,
  rejectTuitionPaymentBatch,
} from "@/modules/tuition/service";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

const patchBatchSchema = z.discriminatedUnion("action", [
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
]);

export async function PATCH(
  request: Request,
  context: { params: Promise<{ batchId: string }> }
) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const { batchId } = await context.params;
    const body = await parseRequiredJson(request, patchBatchSchema);

    if (body.action === "APPROVE") {
      const result = await approveTuitionPaymentBatch(db, {
        tenantId: auth.tenant.id,
        batchId,
      });
      return NextResponse.json(result, { headers: NO_STORE_HEADERS });
    }

    const result = await rejectTuitionPaymentBatch(db, {
      tenantId: auth.tenant.id,
      batchId,
      rejectReason: body.rejectReason,
    });
    return NextResponse.json(result, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return tuitionErrorResponse(error);
  }
}
