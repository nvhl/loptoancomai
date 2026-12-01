import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import {
  consumePublicRateLimit,
  extractClientIpFromRequest,
} from "@/modules/security/rate-limit";
import { resolveTenantFromRequest } from "@/modules/tenant/resolve";
import { trialErrorResponse } from "@/modules/trials/errors";
import { getPublicTrialExam } from "@/modules/trials/service";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

export async function GET(
  request: Request,
  context: { params: Promise<{ examId: string }> }
) {
  const { tenant } = await resolveTenantFromRequest(request);
  if (!tenant || !tenant.isActive) {
    return NextResponse.json(
      { error: "Không tìm thấy không gian lớp học." },
      { status: 404, headers: NO_STORE_HEADERS }
    );
  }

  const rl = await consumePublicRateLimit(db, {
    scope: "public-trial-detail",
    tenantId: tenant.id,
    identifier: extractClientIpFromRequest(request),
    limit: 60,
    windowSeconds: 60,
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

  try {
    const { examId } = await context.params;
    const exam = await getPublicTrialExam(db, {
      tenantId: tenant.id,
      examId,
    });
    return NextResponse.json({ exam }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return trialErrorResponse(error);
  }
}
