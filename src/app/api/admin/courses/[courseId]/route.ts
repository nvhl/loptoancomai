import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { parseRequiredJson } from "@/modules/courses/admin-http";
import {
  deleteCourse,
  getTeacherCourseDetail,
  updateCourse,
} from "@/modules/courses/service";
import {
  courseErrorResponse,
  requireTeacherApiSession,
} from "@/modules/tenant/api-auth";

const updateCourseSchema = z.object({
  title: z.string().optional(),
  description: z.string().nullable().optional(),
  gradeLevel: z.string().nullable().optional(),
  isPublished: z.boolean().optional(),
  sortOrder: z.number().int().optional(),
});

export async function GET(
  request: Request,
  context: { params: Promise<{ courseId: string }> }
) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const { courseId } = await context.params;
    const course = await getTeacherCourseDetail(db, {
      tenantId: auth.tenant.id,
      courseId,
    });
    return NextResponse.json({ course });
  } catch (error) {
    return courseErrorResponse(error);
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ courseId: string }> }
) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const { courseId } = await context.params;
    const body = await parseRequiredJson(request, updateCourseSchema);
    const course = await updateCourse(db, {
      tenantId: auth.tenant.id,
      courseId,
      ...body,
    });
    return NextResponse.json({ course });
  } catch (error) {
    return courseErrorResponse(error);
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ courseId: string }> }
) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const { courseId } = await context.params;
    const result = await deleteCourse(db, {
      tenantId: auth.tenant.id,
      courseId,
    });
    return NextResponse.json(result);
  } catch (error) {
    return courseErrorResponse(error);
  }
}
