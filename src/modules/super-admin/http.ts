import { NextResponse } from "next/server";
import { UserRole } from "@prisma/client";
import { ZodError } from "zod";
import { getCurrentSuperSession } from "@/modules/auth/cookies";
import { InvalidPhoneError } from "@/modules/auth/phone";
import type { AuthenticatedSession } from "@/modules/auth/session";
import { SuperAdminError } from "@/modules/super-admin/service";

export async function requireSuperAdminApiSession(): Promise<
  | { session: AuthenticatedSession; errorResponse?: undefined }
  | { session?: undefined; errorResponse: NextResponse }
> {
  const session = await getCurrentSuperSession();
  if (!session) {
    return {
      errorResponse: NextResponse.json(
        { error: "Chưa đăng nhập phiên Super Admin.", code: "UNAUTHORIZED" },
        { status: 401 }
      ),
    };
  }

  const { user } = session;
  if (
    user.role !== UserRole.SUPER_ADMIN ||
    user.tenantId !== null ||
    user.mustChangePassword ||
    user.phone === null
  ) {
    return {
      errorResponse: NextResponse.json(
        {
          error:
            "Tài khoản không đủ quyền hoặc chưa hoàn tất đổi mật khẩu Super Admin.",
          code: "FORBIDDEN",
        },
        { status: 403 }
      ),
    };
  }

  return { session };
}

export function superAdminErrorResponse(error: unknown): NextResponse {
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

  if (error instanceof SuperAdminError) {
    return NextResponse.json(
      { error: error.message, code: error.code },
      { status: error.status }
    );
  }

  console.error("Unexpected super-admin error:", error);
  return NextResponse.json(
    {
      error: "Đã xảy ra lỗi hệ thống. Vui lòng thử lại.",
      code: "INTERNAL_ERROR",
    },
    { status: 500 }
  );
}
