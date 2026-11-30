import { NextResponse } from "next/server";
import { TrialLeadStatus } from "@prisma/client";
import { z } from "zod";
import { db } from "@/lib/db";
import { parseRequiredJson } from "@/modules/courses/admin-http";
import { requireTeacherApiSession } from "@/modules/tenant/api-auth";
import { trialErrorResponse } from "@/modules/trials/errors";
import { updateTeacherTrialLead } from "@/modules/trials/service";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

const updateLeadSchema = z.object({
  status: z.nativeEnum(TrialLeadStatus).optional(),
  teacherNote: z.string().max(500).nullable().optional(),
});

export async function PATCH(
  request: Request,
  context: { params: Promise<{ leadId: string }> }
) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const { leadId } = await context.params;
    const body = await parseRequiredJson(request, updateLeadSchema);
    const lead = await updateTeacherTrialLead(db, {
      tenantId: auth.tenant.id,
      leadId,
      ...body,
    });
    return NextResponse.json({ lead }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return trialErrorResponse(error);
  }
}
