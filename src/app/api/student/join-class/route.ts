import { UserRole } from "@prisma/client";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { parseRequiredJson } from "@/modules/courses/admin-http";
import { CourseAccessError } from "@/modules/courses/errors";
import { joinClassByCode } from "@/modules/courses/roster";
import {
  courseErrorResponse,
  requireTenantApiSession,
} from "@/modules/tenant/api-auth";

const joinClassSchema = z.object({
  joinCode: z.string().trim().min(1, "Vui lòng nhập mã lớp."),
});

export async function POST(request: Request) {
  const auth = await requireTenantApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    if (auth.session.user.role !== UserRole.STUDENT) {
      throw new CourseAccessError(
        "Chỉ tài khoản học sinh mới có thể tham gia lớp học."
      );
    }

    const body = await parseRequiredJson(request, joinClassSchema);
    const result = await joinClassByCode(db, {
      tenantId: auth.tenant.id,
      userId: auth.session.user.id,
      joinCode: body.joinCode,
    });

    return NextResponse.json(result, { status: result.created ? 201 : 200 });
  } catch (error) {
    return courseErrorResponse(error);
  }
}
