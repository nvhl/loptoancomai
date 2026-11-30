import { UserRole } from "@prisma/client";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireTenantApiSession } from "@/modules/tenant/api-auth";
import { attendanceErrorResponse } from "@/modules/attendance/errors";
import { getStudentAttendanceHistory } from "@/modules/attendance/service";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

export async function GET(request: Request) {
  const auth = await requireTenantApiSession(request);
  if (auth instanceof NextResponse) return auth;

  if (auth.session.user.role !== UserRole.STUDENT) {
    return NextResponse.json(
      {
        error: "Chỉ học sinh mới có quyền xem lịch sử chuyên cần cá nhân.",
        code: "FORBIDDEN",
      },
      { status: 403 }
    );
  }

  try {
    const { searchParams } = new URL(request.url);
    const month = searchParams.get("month")?.trim() || undefined;

    const history = await getStudentAttendanceHistory(db, {
      tenantId: auth.tenant.id,
      userId: auth.session.user.id,
      month,
    });
    return NextResponse.json({ history }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return attendanceErrorResponse(error);
  }
}
