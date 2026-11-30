import { BillingMode, InvoiceStatus } from "@prisma/client";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { parseRequiredJson } from "@/modules/courses/admin-http";
import { requireTeacherApiSession } from "@/modules/tenant/api-auth";
import {
  TuitionValidationError,
  tuitionErrorResponse,
} from "@/modules/tuition/errors";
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

const VALID_STATUS_FILTERS = new Set<string>([
  "ALL",
  "SETTLED",
  ...Object.values(InvoiceStatus),
]);

const VALID_BILLING_MODES = new Set<string>(Object.values(BillingMode));

export async function GET(request: Request) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const { searchParams } = new URL(request.url);
    const classGroupId = searchParams.get("classGroupId")?.trim() || undefined;
    const billingCycleId =
      searchParams.get("billingCycleId")?.trim() || undefined;
    const rawBillingMode = searchParams.get("billingMode")?.trim() || undefined;
    const rawStatus = searchParams.get("status")?.trim() || undefined;
    const search = searchParams.get("search")?.trim() || undefined;

    if (rawStatus && !VALID_STATUS_FILTERS.has(rawStatus)) {
      throw new TuitionValidationError("Bộ lọc trạng thái hóa đơn không hợp lệ.");
    }
    if (rawBillingMode && !VALID_BILLING_MODES.has(rawBillingMode)) {
      throw new TuitionValidationError("Bộ lọc hình thức thu học phí không hợp lệ.");
    }

    const result = await listTeacherTuitionInvoices(db, {
      tenantId: auth.tenant.id,
      classGroupId,
      billingCycleId,
      billingMode: rawBillingMode as BillingMode | undefined,
      status: rawStatus as InvoiceStatus | "SETTLED" | "ALL" | undefined,
      search,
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
