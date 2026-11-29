import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentSession } from "@/modules/auth/cookies";
import { resolveAccessRedirect } from "@/modules/auth/guards";
import { AuthShell } from "../_components/AuthShell";
import { RegisterForm } from "../_components/RegisterForm";

export const dynamic = "force-dynamic";

export default async function RegisterPage() {
  const session = await getCurrentSession();
  const redirectTo = resolveAccessRedirect({
    user: session?.user ?? null,
    pathname: "/register",
  });
  if (redirectTo) {
    redirect(redirectTo);
  }

  return (
    <AuthShell
      title="Đăng ký tài khoản"
      subtitle="Tạo tài khoản học sinh bằng số điện thoại để tham gia lớp học."
      footer={
        <>
          Đã có tài khoản?{" "}
          <Link
            href="/login"
            className="font-semibold text-blue-600 hover:text-blue-700 hover:underline"
          >
            Đăng nhập ngay
          </Link>
        </>
      }
    >
      <RegisterForm />
    </AuthShell>
  );
}
