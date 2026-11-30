import { db } from "@/lib/db";
import { getTeacherBrandingConfig } from "@/modules/branding/service";
import { requireActiveTenantShell } from "@/modules/tenant/context";
import {
  BrandingAdminWorkspace,
  type TeacherBrandingConfigDto,
} from "./_components/BrandingAdminWorkspace";

export const dynamic = "force-dynamic";

export default async function AdminBrandingPage() {
  const { tenant } = await requireActiveTenantShell("/admin/branding");
  const config = await getTeacherBrandingConfig(db, tenant.id);

  const initialConfig: TeacherBrandingConfigDto = {
    tenant: config.tenant,
    setting: config.setting,
    classGroups: config.classGroups,
    exams: config.exams,
    honors: config.honors.map((h) => ({
      id: h.id,
      studentName: h.studentName,
      classLabel: h.classLabel,
      achievement: h.achievement,
      scoreLabel: h.scoreLabel,
      avatarKey: h.avatarKey,
      showFullName: h.showFullName,
      isPublished: h.isPublished,
      sortOrder: h.sortOrder,
    })),
  };

  return <BrandingAdminWorkspace initialConfig={initialConfig} />;
}
