import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { parseJsonBody } from "@/modules/auth/http";
import {
  requireSuperAdminApiSession,
  superAdminErrorResponse,
} from "@/modules/super-admin/http";
import { createTeacherTenant, listTenants } from "@/modules/super-admin/service";

const createTenantSchema = z.object({
  slug: z.string().trim().min(1, "Vui lòng nhập mã đường dẫn (slug)."),
  name: z.string().trim().min(2, "Tên không gian phải có ít nhất 2 ký tự."),
  brandName: z
    .string()
    .trim()
    .min(2, "Tên thương hiệu phải có ít nhất 2 ký tự.")
    .optional(),
  customDomain: z.string().trim().nullable().optional(),
  teacherFullName: z
    .string()
    .trim()
    .min(2, "Họ tên giáo viên phải có ít nhất 2 ký tự."),
  teacherPhone: z
    .string()
    .trim()
    .min(1, "Vui lòng nhập số điện thoại giáo viên."),
  teacherPassword: z
    .string()
    .min(6, "Mật khẩu giáo viên phải có ít nhất 6 ký tự.")
    .optional(),
  mustChangePassword: z.boolean().optional(),
});

export async function GET(request?: Request) {
  const guard = await requireSuperAdminApiSession(request);
  if (guard.errorResponse) {
    return guard.errorResponse;
  }

  try {
    const tenants = await listTenants(db);
    return NextResponse.json({ tenants });
  } catch (error) {
    return superAdminErrorResponse(error);
  }
}

export async function POST(request: Request) {
  const guard = await requireSuperAdminApiSession(request);
  if (guard.errorResponse) {
    return guard.errorResponse;
  }

  try {
    const rawBody = await parseJsonBody(request);
    if (!rawBody || typeof rawBody !== "object") {
      return NextResponse.json(
        { error: "Dữ liệu yêu cầu không hợp lệ.", code: "INVALID_BODY" },
        { status: 400 }
      );
    }

    const parsed = createTenantSchema.parse(rawBody);
    const created = await createTeacherTenant(db, parsed);

    return NextResponse.json(
      {
        tenant: {
          ...created.tenant,
          siteSetting: created.siteSetting,
          teachers: [created.teacher],
          _count: { teachers: 1, assistants: 0, students: 0 },
        },
        siteSetting: created.siteSetting,
        teacher: created.teacher,
      },
      { status: 201 }
    );
  } catch (error) {
    return superAdminErrorResponse(error);
  }
}
