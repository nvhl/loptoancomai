import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { parseRequiredJson } from "@/modules/courses/admin-http";
import { examErrorResponse } from "@/modules/exams/errors";
import {
  getTeacherSubmissionDetail,
  gradeTeacherEssaySubmission,
} from "@/modules/exams/essay-grading";
import { requireTeacherApiSession } from "@/modules/tenant/api-auth";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

const gradeSubmissionBodySchema = z.object({
  essayScores: z
    .record(
      z.string(),
      z
        .number({ message: "Điểm tự luận phải là số hợp lệ." })
        .finite("Điểm tự luận phải là số hữu hạn hợp lệ."),
      { message: "Bảng điểm tự luận không hợp lệ." }
    )
    .optional()
    .default({}),
  teacherComment: z
    .string({ message: "Nhận xét của giáo viên phải là chuỗi ký tự." })
    .nullable()
    .optional(),
});

export async function GET(
  request: Request,
  context: { params: Promise<{ examId: string; attemptId: string }> }
) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const { examId, attemptId } = await context.params;
    const detail = await getTeacherSubmissionDetail(db, {
      tenantId: auth.tenant.id,
      examId,
      attemptId,
    });

    return NextResponse.json(detail, {
      headers: NO_STORE_HEADERS,
    });
  } catch (error) {
    return examErrorResponse(error);
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ examId: string; attemptId: string }> }
) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const { examId, attemptId } = await context.params;
    const body = await parseRequiredJson(request, gradeSubmissionBodySchema);

    const result = await gradeTeacherEssaySubmission(db, {
      tenantId: auth.tenant.id,
      examId,
      attemptId,
      essayScores: body.essayScores,
      teacherComment: body.teacherComment,
    });

    return NextResponse.json(result, {
      headers: NO_STORE_HEADERS,
    });
  } catch (error) {
    return examErrorResponse(error);
  }
}
