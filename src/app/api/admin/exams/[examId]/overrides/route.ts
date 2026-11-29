import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { parseRequiredJson } from "@/modules/courses/admin-http";
import { examErrorResponse } from "@/modules/exams/errors";
import {
  upsertClassExamOverrides,
  upsertClassExamOverridesBodySchema,
} from "@/modules/exams/service";
import { requireTeacherApiSession } from "@/modules/tenant/api-auth";

export async function PUT(
  request: Request,
  context: { params: Promise<{ examId: string }> }
) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const { examId } = await context.params;
    const body = await parseRequiredJson(
      request,
      upsertClassExamOverridesBodySchema
    );
    const overrides = await upsertClassExamOverrides(db, {
      tenantId: auth.tenant.id,
      examId,
      overrides: body.overrides,
    });
    return NextResponse.json({ overrides });
  } catch (error) {
    return examErrorResponse(error);
  }
}
