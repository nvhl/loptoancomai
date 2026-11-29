import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { parseRequiredJson } from "@/modules/courses/admin-http";
import { deleteLesson, updateLesson } from "@/modules/courses/curriculum";
import {
  courseErrorResponse,
  requireTeacherApiSession,
} from "@/modules/tenant/api-auth";

const updateLessonSchema = z.object({
  title: z.string().optional(),
  contentNote: z.string().nullable().optional(),
  isFreePreview: z.boolean().optional(),
  isPublished: z.boolean().optional(),
  sortOrder: z.number().int().optional(),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ lessonId: string }> }
) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const { lessonId } = await context.params;
    const body = await parseRequiredJson(request, updateLessonSchema);
    const lesson = await updateLesson(db, {
      tenantId: auth.tenant.id,
      lessonId,
      ...body,
    });
    return NextResponse.json({ lesson });
  } catch (error) {
    return courseErrorResponse(error);
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ lessonId: string }> }
) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const { lessonId } = await context.params;
    const result = await deleteLesson(db, {
      tenantId: auth.tenant.id,
      lessonId,
    });
    return NextResponse.json(result);
  } catch (error) {
    return courseErrorResponse(error);
  }
}
