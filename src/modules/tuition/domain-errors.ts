export class TuitionError extends Error {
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

export class TuitionNotFoundError extends TuitionError {
  constructor(
    message = "Không tìm thấy dữ liệu học phí hoặc tài khoản ngân hàng.",
    code = "TUITION_NOT_FOUND"
  ) {
    super(message, code, 404);
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export class TuitionAccessError extends TuitionError {
  constructor(
    message = "Bạn không có quyền truy cập thông tin học phí này.",
    code = "TUITION_ACCESS_DENIED"
  ) {
    super(message, code, 403);
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export class TuitionValidationError extends TuitionError {
  constructor(message: string, code = "TUITION_VALIDATION_ERROR", status = 400) {
    super(message, code, status);
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export class TuitionPaymentRequiredError extends TuitionError {
  constructor(
    message = "Vui lòng hoàn tất học phí để mở khóa toàn bộ học liệu và đề thi của lớp học này.",
    code = "TUITION_PAYMENT_REQUIRED"
  ) {
    super(message, code, 403);
    Object.setPrototypeOf(this, new.target.prototype);
  }
}
