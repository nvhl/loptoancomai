import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { reportErrorResponse } from "@/modules/reports/errors";
import { exportExamProgressMatrixExcelBuffer } from "@/modules/reports/matrix";
import { requireTeacherApiSession } from "@/modules/tenant/api-auth";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

export async function GET(request: Request) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const url = new URL(request.url);
    const courseId = url.searchParams.get("courseId")?.trim() ?? "";
    const termId = url.searchParams.get("termId")?.trim() || null;
    const chapterId = url.searchParams.get("chapterId")?.trim() || null;
    const classGroupId = url.searchParams.get("classGroupId")?.trim() || null;
    const includeDraftExams =
      url.searchParams.get("includeDraftExams") === "true" ||
      url.searchParams.get("includeDraftExams") === "1";

    const { buffer, filename } = await exportExamProgressMatrixExcelBuffer(db, {
      tenantId: auth.tenant.id,
      courseId,
      termId,
      chapterId,
      classGroupId,
      includeDraftExams,
    });

    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        ...NO_STORE_HEADERS,
        "Content-Type":
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${filename}"`,
      },
    });
  } catch (error) {
    return reportErrorResponse(error);
  }
}
