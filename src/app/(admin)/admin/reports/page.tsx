import { db } from "@/lib/db";
import { getCurrentVnMonthString } from "@/modules/attendance/dates";
import { getTeacherExamProgressMatrix } from "@/modules/reports/matrix";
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

  const [initialAnalytics, initialMatrix] = await Promise.all([
    catalog.exams.length > 0
      ? getTeacherExamAnalytics(db, {
          tenantId: tenant.id,
          examId: catalog.exams[0].id,
        })
      : Promise.resolve(null),
    catalog.courses.length > 0
      ? getTeacherExamProgressMatrix(db, {
          tenantId: tenant.id,
          courseId: catalog.courses[0].id,
        })
      : Promise.resolve(null),
  ]);

  return (
    <ReportsAdminWorkspace
      catalog={catalog}
      initialAnalytics={initialAnalytics}
      initialMatrix={initialMatrix}
      initialLeads={initialLeads}
      defaultMonth={getCurrentVnMonthString()}
    />
  );
}
