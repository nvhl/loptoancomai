import { UserRole } from "@prisma/client";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { setSessionCookie } from "@/modules/auth/cookies";
import { resolveAccessRedirect } from "@/modules/auth/guards";
import {
  authErrorResponse,
  extractRequestMeta,
  parseJsonBody,
} from "@/modules/auth/http";
import { loginWithPhone } from "@/modules/auth/service";

const loginSchema = z.object({
  phone: z.string().trim().min(1, "Vui lòng nhập số điện thoại."),
  password: z.string().min(1, "Vui lòng nhập mật khẩu."),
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

    const parsed = loginSchema.parse(rawBody);
    const meta = extractRequestMeta(request);

    const result = await loginWithPhone(db, {
      phone: parsed.phone,
      password: parsed.password,
      userAgent: meta.userAgent,
      ipAddress: meta.ipAddress,
    });

    await setSessionCookie(result.rawToken, result.expiresAt);

    const defaultTarget =
      result.user.role === UserRole.TEACHER ? "/admin" : "/student";
    const redirectTo =
      resolveAccessRedirect({ user: result.user, pathname: "/login" }) ??
      defaultTarget;

    return NextResponse.json({ user: result.user, redirectTo });
  } catch (error) {
    return authErrorResponse(error);
  }
}
