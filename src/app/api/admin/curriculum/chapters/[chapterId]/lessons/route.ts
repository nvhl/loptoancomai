import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { parseRequiredJson } from "@/modules/courses/admin-http";
import { createLesson } from "@/modules/courses/curriculum";
import {
  courseErrorResponse,
  requireTeacherApiSession,
} from "@/modules/tenant/api-auth";

const createLessonSchema = z.object({
  title: z.string(),
  contentNote: z.string().nullable().optional(),
  isFreePreview: z.boolean().optional(),
  isPublished: z.boolean().optional(),
  sortOrder: z.number().int().optional(),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ chapterId: string }> }
) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const { chapterId } = await context.params;
    const body = await parseRequiredJson(request, createLessonSchema);
    const lesson = await createLesson(db, {
      tenantId: auth.tenant.id,
      chapterId,
      ...body,
    });
    return NextResponse.json({ lesson }, { status: 201 });
  } catch (error) {
    return courseErrorResponse(error);
  }
}
