import { NextResponse } from "next/server";
import { UserRole } from "@prisma/client";
import { ZodError } from "zod";
import { db } from "@/lib/db";
import {
  SUPER_SESSION_COOKIE_NAME,
  getCurrentSuperSession,
} from "@/modules/auth/cookies";
import { readCookieFromHeader } from "@/modules/auth/http";
import { InvalidPhoneError } from "@/modules/auth/phone";
import {
  type AuthenticatedSession,
  validateSessionToken,
} from "@/modules/auth/session";
import { SuperAdminError } from "@/modules/super-admin/service";
import {
  isSuperAdminSurfaceBlockedOnHost,
  readTrustedHostFromHeaders,
} from "@/modules/tenant/domain-zone";
import { readServerRequestHostSafe } from "@/modules/tenant/server-host";

async function resolveSuperSessionFromApiRequest(
  request?: Request
): Promise<AuthenticatedSession | null> {
  if (request) {
    const token = readCookieFromHeader(
      request.headers.get("cookie"),
      SUPER_SESSION_COOKIE_NAME
    );
    if (token) {
      return validateSessionToken(db, token, { expectedTenantId: null });
    }
  }

  try {
    return await getCurrentSuperSession();
  } catch (error) {
    const isOutsideRequestScope =
      error instanceof Error &&
      error.message.includes("outside a request scope");
    if (isOutsideRequestScope) {
      return null;
    }
    throw error;
  }
}

export async function requireSuperAdminApiSession(request?: Request): Promise<
  | { session: AuthenticatedSession; errorResponse?: undefined }
  | { session?: undefined; errorResponse: NextResponse }
> {
  const rawHost = request
    ? readTrustedHostFromHeaders(request.headers)
    : await readServerRequestHostSafe();

  if (
    isSuperAdminSurfaceBlockedOnHost({
      host: rawHost,
      baseDomain: process.env.BASE_DOMAIN,
      superAdminDomain: process.env.SUPER_ADMIN_DOMAIN,
    })
  ) {
    return {
      errorResponse: NextResponse.json(
        { error: "Không tìm thấy đường dẫn.", code: "NOT_FOUND" },
        { status: 404, headers: { "Cache-Control": "no-store" } }
      ),
    };
  }

  const session = await resolveSuperSessionFromApiRequest(request);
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
