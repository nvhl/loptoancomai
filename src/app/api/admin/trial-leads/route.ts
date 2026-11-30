import { NextResponse } from "next/server";
import { TrialLeadStatus } from "@prisma/client";
import { db } from "@/lib/db";
import { requireTeacherApiSession } from "@/modules/tenant/api-auth";
import { trialErrorResponse } from "@/modules/trials/errors";
import {
  exportTeacherTrialLeadsCsv,
  listTeacherTrialLeads,
} from "@/modules/trials/service";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

const VALID_STATUSES = new Set<string>(Object.values(TrialLeadStatus));

export async function GET(request: Request) {
  const auth = await requireTeacherApiSession(request);
  if (auth instanceof NextResponse) return auth;

  try {
    const url = new URL(request.url);
    const rawStatus = url.searchParams.get("status")?.trim();
    const status =
      rawStatus && VALID_STATUSES.has(rawStatus)
        ? (rawStatus as TrialLeadStatus)
        : undefined;
    const search = url.searchParams.get("search")?.trim() || undefined;
    const format = url.searchParams.get("format")?.trim().toLowerCase();

    if (format === "csv") {
      const csv = await exportTeacherTrialLeadsCsv(db, {
        tenantId: auth.tenant.id,
        status,
      });
      return new NextResponse(csv, {
        status: 200,
        headers: {
          ...NO_STORE_HEADERS,
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="hoc-sinh-thi-thu-${auth.tenant.slug}.csv"`,
        },
      });
    }

    const leads = await listTeacherTrialLeads(db, {
      tenantId: auth.tenant.id,
      status,
      search,
    });
    return NextResponse.json({ leads }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return trialErrorResponse(error);
  }
}
