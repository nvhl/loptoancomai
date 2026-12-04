import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { parseRequiredJson } from "@/modules/courses/admin-http";
import { requireTeacherApiSession } from "@/modules/tenant/api-auth";
import { brandingErrorResponse } from "@/modules/branding/errors";
import {
  deleteHonorEntry,
  updateHonorEntry,
} from "@/modules/branding/service";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

const updateHonorSchema = z.object({
  studentName: z.string().trim().min(1).max(80).optional(),
  classLabel: z.string().trim().max(60).nullable().optional(),
  achievement: z.string().trim().min(1).max(160).optional(),
  scoreLabel: z.string().trim().min(1).max(40).optional(),
  avatarKey: z.string().trim().max(500).nullable().optional(),
  showFullName: z.boolean().nullable().optional(),
  sortOrder: z.number().int().min(0).optional(),
  isPublished: z.boolean().optional(),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ honorId: string }> }
) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const { honorId } = await context.params;
    const body = await parseRequiredJson(request, updateHonorSchema);
    const honor = await updateHonorEntry(db, {
      tenantId: auth.tenant.id,
      honorId,
      ...body,
    });
    return NextResponse.json({ honor }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return brandingErrorResponse(error);
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ honorId: string }> }
) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const { honorId } = await context.params;
    const result = await deleteHonorEntry(db, {
      tenantId: auth.tenant.id,
      honorId,
    });
    return NextResponse.json(result, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return brandingErrorResponse(error);
  }
}
