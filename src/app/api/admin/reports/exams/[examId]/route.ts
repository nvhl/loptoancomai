import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { reportErrorResponse } from "@/modules/reports/errors";
import { getTeacherExamAnalytics } from "@/modules/reports/service";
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
    const url = new URL(request.url);
    const classGroupId = url.searchParams.get("classGroupId")?.trim() || null;

    const analytics = await getTeacherExamAnalytics(db, {
      tenantId: auth.tenant.id,
      examId,
      classGroupId,
    });
    return NextResponse.json(analytics, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return reportErrorResponse(error);
  }
}
