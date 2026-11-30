import type { ReactNode } from "react";
import { AdminShellFrame } from "@/app/(admin)/admin/_components/AdminShellFrame";
import { requireActiveTenantShell } from "@/modules/tenant/context";

export const dynamic = "force-dynamic";

export default async function AdminLayout({
  children,
}: {
  children: ReactNode;
}) {
  const { session, brandName } = await requireActiveTenantShell("/admin");

  return (
    <AdminShellFrame
      brandName={brandName}
      teacherFullName={session.user.fullName}
    >
      {children}
    </AdminShellFrame>
  );
}
