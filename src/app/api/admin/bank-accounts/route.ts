import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { parseRequiredJson } from "@/modules/courses/admin-http";
import { requireTeacherApiSession } from "@/modules/tenant/api-auth";
import {
  createBankAccount,
  listBankAccounts,
} from "@/modules/tuition/bank-routing";
import { tuitionErrorResponse } from "@/modules/tuition/errors";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

const createBankAccountSchema = z.object({
  bankBin: z.string().trim().min(6, "Mã BIN ngân hàng phải gồm 6 chữ số."),
  bankShortName: z.string().trim().min(2, "Vui lòng nhập tên ngân hàng."),
  accountNumber: z.string().trim().min(1, "Vui lòng nhập số tài khoản."),
  accountHolder: z.string().trim().min(2, "Vui lòng nhập tên chủ tài khoản."),
  monthlyTargetCap: z.number().int().positive().nullable().optional(),
  priorityOrder: z.number().int().min(0).optional(),
  isActive: z.boolean().optional(),
});

export async function GET(request: Request) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const bankAccounts = await listBankAccounts(db, auth.tenant.id);
    return NextResponse.json({ bankAccounts }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return tuitionErrorResponse(error);
  }
}

export async function POST(request: Request) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const body = await parseRequiredJson(request, createBankAccountSchema);
    const bankAccount = await createBankAccount(db, {
      tenantId: auth.tenant.id,
      ...body,
    });
    return NextResponse.json(
      { bankAccount },
      { status: 201, headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    return tuitionErrorResponse(error);
  }
}
