import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { getCurrentTenantSession } from "@/modules/auth/cookies";
import { resolvePostAuthRedirect } from "@/modules/auth/guards";
import { authErrorResponse, parseJsonBody } from "@/modules/auth/http";
import {
  TenantDisabledError,
  completeGoogleStudentProfile,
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

const completeProfileSchema = z.object({
  fullName: z.string().trim().min(2, "Họ và tên phải có ít nhất 2 ký tự."),
  phone: z.string().trim().min(1, "Vui lòng nhập số điện thoại."),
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
      scope: "auth-complete-profile",
      tenantId: tenant.id,
      identifier: `${session.user.id}:${clientIp}`,
      limit: 10,
      windowSeconds: 300,
    });
    if (!rl.allowed) {
      return NextResponse.json(
        {
          error:
            "Bạn thao tác cập nhật hồ sơ quá nhiều lần. Vui lòng đợi ít phút rồi thử lại.",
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

    const parsed = completeProfileSchema.parse(rawBody);
    const updatedUser = await completeGoogleStudentProfile(db, {
      tenantId: tenant.id,
      userId: session.user.id,
      fullName: parsed.fullName,
      phone: parsed.phone,
      schoolGrade: parsed.schoolGrade,
    });

    const redirectTo = resolvePostAuthRedirect(updatedUser, parsed.next);

    return NextResponse.json({ user: updatedUser, redirectTo });
  } catch (error) {
    return authErrorResponse(error);
  }
}
