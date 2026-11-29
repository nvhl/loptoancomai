import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { deleteLessonVideo } from "@/modules/courses/curriculum";
import {
  courseErrorResponse,
  requireTeacherApiSession,
} from "@/modules/tenant/api-auth";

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
