import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { parseJsonBody } from "@/modules/auth/http";
import {
  requireSuperAdminApiSession,
  superAdminErrorResponse,
} from "@/modules/super-admin/http";
import {
  resetTenantUserPassword,
  toggleTenantUserActive,
} from "@/modules/super-admin/service";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

const patchUserSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("toggle_active"),
    isActive: z.boolean(),
  }),
  z.object({
    action: z.literal("reset_password"),
    newPassword: z
      .string()
      .min(6, "Mật khẩu mới phải có ít nhất 6 ký tự.")
      .optional(),
  }),
]);

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string; userId: string }> }
) {
  const guard = await requireSuperAdminApiSession(request);
  if (guard.errorResponse) {
    return guard.errorResponse;
  }

  try {
    const { id, userId } = await context.params;
    const tenantId = id.trim();
    const targetUserId = userId.trim();
    if (!tenantId || !targetUserId) {
      return NextResponse.json(
        { error: "Thiếu mã không gian hoặc tài khoản.", code: "INVALID_PARAMS" },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const rawBody = await parseJsonBody(request);
    const parsed = patchUserSchema.parse(rawBody);

    if (parsed.action === "toggle_active") {
      const user = await toggleTenantUserActive(db, {
        tenantId,
        userId: targetUserId,
        isActive: parsed.isActive,
      });
      return NextResponse.json({ user }, { headers: NO_STORE_HEADERS });
    }

    const user = await resetTenantUserPassword(db, {
      tenantId,
      userId: targetUserId,
      newPassword: parsed.newPassword,
    });
    return NextResponse.json({ user }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return superAdminErrorResponse(error);
  }
}
