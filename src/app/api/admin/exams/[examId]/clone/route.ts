import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { examErrorResponse } from "@/modules/exams/errors";
import { cloneExam } from "@/modules/exams/service";
import { requireTeacherApiSession } from "@/modules/tenant/api-auth";

export async function POST(
  request: Request,
  context: { params: Promise<{ examId: string }> }
) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const { examId } = await context.params;
    const exam = await cloneExam(db, {
      tenantId: auth.tenant.id,
      examId,
    });
    return NextResponse.json({ exam }, { status: 201 });
  } catch (error) {
    return examErrorResponse(error);
  }
}
