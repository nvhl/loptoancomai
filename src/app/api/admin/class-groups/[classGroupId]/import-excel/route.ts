import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { CourseValidationError } from "@/modules/courses/errors";
import { importStudentsFromExcelBuffer } from "@/modules/courses/roster";
import {
  courseErrorResponse,
  requireTeacherApiSession,
} from "@/modules/tenant/api-auth";

const MAX_EXCEL_BYTES = 5 * 1024 * 1024;
const OOXML_SPREADSHEET_MIME =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export async function POST(
  request: Request,
  context: { params: Promise<{ classGroupId: string }> }
) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const { classGroupId } = await context.params;

    let formData: FormData;
    try {
      formData = await request.formData();
    } catch {
      throw new CourseValidationError(
        "Dữ liệu tải lên phải ở dạng multipart/form-data.",
        "INVALID_MULTIPART",
        400
      );
    }

    const file = formData.get("file");
    if (!(file instanceof File)) {
      throw new CourseValidationError(
        "Vui lòng chọn tệp Excel (.xlsx) cần nhập.",
        "MISSING_EXCEL_FILE",
        400
      );
    }

    if (file.size <= 0) {
      throw new CourseValidationError(
        "File Excel tải lên bị trống.",
        "EMPTY_EXCEL_FILE",
        400
      );
    }

    if (file.size > MAX_EXCEL_BYTES) {
      throw new CourseValidationError(
        "File Excel vượt quá dung lượng tối đa 5MB.",
        "FILE_TOO_LARGE",
        400
      );
    }

    const hasXlsxExtension = file.name.trim().toLowerCase().endsWith(".xlsx");
    const hasOoxmlMime =
      file.type.split(";")[0]?.trim().toLowerCase() === OOXML_SPREADSHEET_MIME;
    if (!hasXlsxExtension && !hasOoxmlMime) {
      throw new CourseValidationError(
        "Chỉ hỗ trợ tệp Excel định dạng .xlsx.",
        "INVALID_EXCEL_FORMAT",
        400
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const result = await importStudentsFromExcelBuffer(db, {
      tenantId: auth.tenant.id,
      classGroupId,
      buffer,
    });
    return NextResponse.json(result);
  } catch (error) {
    return courseErrorResponse(error);
  }
}
