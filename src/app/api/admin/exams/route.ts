import { ExamMode } from "@prisma/client";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { parseRequiredJson } from "@/modules/courses/admin-http";
import { ExamValidationError, examErrorResponse } from "@/modules/exams/errors";
import {
  createExam,
  createExamBodySchema,
  listTeacherExams,
} from "@/modules/exams/service";
import { requireTeacherApiSession } from "@/modules/tenant/api-auth";

const examModeQuerySchema = z.nativeEnum(ExamMode);

function parseOptionalBooleanQuery(
  raw: string | null,
  paramName: string
): boolean | undefined {
  if (raw === null || raw.trim() === "") {
    return undefined;
  }
  const normalized = raw.trim().toLowerCase();
  if (normalized === "true") {
    return true;
  }
  if (normalized === "false") {
    return false;
  }
  throw new ExamValidationError(
    `Tham số ${paramName} phải là true hoặc false.`,
    "INVALID_QUERY_PARAM"
  );
}

export async function GET(request: Request) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const { searchParams } = new URL(request.url);
    const courseId = searchParams.get("courseId")?.trim() || undefined;
    const rawMode = searchParams.get("mode")?.trim();
    const mode = rawMode ? examModeQuerySchema.parse(rawMode) : undefined;
    const isPublicTrial = parseOptionalBooleanQuery(
      searchParams.get("isPublicTrial"),
      "isPublicTrial"
    );
    const search = searchParams.get("search") ?? undefined;

    const exams = await listTeacherExams(db, auth.tenant.id, {
      courseId,
      mode,
      isPublicTrial,
      search,
    });
    return NextResponse.json({ exams });
  } catch (error) {
    return examErrorResponse(error);
  }
}

export async function POST(request: Request) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const body = await parseRequiredJson(request, createExamBodySchema);
    const exam = await createExam(db, {
      ...body,
      tenantId: auth.tenant.id,
    });
    return NextResponse.json({ exam }, { status: 201 });
  } catch (error) {
    return examErrorResponse(error);
  }
}
