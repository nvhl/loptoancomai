export class BrandingError extends Error {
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

export class BrandingNotFoundError extends BrandingError {
  constructor(
    message = "Không tìm thấy nội dung thương hiệu.",
    code = "BRANDING_NOT_FOUND"
  ) {
    super(message, code, 404);
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export class BrandingAccessError extends BrandingError {
  constructor(
    message = "Bạn không có quyền truy cập nội dung thương hiệu này.",
    code = "BRANDING_ACCESS_DENIED"
  ) {
    super(message, code, 403);
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export class BrandingValidationError extends BrandingError {
  constructor(
    message: string,
    code = "BRANDING_VALIDATION_ERROR",
    status = 400
  ) {
    super(message, code, status);
    Object.setPrototypeOf(this, new.target.prototype);
  }
}
