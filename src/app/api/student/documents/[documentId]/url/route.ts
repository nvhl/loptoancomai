import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAuthorizedLessonDocumentUrl } from "@/modules/courses/curriculum";
import {
  courseErrorResponse,
  requireTenantApiSession,
} from "@/modules/tenant/api-auth";

export async function GET(
  request: Request,
  context: { params: Promise<{ documentId: string }> }
) {
  const auth = await requireTenantApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const { documentId } = await context.params;
    const result = await getAuthorizedLessonDocumentUrl(db, {
      tenantId: auth.tenant.id,
      userId: auth.session.user.id,
      role: auth.session.user.role,
      documentId,
    });

    return NextResponse.json(result, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return courseErrorResponse(error);
  }
}
