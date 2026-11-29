import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import {
  getCurrentSuperSession,
  getCurrentTenantSession,
} from "@/modules/auth/cookies";
import { getDefaultHome, resolveAccessRedirect } from "@/modules/auth/guards";
import { authErrorResponse, parseJsonBody } from "@/modules/auth/http";
import {
  TenantDisabledError,
  changeUserPassword,
} from "@/modules/auth/service";
import { resolveTenantFromRequest } from "@/modules/tenant/resolve";

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, "Vui lòng nhập mật khẩu hiện tại."),
  newPassword: z.string().min(6, "Mật khẩu mới phải có ít nhất 6 ký tự."),
  scope: z.enum(["tenant", "super_admin"]).optional(),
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

    let session = null;
    if (parsed.scope === "super_admin") {
      session = await getCurrentSuperSession();
    } else {
      const { tenant } = await resolveTenantFromRequest(request);
      if (tenant) {
        if (!tenant.isActive) {
          throw new TenantDisabledError();
        }
        session = await getCurrentTenantSession(tenant);
      } else if (parsed.scope === undefined) {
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

    const updatedUser = await changeUserPassword(db, {
      userId: session.user.id,
      currentPassword: parsed.currentPassword,
      newPassword: parsed.newPassword,
    });

    const redirectTo =
      resolveAccessRedirect({ user: updatedUser, pathname: "/login" }) ??
      getDefaultHome(updatedUser.role);

    return NextResponse.json({ ok: true, redirectTo });
  } catch (error) {
    return authErrorResponse(error);
  }
}
