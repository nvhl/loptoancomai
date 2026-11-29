import { UserRole } from "@prisma/client";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { parseOptionalJson } from "@/modules/courses/admin-http";
import { lockExamAttemptMcq } from "@/modules/exams/attempts";
import { ExamAccessError, examErrorResponse } from "@/modules/exams/errors";
import { studentAnswersPayloadSchema } from "@/modules/exams/schema";
import { requireTenantApiSession } from "@/modules/tenant/api-auth";

const optionalAnswersBodySchema = z.object({
  answers: studentAnswersPayloadSchema.optional(),
});

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

export async function POST(
  request: Request,
  context: { params: Promise<{ attemptId: string }> }
) {
  const auth = await requireTenantApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    if (auth.session.user.role !== UserRole.STUDENT) {
      throw new ExamAccessError(
        "Chỉ tài khoản học sinh mới có thể khóa phần trắc nghiệm.",
        "FORBIDDEN"
      );
    }

    const { attemptId } = await context.params;
    const body = await parseOptionalJson(request, optionalAnswersBodySchema);

    const result = await lockExamAttemptMcq(db, {
      tenantId: auth.tenant.id,
      userId: auth.session.user.id,
      attemptId,
      answers: body?.answers,
    });

    return NextResponse.json(result, {
      headers: NO_STORE_HEADERS,
    });
  } catch (error) {
    return examErrorResponse(error);
  }
}
