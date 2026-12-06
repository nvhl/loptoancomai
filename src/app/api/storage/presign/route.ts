import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { getCurrentTenantSession } from "@/modules/auth/cookies";
import { readCookieFromHeader } from "@/modules/auth/http";
import {
  type AuthenticatedSession,
  validateSessionToken,
} from "@/modules/auth/session";
import {
  StorageValidationError,
  UPLOAD_PURPOSES,
  createPresignedUpload,
} from "@/modules/storage/r2";
import {
  readTrustedHostFromHeaders,
  resolveHostDomainZone,
} from "@/modules/tenant/domain-zone";
import {
  type ResolvedTenant,
  resolveTenantFromRequest,
} from "@/modules/tenant/resolve";

const presignRequestSchema = z.object({
  purpose: z.enum(UPLOAD_PURPOSES),
  contentType: z.string().trim().min(1),
  contentLength: z.number().int().positive(),
});

async function resolveSessionForPresign(
  request: Request,
  tenant: ResolvedTenant
): Promise<AuthenticatedSession | null> {
  const cookieHeader = request.headers.get("cookie");
  if (cookieHeader) {
    const cookieName = `wdh_session_${tenant.slug.trim().toLowerCase()}`;
    const token = readCookieFromHeader(cookieHeader, cookieName);
    if (token) {
      return validateSessionToken(db, token, { expectedTenantId: tenant.id });
    }
  }

  try {
    return await getCurrentTenantSession(tenant);
  } catch (error) {
    const isOutsideRequestScope =
      error instanceof Error &&
      error.message.includes("outside a request scope");
    if (isOutsideRequestScope) {
      return null;
    }
    throw error;
  }
}

export async function POST(request: Request) {
  if (
    resolveHostDomainZone({
      host: readTrustedHostFromHeaders(request.headers),
      baseDomain: process.env.BASE_DOMAIN,
      superAdminDomain: process.env.SUPER_ADMIN_DOMAIN,
    }).zone === "super_admin"
  ) {
    return NextResponse.json(
      { error: "Không tìm thấy đường dẫn.", code: "NOT_FOUND" },
      { status: 404, headers: { "Cache-Control": "no-store" } }
    );
  }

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

  const session = await resolveSessionForPresign(request, tenant);
  if (!session) {
    return NextResponse.json({ error: "Chưa đăng nhập." }, { status: 401 });
  }

  if (session.user.tenantId === null || session.user.tenantId !== tenant.id) {
    return NextResponse.json(
      { error: "Bạn không có quyền tải tệp vào không gian khác." },
      { status: 403 }
    );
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
