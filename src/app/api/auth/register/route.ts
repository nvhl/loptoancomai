import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import {
  buildSessionCookieOptions,
  getTenantSessionCookieName,
} from "@/modules/auth/cookies";
import {
  resolvePostAuthRedirect,
  sanitizeJoinCode,
  sanitizeNextPath,
} from "@/modules/auth/guards";
import {
  authErrorResponse,
  extractRequestMeta,
  isSecureOrigin,
  parseJsonBody,
  resolveRequestOrigin,
} from "@/modules/auth/http";
import {
  TenantDisabledError,
  registerStudentWithPhone,
} from "@/modules/auth/service";
import {
  consumePublicRateLimit,
  extractClientIpFromRequest,
} from "@/modules/security/rate-limit";
import { resolveHostDomainZone } from "@/modules/tenant/domain-zone";
import { resolveTenantFromRequest } from "@/modules/tenant/resolve";

const registerSchema = z.object({
  fullName: z.string().trim().min(2, "Họ và tên phải có ít nhất 2 ký tự."),
  phone: z.string().trim().min(1, "Vui lòng nhập số điện thoại."),
  password: z.string().min(6, "Mật khẩu phải có ít nhất 6 ký tự."),
  schoolGrade: z.string().trim().max(50).optional(),
  joinCode: z.string().trim().max(32).optional(),
  next: z.string().optional(),
});

export async function POST(request: Request) {
  try {
    const rawHost =
      request.headers.get("x-forwarded-host") ?? request.headers.get("host");
    if (
      resolveHostDomainZone({
        host: rawHost,
        baseDomain: process.env.BASE_DOMAIN,
        superAdminDomain: process.env.SUPER_ADMIN_DOMAIN,
      }).zone === "super_admin"
    ) {
      return NextResponse.json(
        { error: "Không tìm thấy đường dẫn.", code: "NOT_FOUND" },
        { status: 404, headers: { "Cache-Control": "no-store" } }
      );
    }

    const { tenant } = await resolveTenantFromRequest(request);
    if (!tenant) {
      return NextResponse.json(
        {
          error:
            "Vui lòng truy cập đúng đường dẫn lớp học của giáo viên trước khi đăng ký.",
          code: "TENANT_REQUIRED",
        },
        { status: 400 }
      );
    }

    if (!tenant.isActive) {
      throw new TenantDisabledError();
    }

    const rl = await consumePublicRateLimit(db, {
      scope: "auth-register",
      tenantId: tenant.id,
      identifier: extractClientIpFromRequest(request),
      limit: 10,
      windowSeconds: 600,
    });
    if (!rl.allowed) {
      return NextResponse.json(
        {
          error: "Bạn thao tác đăng ký quá nhanh. Vui lòng thử lại sau ít phút.",
          code: "RATE_LIMITED",
        },
        {
          status: 429,
          headers: { "Retry-After": String(rl.retryAfterSeconds) },
        }
      );
    }

    const rawBody = await parseJsonBody(request);
    if (!rawBody || typeof rawBody !== "object") {
      return NextResponse.json(
        { error: "Dữ liệu yêu cầu không hợp lệ.", code: "INVALID_BODY" },
        { status: 400 }
      );
    }

    const parsed = registerSchema.parse(rawBody);
    const meta = extractRequestMeta(request);

    const result = await registerStudentWithPhone(db, {
      tenantId: tenant.id,
      fullName: parsed.fullName,
      phone: parsed.phone,
      password: parsed.password,
      schoolGrade: parsed.schoolGrade,
      userAgent: meta.userAgent,
      ipAddress: meta.ipAddress,
    });

    const safeJoinCode = sanitizeJoinCode(parsed.joinCode);
    const safeNext = sanitizeNextPath(parsed.next);
    const joinFallback = safeJoinCode
      ? `/student?joinCode=${encodeURIComponent(safeJoinCode)}`
      : "/student";
    const targetNext =
      safeNext && safeNext !== "/student"
        ? safeNext
        : safeJoinCode
          ? joinFallback
          : safeNext;
    const redirectTo = resolvePostAuthRedirect(result.user, targetNext);

    const origin = resolveRequestOrigin(request);
    const response = NextResponse.json(
      { user: result.user, redirectTo },
      { status: 201 }
    );
    response.cookies.set(
      getTenantSessionCookieName(tenant.slug),
      result.rawToken,
      buildSessionCookieOptions(result.expiresAt, isSecureOrigin(origin))
    );

    return response;
  } catch (error) {
    return authErrorResponse(error);
  }
}
