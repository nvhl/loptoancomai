import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { parseRequiredJson } from "@/modules/courses/admin-http";
import { examErrorResponse } from "@/modules/exams/errors";
import { cleanupOrphanedExamAssetKey } from "@/modules/exams/service";
import { requireTeacherApiSession } from "@/modules/tenant/api-auth";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

const deleteExamAssetSchema = z.object({
  key: z.string().trim().min(1, "Thiếu khóa tệp đề thi cần dọn dẹp."),
});

export async function DELETE(request: Request) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const body = await parseRequiredJson(request, deleteExamAssetSchema);
    const result = await cleanupOrphanedExamAssetKey(db, {
      tenantId: auth.tenant.id,
      assetKey: body.key,
    });
    return NextResponse.json(result, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return examErrorResponse(error);
  }
}
