import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { parseRequiredJson } from "@/modules/courses/admin-http";
import { deleteChapter, updateChapter } from "@/modules/courses/curriculum";
import {
  courseErrorResponse,
  requireTeacherApiSession,
} from "@/modules/tenant/api-auth";

const updateChapterSchema = z.object({
  title: z.string().optional(),
  sortOrder: z.number().int().optional(),
  unlockLocked: z.boolean().optional(),
  isFreePreview: z.boolean().optional(),
  isPublished: z.boolean().optional(),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ chapterId: string }> }
) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const { chapterId } = await context.params;
    const body = await parseRequiredJson(request, updateChapterSchema);
    const chapter = await updateChapter(db, {
      tenantId: auth.tenant.id,
      chapterId,
      ...body,
    });
    return NextResponse.json({ chapter });
  } catch (error) {
    return courseErrorResponse(error);
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ chapterId: string }> }
) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const { chapterId } = await context.params;
    const result = await deleteChapter(db, {
      tenantId: auth.tenant.id,
      chapterId,
    });
    return NextResponse.json(result);
  } catch (error) {
    return courseErrorResponse(error);
  }
}
