import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import {
  consumePublicRateLimit,
  extractClientIpFromRequest,
} from "@/modules/security/rate-limit";
import { resolveTenantFromRequest } from "@/modules/tenant/resolve";
import { trialErrorResponse } from "@/modules/trials/errors";
import { getTrialSubmissionResult } from "@/modules/trials/service";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

function extractTrialAccessToken(request: Request): string {
  const headerToken = request.headers.get("x-trial-access-token")?.trim();
  if (headerToken) {
    return headerToken;
  }
  const authHeader = request.headers.get("authorization")?.trim() ?? "";
  if (/^Bearer\s+/i.test(authHeader)) {
    return authHeader.replace(/^Bearer\s+/i, "").trim();
  }
  return "";
}

export async function GET(
  request: Request,
  context: { params: Promise<{ submissionId: string }> }
) {
  const { tenant } = await resolveTenantFromRequest(request);
  if (!tenant || !tenant.isActive) {
    return NextResponse.json(
      { error: "Không tìm thấy không gian lớp học." },
      { status: 404, headers: NO_STORE_HEADERS }
    );
  }

  const rl = await consumePublicRateLimit(db, {
    scope: "public-trial-result",
    tenantId: tenant.id,
    identifier: extractClientIpFromRequest(request),
    limit: 30,
    windowSeconds: 300,
  });
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Bạn thao tác quá nhanh. Vui lòng thử lại sau ít phút." },
      {
        status: 429,
        headers: {
          ...NO_STORE_HEADERS,
          "Retry-After": String(rl.retryAfterSeconds),
        },
      }
    );
  }

  const accessToken = extractTrialAccessToken(request);
  if (accessToken.length < 10 || accessToken.length > 200) {
    return NextResponse.json(
      { error: "Thiếu mã xác thực bài thi thử." },
      { status: 403, headers: NO_STORE_HEADERS }
    );
  }

  try {
    const { submissionId } = await context.params;
    const result = await getTrialSubmissionResult(db, {
      tenantId: tenant.id,
      submissionId,
      accessToken,
    });
    return NextResponse.json({ result }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return trialErrorResponse(error);
  }
}
