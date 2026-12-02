import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { parseJsonBody } from "@/modules/auth/http";
import {
  requireSuperAdminApiSession,
  superAdminErrorResponse,
} from "@/modules/super-admin/http";
import {
  resetTenantTeacherPassword,
  updateTenantConfig,
} from "@/modules/super-admin/service";

const resetTeacherPasswordSchema = z.object({
  action: z.literal("reset_teacher_password"),
  teacherUserId: z.string().trim().min(1, "Thiếu mã tài khoản giáo viên."),
  newPassword: z
    .string()
    .min(6, "Mật khẩu mới phải có ít nhất 6 ký tự.")
    .optional(),
});

const updateTenantConfigSchema = z
  .object({
    slug: z
      .string()
      .trim()
      .min(1, "Mã đường dẫn không được để trống.")
      .optional(),
    name: z
      .string()
      .trim()
      .min(2, "Tên không gian phải có ít nhất 2 ký tự.")
      .optional(),
    brandName: z
      .string()
      .trim()
      .min(2, "Tên thương hiệu phải có ít nhất 2 ký tự.")
      .optional(),
    customDomain: z.string().trim().nullable().optional(),
    isActive: z.boolean().optional(),
  })
  .strict()
  .refine(
    (val) =>
      val.slug !== undefined ||
      val.name !== undefined ||
      val.brandName !== undefined ||
      val.customDomain !== undefined ||
      val.isActive !== undefined,
    { message: "Không có thông tin nào cần cập nhật." }
  );

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const guard = await requireSuperAdminApiSession(request);
  if (guard.errorResponse) {
    return guard.errorResponse;
  }

  try {
    const { id } = await context.params;
    const tenantId = id.trim();
    if (!tenantId) {
      return NextResponse.json(
        { error: "Thiếu mã không gian giáo viên.", code: "INVALID_TENANT_ID" },
        { status: 400 }
      );
    }

    const rawBody = await parseJsonBody(request);
    if (!rawBody || typeof rawBody !== "object") {
      return NextResponse.json(
        { error: "Dữ liệu yêu cầu không hợp lệ.", code: "INVALID_BODY" },
        { status: 400 }
      );
    }

    if ("action" in rawBody && rawBody.action !== undefined) {
      const parsedReset = resetTeacherPasswordSchema.parse(rawBody);
      const teacher = await resetTenantTeacherPassword(db, {
        tenantId,
        teacherUserId: parsedReset.teacherUserId,
        newPassword: parsedReset.newPassword,
      });
      return NextResponse.json({ teacher });
    }

    const parsedUpdate = updateTenantConfigSchema.parse(rawBody);
    const tenant = await updateTenantConfig(db, tenantId, parsedUpdate);
    return NextResponse.json({ tenant });
  } catch (error) {
    return superAdminErrorResponse(error);
  }
}
