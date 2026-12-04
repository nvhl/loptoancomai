import { AttendanceStatus } from "@prisma/client";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { parseRequiredJson } from "@/modules/courses/admin-http";
import { requireTeacherApiSession } from "@/modules/tenant/api-auth";
import { attendanceErrorResponse } from "@/modules/attendance/errors";
import {
  MAX_ATTENDANCE_NOTE_LENGTH,
  MAX_SESSION_NOTE_LENGTH,
} from "@/modules/attendance/helpers";
import {
  deleteClassSession,
  getClassSessionDetail,
  updateClassSession,
} from "@/modules/attendance/service";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

const patchSessionSchema = z.object({
  lessonId: z.string().trim().nullable().optional(),
  note: z
    .string()
    .max(
      MAX_SESSION_NOTE_LENGTH,
      `Ghi chú buổi học không được vượt quá ${MAX_SESSION_NOTE_LENGTH} ký tự.`
    )
    .nullable()
    .optional(),
  updates: z
    .array(
      z.object({
        studentId: z.string().trim().min(1, "Thiếu mã học sinh."),
        status: z.nativeEnum(AttendanceStatus, {
          errorMap: () => ({ message: "Trạng thái điểm danh không hợp lệ." }),
        }),
        note: z
          .string()
          .max(
            MAX_ATTENDANCE_NOTE_LENGTH,
            `Ghi chú không được vượt quá ${MAX_ATTENDANCE_NOTE_LENGTH} ký tự.`
          )
          .nullable()
          .optional(),
      })
    )
    .optional(),
});

export async function GET(
  request: Request,
  context: { params: Promise<{ sessionId: string }> }
) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const { sessionId } = await context.params;
    const session = await getClassSessionDetail(db, {
      tenantId: auth.tenant.id,
      sessionId,
    });
    return NextResponse.json({ session }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return attendanceErrorResponse(error);
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ sessionId: string }> }
) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const { sessionId } = await context.params;
    const body = await parseRequiredJson(request, patchSessionSchema);

    const session = await updateClassSession(db, {
      tenantId: auth.tenant.id,
      teacherId: auth.session.user.id,
      sessionId,
      lessonId: body.lessonId,
      note: body.note,
      updates: body.updates,
    });

    return NextResponse.json({ session }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return attendanceErrorResponse(error);
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ sessionId: string }> }
) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const { sessionId } = await context.params;
    const result = await deleteClassSession(db, {
      tenantId: auth.tenant.id,
      sessionId,
    });
    return NextResponse.json(result, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return attendanceErrorResponse(error);
  }
}
