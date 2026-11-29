import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import {
  SUPER_SESSION_COOKIE_NAME,
  buildSessionCookieOptions,
  getTenantSessionCookieName,
} from "@/modules/auth/cookies";
import { getDefaultHome, resolveAccessRedirect } from "@/modules/auth/guards";
import {
  authErrorResponse,
  extractRequestMeta,
  isSecureOrigin,
  parseJsonBody,
  resolveRequestOrigin,
} from "@/modules/auth/http";
import {
  TenantDisabledError,
  loginSuperAdminWithPhone,
  loginWithPhone,
} from "@/modules/auth/service";
import { resolveTenantFromRequest } from "@/modules/tenant/resolve";

const loginSchema = z.object({
  phone: z.string().trim().min(1, "Vui lòng nhập số điện thoại."),
  password: z.string().min(1, "Vui lòng nhập mật khẩu."),
  scope: z.enum(["tenant", "super_admin"]).optional().default("tenant"),
});

export async function POST(request: Request) {
  try {
    const rawBody = await parseJsonBody(request);
    if (!rawBody || typeof rawBody !== "object") {
      return NextResponse.json(
        { error: "Dữ liệu yêu cầu không hợp lệ.", code: "INVALID_BODY" },
        { status: 400 }
      );
    }

    const parsed = loginSchema.parse(rawBody);
    const meta = extractRequestMeta(request);
    const origin = resolveRequestOrigin(request);
    const isSecure = isSecureOrigin(origin);

    if (parsed.scope === "super_admin") {
      const result = await loginSuperAdminWithPhone(db, {
        phone: parsed.phone,
        password: parsed.password,
        userAgent: meta.userAgent,
        ipAddress: meta.ipAddress,
      });

      const redirectTo =
        resolveAccessRedirect({ user: result.user, pathname: "/login" }) ??
        "/super-admin";

      const response = NextResponse.json({ user: result.user, redirectTo });
      response.cookies.set(
        SUPER_SESSION_COOKIE_NAME,
        result.rawToken,
        buildSessionCookieOptions(result.expiresAt, isSecure)
      );
      return response;
    }

    const { tenant } = await resolveTenantFromRequest(request);
    if (!tenant) {
      return NextResponse.json(
        {
          error:
            "Vui lòng truy cập đúng đường dẫn lớp học của giáo viên để đăng nhập.",
          code: "TENANT_REQUIRED",
        },
        { status: 400 }
      );
    }

    if (!tenant.isActive) {
      throw new TenantDisabledError();
    }

    const result = await loginWithPhone(db, {
      tenantId: tenant.id,
      phone: parsed.phone,
      password: parsed.password,
      userAgent: meta.userAgent,
      ipAddress: meta.ipAddress,
    });

    const redirectTo =
      resolveAccessRedirect({ user: result.user, pathname: "/login" }) ??
      getDefaultHome(result.user.role);

    const response = NextResponse.json({ user: result.user, redirectTo });
    response.cookies.set(
      getTenantSessionCookieName(tenant.slug),
      result.rawToken,
      buildSessionCookieOptions(result.expiresAt, isSecure)
    );
    return response;
  } catch (error) {
    return authErrorResponse(error);
  }
}
