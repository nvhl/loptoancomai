/**
 * Pure browser-safe domain error classes for the exams module.
 */
export class ExamError extends Error {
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

export class ExamNotFoundError extends ExamError {
  constructor(
    message = "Không tìm thấy đề thi hoặc bài làm.",
    code = "EXAM_NOT_FOUND"
  ) {
    super(message, code, 404);
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export class ExamAccessError extends ExamError {
  constructor(
    message = "Bạn không có quyền truy cập đề thi này.",
    code = "EXAM_ACCESS_DENIED"
  ) {
    super(message, code, 403);
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export class ExamValidationError extends ExamError {
  constructor(message: string, code = "VALIDATION_ERROR", status = 400) {
    super(message, code, status);
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export class ExamConflictError extends ExamError {
  constructor(
    message = "Xung đột trạng thái phiên làm bài.",
    code = "ATTEMPT_CONFLICT"
  ) {
    super(message, code, 409);
    Object.setPrototypeOf(this, new.target.prototype);
  }
}
