import { UserRole } from "@prisma/client";
import { NextResponse } from "next/server";
import { z } from "zod";
import { isValidIsoDateString } from "@/lib/date-validation";
import { db } from "@/lib/db";
import { parseRequiredJson } from "@/modules/courses/admin-http";
import { recordAttemptTabEvent } from "@/modules/exams/attempts";
import {
  ExamAccessError,
  ExamValidationError,
  examErrorResponse,
} from "@/modules/exams/errors";
import { studentAnswersPayloadSchema } from "@/modules/exams/schema";
import { requireTenantApiSession } from "@/modules/tenant/api-auth";

const tabEventBodySchema = z.object({
  eventType: z.enum([
    "VISIBILITY_HIDDEN",
    "WINDOW_BLUR",
    "CAMERA_EXEMPTION_START",
    "CAMERA_EXEMPTION_END",
  ]),
  isCameraExemption: z.boolean().optional(),
  cameraExemptionStartedAt: z.union([z.string(), z.date()]).nullable().optional(),
  answers: studentAnswersPayloadSchema.optional(),
});

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

function parseOptionalCameraStartedAt(
  raw: string | Date | null | undefined
): Date | null | undefined {
  if (raw === undefined) {
    return undefined;
  }
  if (raw === null) {
    return null;
  }
  if (raw instanceof Date) {
    if (Number.isNaN(raw.getTime())) {
      throw new ExamValidationError(
        "Thời điểm bắt đầu miễn trừ camera không hợp lệ.",
        "INVALID_DATE"
      );
    }
    return raw;
  }

  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }
  if (!isValidIsoDateString(trimmed)) {
    throw new ExamValidationError(
      "Thời điểm bắt đầu miễn trừ camera không hợp lệ.",
      "INVALID_DATE"
    );
  }
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    throw new ExamValidationError(
      "Thời điểm bắt đầu miễn trừ camera không hợp lệ.",
      "INVALID_DATE"
    );
  }
  return parsed;
}

export async function POST(
  request: Request,
  context: { params: Promise<{ attemptId: string }> }
) {
  const auth = await requireTenantApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    if (auth.session.user.role !== UserRole.STUDENT) {
      throw new ExamAccessError(
        "Chỉ tài khoản học sinh mới có thể ghi nhận giám sát bài thi.",
        "FORBIDDEN"
      );
    }

    const { attemptId } = await context.params;
    const body = await parseRequiredJson(request, tabEventBodySchema);
    const cameraExemptionStartedAt = parseOptionalCameraStartedAt(
      body.cameraExemptionStartedAt
    );

    const result = await recordAttemptTabEvent(db, {
      tenantId: auth.tenant.id,
      userId: auth.session.user.id,
      attemptId,
      eventType: body.eventType,
      isCameraExemption: body.isCameraExemption,
      cameraExemptionStartedAt,
      answers: body.answers,
    });

    return NextResponse.json(result, {
      headers: NO_STORE_HEADERS,
    });
  } catch (error) {
    return examErrorResponse(error);
  }
}
