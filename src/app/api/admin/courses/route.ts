import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { parseRequiredJson } from "@/modules/courses/admin-http";
import { createCourse, listTeacherCourses } from "@/modules/courses/service";
import {
  courseErrorResponse,
  requireTeacherApiSession,
} from "@/modules/tenant/api-auth";

const createCourseSchema = z.object({
  title: z.string(),
  description: z.string().nullable().optional(),
  gradeLevel: z.string().nullable().optional(),
  isPublished: z.boolean().optional(),
  defaultClassName: z.string().optional(),
  defaultJoinCode: z.string().optional(),
  autoApproveJoin: z.boolean().optional(),
});

export async function GET(request: Request) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const courses = await listTeacherCourses(db, auth.tenant.id);
    return NextResponse.json({ courses });
  } catch (error) {
    return courseErrorResponse(error);
  }
}

export async function POST(request: Request) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const body = await parseRequiredJson(request, createCourseSchema);
    const result = await createCourse(db, {
      tenantId: auth.tenant.id,
      ...body,
    });
    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    return courseErrorResponse(error);
  }
}
