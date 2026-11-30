import { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { InvalidPhoneError } from "@/modules/auth/phone";
import { StorageValidationError } from "@/modules/storage/r2";
import { TuitionError } from "@/modules/tuition/domain-errors";

export class CourseError extends Error {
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

export class CourseNotFoundError extends CourseError {
  constructor(
    message = "Không tìm thấy khóa học hoặc lớp học.",
    code = "COURSE_NOT_FOUND"
  ) {
    super(message, code, 404);
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export class CourseAccessError extends CourseError {
  constructor(
    message = "Bạn không có quyền truy cập nội dung này.",
    code = "COURSE_ACCESS_DENIED"
  ) {
    super(message, code, 403);
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export class CourseValidationError extends CourseError {
  constructor(message: string, code = "VALIDATION_ERROR", status = 400) {
    super(message, code, status);
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

function getPrismaConstraintTarget(
  error: Prisma.PrismaClientKnownRequestError
): string {
  const rawTarget = error.meta?.target;
  return Array.isArray(rawTarget)
    ? rawTarget.join(",").toLowerCase()
    : String(rawTarget ?? "").toLowerCase();
}

export function courseErrorResponse(error: unknown): NextResponse {
  if (error instanceof ZodError) {
    const firstMessage =
      error.issues[0]?.message ?? "Dữ liệu gửi lên không hợp lệ.";
    return NextResponse.json(
      { error: firstMessage, code: "VALIDATION_ERROR" },
      { status: 400 }
    );
  }

  if (error instanceof InvalidPhoneError) {
    return NextResponse.json(
      { error: error.message, code: "INVALID_PHONE" },
      { status: 400 }
    );
  }

  if (error instanceof StorageValidationError) {
    return NextResponse.json(
      { error: error.message, code: "STORAGE_VALIDATION_ERROR" },
      { status: error.status }
    );
  }

  if (error instanceof CourseError) {
    return NextResponse.json(
      { error: error.message, code: error.code },
      { status: error.status }
    );
  }

  if (error instanceof TuitionError) {
    return NextResponse.json(
      { error: error.message, code: error.code },
      { status: error.status }
    );
  }

  if (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002"
  ) {
    const target = getPrismaConstraintTarget(error);
    if (target.includes("joincode")) {
      return NextResponse.json(
        {
          error: "Mã lớp này đã tồn tại trong không gian của bạn.",
          code: "JOIN_CODE_CONFLICT",
        },
        { status: 409 }
      );
    }
    if (target.includes("slug")) {
      return NextResponse.json(
        {
          error: "Đường dẫn (slug) này đã tồn tại.",
          code: "SLUG_CONFLICT",
        },
        { status: 409 }
      );
    }
    if (target.includes("phone")) {
      return NextResponse.json(
        {
          error: "Số điện thoại này đã được sử dụng trong không gian lớp học.",
          code: "PHONE_CONFLICT",
        },
        { status: 409 }
      );
    }

    return NextResponse.json(
      {
        error: "Dữ liệu bị trùng lặp trong hệ thống.",
        code: "UNIQUE_CONFLICT",
      },
      { status: 409 }
    );
  }

  console.error("Unexpected course error:", error);
  return NextResponse.json(
    {
      error: "Đã xảy ra lỗi hệ thống. Vui lòng thử lại.",
      code: "INTERNAL_ERROR",
    },
    { status: 500 }
  );
}
