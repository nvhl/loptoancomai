import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { parseRequiredJson } from "@/modules/courses/admin-http";
import {
  deleteLessonDocument,
  getAuthorizedLessonDocumentUrl,
  updateLessonDocument,
} from "@/modules/courses/curriculum";
import {
  courseErrorResponse,
  requireTeacherApiSession,
} from "@/modules/tenant/api-auth";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

const updateLessonDocumentSchema = z.object({
  title: z.string().optional(),
  allowDownload: z.boolean().optional(),
  sortOrder: z.number().int().optional(),
});

export async function GET(
  request: Request,
  context: { params: Promise<{ documentId: string }> }
) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const { documentId } = await context.params;
    const result = await getAuthorizedLessonDocumentUrl(db, {
      tenantId: auth.tenant.id,
      userId: auth.session.user.id,
      role: auth.session.user.role,
      documentId,
    });
    return NextResponse.json(result, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return courseErrorResponse(error);
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ documentId: string }> }
) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const { documentId } = await context.params;
    const body = await parseRequiredJson(request, updateLessonDocumentSchema);
    const document = await updateLessonDocument(db, {
      tenantId: auth.tenant.id,
      documentId,
      ...body,
    });
    return NextResponse.json({ document }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return courseErrorResponse(error);
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ documentId: string }> }
) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const { documentId } = await context.params;
    const result = await deleteLessonDocument(db, {
      tenantId: auth.tenant.id,
      documentId,
    });
    return NextResponse.json(result, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return courseErrorResponse(error);
  }
}
