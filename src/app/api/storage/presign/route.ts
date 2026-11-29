import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentSession } from "@/modules/auth/cookies";
import {
  StorageValidationError,
  UPLOAD_PURPOSES,
  createPresignedUpload,
} from "@/modules/storage/r2";

const presignRequestSchema = z.object({
  purpose: z.enum(UPLOAD_PURPOSES),
  contentType: z.string().trim().min(1),
  contentLength: z.number().int().positive(),
});

export async function POST(request: Request) {
  const session = await getCurrentSession();
  if (!session) {
    return NextResponse.json({ error: "Chưa đăng nhập." }, { status: 401 });
  }

  if (session.user.mustChangePassword || session.user.phone === null) {
    return NextResponse.json(
      {
        error:
          "Vui lòng hoàn tất đổi mật khẩu và thông tin cá nhân trước khi tải tệp.",
      },
      { status: 403 }
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Dữ liệu yêu cầu không hợp lệ." },
      { status: 400 }
    );
  }

  const parsed = presignRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Thông tin tải tệp không hợp lệ." },
      { status: 400 }
    );
  }

  try {
    const result = await createPresignedUpload({
      user: session.user,
      purpose: parsed.data.purpose,
      contentType: parsed.data.contentType,
      contentLength: parsed.data.contentLength,
    });

    return NextResponse.json(result, { status: 200 });
  } catch (err) {
    if (err instanceof StorageValidationError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    throw err;
  }
}
