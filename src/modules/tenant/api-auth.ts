import { UserRole } from "@prisma/client";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import {
  getCurrentTenantSession,
  getTenantSessionCookieName,
} from "@/modules/auth/cookies";
import { parseJsonBody, readCookieFromHeader } from "@/modules/auth/http";
import {
  type AuthenticatedSession,
  validateSessionToken,
} from "@/modules/auth/session";
import { courseErrorResponse } from "@/modules/courses/errors";
import {
  type ResolvedTenant,
  resolveTenantFromRequest,
} from "@/modules/tenant/resolve";

export { courseErrorResponse, parseJsonBody };

export interface TenantApiSessionContext {
  tenant: ResolvedTenant;
  session: AuthenticatedSession;
}

async function getTenantSessionFromApiRequest(
  request: Request,
  tenant: ResolvedTenant
): Promise<AuthenticatedSession | null> {
  try {
    return await getCurrentTenantSession(tenant);
  } catch (error) {
    const isOutsideRequestScope =
      error instanceof Error &&
      error.message.includes("outside a request scope");
    if (!isOutsideRequestScope) {
      throw error;
    }

    const token = readCookieFromHeader(
      request.headers.get("cookie"),
      getTenantSessionCookieName(tenant.slug)
    );
    if (!token) {
      return null;
    }

    return validateSessionToken(db, token, { expectedTenantId: tenant.id });
  }
}

export async function requireTenantApiSession(
  request: Request
): Promise<TenantApiSessionContext | NextResponse> {
  const { tenant } = await resolveTenantFromRequest(request);
  if (!tenant) {
    return NextResponse.json(
      {
        error: "Không xác định được không gian lớp học.",
        code: "TENANT_REQUIRED",
      },
      { status: 400 }
    );
  }

  if (!tenant.isActive) {
    return NextResponse.json(
      {
        error: "Không gian lớp học này hiện đang tạm ngưng hoạt động.",
        code: "TENANT_DISABLED",
      },
      { status: 403 }
    );
  }

  const session = await getTenantSessionFromApiRequest(request, tenant);
  if (!session) {
    return NextResponse.json(
      { error: "Chưa đăng nhập.", code: "UNAUTHORIZED" },
      { status: 401 }
    );
  }

  if (session.user.tenantId === null || session.user.tenantId !== tenant.id) {
    return NextResponse.json(
      {
        error: "Bạn không có quyền truy cập không gian lớp học khác.",
        code: "FORBIDDEN",
      },
      { status: 403 }
    );
  }

  if (session.user.mustChangePassword || session.user.phone === null) {
    return NextResponse.json(
      {
        error:
          "Vui lòng hoàn tất đổi mật khẩu và cập nhật số điện thoại trước khi tiếp tục.",
        code: "ONBOARDING_INCOMPLETE",
      },
      { status: 403 }
    );
  }

  return { tenant, session };
}

export async function requireTeacherApiSession(
  request: Request
): Promise<TenantApiSessionContext | NextResponse> {
  const auth = await requireTenantApiSession(request);
  if (auth instanceof NextResponse) {
    return auth;
  }

  if (auth.session.user.role !== UserRole.TEACHER) {
    return NextResponse.json(
      {
        error: "Chỉ giáo viên mới có quyền thực hiện thao tác này.",
        code: "FORBIDDEN",
      },
      { status: 403 }
    );
  }

  return auth;
}
