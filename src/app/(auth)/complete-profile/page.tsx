import { redirect } from "next/navigation";
import { getCurrentSession } from "@/modules/auth/cookies";
import { resolveAccessRedirect } from "@/modules/auth/guards";
import { AuthShell } from "../_components/AuthShell";
import { CompleteProfileForm } from "../_components/CompleteProfileForm";
import { LogoutButton } from "../_components/LogoutButton";

export const dynamic = "force-dynamic";

export default async function CompleteProfilePage() {
  const session = await getCurrentSession();
  const redirectTo = resolveAccessRedirect({
    user: session?.user ?? null,
    pathname: "/complete-profile",
  });
  if (redirectTo || !session) {
    redirect(redirectTo ?? "/login");
  }

  return (
    <AuthShell
      title="Hoàn tất hồ sơ học sinh"
      subtitle="Bổ sung họ tên, số điện thoại và lớp học trước khi vào lớp."
      footer={
        <div className="flex items-center justify-center gap-3">
          <span className="text-xs text-slate-500">
            Đăng nhập nhầm tài khoản?
          </span>
          <LogoutButton />
        </div>
      }
    >
      <CompleteProfileForm initialFullName={session.user.fullName} />
    </AuthShell>
  );
}
