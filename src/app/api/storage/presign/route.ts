import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentTenantSession } from "@/modules/auth/cookies";
import {
  StorageValidationError,
  UPLOAD_PURPOSES,
  createPresignedUpload,
} from "@/modules/storage/r2";
import { resolveTenantFromRequest } from "@/modules/tenant/resolve";

const presignRequestSchema = z.object({
  purpose: z.enum(UPLOAD_PURPOSES),
  contentType: z.string().trim().min(1),
  contentLength: z.number().int().positive(),
});

export async function POST(request: Request) {
  const { tenant } = await resolveTenantFromRequest(request);
  if (!tenant) {
    return NextResponse.json(
      { error: "Không xác định được không gian lớp học." },
      { status: 400 }
    );
  }

  if (!tenant.isActive) {
    return NextResponse.json(
      { error: "Không gian lớp học này hiện đang tạm ngưng." },
      { status: 403 }
    );
  }

  const session = await getCurrentTenantSession(tenant);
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
      tenantId: tenant.id,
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
