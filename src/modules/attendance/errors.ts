import { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { CourseError } from "@/modules/courses/errors";
import {
  AttendanceAccessError,
  AttendanceError,
  AttendanceNotFoundError,
  AttendanceValidationError,
} from "./domain-errors";

export {
  AttendanceAccessError,
  AttendanceError,
  AttendanceNotFoundError,
  AttendanceValidationError,
};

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
