import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { parseRequiredJson } from "@/modules/courses/admin-http";
import { reorderCurriculumItems } from "@/modules/courses/curriculum";
import {
  courseErrorResponse,
  requireTeacherApiSession,
} from "@/modules/tenant/api-auth";

const reorderCurriculumSchema = z.object({
  parentType: z.enum(["TERM", "CHAPTER", "LESSON", "DOCUMENT", "VIDEO"]),
  parentId: z.string().trim().min(1),
  orderedIds: z.array(z.string()),
});

export async function POST(request: Request) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const body = await parseRequiredJson(request, reorderCurriculumSchema);
    const result = await reorderCurriculumItems(db, {
      tenantId: auth.tenant.id,
      parentType: body.parentType,
      parentId: body.parentId,
      orderedIds: body.orderedIds,
    });
    return NextResponse.json(result);
  } catch (error) {
    return courseErrorResponse(error);
  }
}
