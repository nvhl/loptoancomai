import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { parseRequiredJson } from "@/modules/courses/admin-http";
import { createTerm } from "@/modules/courses/curriculum";
import {
  courseErrorResponse,
  requireTeacherApiSession,
} from "@/modules/tenant/api-auth";

const createTermSchema = z.object({
  title: z.string(),
  sortOrder: z.number().int().optional(),
  isPublished: z.boolean().optional(),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ courseId: string }> }
) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const { courseId } = await context.params;
    const body = await parseRequiredJson(request, createTermSchema);
    const term = await createTerm(db, {
      tenantId: auth.tenant.id,
      courseId,
      ...body,
    });
    return NextResponse.json({ term }, { status: 201 });
  } catch (error) {
    return courseErrorResponse(error);
  }
}
