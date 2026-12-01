import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { parseRequiredJson } from "@/modules/courses/admin-http";
import { requireTeacherApiSession } from "@/modules/tenant/api-auth";
import { brandingErrorResponse } from "@/modules/branding/errors";
import { createHonorEntry } from "@/modules/branding/service";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

const createHonorSchema = z.object({
  studentName: z.string().trim().min(1, "Vui lòng nhập tên học sinh.").max(80),
  classLabel: z.string().trim().max(60).nullable().optional(),
  achievement: z.string().trim().min(1, "Vui lòng nhập thành tích.").max(160),
  scoreLabel: z.string().trim().min(1, "Vui lòng nhập điểm số / danh hiệu.").max(40),
  avatarKey: z.string().trim().max(500).nullable().optional(),
  showFullName: z.boolean().nullable().optional(),
  sortOrder: z.number().int().min(0).optional(),
  isPublished: z.boolean().optional(),
});

export async function GET(request: Request) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const honors = await db.honorEntry.findMany({
      where: { tenantId: auth.tenant.id },
      orderBy: [{ sortOrder: "asc" }, { createdAt: "desc" }],
    });
    return NextResponse.json({ honors }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return brandingErrorResponse(error);
  }
}

export async function POST(request: Request) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const body = await parseRequiredJson(request, createHonorSchema);
    const honor = await createHonorEntry(db, {
      tenantId: auth.tenant.id,
      ...body,
    });
    return NextResponse.json(
      { honor },
      { status: 201, headers: NO_STORE_HEADERS }
    );
  } catch (error) {
    return brandingErrorResponse(error);
  }
}
