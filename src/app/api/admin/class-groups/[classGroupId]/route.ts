import { BankRoutingMode, BillingMode } from "@prisma/client";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { MAX_SCHEDULE_TEXT_LENGTH } from "@/modules/attendance/helpers";
import { parseRequiredJson } from "@/modules/courses/admin-http";
import {
  deleteClassGroup,
  updateClassGroup,
} from "@/modules/courses/service";
import {
  courseErrorResponse,
  requireTeacherApiSession,
} from "@/modules/tenant/api-auth";

const updateClassGroupSchema = z.object({
  name: z.string().optional(),
  joinCode: z.string().optional(),
  scheduleText: z
    .string()
    .trim()
    .max(
      MAX_SCHEDULE_TEXT_LENGTH,
      `Lịch học không được vượt quá ${MAX_SCHEDULE_TEXT_LENGTH} ký tự.`
    )
    .nullable()
    .optional(),
  zaloGroupUrl: z
    .string()
    .trim()
    .max(300, "Link nhóm Zalo lớp tối đa 300 ký tự.")
    .nullable()
    .optional(),
  autoApproveJoin: z.boolean().optional(),
  isActive: z.boolean().optional(),
  billingMode: z.nativeEnum(BillingMode).optional(),
  tuitionAmount: z.number().int().min(0).optional(),
  bankRoutingMode: z.nativeEnum(BankRoutingMode).optional(),
  fixedBankAccountId: z.string().nullable().optional(),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ classGroupId: string }> }
) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const { classGroupId } = await context.params;
    const body = await parseRequiredJson(request, updateClassGroupSchema);
    const classGroup = await updateClassGroup(db, {
      tenantId: auth.tenant.id,
      classGroupId,
      ...body,
    });
    return NextResponse.json({ classGroup });
  } catch (error) {
    return courseErrorResponse(error);
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ classGroupId: string }> }
) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const { classGroupId } = await context.params;
    const result = await deleteClassGroup(db, {
      tenantId: auth.tenant.id,
      classGroupId,
    });
    return NextResponse.json(result);
  } catch (error) {
    return courseErrorResponse(error);
  }
}
