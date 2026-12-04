import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { isValidIsoDateString } from "@/lib/date-validation";
import { parseRequiredJson } from "@/modules/courses/admin-http";
import { requireTeacherApiSession } from "@/modules/tenant/api-auth";
import { tuitionErrorResponse } from "@/modules/tuition/errors";
import {
  createBillingCycleAndInvoices,
  listBillingCycles,
} from "@/modules/tuition/service";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

const createBillingCycleSchema = z.object({
  title: z.string().trim().min(2, "Vui lòng nhập tên đợt thu học phí."),
  amount: z.number().int().positive("Số tiền học phí phải lớn hơn 0."),
  dueDate: z.string().trim().refine(isValidIsoDateString, {
    message: "Hạn thanh toán không hợp lệ.",
  }),
  graceDays: z.number().int().min(0).max(60).optional(),
  periodMonth: z
    .string()
    .trim()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Kỳ tháng phải có dạng YYYY-MM."),
});

export async function GET(
  request: Request,
  context: { params: Promise<{ classGroupId: string }> }
) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const { classGroupId } = await context.params;
    const billingCycles = await listBillingCycles(db, {
      tenantId: auth.tenant.id,
      classGroupId,
    });
    return NextResponse.json({ billingCycles }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return tuitionErrorResponse(error);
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
    const body = await parseRequiredJson(request, createBillingCycleSchema);
    const result = await createBillingCycleAndInvoices(db, {
      tenantId: auth.tenant.id,
      classGroupId,
      title: body.title,
      amount: body.amount,
      dueDate: new Date(body.dueDate),
      graceDays: body.graceDays,
      periodMonth: body.periodMonth,
    });
    return NextResponse.json(result, {
      status: 201,
      headers: NO_STORE_HEADERS,
    });
  } catch (error) {
    return tuitionErrorResponse(error);
  }
}
