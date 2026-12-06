import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import {
  getCurrentSuperSession,
  getCurrentTenantSession,
} from "@/modules/auth/cookies";
import { resolvePostAuthRedirect } from "@/modules/auth/guards";
import { authErrorResponse, parseJsonBody } from "@/modules/auth/http";
import {
  TenantDisabledError,
  changeUserPassword,
} from "@/modules/auth/service";
import { consumePublicRateLimit } from "@/modules/security/rate-limit";
import {
  isSuperAdminSurfaceBlockedOnHost,
  resolveHostDomainZone,
} from "@/modules/tenant/domain-zone";
import { resolveTenantFromRequest } from "@/modules/tenant/resolve";

const changePasswordSchema = z.object({
  currentPassword: z.string().optional().default(""),
  newPassword: z.string().min(6, "Mật khẩu mới phải có ít nhất 6 ký tự."),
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

    const parsed = changePasswordSchema.parse(rawBody);
    const rawHost =
      request.headers.get("x-forwarded-host") ?? request.headers.get("host");
    const domainZone = resolveHostDomainZone({
      host: rawHost,
      baseDomain: process.env.BASE_DOMAIN,
      superAdminDomain: process.env.SUPER_ADMIN_DOMAIN,
    });
    const isSuperAdminDomain = domainZone.zone === "super_admin";
    const superAdminBlocked = isSuperAdminSurfaceBlockedOnHost({
      host: rawHost,
      baseDomain: process.env.BASE_DOMAIN,
      superAdminDomain: process.env.SUPER_ADMIN_DOMAIN,
    });

    if (isSuperAdminDomain && parsed.scope === "tenant") {
      return NextResponse.json(
        { error: "Không tìm thấy đường dẫn.", code: "NOT_FOUND" },
        { status: 404, headers: { "Cache-Control": "no-store" } }
      );
    }
    if (!isSuperAdminDomain && parsed.scope === "super_admin" && superAdminBlocked) {
      return NextResponse.json(
        { error: "Không tìm thấy đường dẫn.", code: "NOT_FOUND" },
        { status: 404, headers: { "Cache-Control": "no-store" } }
      );
    }

    let session = null;
    if (isSuperAdminDomain || parsed.scope === "super_admin") {
      session = await getCurrentSuperSession();
    } else {
      const { tenant } = await resolveTenantFromRequest(request);
      if (tenant) {
        if (!tenant.isActive) {
          throw new TenantDisabledError();
        }
        session = await getCurrentTenantSession(tenant);
      } else if (parsed.scope === undefined && !superAdminBlocked) {
        session = await getCurrentSuperSession();
      }
    }

    if (!session) {
      return NextResponse.json(
        {
          error: "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.",
          code: "UNAUTHORIZED",
        },
        { status: 401 }
      );
    }

    const rl = await consumePublicRateLimit(db, {
      scope: "auth-change-pw",
      tenantId: session.user.tenantId ?? "super_admin",
      identifier: session.user.id,
      limit: 10,
      windowSeconds: 300,
    });
    if (!rl.allowed) {
      return NextResponse.json(
        {
          error: "Bạn thao tác đổi mật khẩu quá nhiều lần. Vui lòng thử lại sau.",
          code: "RATE_LIMITED",
        },
        {
          status: 429,
          headers: { "Retry-After": String(rl.retryAfterSeconds) },
        }
      );
    }

    const updatedUser = await changeUserPassword(db, {
      userId: session.user.id,
      currentPassword: parsed.currentPassword,
      newPassword: parsed.newPassword,
    });

    const redirectTo = resolvePostAuthRedirect(updatedUser, parsed.next, {
      cleanSuperAdminUrls: isSuperAdminDomain,
    });

    return NextResponse.json({ ok: true, redirectTo });
  } catch (error) {
    return authErrorResponse(error);
  }
}
