import { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { CourseError } from "@/modules/courses/errors";

export class AttendanceError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(message: string, code: string, status: number) {
    super(message);
    this.name = new.target.name;
    this.code = code;
    this.status = status;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export class AttendanceNotFoundError extends AttendanceError {
  constructor(
    message = "Không tìm thấy buổi điểm danh hoặc lớp học.",
    code = "ATTENDANCE_NOT_FOUND"
  ) {
    super(message, code, 404);
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export class AttendanceAccessError extends AttendanceError {
  constructor(
    message = "Bạn không có quyền truy cập thông tin điểm danh này.",
    code = "ATTENDANCE_ACCESS_DENIED"
  ) {
    super(message, code, 403);
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export class AttendanceValidationError extends AttendanceError {
  constructor(
    message: string,
    code = "ATTENDANCE_VALIDATION_ERROR",
    status = 400
  ) {
    super(message, code, status);
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export function attendanceErrorResponse(error: unknown): NextResponse {
  if (error instanceof ZodError) {
    const firstMessage =
      error.issues[0]?.message ?? "Dữ liệu gửi lên không hợp lệ.";
    return NextResponse.json(
      { error: firstMessage, code: "VALIDATION_ERROR" },
      { status: 400 }
    );
  }

  if (error instanceof CourseError) {
    return NextResponse.json(
      { error: error.message, code: error.code },
      { status: error.status }
    );
  }

  if (error instanceof AttendanceError) {
    return NextResponse.json(
      { error: error.message, code: error.code },
      { status: error.status }
    );
  }

  if (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002"
  ) {
    return NextResponse.json(
      {
        error: "Dữ liệu điểm danh bị trùng lặp. Vui lòng tải lại trang.",
        code: "ATTENDANCE_CONFLICT",
      },
      { status: 409 }
    );
  }

  console.error("Unexpected attendance error:", error);
  return NextResponse.json(
    {
      error: "Đã xảy ra lỗi hệ thống khi xử lý điểm danh. Vui lòng thử lại.",
      code: "INTERNAL_ERROR",
    },
    { status: 500 }
  );
}
