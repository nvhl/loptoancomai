import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { parseRequiredJson } from "@/modules/courses/admin-http";
import { CourseNotFoundError } from "@/modules/courses/errors";
import { resetStudentPasswordToDefault } from "@/modules/courses/roster";
import {
  courseErrorResponse,
  requireTeacherApiSession,
} from "@/modules/tenant/api-auth";

const resetPasswordSchema = z.object({
  studentUserId: z.string().trim().min(1, "Thiếu mã học sinh."),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ classGroupId: string }> }
) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const { classGroupId } = await context.params;
    const body = await parseRequiredJson(request, resetPasswordSchema);

    const enrollment = await db.enrollment.findFirst({
      where: {
        userId: body.studentUserId,
        classGroupId,
        classGroup: { tenantId: auth.tenant.id },
        user: { tenantId: auth.tenant.id },
      },
      select: { id: true },
    });
    if (!enrollment) {
      throw new CourseNotFoundError(
        "Không tìm thấy học sinh trong lớp học này.",
        "STUDENT_NOT_FOUND"
      );
    }

    const result = await resetStudentPasswordToDefault(db, {
      tenantId: auth.tenant.id,
      studentUserId: body.studentUserId,
    });
    return NextResponse.json(result);
  } catch (error) {
    return courseErrorResponse(error);
  }
}
