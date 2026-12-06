import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import {
  SUPER_SESSION_COOKIE_NAME,
  buildSessionCookieOptions,
  getTenantSessionCookieName,
} from "@/modules/auth/cookies";
import { resolvePostAuthRedirect } from "@/modules/auth/guards";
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
import {
  consumePublicRateLimit,
  extractClientIpFromRequest,
} from "@/modules/security/rate-limit";
import {
  isSuperAdminSurfaceBlockedOnHost,
  resolveHostDomainZone,
} from "@/modules/tenant/domain-zone";
import { resolveTenantFromRequest } from "@/modules/tenant/resolve";

const loginSchema = z.object({
  phone: z.string().trim().min(1, "Vui lòng nhập số điện thoại."),
  password: z.string().min(1, "Vui lòng nhập mật khẩu."),
  scope: z.enum(["tenant", "super_admin"]).optional(),
  next: z.string().optional(),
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
    const rawHost =
      request.headers.get("x-forwarded-host") ?? request.headers.get("host");
    const domainZone = resolveHostDomainZone({
      host: rawHost,
      baseDomain: process.env.BASE_DOMAIN,
      superAdminDomain: process.env.SUPER_ADMIN_DOMAIN,
    });
    const isSuperAdminDomain = domainZone.zone === "super_admin";

    if (isSuperAdminDomain && parsed.scope === "tenant") {
      return NextResponse.json(
        { error: "Không tìm thấy đường dẫn.", code: "NOT_FOUND" },
        { status: 404, headers: { "Cache-Control": "no-store" } }
      );
    }

    const effectiveScope =
      parsed.scope ?? (isSuperAdminDomain ? "super_admin" : "tenant");
    const meta = extractRequestMeta(request);
    const clientIp = extractClientIpFromRequest(request);
    const origin = resolveRequestOrigin(request);
    const isSecure = isSecureOrigin(origin);

    if (effectiveScope === "super_admin") {
      if (
        isSuperAdminSurfaceBlockedOnHost({
          host: rawHost,
          baseDomain: process.env.BASE_DOMAIN,
          superAdminDomain: process.env.SUPER_ADMIN_DOMAIN,
        })
      ) {
        return NextResponse.json(
          { error: "Không tìm thấy đường dẫn.", code: "NOT_FOUND" },
          { status: 404, headers: { "Cache-Control": "no-store" } }
        );
      }

      const rl = await consumePublicRateLimit(db, {
        scope: "auth-login",
        tenantId: "super_admin",
        identifier: clientIp,
        limit: 20,
        windowSeconds: 300,
      });
      if (!rl.allowed) {
        return NextResponse.json(
          {
            error: "Quá nhiều lần đăng nhập thử. Vui lòng đợi ít phút rồi thử lại.",
            code: "RATE_LIMITED",
          },
          {
            status: 429,
            headers: { "Retry-After": String(rl.retryAfterSeconds) },
          }
        );
      }

      const result = await loginSuperAdminWithPhone(db, {
        phone: parsed.phone,
        password: parsed.password,
        userAgent: meta.userAgent,
        ipAddress: meta.ipAddress,
      });

      const redirectTo = resolvePostAuthRedirect(result.user, parsed.next, {
        cleanSuperAdminUrls: isSuperAdminDomain,
      });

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

    const rl = await consumePublicRateLimit(db, {
      scope: "auth-login",
      tenantId: tenant.id,
      identifier: clientIp,
      limit: 20,
      windowSeconds: 300,
    });
    if (!rl.allowed) {
      return NextResponse.json(
        {
          error: "Quá nhiều lần đăng nhập thử. Vui lòng đợi ít phút rồi thử lại.",
          code: "RATE_LIMITED",
        },
        {
          status: 429,
          headers: { "Retry-After": String(rl.retryAfterSeconds) },
        }
      );
    }

    const result = await loginWithPhone(db, {
      tenantId: tenant.id,
      phone: parsed.phone,
      password: parsed.password,
      userAgent: meta.userAgent,
      ipAddress: meta.ipAddress,
    });

    const redirectTo = resolvePostAuthRedirect(result.user, parsed.next);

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
