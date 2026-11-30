import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { parseRequiredJson } from "@/modules/courses/admin-http";
import { requireTeacherApiSession } from "@/modules/tenant/api-auth";
import {
  deleteBankAccount,
  updateBankAccount,
} from "@/modules/tuition/bank-routing";
import { tuitionErrorResponse } from "@/modules/tuition/errors";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

const updateBankAccountSchema = z.object({
  bankBin: z.string().trim().min(6).optional(),
  bankShortName: z.string().trim().min(2).optional(),
  accountNumber: z.string().trim().min(1).optional(),
  accountHolder: z.string().trim().min(2).optional(),
  monthlyTargetCap: z.number().int().positive().nullable().optional(),
  priorityOrder: z.number().int().min(0).optional(),
  isActive: z.boolean().optional(),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ bankAccountId: string }> }
) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const { bankAccountId } = await context.params;
    const body = await parseRequiredJson(request, updateBankAccountSchema);
    const bankAccount = await updateBankAccount(db, {
      tenantId: auth.tenant.id,
      bankAccountId,
      ...body,
    });
    return NextResponse.json({ bankAccount }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return tuitionErrorResponse(error);
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ bankAccountId: string }> }
) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const { bankAccountId } = await context.params;
    const result = await deleteBankAccount(db, {
      tenantId: auth.tenant.id,
      bankAccountId,
    });
    return NextResponse.json(result, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return tuitionErrorResponse(error);
  }
}
