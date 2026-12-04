import { NextResponse } from "next/server";
import { z } from "zod";
import { isValidIsoDateString } from "@/lib/date-validation";
import { db } from "@/lib/db";
import { parseRequiredJson } from "@/modules/courses/admin-http";
import { requireTeacherApiSession } from "@/modules/tenant/api-auth";
import { brandingErrorResponse } from "@/modules/branding/errors";
import {
  getTeacherBrandingConfig,
  updateTeacherBrandingConfig,
} from "@/modules/branding/service";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

const updateBrandingSchema = z.object({
  brandName: z.string().min(2).max(120).optional(),
  teacherName: z.string().min(2).max(100).optional(),
  teacherBio: z.string().max(1500).nullable().optional(),
  hotlinePhone: z.string().max(20).nullable().optional(),
  zaloPhone: z.string().max(20).nullable().optional(),
  facebookUrl: z.string().max(300).nullable().optional(),
  addressText: z.string().max(300).nullable().optional(),
  googleMapEmbedUrl: z.string().max(1000).nullable().optional(),
  scheduleTitle: z.string().max(120).nullable().optional(),
  scheduleSubtitle: z.string().max(300).nullable().optional(),
  primaryColor: z.string().max(20).optional(),
  enrollmentBanner: z.string().max(300).nullable().optional(),
  logoKey: z.string().max(500).nullable().optional(),
  teacherAvatarKey: z.string().max(500).nullable().optional(),
  zaloQrKey: z.string().max(500).nullable().optional(),
  kpiItems: z
    .array(
      z.object({
        label: z.string().min(1).max(60),
        value: z.string().min(1).max(30),
        sublabel: z.string().max(80).nullable().optional(),
      })
    )
    .max(6)
    .optional(),
  activityGallery: z
    .array(
      z.object({
        id: z.string().min(1).max(64),
        imageKey: z.string().min(1).max(500),
        caption: z.string().max(200),
        publishedAt: z.string().refine(isValidIsoDateString, {
          message: "Ngày đăng ảnh hoạt động không hợp lệ.",
        }),
      })
    )
    .max(24)
    .optional(),
  freeResources: z
    .array(
      z.object({
        id: z.string().min(1).max(64),
        gradeLevel: z.string().min(1).max(40),
        title: z.string().min(1).max(120),
        url: z.string().min(1).max(500),
        description: z.string().max(200).nullable().optional(),
      })
    )
    .max(30)
    .optional(),
  honorRollConfig: z
    .object({
      examIds: z.array(z.string()).max(10),
      topN: z.number().int().min(1).max(20),
    })
    .optional(),
  honorShowFullName: z.boolean().optional(),
  honorShowAvatar: z.boolean().optional(),
  enrollingClassGroupIds: z.array(z.string()).optional(),
});

export async function GET(request: Request) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const config = await getTeacherBrandingConfig(db, auth.tenant.id);
    return NextResponse.json(config, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return brandingErrorResponse(error);
  }
}

export async function PATCH(request: Request) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const body = await parseRequiredJson(request, updateBrandingSchema);
    const config = await updateTeacherBrandingConfig(db, {
      tenantId: auth.tenant.id,
      ...body,
    });
    return NextResponse.json(config, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return brandingErrorResponse(error);
  }
}
