import { NextResponse } from "next/server";
import { UserRole } from "@prisma/client";
import { db } from "@/lib/db";
import { getCurrentTenantSession } from "@/modules/auth/cookies";
import { reportErrorResponse } from "@/modules/reports/errors";
import { getStudentProgressReport } from "@/modules/reports/service";
import { resolveTenantFromRequest } from "@/modules/tenant/resolve";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

export async function GET(request: Request) {
  const { tenant } = await resolveTenantFromRequest(request);
  if (!tenant || !tenant.isActive) {
    return NextResponse.json(
      { error: "Không xác định được không gian lớp học." },
      { status: 404, headers: NO_STORE_HEADERS }
    );
  }

  const session = await getCurrentTenantSession(tenant);
  if (!session) {
    return NextResponse.json(
      { error: "Vui lòng đăng nhập để xem tiến bộ học tập." },
      { status: 401, headers: NO_STORE_HEADERS }
    );
  }

  if (session.user.role !== UserRole.STUDENT) {
    return NextResponse.json(
      { error: "Chỉ tài khoản học sinh mới được xem mục tiến bộ cá nhân." },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }

  try {
    const report = await getStudentProgressReport(db, {
      tenantId: tenant.id,
      userId: session.user.id,
    });
    return NextResponse.json(report, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return reportErrorResponse(error);
  }
}
