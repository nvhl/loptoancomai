import { redirect } from "next/navigation";
import { getCurrentSession } from "@/modules/auth/cookies";
import { resolveAccessRedirect } from "@/modules/auth/guards";
import { AuthShell } from "../_components/AuthShell";
import { ChangePasswordForm } from "../_components/ChangePasswordForm";
import { LogoutButton } from "../_components/LogoutButton";

export const dynamic = "force-dynamic";

export default async function ChangePasswordPage() {
  const session = await getCurrentSession();
  const redirectTo = resolveAccessRedirect({
    user: session?.user ?? null,
    pathname: "/change-password",
  });
  if (redirectTo || !session) {
    redirect(redirectTo ?? "/login");
  }

  return (
    <AuthShell
      title="Đổi mật khẩu"
      subtitle={
        session.user.mustChangePassword
          ? "Vui lòng đặt mật khẩu cá nhân mới trước khi vào lớp học."
          : "Cập nhật mật khẩu mới cho tài khoản của bạn."
      }
      footer={
        <div className="flex items-center justify-center gap-3">
          <span className="text-xs text-slate-500">
            Đang đăng nhập: <strong>{session.user.fullName}</strong>
          </span>
          <LogoutButton />
        </div>
      }
    >
      <ChangePasswordForm mustChangePassword={session.user.mustChangePassword} />
    </AuthShell>
  );
}
