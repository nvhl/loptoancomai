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
