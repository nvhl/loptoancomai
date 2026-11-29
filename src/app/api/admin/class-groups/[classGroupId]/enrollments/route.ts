import { EnrollmentStatus } from "@prisma/client";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import {
  parseOptionalJson,
  parseRequiredJson,
} from "@/modules/courses/admin-http";
import { CourseNotFoundError } from "@/modules/courses/errors";
import {
  approveEnrollments,
  listClassEnrollments,
  updateEnrollmentStatus,
} from "@/modules/courses/roster";
import {
  courseErrorResponse,
  requireTeacherApiSession,
} from "@/modules/tenant/api-auth";

const enrollmentStatusSchema = z.nativeEnum(EnrollmentStatus);

const approveEnrollmentsSchema = z.object({
  enrollmentIds: z.array(z.string()).optional(),
});

const updateEnrollmentSchema = z.object({
  enrollmentId: z.string().trim().min(1, "Thiếu mã ghi danh."),
  status: enrollmentStatusSchema,
});

export async function GET(
  request: Request,
  context: { params: Promise<{ classGroupId: string }> }
) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const { classGroupId } = await context.params;
    const { searchParams } = new URL(request.url);
    const rawStatus = searchParams.get("status")?.trim();
    const status = rawStatus
      ? enrollmentStatusSchema.parse(rawStatus)
      : undefined;
    const search = searchParams.get("search") ?? undefined;

    const enrollments = await listClassEnrollments(db, {
      tenantId: auth.tenant.id,
      classGroupId,
      status,
      search,
    });
    return NextResponse.json({ enrollments });
  } catch (error) {
    return courseErrorResponse(error);
  }
}

export async function POST(
  request: Request,
  context: { params: Promise<{ classGroupId: string }> }
) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const { classGroupId } = await context.params;
    const body = await parseOptionalJson(request, approveEnrollmentsSchema);
    const result = await approveEnrollments(db, {
      tenantId: auth.tenant.id,
      classGroupId,
      enrollmentIds: body?.enrollmentIds,
    });
    return NextResponse.json(result);
  } catch (error) {
    return courseErrorResponse(error);
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ classGroupId: string }> }
) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const { classGroupId } = await context.params;
    const body = await parseRequiredJson(request, updateEnrollmentSchema);

    // Verify enrollment belongs to BOTH classGroupId AND tenantId before updating
    const target = await db.enrollment.findFirst({
      where: {
        id: body.enrollmentId,
        classGroupId,
        classGroup: { tenantId: auth.tenant.id },
      },
      select: { id: true },
    });
    if (!target) {
      throw new CourseNotFoundError(
        "Không tìm thấy ghi danh trong lớp học này."
      );
    }

    const enrollment = await updateEnrollmentStatus(db, {
      tenantId: auth.tenant.id,
      enrollmentId: target.id,
      status: body.status,
    });
    return NextResponse.json({ enrollment });
  } catch (error) {
    return courseErrorResponse(error);
  }
}
