import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { CourseNotFoundError } from "@/modules/courses/errors";
import { buildStudentImportTemplateBuffer } from "@/modules/courses/roster";
import {
  courseErrorResponse,
  requireTeacherApiSession,
} from "@/modules/tenant/api-auth";

export async function GET(
  request: Request,
  context: { params: Promise<{ classGroupId: string }> }
) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const { classGroupId } = await context.params;
    const classGroup = await db.classGroup.findFirst({
      where: { id: classGroupId, tenantId: auth.tenant.id },
      select: { id: true },
    });
    if (!classGroup) {
      throw new CourseNotFoundError(
        "Không tìm thấy lớp học trong không gian của bạn."
      );
    }

    const buffer = await buildStudentImportTemplateBuffer();
    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        "Content-Type":
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": 'attachment; filename="mau-nhap-hoc-sinh.xlsx"',
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return courseErrorResponse(error);
  }
}
