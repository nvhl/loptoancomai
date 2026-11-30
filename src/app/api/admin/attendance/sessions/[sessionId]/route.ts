import { AttendanceStatus } from "@prisma/client";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { parseRequiredJson } from "@/modules/courses/admin-http";
import { requireTeacherApiSession } from "@/modules/tenant/api-auth";
import {
  AttendanceValidationError,
  attendanceErrorResponse,
} from "@/modules/attendance/errors";
import { MAX_ATTENDANCE_NOTE_LENGTH, MAX_SESSION_NOTE_LENGTH } from "@/modules/attendance/helpers";
import {
  getClassSessionDetail,
  updateAttendanceRecords,
  updateClassSessionMeta,
} from "@/modules/attendance/service";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

const patchSessionSchema = z.object({
  lessonId: z.string().trim().nullable().optional(),
  note: z.string().max(MAX_SESSION_NOTE_LENGTH).nullable().optional(),
  updates: z
    .array(
      z.object({
        studentId: z.string().trim().min(1, "Thiếu mã học sinh."),
        status: z.nativeEnum(AttendanceStatus),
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

    const hasMetaUpdate = body.lessonId !== undefined || body.note !== undefined;
    const hasRecordUpdates =
      Array.isArray(body.updates) && body.updates.length > 0;

    if (!hasMetaUpdate && !hasRecordUpdates) {
      throw new AttendanceValidationError(
        "Vui lòng gửi thông tin cần cập nhật cho buổi điểm danh."
      );
    }

    let session;
    if (hasMetaUpdate) {
      session = await updateClassSessionMeta(db, {
        tenantId: auth.tenant.id,
        sessionId,
        lessonId: body.lessonId,
        note: body.note,
      });
    }

    if (hasRecordUpdates && body.updates) {
      session = await updateAttendanceRecords(db, {
        tenantId: auth.tenant.id,
        teacherId: auth.session.user.id,
        sessionId,
        updates: body.updates,
      });
    }

    return NextResponse.json({ session }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return attendanceErrorResponse(error);
  }
}
