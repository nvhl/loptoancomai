import { UserRole } from "@prisma/client";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { getCurrentSession } from "@/modules/auth/cookies";
import { authErrorResponse, parseJsonBody } from "@/modules/auth/http";
import { completeGoogleStudentProfile } from "@/modules/auth/service";

const completeProfileSchema = z.object({
  fullName: z.string().trim().min(2, "Họ và tên phải có ít nhất 2 ký tự."),
  phone: z.string().trim().min(1, "Vui lòng nhập số điện thoại."),
  schoolGrade: z.string().trim().max(50).optional(),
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

    const parsed = completeProfileSchema.parse(rawBody);
    const updatedUser = await completeGoogleStudentProfile(db, {
      userId: session.user.id,
      fullName: parsed.fullName,
      phone: parsed.phone,
      schoolGrade: parsed.schoolGrade,
    });

    const redirectTo =
      updatedUser.role === UserRole.TEACHER ? "/admin" : "/student";

    return NextResponse.json({ user: updatedUser, redirectTo });
  } catch (error) {
    return authErrorResponse(error);
  }
}
