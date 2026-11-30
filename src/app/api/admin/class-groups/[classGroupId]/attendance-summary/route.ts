import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireTeacherApiSession } from "@/modules/tenant/api-auth";
import { attendanceErrorResponse } from "@/modules/attendance/errors";
import { getClassMonthlyAttendanceSummary } from "@/modules/attendance/service";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

export async function GET(
  request: Request,
  context: { params: Promise<{ classGroupId: string }> }
) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const { classGroupId } = await context.params;
    const { searchParams } = new URL(request.url);
    const month = searchParams.get("month")?.trim() || undefined;

    const summary = await getClassMonthlyAttendanceSummary(db, {
      tenantId: auth.tenant.id,
      classGroupId,
      month,
    });
    return NextResponse.json({ summary }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return attendanceErrorResponse(error);
  }
}
