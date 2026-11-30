import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { reportErrorResponse } from "@/modules/reports/errors";
import {
  exportGradebookExcelBuffer,
  type ExcelExportScope,
} from "@/modules/reports/service";
import { requireTeacherApiSession } from "@/modules/tenant/api-auth";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;
const VALID_SCOPES = new Set<ExcelExportScope>(["EXAM", "CHAPTER", "TERM"]);

export async function GET(request: Request) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const url = new URL(request.url);
    const rawScope = (url.searchParams.get("scope") ?? "EXAM").trim().toUpperCase();
    if (!VALID_SCOPES.has(rawScope as ExcelExportScope)) {
      return NextResponse.json(
        { error: "Phạm vi xuất bảng điểm không hợp lệ (EXAM | CHAPTER | TERM)." },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const targetId = url.searchParams.get("targetId")?.trim() ?? "";
    const classGroupId = url.searchParams.get("classGroupId")?.trim() || null;
    const includeAttendance =
      url.searchParams.get("includeAttendance") === "true" ||
      url.searchParams.get("includeAttendance") === "1";
    const attendanceMonth =
      url.searchParams.get("attendanceMonth")?.trim() || null;

    const { buffer, filename } = await exportGradebookExcelBuffer(db, {
      tenantId: auth.tenant.id,
      scope: rawScope as ExcelExportScope,
      targetId,
      classGroupId,
      includeAttendance,
      attendanceMonth,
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
