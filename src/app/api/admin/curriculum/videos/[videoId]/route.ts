import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { parseRequiredJson } from "@/modules/courses/admin-http";
import {
  deleteLessonVideo,
  updateLessonVideo,
} from "@/modules/courses/curriculum";
import {
  courseErrorResponse,
  requireTeacherApiSession,
} from "@/modules/tenant/api-auth";

const updateLessonVideoSchema = z.object({
  title: z.string().optional(),
  youtubeUrl: z.string().optional(),
  sortOrder: z.number().int().optional(),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ videoId: string }> }
) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const { videoId } = await context.params;
    const body = await parseRequiredJson(request, updateLessonVideoSchema);
    const video = await updateLessonVideo(db, {
      tenantId: auth.tenant.id,
      videoId,
      ...body,
    });
    return NextResponse.json({ video });
  } catch (error) {
    return courseErrorResponse(error);
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ videoId: string }> }
) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const { videoId } = await context.params;
    const result = await deleteLessonVideo(db, {
      tenantId: auth.tenant.id,
      videoId,
    });
    return NextResponse.json(result);
  } catch (error) {
    return courseErrorResponse(error);
  }
}
