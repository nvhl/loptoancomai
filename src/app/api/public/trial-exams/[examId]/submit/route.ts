import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import {
  consumePublicRateLimit,
  extractClientIpFromRequest,
} from "@/modules/security/rate-limit";
import { resolveTenantFromRequest } from "@/modules/tenant/resolve";
import { trialErrorResponse } from "@/modules/trials/errors";
import { submitPublicTrialExam } from "@/modules/trials/service";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

const submitTrialSchema = z.object({
  answers: z
    .object({
      part1: z.record(z.string(), z.enum(["A", "B", "C", "D"]).nullable()).optional(),
      part2: z
        .record(
          z.string(),
          z.tuple([
            z.boolean().nullable(),
            z.boolean().nullable(),
            z.boolean().nullable(),
            z.boolean().nullable(),
          ])
        )
        .optional(),
      part3: z.record(z.string(), z.string().max(120).nullable()).optional(),
    })
    .default({}),
  // Honeypot anti-spam field: real users leave this blank
  website: z.string().max(200).optional(),
});

export async function POST(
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

  const clientIp = extractClientIpFromRequest(request);
  const { examId } = await context.params;

  const rl = await consumePublicRateLimit(db, {
    scope: `public-trial-submit:${examId}`,
    tenantId: tenant.id,
    identifier: clientIp,
    limit: 10,
    windowSeconds: 300,
  });
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Bạn đã nộp quá nhiều lượt trong thời gian ngắn. Vui lòng thử lại sau." },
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
      { error: "Dữ liệu nộp bài không hợp lệ." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const parsed = submitTrialSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Định dạng đáp án nộp bài không hợp lệ." },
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
    const payload = await submitPublicTrialExam(db, {
      tenantId: tenant.id,
      examId,
      answers: parsed.data.answers,
      clientIp,
    });
    return NextResponse.json(payload, { status: 201, headers: NO_STORE_HEADERS });
  } catch (error) {
    return trialErrorResponse(error);
  }
}
