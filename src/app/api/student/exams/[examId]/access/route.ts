import { UserRole } from "@prisma/client";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { ExamAccessError, examErrorResponse } from "@/modules/exams/errors";
import { getStudentExamSafeAccess } from "@/modules/exams/service";
import { requireTenantApiSession } from "@/modules/tenant/api-auth";

export async function GET(
  request: Request,
  context: { params: Promise<{ examId: string }> }
) {
  const auth = await requireTenantApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    if (auth.session.user.role !== UserRole.STUDENT) {
      throw new ExamAccessError(
        "Chỉ tài khoản học sinh mới có thể truy cập đề thi qua cổng học sinh.",
        "FORBIDDEN"
      );
    }

    const { examId } = await context.params;
    const { searchParams } = new URL(request.url);
    const classGroupId = searchParams.get("classGroupId")?.trim() || undefined;

    const access = await getStudentExamSafeAccess(db, {
      tenantId: auth.tenant.id,
      userId: auth.session.user.id,
      examId,
      classGroupId,
    });

    return NextResponse.json(access, {
      headers: {
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return examErrorResponse(error);
  }
}
