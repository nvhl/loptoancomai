import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { parseRequiredJson } from "@/modules/courses/admin-http";
import { examErrorResponse } from "@/modules/exams/errors";
import {
  deleteExam,
  getTeacherExamDetail,
  updateExam,
  updateExamBodySchema,
} from "@/modules/exams/service";
import { requireTeacherApiSession } from "@/modules/tenant/api-auth";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

export async function GET(
  request: Request,
  context: { params: Promise<{ examId: string }> }
) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const { examId } = await context.params;
    const exam = await getTeacherExamDetail(db, {
      tenantId: auth.tenant.id,
      examId,
    });
    return NextResponse.json({ exam }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return examErrorResponse(error);
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ examId: string }> }
) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const { examId } = await context.params;
    const body = await parseRequiredJson(request, updateExamBodySchema);
    const { regradedAttemptCount, ...exam } = await updateExam(db, {
      ...body,
      tenantId: auth.tenant.id,
      examId,
    });
    return NextResponse.json(
      { exam, regradedAttemptCount },
      { headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    return examErrorResponse(error);
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ examId: string }> }
) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const { examId } = await context.params;
    const result = await deleteExam(db, {
      tenantId: auth.tenant.id,
      examId,
    });
    return NextResponse.json(result, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return examErrorResponse(error);
  }
}
