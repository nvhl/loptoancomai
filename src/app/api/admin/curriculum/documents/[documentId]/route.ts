import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import {
  deleteLessonDocument,
  getAuthorizedLessonDocumentUrl,
} from "@/modules/courses/curriculum";
import {
  courseErrorResponse,
  requireTeacherApiSession,
} from "@/modules/tenant/api-auth";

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
    return NextResponse.json(result);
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
    return NextResponse.json(result);
  } catch (error) {
    return courseErrorResponse(error);
  }
}
