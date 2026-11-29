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
    return NextResponse.json({ exam });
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
    const exam = await updateExam(db, {
      tenantId: auth.tenant.id,
      examId,
      ...body,
    });
    return NextResponse.json({ exam });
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
    return NextResponse.json(result);
  } catch (error) {
    return examErrorResponse(error);
  }
}
