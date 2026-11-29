import { UserRole } from "@prisma/client";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { getCurrentSession } from "@/modules/auth/cookies";
import { authErrorResponse, parseJsonBody } from "@/modules/auth/http";
import { changeUserPassword } from "@/modules/auth/service";

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, "Vui lòng nhập mật khẩu hiện tại."),
  newPassword: z.string().min(6, "Mật khẩu mới phải có ít nhất 6 ký tự."),
});

export async function POST(request: Request) {
  try {
    const session = await getCurrentSession();
    if (!session) {
      return NextResponse.json(
        { error: "Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.", code: "UNAUTHORIZED" },
        { status: 401 }
      );
    }

    const rawBody = await parseJsonBody(request);
    if (!rawBody || typeof rawBody !== "object") {
      return NextResponse.json(
        { error: "Dữ liệu yêu cầu không hợp lệ.", code: "INVALID_BODY" },
        { status: 400 }
      );
    }

    const parsed = changePasswordSchema.parse(rawBody);
    const updatedUser = await changeUserPassword(db, {
      userId: session.user.id,
      currentPassword: parsed.currentPassword,
      newPassword: parsed.newPassword,
    });

    const redirectTo = updatedUser.phone
      ? updatedUser.role === UserRole.TEACHER
        ? "/admin"
        : "/student"
      : "/complete-profile";

    return NextResponse.json({ ok: true, redirectTo });
  } catch (error) {
    return authErrorResponse(error);
  }
}
