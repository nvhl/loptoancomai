import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import {
  consumePublicRateLimit,
  extractClientIpFromRequest,
} from "@/modules/security/rate-limit";
import { resolveTenantFromRequest } from "@/modules/tenant/resolve";
import { trialErrorResponse } from "@/modules/trials/errors";
import { unlockTrialSubmissionWithLead } from "@/modules/trials/service";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

const unlockSchema = z.object({
  accessToken: z.string().min(10).max(200),
  fullName: z.string().trim().min(2).max(100),
  phone: z.string().trim().min(9).max(20),
  schoolGrade: z.string().trim().max(40).nullable().optional(),
  consentAccepted: z.boolean(),
  // Honeypot anti-spam field
  website: z.string().max(200).optional(),
});

export async function POST(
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
    scope: "public-trial-unlock",
    tenantId: tenant.id,
    identifier: extractClientIpFromRequest(request),
    limit: 15,
    windowSeconds: 300,
  });
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Bạn gửi quá nhiều yêu cầu. Vui lòng thử lại sau vài phút." },
      {
        status: 429,
        headers: {
          ...NO_STORE_HEADERS,
          "Retry-After": String(rl.retryAfterSeconds),
        },
      }
    );
  }

  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Dữ liệu đăng ký không hợp lệ." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const parsed = unlockSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Vui lòng kiểm tra lại Họ tên, Số điện thoại và xác nhận đồng ý." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  if (parsed.data.website && parsed.data.website.trim().length > 0) {
    return NextResponse.json(
      { error: "Yêu cầu không hợp lệ." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  try {
    const { submissionId } = await context.params;
    const result = await unlockTrialSubmissionWithLead(db, {
      tenantId: tenant.id,
      submissionId,
      accessToken: parsed.data.accessToken,
      fullName: parsed.data.fullName,
      phone: parsed.data.phone,
      schoolGrade: parsed.data.schoolGrade ?? null,
      consentAccepted: parsed.data.consentAccepted,
    });
    return NextResponse.json({ result }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return trialErrorResponse(error);
  }
}
