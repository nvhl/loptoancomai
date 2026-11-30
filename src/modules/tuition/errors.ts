import { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { CourseError } from "@/modules/courses/errors";
import { StorageValidationError } from "@/modules/storage/r2";
import {
  TuitionAccessError,
  TuitionError,
  TuitionNotFoundError,
  TuitionPaymentRequiredError,
  TuitionValidationError,
} from "./domain-errors";

export {
  TuitionAccessError,
  TuitionError,
  TuitionNotFoundError,
  TuitionPaymentRequiredError,
  TuitionValidationError,
};

function getPrismaConstraintTarget(
  error: Prisma.PrismaClientKnownRequestError
): string {
  const rawTarget = error.meta?.target;
  return Array.isArray(rawTarget)
    ? rawTarget.join(",").toLowerCase()
    : String(rawTarget ?? "").toLowerCase();
}

export function tuitionErrorResponse(error: unknown): NextResponse {
  if (error instanceof ZodError) {
    const firstMessage =
      error.issues[0]?.message ?? "Dữ liệu gửi lên không hợp lệ.";
    return NextResponse.json(
      { error: firstMessage, code: "VALIDATION_ERROR" },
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
    if (target.includes("transfercode")) {
      return NextResponse.json(
        {
          error: "Mã nội dung chuyển khoản bị trùng lặp. Vui lòng thử lại.",
          code: "TRANSFER_CODE_CONFLICT",
        },
        { status: 409 }
      );
    }

    return NextResponse.json(
      {
        error: "Dữ liệu học phí bị trùng lặp trong hệ thống.",
        code: "UNIQUE_CONFLICT",
      },
      { status: 409 }
    );
  }

  console.error("Unexpected tuition error:", error);
  return NextResponse.json(
    {
      error: "Đã xảy ra lỗi hệ thống khi xử lý học phí. Vui lòng thử lại.",
      code: "INTERNAL_ERROR",
    },
    { status: 500 }
  );
}
