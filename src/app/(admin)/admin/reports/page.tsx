import { db } from "@/lib/db";
import { getCurrentVnMonthString } from "@/modules/attendance/dates";
import {
  getTeacherExamAnalytics,
  getTeacherReportCatalog,
} from "@/modules/reports/service";
import { requireActiveTenantShell } from "@/modules/tenant/context";
import { listTeacherTrialLeads } from "@/modules/trials/service";
import { ReportsAdminWorkspace } from "./_components/ReportsAdminWorkspace";

export const dynamic = "force-dynamic";

export default async function AdminReportsPage() {
  const { tenant } = await requireActiveTenantShell("/admin/reports");

  const [catalog, initialLeads] = await Promise.all([
    getTeacherReportCatalog(db, tenant.id),
    listTeacherTrialLeads(db, { tenantId: tenant.id }),
  ]);

  const initialAnalytics =
    catalog.exams.length > 0
      ? await getTeacherExamAnalytics(db, {
          tenantId: tenant.id,
          examId: catalog.exams[0].id,
        })
      : null;

  return (
    <ReportsAdminWorkspace
      catalog={catalog}
      initialAnalytics={initialAnalytics}
      initialLeads={initialLeads}
      defaultMonth={getCurrentVnMonthString()}
    />
  );
}
