import { UserRole } from "@prisma/client";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { parseOptionalJson } from "@/modules/courses/admin-http";
import {
  listStudentExamAttempts,
  startOrResumeExamAttempt,
} from "@/modules/exams/attempts";
import { ExamAccessError, examErrorResponse } from "@/modules/exams/errors";
import { requireTenantApiSession } from "@/modules/tenant/api-auth";

const startAttemptBodySchema = z.object({
  classGroupId: z.string().nullable().optional(),
});

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

export async function GET(
  request: Request,
  context: { params: Promise<{ examId: string }> }
) {
  const auth = await requireTenantApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    if (auth.session.user.role !== UserRole.STUDENT) {
      throw new ExamAccessError(
        "Chỉ tài khoản học sinh mới có thể xem lịch sử làm bài.",
        "FORBIDDEN"
      );
    }

    const { examId } = await context.params;
    const { searchParams } = new URL(request.url);
    const classGroupId = searchParams.get("classGroupId")?.trim() || undefined;

    const result = await listStudentExamAttempts(db, {
      tenantId: auth.tenant.id,
      userId: auth.session.user.id,
      examId,
      classGroupId,
    });

    return NextResponse.json(result, {
      headers: NO_STORE_HEADERS,
    });
  } catch (error) {
    return examErrorResponse(error);
  }
}

export async function POST(
  request: Request,
  context: { params: Promise<{ examId: string }> }
) {
  const auth = await requireTenantApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    if (auth.session.user.role !== UserRole.STUDENT) {
      throw new ExamAccessError(
        "Chỉ tài khoản học sinh mới có thể bắt đầu lượt làm bài.",
        "FORBIDDEN"
      );
    }

    const { examId } = await context.params;
    const body = await parseOptionalJson(request, startAttemptBodySchema);
    const { searchParams } = new URL(request.url);
    const queryClassGroupId =
      searchParams.get("classGroupId")?.trim() || undefined;
    const classGroupId =
      body?.classGroupId !== undefined ? body.classGroupId : queryClassGroupId;

    const result = await startOrResumeExamAttempt(db, {
      tenantId: auth.tenant.id,
      userId: auth.session.user.id,
      examId,
      classGroupId,
    });

    return NextResponse.json(result, {
      status: result.isResumed ? 200 : 201,
      headers: NO_STORE_HEADERS,
    });
  } catch (error) {
    return examErrorResponse(error);
  }
}
