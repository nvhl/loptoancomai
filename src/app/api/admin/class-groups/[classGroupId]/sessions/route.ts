import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { parseOptionalJson } from "@/modules/courses/admin-http";
import { requireTeacherApiSession } from "@/modules/tenant/api-auth";
import { attendanceErrorResponse } from "@/modules/attendance/errors";
import { MAX_SESSION_NOTE_LENGTH } from "@/modules/attendance/helpers";
import {
  listClassSessions,
  openOrGetClassSession,
} from "@/modules/attendance/service";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

const openSessionSchema = z.object({
  sessionDate: z.string().trim().optional(),
  lessonId: z.string().trim().nullable().optional(),
  note: z
    .string()
    .max(
      MAX_SESSION_NOTE_LENGTH,
      `Ghi chú buổi học không được vượt quá ${MAX_SESSION_NOTE_LENGTH} ký tự.`
    )
    .nullable()
    .optional(),
});

export async function GET(
  request: Request,
  context: { params: Promise<{ classGroupId: string }> }
) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const { classGroupId } = await context.params;
    const { searchParams } = new URL(request.url);
    const month = searchParams.get("month")?.trim() || undefined;

    const sessions = await listClassSessions(db, {
      tenantId: auth.tenant.id,
      classGroupId,
      month,
    });
    return NextResponse.json({ sessions }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return attendanceErrorResponse(error);
  }
}

export async function POST(
  request: Request,
  context: { params: Promise<{ classGroupId: string }> }
) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const { classGroupId } = await context.params;
    const body = (await parseOptionalJson(request, openSessionSchema)) ?? {};

    const session = await openOrGetClassSession(db, {
      tenantId: auth.tenant.id,
      teacherId: auth.session.user.id,
      classGroupId,
      sessionDate: body.sessionDate,
      lessonId: body.lessonId,
      note: body.note,
    });
    return NextResponse.json({ session }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return attendanceErrorResponse(error);
  }
}
