import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { brandingErrorResponse } from "@/modules/branding/errors";
import { getPublicTenantHomepageData } from "@/modules/branding/service";
import {
  consumePublicRateLimit,
  extractClientIpFromRequest,
} from "@/modules/security/rate-limit";
import { resolveTenantFromRequest } from "@/modules/tenant/resolve";

export async function GET(request: Request) {
  const { tenant } = await resolveTenantFromRequest(request);
  if (!tenant || !tenant.isActive) {
    return NextResponse.json(
      { error: "Không tìm thấy không gian lớp học đang hoạt động." },
      { status: 404 }
    );
  }

  const rl = await consumePublicRateLimit(db, {
    scope: "public-branding",
    tenantId: tenant.id,
    identifier: extractClientIpFromRequest(request),
    limit: 60,
    windowSeconds: 60,
  });

  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Bạn thao tác quá nhanh. Vui lòng thử lại sau ít giây." },
      { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } }
    );
  }

  try {
    const data = await getPublicTenantHomepageData(db, tenant.id);
    return NextResponse.json(data, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return brandingErrorResponse(error);
  }
}
