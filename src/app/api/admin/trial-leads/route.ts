import { NextResponse } from "next/server";
import { TrialLeadStatus } from "@prisma/client";
import { db } from "@/lib/db";
import { sanitizeExcelCell } from "@/modules/reports/helpers";
import { requireTeacherApiSession } from "@/modules/tenant/api-auth";
import { trialErrorResponse } from "@/modules/trials/errors";
import {
  exportTeacherTrialLeadsCsv,
  listTeacherTrialLeads,
} from "@/modules/trials/service";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

const VALID_STATUSES = new Set<string>(Object.values(TrialLeadStatus));

function escapeCsvCell(raw: string): string {
  const safe = sanitizeExcelCell(raw);
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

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
      let csv: string;
      if (!search) {
        csv = await exportTeacherTrialLeadsCsv(db, {
          tenantId: auth.tenant.id,
          status,
        });
      } else {
        const filteredLeads = await listTeacherTrialLeads(db, {
          tenantId: auth.tenant.id,
          status,
          search,
        });
        const header = [
          "Họ và tên",
          "Số điện thoại",
          "Khối / Lớp",
          "Trạng thái",
          "Số lượt thi thử",
          "Điểm cao nhất",
          "Đề thi gần nhất",
          "Ghi chú giáo viên",
          "Ngày đăng ký",
        ];
        const rows = filteredLeads.map((lead) =>
          [
            lead.fullName,
            lead.phone,
            lead.schoolGrade ?? "",
            lead.status,
            String(lead.submissionCount),
            lead.bestScore !== null ? String(lead.bestScore) : "",
            lead.latestExamTitle ?? "",
            lead.teacherNote ?? "",
            lead.createdAt,
          ]
            .map(escapeCsvCell)
            .join(",")
        );
        csv = `\uFEFF${[header.map(escapeCsvCell).join(","), ...rows].join("\r\n")}`;
      }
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
