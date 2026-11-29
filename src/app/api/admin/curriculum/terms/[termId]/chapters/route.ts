import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { parseRequiredJson } from "@/modules/courses/admin-http";
import { createChapter } from "@/modules/courses/curriculum";
import {
  courseErrorResponse,
  requireTeacherApiSession,
} from "@/modules/tenant/api-auth";

const createChapterSchema = z.object({
  title: z.string(),
  sortOrder: z.number().int().optional(),
  unlockLocked: z.boolean().optional(),
  isFreePreview: z.boolean().optional(),
  isPublished: z.boolean().optional(),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ termId: string }> }
) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const { termId } = await context.params;
    const body = await parseRequiredJson(request, createChapterSchema);
    const chapter = await createChapter(db, {
      tenantId: auth.tenant.id,
      termId,
      ...body,
    });
    return NextResponse.json({ chapter }, { status: 201 });
  } catch (error) {
    return courseErrorResponse(error);
  }
}
