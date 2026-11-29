import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { parseRequiredJson } from "@/modules/courses/admin-http";
import { deleteTerm, updateTerm } from "@/modules/courses/curriculum";
import {
  courseErrorResponse,
  requireTeacherApiSession,
} from "@/modules/tenant/api-auth";

const updateTermSchema = z.object({
  title: z.string().optional(),
  sortOrder: z.number().int().optional(),
  isPublished: z.boolean().optional(),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ termId: string }> }
) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const { termId } = await context.params;
    const body = await parseRequiredJson(request, updateTermSchema);
    const term = await updateTerm(db, {
      tenantId: auth.tenant.id,
      termId,
      ...body,
    });
    return NextResponse.json({ term });
  } catch (error) {
    return courseErrorResponse(error);
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ termId: string }> }
) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const { termId } = await context.params;
    const result = await deleteTerm(db, {
      tenantId: auth.tenant.id,
      termId,
    });
    return NextResponse.json(result);
  } catch (error) {
    return courseErrorResponse(error);
  }
}
