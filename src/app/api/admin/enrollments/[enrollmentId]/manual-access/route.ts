import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { isValidIsoDateString } from "@/lib/date-validation";
import { parseRequiredJson } from "@/modules/courses/admin-http";
import { requireTeacherApiSession } from "@/modules/tenant/api-auth";
import { tuitionErrorResponse } from "@/modules/tuition/errors";
import { grantManualAccessUntil } from "@/modules/tuition/service";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

const manualAccessSchema = z.object({
  manualAccessUntil: z
    .string()
    .trim()
    .refine(isValidIsoDateString, {
      message: "Thời hạn mở khóa tạm thời không hợp lệ.",
    })
    .nullable(),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ enrollmentId: string }> }
) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const { enrollmentId } = await context.params;
    const body = await parseRequiredJson(request, manualAccessSchema);
    const enrollment = await grantManualAccessUntil(db, {
      tenantId: auth.tenant.id,
      enrollmentId,
      manualAccessUntil:
        body.manualAccessUntil === null
          ? null
          : new Date(body.manualAccessUntil),
    });
    return NextResponse.json({ enrollment }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return tuitionErrorResponse(error);
  }
}
