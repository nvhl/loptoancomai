import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { InvalidPhoneError } from "@/modules/auth/phone";
import { AuthError } from "@/modules/auth/service";

export function extractRequestMeta(request: Request): {
  userAgent?: string;
  ipAddress?: string;
} {
  const userAgent = request.headers.get("user-agent") ?? undefined;
  const forwardedFor = request.headers.get("x-forwarded-for");
  const realIp = request.headers.get("x-real-ip");
  const ipAddress =
    forwardedFor?.split(",")[0]?.trim() || realIp?.trim() || undefined;

  return { userAgent, ipAddress };
}

export async function parseJsonBody(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

export function authErrorResponse(error: unknown): NextResponse {
  if (error instanceof ZodError) {
    const firstMessage =
      error.issues[0]?.message ?? "Dữ liệu gửi lên không hợp lệ.";
    return NextResponse.json(
      { error: firstMessage, code: "VALIDATION_ERROR" },
      { status: 400 }
    );
  }

  if (error instanceof InvalidPhoneError) {
    return NextResponse.json(
      { error: error.message, code: "INVALID_PHONE" },
      { status: 400 }
    );
  }

  if (error instanceof AuthError) {
    return NextResponse.json(
      { error: error.message, code: error.code },
      { status: error.status }
    );
  }

  console.error("Unexpected auth error:", error);
  return NextResponse.json(
    { error: "Đã xảy ra lỗi hệ thống. Vui lòng thử lại.", code: "INTERNAL_ERROR" },
    { status: 500 }
  );
}
