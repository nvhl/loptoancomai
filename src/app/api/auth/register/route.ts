import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { setSessionCookie } from "@/modules/auth/cookies";
import {
  authErrorResponse,
  extractRequestMeta,
  parseJsonBody,
} from "@/modules/auth/http";
import { registerStudentWithPhone } from "@/modules/auth/service";

const registerSchema = z.object({
  fullName: z.string().trim().min(2, "Họ và tên phải có ít nhất 2 ký tự."),
  phone: z.string().trim().min(1, "Vui lòng nhập số điện thoại."),
  password: z.string().min(6, "Mật khẩu phải có ít nhất 6 ký tự."),
  schoolGrade: z.string().trim().max(50).optional(),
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

    const parsed = registerSchema.parse(rawBody);
    const meta = extractRequestMeta(request);

    const result = await registerStudentWithPhone(db, {
      fullName: parsed.fullName,
      phone: parsed.phone,
      password: parsed.password,
      schoolGrade: parsed.schoolGrade,
      userAgent: meta.userAgent,
      ipAddress: meta.ipAddress,
    });

    await setSessionCookie(result.rawToken, result.expiresAt);

    return NextResponse.json(
      { user: result.user, redirectTo: "/student" },
      { status: 201 }
    );
  } catch (error) {
    return authErrorResponse(error);
  }
}
