import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { examErrorResponse } from "@/modules/exams/errors";
import {
  type TeacherSubmissionStatusFilter,
  listTeacherExamSubmissions,
} from "@/modules/exams/essay-grading";
import { requireTeacherApiSession } from "@/modules/tenant/api-auth";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

export async function GET(
  request: Request,
  context: { params: Promise<{ examId: string }> }
) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const { examId } = await context.params;
    const { searchParams } = new URL(request.url);
    const statusFilter = searchParams.get("status")?.trim() || undefined;
    const classGroupId = searchParams.get("classGroupId")?.trim() || undefined;

    const result = await listTeacherExamSubmissions(db, {
      tenantId: auth.tenant.id,
      examId,
      statusFilter: statusFilter as TeacherSubmissionStatusFilter | undefined,
      classGroupId,
    });

    return NextResponse.json(result, {
      headers: NO_STORE_HEADERS,
    });
  } catch (error) {
    return examErrorResponse(error);
  }
}
