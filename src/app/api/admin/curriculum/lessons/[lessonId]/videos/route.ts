import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { parseRequiredJson } from "@/modules/courses/admin-http";
import { addLessonVideo } from "@/modules/courses/curriculum";
import {
  courseErrorResponse,
  requireTeacherApiSession,
} from "@/modules/tenant/api-auth";

const addLessonVideoSchema = z.object({
  title: z.string(),
  youtubeUrl: z.string(),
  sortOrder: z.number().int().optional(),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ lessonId: string }> }
) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const { lessonId } = await context.params;
    const body = await parseRequiredJson(request, addLessonVideoSchema);
    const video = await addLessonVideo(db, {
      tenantId: auth.tenant.id,
      lessonId,
      ...body,
    });
    return NextResponse.json({ video }, { status: 201 });
  } catch (error) {
    return courseErrorResponse(error);
  }
}
