import { UserRole } from "@prisma/client";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { parseRequiredJson } from "@/modules/courses/admin-http";
import { ExamAccessError, examErrorResponse } from "@/modules/exams/errors";
import { updateStudentAttemptEssayPhotos } from "@/modules/exams/essay-grading";
import { requireTenantApiSession } from "@/modules/tenant/api-auth";

const essaysBodySchema = z.object({
  photoKeys: z.array(z.string()),
});

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

export async function PUT(
  request: Request,
  context: { params: Promise<{ attemptId: string }> }
) {
  const auth = await requireTenantApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    if (auth.session.user.role !== UserRole.STUDENT) {
      throw new ExamAccessError(
        "Chỉ tài khoản học sinh mới có thể cập nhật ảnh tự luận.",
        "FORBIDDEN"
      );
    }

    const { attemptId } = await context.params;
    const body = await parseRequiredJson(request, essaysBodySchema);

    const result = await updateStudentAttemptEssayPhotos(db, {
      tenantId: auth.tenant.id,
      userId: auth.session.user.id,
      attemptId,
      photoKeys: body.photoKeys,
    });

    return NextResponse.json(result, {
      headers: NO_STORE_HEADERS,
    });
  } catch (error) {
    return examErrorResponse(error);
  }
}
