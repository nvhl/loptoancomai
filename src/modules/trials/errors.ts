import { NextResponse } from "next/server";
import { InvalidPhoneError } from "@/modules/auth/phone";

export class TrialValidationError extends Error {
  readonly code: string;

  constructor(message: string, code = "TRIAL_VALIDATION_ERROR") {
    super(message);
    this.name = "TrialValidationError";
    this.code = code;
    Object.setPrototypeOf(this, TrialValidationError.prototype);
  }
}

export class TrialNotFoundError extends Error {
  readonly code = "TRIAL_NOT_FOUND";

  constructor(message = "Không tìm thấy đề thi thử hoặc bài làm.") {
    super(message);
    this.name = "TrialNotFoundError";
    Object.setPrototypeOf(this, TrialNotFoundError.prototype);
  }
}

export class TrialAccessError extends Error {
  readonly code = "TRIAL_ACCESS_DENIED";

  constructor(message = "Bạn không có quyền xem kết quả bài thi thử này.") {
    super(message);
    this.name = "TrialAccessError";
    Object.setPrototypeOf(this, TrialAccessError.prototype);
  }
}

export function trialErrorResponse(error: unknown): NextResponse {
  if (error instanceof TrialValidationError || error instanceof InvalidPhoneError) {
    return NextResponse.json(
      { error: error.message },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }
  if (error instanceof TrialAccessError) {
    return NextResponse.json(
      { error: error.message },
      { status: 403, headers: { "Cache-Control": "no-store" } }
    );
  }
  if (error instanceof TrialNotFoundError) {
    return NextResponse.json(
      { error: error.message },
      { status: 404, headers: { "Cache-Control": "no-store" } }
    );
  }
  return NextResponse.json(
    { error: "Đã xảy ra lỗi xử lý đề thi thử." },
    { status: 500, headers: { "Cache-Control": "no-store" } }
  );
}
