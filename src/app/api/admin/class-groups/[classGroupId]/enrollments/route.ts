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
  updateEnrollmentCustomTuition,
  updateEnrollmentStatus,
  updateStudentParentPhone,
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
  status: enrollmentStatusSchema.optional(),
  parentPhone: z.string().max(20).nullable().optional(),
  customTuitionAmount: z
    .number()
    .int()
    .min(0)
    .max(100_000_000)
    .refine((v) => v === 0 || v >= 1000, {
      message: "Mức học phí riêng phải là 0 đ hoặc từ 1.000 đ đến 100.000.000 đ.",
    })
    .nullable()
    .optional(),
  customTuitionNote: z.string().max(300).nullable().optional(),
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
      select: {
        id: true,
        customTuitionAmount: true,
        customTuitionNote: true,
      },
    });
    if (!target) {
      throw new CourseNotFoundError(
        "Không tìm thấy ghi danh trong lớp học này."
      );
    }

    let enrollment;
    if (body.parentPhone !== undefined) {
      enrollment = await updateStudentParentPhone(db, {
        tenantId: auth.tenant.id,
        classGroupId,
        enrollmentId: target.id,
        parentPhone: body.parentPhone,
      });
    }
    if (
      body.customTuitionAmount !== undefined ||
      body.customTuitionNote !== undefined
    ) {
      enrollment = await updateEnrollmentCustomTuition(db, {
        tenantId: auth.tenant.id,
        classGroupId,
        enrollmentId: target.id,
        customTuitionAmount:
          body.customTuitionAmount !== undefined
            ? body.customTuitionAmount
            : target.customTuitionAmount,
        customTuitionNote:
          body.customTuitionNote !== undefined
            ? body.customTuitionNote
            : target.customTuitionNote,
      });
    }
    if (body.status !== undefined) {
      enrollment = await updateEnrollmentStatus(db, {
        tenantId: auth.tenant.id,
        enrollmentId: target.id,
        status: body.status,
      });
    }
    if (!enrollment) {
      const current = await db.enrollment.findFirstOrThrow({
        where: { id: target.id, classGroup: { tenantId: auth.tenant.id } },
        include: {
          user: {
            select: {
              id: true,
              fullName: true,
              phone: true,
              parentPhone: true,
              schoolGrade: true,
              role: true,
              mustChangePassword: true,
              isActive: true,
              createdAt: true,
            },
          },
        },
      });
      enrollment = {
        id: current.id,
        userId: current.userId,
        classGroupId: current.classGroupId,
        status: current.status,
        manualAccessUntil: current.manualAccessUntil,
        customTuitionAmount: current.customTuitionAmount,
        customTuitionNote: current.customTuitionNote,
        joinedAt: current.joinedAt,
        updatedAt: current.updatedAt,
        student: current.user,
      };
    }
    return NextResponse.json({ enrollment });
  } catch (error) {
    return courseErrorResponse(error);
  }
}
