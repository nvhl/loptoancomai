import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { MAX_SCHEDULE_TEXT_LENGTH } from "@/modules/attendance/helpers";
import { parseRequiredJson } from "@/modules/courses/admin-http";
import { createClassGroup } from "@/modules/courses/service";
import {
  courseErrorResponse,
  requireTeacherApiSession,
} from "@/modules/tenant/api-auth";

const createClassGroupSchema = z.object({
  name: z.string(),
  joinCode: z.string().optional(),
  scheduleText: z
    .string()
    .trim()
    .max(
      MAX_SCHEDULE_TEXT_LENGTH,
      `Lịch học không được vượt quá ${MAX_SCHEDULE_TEXT_LENGTH} ký tự.`
    )
    .nullable()
    .optional(),
  zaloGroupUrl: z
    .string()
    .trim()
    .max(300, "Link nhóm Zalo lớp tối đa 300 ký tự.")
    .nullable()
    .optional(),
  autoApproveJoin: z.boolean().optional(),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ courseId: string }> }
) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const { courseId } = await context.params;
    const body = await parseRequiredJson(request, createClassGroupSchema);
    const classGroup = await createClassGroup(db, {
      tenantId: auth.tenant.id,
      courseId,
      ...body,
    });
    return NextResponse.json({ classGroup }, { status: 201 });
  } catch (error) {
    return courseErrorResponse(error);
  }
}
