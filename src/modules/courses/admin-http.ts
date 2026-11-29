import type { z } from "zod";
import { CourseValidationError } from "@/modules/courses/errors";
import { parseJsonBody } from "@/modules/tenant/api-auth";

/**
 * Parse and validate a required JSON object request body with a Zod schema.
 */
export async function parseRequiredJson<T>(
  request: Request,
  schema: z.ZodType<T>
): Promise<T> {
  const rawBody = await parseJsonBody(request);
  if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody)) {
    throw new CourseValidationError(
      "Dữ liệu yêu cầu không hợp lệ.",
      "INVALID_BODY",
      400
    );
  }
  return schema.parse(rawBody);
}

/**
 * Parse and validate an optional JSON object request body; returns `undefined`
 * when the request body is empty.
 */
export async function parseOptionalJson<T>(
  request: Request,
  schema: z.ZodType<T>
): Promise<T | undefined> {
  const rawText = await request.text();
  if (!rawText.trim()) {
    return undefined;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new CourseValidationError(
      "Dữ liệu yêu cầu không hợp lệ.",
      "INVALID_BODY",
      400
    );
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new CourseValidationError(
      "Dữ liệu yêu cầu không hợp lệ.",
      "INVALID_BODY",
      400
    );
  }

  return schema.parse(parsed);
}
