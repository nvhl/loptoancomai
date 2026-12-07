import { BillingMode, InvoiceStatus } from "@prisma/client";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { parseRequiredJson } from "@/modules/courses/admin-http";
import { requireTeacherApiSession } from "@/modules/tenant/api-auth";
import { tuitionErrorResponse } from "@/modules/tuition/errors";
import {
  approveTuitionInvoices,
  listTeacherTuitionInvoices,
} from "@/modules/tuition/service";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

const bulkApproveSchema = z.object({
  invoiceIds: z
    .array(z.string().trim().min(1))
    .min(1, "Vui lòng chọn ít nhất một hóa đơn để duyệt."),
});

const optionalTrimmedParam = z.preprocess(
  (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
  z.string().trim().optional()
);

const listInvoicesQuerySchema = z.object({
  classGroupId: optionalTrimmedParam,
  billingCycleId: optionalTrimmedParam,
  billingMode: z.preprocess(
    (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
    z
      .nativeEnum(BillingMode, {
        errorMap: () => ({ message: "Bộ lọc hình thức thu học phí không hợp lệ." }),
      })
      .optional()
  ),
  status: z.preprocess(
    (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
    z
      .union(
        [
          z.literal("ALL"),
          z.literal("SETTLED"),
          z.literal("DEBT"),
          z.nativeEnum(InvoiceStatus),
        ],
        {
          errorMap: () => ({ message: "Bộ lọc trạng thái hóa đơn không hợp lệ." }),
        }
      )
      .optional()
  ),
  search: optionalTrimmedParam,
});

export async function GET(request: Request) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const { searchParams } = new URL(request.url);
    const parsedQuery = listInvoicesQuerySchema.parse({
      classGroupId: searchParams.get("classGroupId") ?? undefined,
      billingCycleId: searchParams.get("billingCycleId") ?? undefined,
      billingMode: searchParams.get("billingMode") ?? undefined,
      status: searchParams.get("status") ?? undefined,
      search: searchParams.get("search") ?? undefined,
    });

    const result = await listTeacherTuitionInvoices(db, {
      tenantId: auth.tenant.id,
      classGroupId: parsedQuery.classGroupId,
      billingCycleId: parsedQuery.billingCycleId,
      billingMode: parsedQuery.billingMode,
      status: parsedQuery.status,
      search: parsedQuery.search,
    });

    return NextResponse.json(result, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return tuitionErrorResponse(error);
  }
}

export async function POST(request: Request) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const body = await parseRequiredJson(request, bulkApproveSchema);
    const result = await approveTuitionInvoices(db, {
      tenantId: auth.tenant.id,
      invoiceIds: body.invoiceIds,
    });
    return NextResponse.json(result, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return tuitionErrorResponse(error);
  }
}
