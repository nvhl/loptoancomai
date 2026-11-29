import { UserRole } from "@prisma/client";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { parseRequiredJson } from "@/modules/courses/admin-http";
import { syncExamAttemptDraft } from "@/modules/exams/attempts";
import { ExamAccessError, examErrorResponse } from "@/modules/exams/errors";
import { studentAnswersPayloadSchema } from "@/modules/exams/schema";
import { requireTenantApiSession } from "@/modules/tenant/api-auth";

const draftBodySchema = z.object({
  answers: studentAnswersPayloadSchema,
});

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

export async function PATCH(
  request: Request,
  context: { params: Promise<{ attemptId: string }> }
) {
  const auth = await requireTenantApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    if (auth.session.user.role !== UserRole.STUDENT) {
      throw new ExamAccessError(
        "Chỉ tài khoản học sinh mới có thể lưu nháp bài làm.",
        "FORBIDDEN"
      );
    }

    const { attemptId } = await context.params;
    const body = await parseRequiredJson(request, draftBodySchema);

    const result = await syncExamAttemptDraft(db, {
      tenantId: auth.tenant.id,
      userId: auth.session.user.id,
      attemptId,
      answers: body.answers,
    });

    return NextResponse.json(result, {
      headers: NO_STORE_HEADERS,
    });
  } catch (error) {
    return examErrorResponse(error);
  }
}
