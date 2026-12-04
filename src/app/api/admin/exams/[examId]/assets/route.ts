import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { examErrorResponse } from "@/modules/exams/errors";
import { getTeacherExamAssetUrls } from "@/modules/exams/service";
import { requireTeacherApiSession } from "@/modules/tenant/api-auth";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

export async function GET(
  request: Request,
  context: { params: Promise<{ examId: string }> }
) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const { examId } = await context.params;
    const assets = await getTeacherExamAssetUrls(db, {
      tenantId: auth.tenant.id,
      examId,
    });
    return NextResponse.json(assets, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return examErrorResponse(error);
  }
}
