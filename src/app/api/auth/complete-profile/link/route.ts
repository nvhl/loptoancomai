import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import {
  buildSessionCookieOptions,
  getCurrentTenantSession,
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
  linkGoogleOnboardingToExistingPhone,
} from "@/modules/auth/service";
import {
  consumePublicRateLimit,
  extractClientIpFromRequest,
} from "@/modules/security/rate-limit";
import {
  readTrustedHostFromHeaders,
  resolveHostDomainZone,
} from "@/modules/tenant/domain-zone";
import { resolveTenantFromRequest } from "@/modules/tenant/resolve";

const linkProfileSchema = z.object({
  phone: z.string().trim().min(1, "Vui lòng nhập số điện thoại."),
  password: z.string().min(1, "Vui lòng nhập mật khẩu."),
  schoolGrade: z.string().trim().max(50).optional(),
  next: z.string().optional(),
});

export async function POST(request: Request) {
  try {
    if (
      resolveHostDomainZone({
        host: readTrustedHostFromHeaders(request.headers),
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
    if (tenant && !tenant.isActive) {
      throw new TenantDisabledError();
    }

    const session = await getCurrentTenantSession(tenant);
    if (!tenant || !session) {
      return NextResponse.json(
        {
          error: "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.",
          code: "UNAUTHORIZED",
        },
        { status: 401 }
      );
    }

    const clientIp = extractClientIpFromRequest(request);
    const rl = await consumePublicRateLimit(db, {
      scope: "auth-google-link",
      tenantId: tenant.id,
      identifier: `${session.user.id}:${clientIp}`,
      limit: 10,
      windowSeconds: 300,
    });
    if (!rl.allowed) {
      return NextResponse.json(
        {
          error:
            "Bạn nhập sai thông tin liên kết quá nhiều lần. Vui lòng đợi ít phút rồi thử lại.",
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

    const parsed = linkProfileSchema.parse(rawBody);
    const meta = extractRequestMeta(request);
    const origin = resolveRequestOrigin(request);
    const isSecure = isSecureOrigin(origin);

    const result = await linkGoogleOnboardingToExistingPhone(db, {
      tenantId: tenant.id,
      currentUserId: session.user.id,
      phone: parsed.phone,
      password: parsed.password,
      schoolGrade: parsed.schoolGrade,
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
