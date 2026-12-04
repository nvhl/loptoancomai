import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { parseRequiredJson } from "@/modules/courses/admin-http";
import {
  addLessonDocument,
  cleanupOrphanedLessonDocumentKey,
} from "@/modules/courses/curriculum";
import {
  courseErrorResponse,
  requireTeacherApiSession,
} from "@/modules/tenant/api-auth";

const addLessonDocumentSchema = z.object({
  title: z.string(),
  r2Key: z.string(),
  allowDownload: z.boolean().optional(),
  sortOrder: z.number().int().optional(),
});

const cleanupOrphanLessonDocumentSchema = z.object({
  r2Key: z.string().trim().min(1, "Thiếu khóa tệp R2 cần dọn dẹp."),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ lessonId: string }> }
) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const { lessonId } = await context.params;
    const body = await parseRequiredJson(request, addLessonDocumentSchema);
    const document = await addLessonDocument(db, {
      tenantId: auth.tenant.id,
      lessonId,
      ...body,
    });
    return NextResponse.json({ document }, { status: 201 });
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
    const body = await parseRequiredJson(
      request,
      cleanupOrphanLessonDocumentSchema
    );
    const result = await cleanupOrphanedLessonDocumentKey(db, {
      tenantId: auth.tenant.id,
      lessonId,
      r2Key: body.r2Key,
    });
    return NextResponse.json(result);
  } catch (error) {
    return courseErrorResponse(error);
  }
}
