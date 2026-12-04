import { NextResponse } from "next/server";
import { AttendanceValidationError } from "@/modules/attendance/domain-errors";

export class ReportValidationError extends Error {
  readonly code: string;

  constructor(message: string, code = "REPORT_VALIDATION_ERROR") {
    super(message);
    this.name = "ReportValidationError";
    this.code = code;
    Object.setPrototypeOf(this, ReportValidationError.prototype);
  }
}

export class ReportNotFoundError extends Error {
  readonly code = "REPORT_NOT_FOUND";

  constructor(message = "Không tìm thấy dữ liệu báo cáo.") {
    super(message);
    this.name = "ReportNotFoundError";
    Object.setPrototypeOf(this, ReportNotFoundError.prototype);
  }
}

export function reportErrorResponse(error: unknown): NextResponse {
  if (error instanceof ReportValidationError) {
    return NextResponse.json(
      { error: error.message },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }
  if (error instanceof AttendanceValidationError) {
    return NextResponse.json(
      {
        error: error.message,
        code: error.code ?? "INVALID_ATTENDANCE_MONTH",
      },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }
  if (error instanceof ReportNotFoundError) {
    return NextResponse.json(
      { error: error.message },
      { status: 404, headers: { "Cache-Control": "no-store" } }
    );
  }
  return NextResponse.json(
    { error: "Đã xảy ra lỗi khi tạo báo cáo." },
    { status: 500, headers: { "Cache-Control": "no-store" } }
  );
}
