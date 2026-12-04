import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { brandingErrorResponse } from "@/modules/branding/errors";
import { cleanupOrphanedBrandingAssetKey } from "@/modules/branding/service";
import { parseRequiredJson } from "@/modules/courses/admin-http";
import { requireTeacherApiSession } from "@/modules/tenant/api-auth";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

const deleteBrandingAssetSchema = z.object({
  key: z.string().trim().min(1, "Thiếu khóa tệp hình ảnh cần dọn dẹp."),
});

export async function DELETE(request: Request) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const body = await parseRequiredJson(request, deleteBrandingAssetSchema);
    const result = await cleanupOrphanedBrandingAssetKey(db, {
      tenantId: auth.tenant.id,
      assetKey: body.key,
    });
    return NextResponse.json(result, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return brandingErrorResponse(error);
  }
}
