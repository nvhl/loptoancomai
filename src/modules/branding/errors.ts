import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { StorageValidationError } from "@/modules/storage/r2";
import {
  BrandingAccessError,
  BrandingError,
  BrandingNotFoundError,
  BrandingValidationError,
} from "./domain-errors";

export {
  BrandingAccessError,
  BrandingError,
  BrandingNotFoundError,
  BrandingValidationError,
};

export function brandingErrorResponse(error: unknown): NextResponse {
  if (error instanceof ZodError) {
    return NextResponse.json(
      {
        error: error.issues[0]?.message ?? "Dữ liệu gửi lên không hợp lệ.",
        code: "VALIDATION_ERROR",
      },
      { status: 400 }
    );
  }

  if (error instanceof StorageValidationError) {
    return NextResponse.json(
      { error: error.message, code: "STORAGE_VALIDATION_ERROR" },
      { status: error.status }
    );
  }

  if (error instanceof BrandingError) {
    return NextResponse.json(
      { error: error.message, code: error.code },
      { status: error.status }
    );
  }

  console.error("Unexpected branding error:", error);
  return NextResponse.json(
    {
      error: "Đã xảy ra lỗi hệ thống. Vui lòng thử lại.",
      code: "INTERNAL_ERROR",
    },
    { status: 500 }
  );
}
