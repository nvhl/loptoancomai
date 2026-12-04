import { UserRole } from "@prisma/client";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getStudentExamAttemptDetail } from "@/modules/exams/attempts";
import { ExamAccessError, examErrorResponse } from "@/modules/exams/errors";
import { requireTenantApiSession } from "@/modules/tenant/api-auth";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

export async function GET(
  request: Request,
  context: { params: Promise<{ attemptId: string }> }
) {
  const auth = await requireTenantApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    if (auth.session.user.role !== UserRole.STUDENT) {
      throw new ExamAccessError(
        "Chỉ tài khoản học sinh mới có thể xem chi tiết lượt làm bài.",
        "FORBIDDEN"
      );
    }

    const { attemptId } = await context.params;
    const detail = await getStudentExamAttemptDetail(db, {
      tenantId: auth.tenant.id,
      userId: auth.session.user.id,
      attemptId,
    });

    return NextResponse.json(detail, {
      headers: NO_STORE_HEADERS,
    });
  } catch (error) {
    return examErrorResponse(error);
  }
}
