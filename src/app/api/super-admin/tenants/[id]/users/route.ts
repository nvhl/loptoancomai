import { NextResponse } from "next/server";
import { UserRole } from "@prisma/client";
import { z } from "zod";
import { db } from "@/lib/db";
import { parseJsonBody } from "@/modules/auth/http";
import {
  requireSuperAdminApiSession,
  superAdminErrorResponse,
} from "@/modules/super-admin/http";
import {
  createTenantTeacher,
  listTenantUsers,
} from "@/modules/super-admin/service";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

const createTenantTeacherSchema = z.object({
  fullName: z.string().trim().min(2, "Họ tên giáo viên phải có ít nhất 2 ký tự."),
  phone: z.string().trim().min(1, "Vui lòng nhập số điện thoại giáo viên."),
  password: z
    .string()
    .min(6, "Mật khẩu giáo viên phải có ít nhất 6 ký tự.")
    .max(100, "Mật khẩu tối đa 100 ký tự.")
    .optional(),
  mustChangePassword: z.boolean().optional(),
});

const VALID_ROLES = new Set<string>([
  "ALL",
  UserRole.TEACHER,
  UserRole.ASSISTANT,
  UserRole.STUDENT,
]);

export async function GET(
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
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const url = new URL(request.url);
    const search = url.searchParams.get("search")?.trim() || undefined;
    const rawRole = url.searchParams.get("role")?.trim().toUpperCase();
    const role =
      rawRole && VALID_ROLES.has(rawRole)
        ? (rawRole as UserRole | "ALL")
        : "ALL";

    const users = await listTenantUsers(db, {
      tenantId,
      search,
      role,
    });
    return NextResponse.json({ users }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    const res = superAdminErrorResponse(error);
    res.headers.set("Cache-Control", "no-store");
    return res;
  }
}

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const guard = await requireSuperAdminApiSession(request);
  if (guard.errorResponse) {
    guard.errorResponse.headers.set("Cache-Control", "no-store");
    return guard.errorResponse;
  }

  try {
    const { id } = await context.params;
    const tenantId = id.trim();
    if (!tenantId) {
      return NextResponse.json(
        { error: "Thiếu mã không gian giáo viên.", code: "INVALID_TENANT_ID" },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const rawBody = await parseJsonBody(request);
    if (!rawBody || typeof rawBody !== "object") {
      return NextResponse.json(
        { error: "Dữ liệu yêu cầu không hợp lệ.", code: "INVALID_BODY" },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const parsed = createTenantTeacherSchema.parse(rawBody);
    const user = await createTenantTeacher(db, {
      tenantId,
      ...parsed,
    });
    return NextResponse.json(
      { user },
      { status: 201, headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    const res = superAdminErrorResponse(error);
    res.headers.set("Cache-Control", "no-store");
    return res;
  }
}
