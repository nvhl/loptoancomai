import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { isValidIsoDateString } from "@/lib/date-validation";
import { parseRequiredJson } from "@/modules/courses/admin-http";
import { requireTeacherApiSession } from "@/modules/tenant/api-auth";
import { tuitionErrorResponse } from "@/modules/tuition/errors";
import {
  deleteBillingCycle,
  updateBillingCycle,
} from "@/modules/tuition/service";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

const updateBillingCycleSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(2, "Tên đợt thu học phí phải từ 2 đến 150 ký tự.")
      .max(150, "Tên đợt thu học phí không được vượt quá 150 ký tự.")
      .optional(),
    amount: z
      .number()
      .int()
      .positive("Số tiền học phí phải lớn hơn 0.")
      .optional(),
    dueDate: z
      .string()
      .trim()
      .refine(isValidIsoDateString, {
        message: "Hạn thanh toán không hợp lệ.",
      })
      .optional(),
    graceDays: z.number().int().min(0).max(60).optional(),
  })
  .strict()
  .refine(
    (val) =>
      val.title !== undefined ||
      val.amount !== undefined ||
      val.dueDate !== undefined ||
      val.graceDays !== undefined,
    { message: "Vui lòng gửi ít nhất một thông tin cần cập nhật." }
  );

export async function PATCH(
  request: Request,
  context: {
    params: Promise<{ classGroupId: string; billingCycleId: string }>;
  }
) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const { classGroupId, billingCycleId } = await context.params;
    const body = await parseRequiredJson(request, updateBillingCycleSchema);
    const billingCycle = await updateBillingCycle(db, {
      tenantId: auth.tenant.id,
      classGroupId,
      billingCycleId,
      title: body.title,
      amount: body.amount,
      dueDate: body.dueDate !== undefined ? new Date(body.dueDate) : undefined,
      graceDays: body.graceDays,
    });
    return NextResponse.json({ billingCycle }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return tuitionErrorResponse(error);
  }
}

export async function DELETE(
  request: Request,
  context: {
    params: Promise<{ classGroupId: string; billingCycleId: string }>;
  }
) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const { classGroupId, billingCycleId } = await context.params;
    const result = await deleteBillingCycle(db, {
      tenantId: auth.tenant.id,
      classGroupId,
      billingCycleId,
    });
    return NextResponse.json(result, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return tuitionErrorResponse(error);
  }
}
